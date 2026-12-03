# Welcome to your Lovable project

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Open your project in the [Lovable editor](https://lovable.dev) and keep building.

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: connect the project to GitHub and every change made in Lovable is committed straight to your repository.
- **Full ownership**: this code is yours. Push to your repository and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

Development and preview servers listen on port `3001`.

## Deploy to a Node.js VPS

The default `npm run build` target is Cloudflare. For the VPS deployment, use the
Node.js server target instead:

```sh
npm ci
npm run build:node
npm start
```

The production server listens on `0.0.0.0:3001` by default. Set `NITRO_HOST` or
`NITRO_PORT` in the process environment only if you intentionally need to
override those defaults.

Provide environment variables through the server's process manager or a
server-only `.env` file. Do not commit `.env`:

- `TRACKING_DATABASE_URL` is required for public tracking and must use a
  dedicated read-only account with access to the internal packages database
  (currently `JASTIPNEW`).
- Resi lookup checks the verified tracking database first, then the Google
  Sheet tab configured by `GOOGLE_SHEETS_ID` and `GOOGLE_SHEETS_GID`. A matching
  Sheet-only resi is shown as **Dalam Perjalanan**. The tab's first row must
  include a resi header such as `Nomor Resi`, `No Resi`, `AWB`, or `Barcode`;
  repeated header rows are supported. Database lookup checks both the internal
  tracking code and carrier-resi columns such as `no_resi`, `nomor_resi`,
  `resi_ekspedisi`, `tracking_number`, or `awb`.
- For a private Google Sheet, create a Google Cloud service account with the
  Google Sheets API enabled, share the sheet with its email as a Viewer, and set
  `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`.
  Store the private key only in the server's environment (newlines may be
  written as `\n`); never commit it. Without service-account credentials, the
  server reads the CSV export, which requires the sheet to allow viewing by
  anyone with its link.
- To use Apps Script instead, copy `scripts/google-apps-script.gs` into the
  spreadsheet's Apps Script project. In **Project Settings → Script Properties**,
  add `TRACKING_API_TOKEN` with a long random secret. Deploy as a web app that
  executes as you and is accessible to anyone, then set the deployment's `/exec`
  URL as `GOOGLE_APPS_SCRIPT_URL` and the same secret as
  `GOOGLE_APPS_SCRIPT_TOKEN` in the website server environment. Apps Script
  takes precedence over direct Sheet access when configured and returns only a
  matching/not-matching result. Never expose the token in browser code or Git.
  The provided script reads the configured AGJT and ANGGUN tabs, all tabs
  in its second configured spreadsheet, and the Pesawat tab in its third
  configured spreadsheet. Share every configured spreadsheet
  with the account running the Apps Script. It scans for headers in the first
  100 rows, reads only the resi/name columns below the header, and supports name
  columns such as `Nama`, `Nama Konsumen`, `Nama Pelanggan`, `Nama Penerima`,
  `Penerima Paket`, and `Nama Pemesan`.
  It caches each query response for 30 seconds to reduce slow scans and transient
  timeouts.
- In the tracking database, verified packages (`status_verifikasi` set to
  `SUDAH_DIVERIFIKASI` or `TIBA_DI_MANOKWARI`) show **Bisa Diambil**. A paid
  package shows **Sudah Diambil** when its payment/pickup status is `SUDAH_DIBAYAR`,
  `LUNAS`, `PAID`, or `SUDAH_DIAMBIL`.
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `SESSION_SECRET` are required for admin
  login. Use a unique password of at least 10 characters and a random
  `SESSION_SECRET` of at least 32 characters (for example, generate one with
  `openssl rand -base64 48`).
- `DATABASE_URL` is optional and is only for the separate website CMS database
  (`COMPANYPROFILE`). If omitted, CMS content is stored in `data/cms-data.json`;
  keep that directory writable, persistent, and backed up.

Never set `DATABASE_URL` to the internal package database. Ensure the VPS can
reach `TRACKING_DATABASE_URL` over a private network or SSH tunnel; do not expose
the database port publicly.

## Configure Owner data sources

For expedition-sheet imports, create each Owner source as `google_sheets_csv`
and use the GID for the specific tab. Do not select `google_drive` for an `.xlsx`
file: the downloaded file is parsed as CSV. Set the service type and warehouse
location explicitly on each source so the service name matches the tracking
database; do not map the Sheet's service column (including misspellings).

| Source/tab | Warehouse | Service | Column mappings |
| --- | --- | --- | --- |
| Manokwari/Pelni — `JASTIP ANGGUN` | Manokwari | `Jastip Pelni` | Date: `Tgl Masuk`; customer: `Penerima`; resi: `No Resi`; weight: `Berat Barang` |
| Surabaya — `ANGGUN` | Surabaya | `Jastip Pelni` | Date: `Tanggal Masuk`; customer: `Nama Konsumen`; resi: `No Resi`; weight: `Berat (gram)` |
| Surabaya — `AGJT` | Surabaya | `Jastip Hemat` | Date: `Tanggal Masuk`; customer: `Nama Konsumen`; resi: `No Resi`; weight: `Berat (gram)` |

The Owner search window should be **2 months** with **apply to public** enabled.
Sync uses the later of the source/global start date and the rolling window cutoff.
Rows before that date are counted as skipped. Dates without a year (`d-MMM`,
`d MMM`, or `d/M`) are resolved from the Sheet's ascending row order, including
year rollover; rows without a determinable date remain accepted. Sync summaries
warn when more than 5% of rows with a resi have no determinable date.
Unpicked packages are never hidden by the search window, while picked-up packages
outside it are filtered. The placeholder resis `PRIBADI`, `GOJEK`,
`RESI TIDAK JELAS`, `TIDAK JELAS`, and `-` are skipped. `Nama Jastip` is not a
customer-name column; the supported customer columns are `Penerima` and
`Nama Konsumen`. `No.` is not unique. Configure the weight unit per source as
Gram, Kg, or Otomatis in Owner settings. Otomatis treats values below 10 as kg
and other values as grams; sync converts values to kg with up to 3 decimals.
Set the Surabaya `ANGGUN` and `AGJT` sources to Gram because their weight column
is in grams. For mixed Manokwari values, set `JASTIP ANGGUN` to Otomatis.
Existing sources default to kg to preserve their current behavior. After
deployment, the Owner should sync each source once (or wait for the scheduler)
to convert existing cached rows. The current package model does not store the
vessel-name column. Pesawat is not configured until access is available.

Synced Sheet rows show **Sudah Diterima di Gudang** in the admin; public tracking
still shows **Dalam Perjalanan**. Public results from the
tracking database take precedence when the same resi is present there; names,
weight, and shipping cost remain hidden for packages that have not arrived.

Automatic source sync runs every 30 minutes by default. Set
`SYNC_INTERVAL_MINUTES=0` to disable it. The scheduler starts once per process;
for deployments with multiple PM2/server instances, set it to `0` on every
instance and use an external cron to call the Owner sync endpoint instead.

## Built with

- React for the website UI
- Express.js as the Node.js VPS server
- PostgreSQL (`pg`) for package tracking data
- TanStack Start
- TypeScript
- Tailwind CSS
