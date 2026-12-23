# Jain Mobile Billing Pro

[Open Jain Mobile Billing Pro on Embarko](https://jain-mobile-billing-pro.embarko.app/)

Jain Mobile Billing Pro is an open-source point-of-sale app for mobile retailers. It brings invoices, IMEI-based stock, accessories, repairs, payments, and sales reporting into one owner workspace.

The hosted site opens at owner sign-in. To try the full workflow with your own credentials and clean data, run a local instance with the steps below.

## Features

- **Billing** builds phone, accessory, and repair invoices, records payments, and produces A4 or 80 mm receipts. Stock updates when an invoice is finalized.
- **Inventory** tracks individual phones by IMEI and accessories by SKU. Scan a barcode, upload a label for OCR, or enter numbers manually.
- **Repair management** tracks intake, advances, parts, status, and delivery. A completed repair can be billed from the same workspace.
- **Reporting** covers sales, stock, expenses, profit, payments, and balances. The app uses Indian rupees and India Standard Time.
- **Google Sync** optionally sends invoices, reports, and backups to configured Google Drive, Sheets, and Docs destinations.

## Run locally

Install Node.js 22.13 or later in the Node.js 22 release line and npm.

```sh
git clone https://github.com/anikant-jain/jain-mobile-billing-pro.git
cd jain-mobile-billing-pro
npm ci
npm run build
npm run start:local
```

1. Open [http://127.0.0.1:18742](http://127.0.0.1:18742).
2. On the first run, open `.local/owner-setup.key` and enter its value in the owner setup form. Choose your own username and a password of at least 12 characters.
3. Open **Settings** to add the shop address and contact details. Add sample stock in **Inventory** or **Accessories** and create your first invoice.

The local instance listens on the loopback address and stores its SQLite database in `.local/`. Copy `.env.example` to `.env` to override the port or data directory or to configure Google Sync. Camera capture needs a browser that supports camera access on loopback or HTTPS. Image upload and manual entry are available alongside it.

## Test

```sh
npm test
```

The tests cover IMEI validation, scanner workflows, invoice rendering, reporting, and Google Sync. Google Sync tests use mocked responses. To include the Chromium PDF-rendering test, set `JM_PRINT_E2E=1` and install the browser with `npx playwright install chromium` or point `CHROME_PATH` to a local Chromium executable.

## Deploy

Build with `npm run build` and start with `npm start`. Set these variables on the host before the first start.

| Variable | Purpose |
| --- | --- |
| `DATA_DIR` | Writable persistent directory for SQLite and application state |
| `APP_ORIGIN` | Public HTTPS origin, such as `https://billing.example.com` |
| `JM_OWNER_SETUP_KEY` | A private random key used to create the first owner account |
| `PORT` | HTTP port supplied by the host, or `18742` by default |
| `BIND_HOST` | Listen address, or `0.0.0.0` for the hosted entry point |

The server applies checked-in SQLite migrations at startup. For Embarko, the server can derive the site origin from `APP_NAME` when `APP_ORIGIN` is omitted. Keep owner and Google credentials in the host’s secret configuration.

## Google Sync

- **My Drive**. Set `GOOGLE_PERSONAL_EMAIL` to the account authorized for this deployment. In Google Cloud, enable the Drive, Sheets, and Docs APIs. Create a Web OAuth client with the redirect URI `<APP_ORIGIN>/google/callback`, then upload its JSON in the authenticated **Google Sync** screen.
- **Workspace shared drive**. Give a dedicated service account access to the private shared drive. Set `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_DRIVE_FOLDER_ID`, and `GOOGLE_DOC_TEMPLATE_ID` on the server. The Google Docs template should contain `{{INVOICE_NUMBER}}`, `{{CUSTOMER_NAME}}`, `{{ITEMS}}`, and `{{TOTAL}}`. Set `GOOGLE_SPREADSHEET_ID` if you want to use an existing dedicated spreadsheet.

## Source layout

| Path | Purpose |
| --- | --- |
| `client/` | React screens and print styles |
| `server/` | Express routes, authentication, billing, reports, and synchronization |
| `hosted/prisma/` | SQLite schema and migrations |
| `imei-scanner/` | Camera and image upload flows, barcode reading, and OCR |
| `scripts/` | Build and start commands |
| `tests/` | Billing Pro tests |

## License

The project code is available under the [MIT License](LICENSE). Third-party packages and scanner assets retain their upstream licenses. See [third-party notices](THIRD_PARTY_NOTICES.md).
