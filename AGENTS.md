# Repository Guidelines

## Stack

ShopLedger uses Node.js with CommonJS and Express 4 on the server. The browser UI is plain HTML, CSS, and JavaScript. Persistent data is stored as JSON in `data/db.json`.

## Module Map

- `server.js`, `config.js`: Express setup and app settings.
- `routes/`: API handlers for orders, products, customers, and reports.
- `lib/`: order and invoice logic; inventory, pricing, tax, coupons, ledger, dates, reports, and JSON storage.
- `public/`: browser UI, scripts, and styles.
- `data/db.json`: application data.

## Commands

- `npm start` — start the server; defaults to port 3000 and accepts `PORT`.
- `npm test` — currently a placeholder; no automated test suite is configured.

## Contribution Rules

- Before changing behavior, write characterization tests that capture the current behavior.
- Change only the module the ticket is about.
- Tests must never read or write `data/db.json`; use isolated test data.
- Do not add dependencies.
