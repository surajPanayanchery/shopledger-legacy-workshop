const assert = require('node:assert/strict');
const test = require('node:test');
const coupons = require('../lib/coupons');
const invoice = require('../lib/invoice');
const orders = require('../lib/orders');
const pricing = require('../lib/pricing');

function bill(items, coupon) {
  const db = { nextOrderId: 1, orders: [] };
  const code = coupons.normalizeCode(coupon);
  const totals = pricing.computeTotals(items, code);
  const order = orders.add(db, { ...totals, items, coupon: code, date: '01/11/2026' });
  return { totals, order };
}

test('default GST produces a matching invoice without a reconciliation notice', () => {
  const { order } = bill([{ name: 'Item', price: 100, qty: 2 }]);
  assert.equal(order.total, 236);
  assert.deepEqual(invoice.computeInvoiceFigures(order), {
    subtotal: 200,
    discount: 0,
    tax: 36,
    cgst: 18,
    sgst: 18,
    total: 236,
    rows: [{
      name: 'Item', sku: '-', hsn: '-', qty: 2, price: 100,
      gstPercent: 18, line: 200, lineTax: 36
    }]
  });
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
});

test('invoice shows the billed total and discounted GST for a mixed-HSN order', () => {
  const { totals, order } = bill([
    { id: 1, name: 'Rice', hsn: '1006', price: 200, qty: 2 },
    { id: 2, name: 'Ghee', hsn: '0405', price: 200, qty: 1 }
  ], ' flat50 ');

  assert.deepEqual(totals.lines, [
    { id: 1, name: 'Rice', hsn: '1006', gstPercent: 5, gross: 400,
      discount: 33.33, taxable: 366.67, tax: 18.33, net: 385 },
    { id: 2, name: 'Ghee', hsn: '0405', gstPercent: 12, gross: 200,
      discount: 16.67, taxable: 183.33, tax: 22, net: 205.33 }
  ]);
  assert.deepEqual([order.subtotal, order.discount, order.tax, order.total],
    [600, 50, 40.33, 590.33]);
  assert.deepEqual([totals.cgst, totals.sgst], [20.17, 20.16]);

  const { rows, ...figures } = invoice.computeInvoiceFigures(order);
  assert.deepEqual(figures, {
    subtotal: 600, discount: 50, tax: 40.33, cgst: 20.17, sgst: 20.16, total: 590.33
  });
  assert.deepEqual(rows.map(({ hsn, gstPercent, lineTax }) => [hsn, gstPercent, lineTax]),
    [['1006', 5, 18.33], ['0405', 12, 22]]);

  const html = invoice.render(order);
  assert.match(html, /CGST \+ SGST \(Total GST\)<\/td><td class="r">[^<]*40\.33/);
  assert.match(html, /Invoice Total<\/td><td class="r">[^<]*590\.33/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});

test('invoice shows the capped percentage discount and post-discount GST', () => {
  const { order } = bill([{ name: 'Item', price: 2000, qty: 1 }], 'SAVE10');
  assert.deepEqual([order.discount, order.tax, order.total], [150, 333, 2183]);

  const { discount, tax, total } = invoice.computeInvoiceFigures(order);
  assert.deepEqual([discount, tax, total], [150, 333, 2183]);
});

test('invoice preserves the recorded zero discount for ineligible coupons', () => {
  for (const [code, price, invoiceDiscount, invoiceTotal] of [
    ['DIWALI20', 1500, 0, 1770],
    ['FLAT50', 20, 0, 23.6]
  ]) {
    // A stored order can reach the renderer without passing checkout validation.
    const items = [{ name: 'Item', price, qty: 1 }];
    const { order } = bill(items);
    assert.equal(coupons.validate(code, order.subtotal).valid, false, code);
    const { discount, total } = invoice.computeInvoiceFigures({ ...order, coupon: code });
    assert.deepEqual([discount, total], [invoiceDiscount, invoiceTotal], code);
  }
});

test('invoice interprets explicit zero, decimal, and percentage GST rates like checkout', () => {
  const { order, totals } = bill([
    { name: 'Zero rate', price: 100, qty: 1, gstRate: 0 },
    { name: 'Decimal rate', price: 100, qty: 1, gstRate: 0.05 },
    { name: 'Whole percentage', price: 100, qty: 1, gstRate: 12 }
  ]);
  assert.deepEqual(totals.lines.map(line => line.tax), [0, 5, 12]);
  assert.equal(order.total, 317);

  const { rows, tax, total } = invoice.computeInvoiceFigures(order);
  assert.deepEqual(rows.map(row => [row.gstPercent, row.lineTax]), [[0, 0], [5, 5], [12, 12]]);
  assert.deepEqual([tax, total], [17, 317]);
});

test('invoice rounds GST per line before summing it', () => {
  const { totals, order } = bill([
    { name: 'First item', price: 0.03, qty: 1 },
    { name: 'Second item', price: 0.03, qty: 1 }
  ]);
  assert.deepEqual([totals.tax, totals.cgst, totals.sgst, order.total], [0.02, 0.01, 0.01, 0.08]);

  const { rows, tax, cgst, sgst, total } = invoice.computeInvoiceFigures(order);
  assert.deepEqual(rows.map(row => row.lineTax), [0.01, 0.01]);
  assert.deepEqual([tax, cgst, sgst, total], [0.02, 0.01, 0.01, 0.08]);
});

test('invoice uses the stored billing figures and allocates the recorded discount to lines', () => {
  const items = [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }];
  const { subtotal, discount, tax, total, rows } = invoice.computeInvoiceFigures({
    items, coupon: 'FLAT50', subtotal: 100, discount: 20, tax: 4, total: 84
  });
  assert.deepEqual([subtotal, discount, tax, total, rows[0].lineTax], [100, 20, 4, 84, 4]);
});

test('invoice falls back to checkout calculations when stored figures are missing', () => {
  const items = [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }];
  const { subtotal, discount, tax, total } = invoice.computeInvoiceFigures({ items });
  assert.deepEqual([subtotal, discount, tax, total], [100, 0, 5, 105]);
});

test('invoice flags line GST that differs from historical billed GST', () => {
  const order = {
    items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
    subtotal: 100, discount: 0, tax: 12, total: 112
  };
  const { tax, total, rows } = invoice.computeInvoiceFigures(order);
  assert.deepEqual([tax, total, rows[0].lineTax], [12, 112, 5]);
  assert.match(invoice.render(order),
    /Accountant Reconciliation Notice:<\/strong> Calculated line GST \([^)]*5\.00\) differs from recorded GST \([^)]*12\.00\)/);
});

test('invoice flags a historical billed total that differs from the displayed amounts', () => {
  const order = {
    items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
    subtotal: 100, discount: 0, tax: 5, total: 106
  };
  const html = invoice.render(order);
  assert.match(html, /Invoice Total<\/td><td class="r">[^<]*106\.00/);
  assert.match(html,
    /Accountant Reconciliation Notice:<\/strong> Calculated total \([^)]*105\.00\) differs from recorded total \([^)]*106\.00\)/);
});

test('invoice flags a historical billed subtotal that differs from the items', () => {
  const order = {
    items: [{ name: 'Item', price: 100, qty: 1 }],
    subtotal: 110, discount: 0, tax: 18, total: 128
  };
  assert.match(invoice.render(order),
    /Accountant Reconciliation Notice:<\/strong> Item subtotal \([^)]*100\.00\) differs from recorded subtotal \([^)]*110\.00\)/);
});
