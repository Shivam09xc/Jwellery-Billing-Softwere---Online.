# B.S Jewellers — Codebase & Production Readiness Audit

**Audit Date:** 2026-11-27  
**Target:** Commercial multi-customer distribution (Windows Desktop + Cloudflare Pages Admin + Render API + MongoDB Atlas + Cloudflare R2)

---

## 1. Technology Stack Inventory

| Layer | Technology | Entry / Location |
|-------|------------|------------------|
| **Desktop Framework** | Electron `34.2.0` + `electron-builder` `25.1.8` | [electron/main/index.ts](electron/main/index.ts), [electron-builder.yml](electron-builder.yml) |
| **Customer Frontend** | React `18.3.1`, TypeScript `5.7.3`, Tailwind CSS v4, Vite `6.1.0` | [src/App.tsx](src/App.tsx), [vite.config.ts](vite.config.ts) |
| **Admin License UI** | React `18.3.1`, TypeScript, Tailwind CSS v4, `xlsx`, Vite | [license-manager/src/App.tsx](license-manager/src/App.tsx), [vite.config.license-manager.ts](vite.config.license-manager.ts) |
| **Local Database** | SQLite (`better-sqlite3` `11.8.1`) in Electron main process | [electron/main/db.ts](electron/main/db.ts), [electron/main/migrations.ts](electron/main/migrations.ts) |
| **Central API Server** | Node.js + Express `5.3.0` | [license-server/server.mjs](license-server/server.mjs) |
| **Central Database** | MongoDB Atlas (`mongodb` `7.9.1`) with local JSON fallback (`JsonLicenseRepo`) | [license-server/db.mjs](license-server/db.mjs) |
| **Cloud Backup Storage** | Cloudflare R2 (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`) | [license-server/r2.mjs](license-server/r2.mjs), [license-server/cloudBackup.mjs](license-server/cloudBackup.mjs) |
| **Testing** | Vitest `5.1.2` (21 test files, 64 tests passing) | [vitest.config.ts](vitest.config.ts), [shared/__tests__/](shared/__tests__/) |

---

## 2. Startup, Build & Packaging Scripts

From [package.json](package.json):
- **Desktop Dev:** `npm run dev` (`vite` + `vite-plugin-electron/simple` compiling main & preload)
- **Typecheck:** `npm run typecheck` (`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- **Tests:** `npm test` (`vitest run`)
- **Desktop Production Build:** `npm run build` (`tsc` + `vite build` -> `dist/` and `dist-electron/`)
- **Windows Installer:** `npm run dist:win` (`npm run build && electron-builder --win nsis`)
- **Linux Packages:** `npm run dist:linux` (`npm run build && electron-builder --linux AppImage deb`)
- **Central API Server:** `npm run license:server` (`node license-server/server.mjs`)
- **Admin UI Dev / Build:** `npm run license:manager` / `npm run license:manager:build` (`dist-license-manager/`)

### Windows Installer Readiness ([electron-builder.yml](electron-builder.yml))
- **Status:** Ready for NSIS `.exe` (`x64`) packaging.
- **Configured:** `appId: com.jewellery.billing`, `productName: Jewellery Billing`, `asarUnpack: node_modules/better-sqlite3/**/*`, `icon: build/icon.png`, non-oneClick installer with custom install directory, Desktop & Start Menu shortcuts.
- **Missing for Commercial Distribution:** Code signing (`CSC_LINK` / `CSC_KEY_PASSWORD`) and auto-updater configuration if OTA updates are desired.

---

## 3. Existing Application Modules

### Customer Desktop App (`src/pages/` & `electron/main/`)
- **Dashboard & Bill History:** [src/pages/DashboardPage.tsx](src/pages/DashboardPage.tsx) — Daily/overall sales summaries, charts, metal rate history, bill search, Exchange column, A4/Thermal reprint & PDF viewer.
- **Billing & Exchange:** [src/pages/NewBillPage.tsx](src/pages/NewBillPage.tsx), [shared/calc.ts](shared/calc.ts), [shared/exchange.ts](shared/exchange.ts) — Integer milligrams/paise arithmetic, GST (CGST/SGST/IGST), old jewellery exchange calculation, advance credits, immutable bill saving.
- **Old Jewellery Vouchers:** [src/pages/OldJewelleryPage.tsx](src/pages/OldJewelleryPage.tsx), [electron/main/oldJewellery.ts](electron/main/oldJewellery.ts).
- **Quotations:** [src/pages/QuotationsPage.tsx](src/pages/QuotationsPage.tsx), [shared/quotation.ts](shared/quotation.ts) — Isolated from sales totals until converted to a bill.
- **Customers & Khata:** [src/pages/CustomersPage.tsx](src/pages/CustomersPage.tsx), [shared/khata.ts](shared/khata.ts) — Credit/debit ledger, WhatsApp opt-in.
- **Purchases / Inventory:** [src/pages/PurchasesPage.tsx](src/pages/PurchasesPage.tsx), [electron/main/purchases.ts](electron/main/purchases.ts), [shared/purchase.ts](shared/purchase.ts).
- **Rates & Reports:** [src/pages/RatesPage.tsx](src/pages/RatesPage.tsx), [src/pages/ReportsPage.tsx](src/pages/ReportsPage.tsx), [electron/main/reports.ts](electron/main/reports.ts), [electron/main/excelExports.ts](electron/main/excelExports.ts).
- **Printing & PDF Viewer:** [electron/main/invoiceTemplate.ts](electron/main/invoiceTemplate.ts), [electron/main/print.ts](electron/main/print.ts), [src/pages/PdfViewerPage.tsx](src/pages/PdfViewerPage.tsx).
- **Settings, Cloud Backup & WhatsApp:** [src/pages/SettingsPage.tsx](src/pages/SettingsPage.tsx), [electron/main/backup.ts](electron/main/backup.ts), [electron/main/cloudBackupClient.ts](electron/main/cloudBackupClient.ts), [electron/main/cloudBackupEngine.ts](electron/main/cloudBackupEngine.ts), [electron/main/whatsapp.ts](electron/main/whatsapp.ts).

---

## 4. Local File Paths, Hardcoded URLs & `localhost` Dependencies

### Desktop App Local Paths (Safe — Cross-Platform `app.getPath('userData')`)
- [electron/main/paths.ts](electron/main/paths.ts): Uses `app.getPath('userData')` for `data/jewellery-billing.db`, `backups/`, and `logs/`.
- [electron/main/licensing.ts](electron/main/licensing.ts): Stores `license.token`, `license-meta.json`, `license-clock.json`, and `device-identity.dat` (encrypted via `safeStorage` when available) in `app.getPath('userData')`.

### Hardcoded `http://localhost:4100` References (Must Be Externalized for Production)
| File | Line(s) | Current Value / Usage |
|------|---------|-----------------------|
| [src/pages/LicenseLockScreen.tsx](src/pages/LicenseLockScreen.tsx) | 25 | `useState('http://localhost:4100')` |
| [src/pages/SettingsPage.tsx](src/pages/SettingsPage.tsx) | 51, 88, 572 | Default WhatsApp & Cloud Backup server URL |
| [electron/main/licensing.ts](electron/main/licensing.ts) | 155, 243, 318 | Default fallback server URL |
| [electron/main/cloudBackupClient.ts](electron/main/cloudBackupClient.ts) | 25 | Default `server_url: 'http://localhost:4100'` |
| [electron/main/migrations.ts](electron/main/migrations.ts) | 181, 248 | SQLite `shop` column defaults `'http://localhost:4100'` |
| [electron/main/whatsapp.ts](electron/main/whatsapp.ts) | 53, 228 | Fallback server URL |
| [license-manager/src/App.tsx](license-manager/src/App.tsx) | 40 | `sessionStorage` fallback `'http://localhost:4100'` |

### Backend Ephemeral Disk Dependencies (Incompatible with Render Free/Standard Ephemeral Disk)
- [license-server/store.mjs](license-server/store.mjs): `loadPrivateKey()` reads `license-server/keys/ed25519-private.pem` from local disk (ignored by `.gitignore`). Render requires reading the private key from an environment variable (`LICENSE_PRIVATE_KEY_PEM`).
- [license-server/cloudBackup.mjs](license-server/cloudBackup.mjs): Stores cloud backup metadata in `license-server/data/cloud-backups.json` on local disk; on Render redeploys, this file is wiped.
- [license-server/whatsapp.mjs](license-server/whatsapp.mjs): Stores webhook delivery statuses in `license-server/data/whatsapp-statuses.json` on local disk.

---

## 5. License Generation & Verification Implementation

- **Key Generation & Lifecycle:** [license-server/licenseService.mjs](license-server/licenseService.mjs) generates `JWL-<DAYS>D-XXXX-XXXX-XXXX-XXXX` keys via `crypto.randomBytes(12)`, enforces MongoDB unique indexes (`license_id`, `license_key`, `(license_id, machine_hash)`), and logs all admin/client events to `license_audit_logs`.
- **Signed Entitlements:** Ed25519 signatures signed on `license-server` and verified offline in [shared/licenseToken.ts](shared/licenseToken.ts) using [shared/licensePublicKey.ts](shared/licensePublicKey.ts).
- **Device Binding & Offline Grace:** [electron/main/licensing.ts](electron/main/licensing.ts) binds a persisted random installation ID (`device-identity.dat`) + hardware context, enforces a 3-day default offline grace period (`OFFLINE_GRACE_DAYS`), detects clock rollback, and revalidates online on startup, reconnect (`online` event), and every 15 minutes.
- **Browser-Safe Split:** [shared/licenseCommon.ts](shared/licenseCommon.ts) isolates browser-safe helpers from `node:crypto`.

---

## 6. Security Vulnerabilities & Missing Production Configurations

| Severity | Finding | Location |
|----------|---------|----------|
| **High** | `Access-Control-Allow-Origin: *` allows any website to call admin APIs if an admin token is present. | [license-server/server.mjs](license-server/server.mjs#L98) |
| **High** | `loadPrivateKey()` only reads from disk (`license-server/keys/`), which is `.gitignore`d and unavailable on Render without env var support. | [license-server/store.mjs](license-server/store.mjs#L7-L10) |
| **High** | `cloud-backups.json` and `whatsapp-statuses.json` live on ephemeral local disk instead of MongoDB Atlas, risking metadata loss on Render restarts. | [license-server/cloudBackup.mjs](license-server/cloudBackup.mjs), [license-server/whatsapp.mjs](license-server/whatsapp.mjs) |
| **Medium** | `server.mjs` listens on `process.env.LICENSE_PORT \|\| 4100` instead of prioritizing Render's `process.env.PORT`. | [license-server/server.mjs](license-server/server.mjs#L68) |
| **Medium** | Multiple `http://localhost:4100` defaults in Electron/React/SQLite will block remote connections in production builds (`assertSecureServerUrl` rejects non-localhost `http://`). | Multiple files (Section 4) |
| **Medium** | MongoDB Atlas & R2 credentials were shared during development; rotate credentials before commercial launch and store solely in Render environment variables. | [license-server/.env](license-server/.env) |
| **Low** | `dist-license-manager/` is not listed in `.gitignore`. | [.gitignore](.gitignore) |
