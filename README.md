# B.S Jewellers — Billing Software & Online License System

An offline-first desktop billing, shop management, encrypted cloud backup, and online license management suite for jewellery businesses on **Windows** and **Linux**.

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Desktop Shell | Electron 34 + `electron-builder` |
| Customer Frontend | React 18, TypeScript, Tailwind CSS v4, Vite |
| Admin UI (`license-manager`) | React 18, TypeScript, Tailwind CSS v4, Vite, `xlsx` |
| Central Backend (`license-server`) | Node.js, Express 5, MongoDB (with local JSON fallback) |
| Cloud Backups | Cloudflare R2 via `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (AES-256-GCM encrypted) |
| Local Database | SQLite (`better-sqlite3`, accessed only in Electron main process) |
| Fonts | Bundled `@fontsource/noto-sans` & `@fontsource/noto-sans-devanagari` (`₹` + Hindi support) |
| Testing | Vitest |

---

## Architecture & Core Principles

- **Exact Integer Arithmetic:** Weights are stored as integer **milligrams** and monetary values as integer **paise** (never floating-point).
- **Immutable Accounting:** Saved bills are never edited or deleted; adjustments use cancel/return entries.
- **Quotations vs. Sales:** Quotations are excluded from dashboard totals, sales reports, GST, and khata until converted to a bill (with rate snapshot validation).
- **Main-Process DB & IPC:** All SQLite access lives in `electron/` and is exposed to the renderer via `contextBridge` IPC.
- **Separated Licensing Architecture:**
  - `license-server/`: Central Express backend (source of truth for licenses, activations, audit logs, and R2 presigned backups).
  - `license-manager/`: Separate Black & Gold Admin UI for generating and managing licenses.
  - `src/` & `electron/`: Customer-facing B.S Jewellers desktop app (contains **only** the public Ed25519 verification key—no private signing keys, admin credentials, or R2 secrets).

---

## Project Structure

```text
New-Billing-Softwere/
├── electron/               # Electron main process, IPC handlers, SQLite DB, licensing & backup clients
├── src/                    # Customer B.S Jewellers React UI & pages
├── shared/                 # Browser-safe & Node shared types, license token verification, unit tests
├── license-server/         # Central Express server, MongoDB/JSON repository, R2 & WhatsApp integrations
├── license-manager/        # Separate B.S License Manager Admin UI
├── build/                  # App icons & packaging assets
├── PROJECT_CONTEXT.md      # Architecture rules & engineering constraints
├── RELEASE_CHECKLIST.md    # Cross-platform release verification checklist
└── package.json
```

---

## PC Setup Guide (Step-by-Step)

### Prerequisites
- **Node.js 20+** and **npm**
- **Windows:** Visual Studio Build Tools (C++ desktop workload) if `better-sqlite3` needs native compilation
- **Linux:** `build-essential` and `python3`
- **Optional:** MongoDB connection string (if omitted, `license-server` automatically uses a local JSON store at `license-server/data/license-db-v2.json`)
- **Optional:** Cloudflare R2 bucket & API credentials for encrypted cloud backups

### 1. Install Dependencies

```bash
npm install
```

*(Note: `postinstall` automatically runs `electron-rebuild -f -w better-sqlite3` for your OS.)*

### 2. Configure Backend Environment (`license-server/.env`)

Create `license-server/.env` locally (do **not** commit this file to version control):

```env
LICENSE_PORT=4100
ADMIN_SEED_PASSWORD=your-strong-admin-password

# Optional MongoDB (omit to use local JSON store in license-server/data/)
# MONGODB_URI=mongodb+srv://...
# MONGODB_DB_NAME=bs_jewellers_licensing

# Optional HTTPS / TLS for production
# REQUIRE_HTTPS=true
# SSL_KEY_PATH=/path/to/privkey.pem
# SSL_CERT_PATH=/path/to/fullchain.pem

# Optional Cloudflare R2 Encrypted Backups
# R2_ACCOUNT_ID=your_account_id
# R2_ACCESS_KEY_ID=your_access_key_id
# R2_SECRET_ACCESS_KEY=your_secret_access_key
# R2_BUCKET_NAME=bs-jewellers-backups
# R2_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com
# R2_REGION=auto
```

*(For local development when `NODE_ENV` is not `production`, if `ADMIN_SEED_PASSWORD` is omitted, a default `admin` / `admin123` account is seeded on first start.)*

### 3. Start the Applications on Your PC

Open **3 terminals** in the project root:

1. **Start the Central License & Backup Server** (`http://localhost:4100`):
   ```bash
   npm run license:server
   ```

2. **Start the B.S License Manager Admin UI** (`http://localhost:5174`):
   ```bash
   npm run license:manager
   ```

3. **Start the B.S Jewellers Desktop App**:
   ```bash
   npm run dev
   ```

---

## How to Use the Software

### Step 1: Generate a License (Admin)
1. Open the **B.S License Manager** in your browser at `http://localhost:5174`.
2. Sign in with Server URL `http://localhost:4100`, username `admin`, and your configured password.
3. Go to **Generate License**, fill in Customer Name, Mobile, Email, Plan (`1 Day`, `7 Days`, `1 Month`, `6 Months`, `1 Year`), Device Limit, Start Date, Activation Policy, and Admin Notes.
4. Click **Generate License** and copy the generated key (e.g. `JWL-30D-XXXX-XXXX-XXXX-XXXX`).

### Step 2: Activate B.S Jewellers (Customer Desktop App)
1. Launch **B.S Jewellers** (`npm run dev` or the installed desktop app).
2. On the **License Checker** screen, confirm the server URL (`http://localhost:4100` for local testing, or `https://...` for production).
3. Paste the license key and click **Activate License**.
4. The app binds activation to a securely stored random installation identifier + device context and caches the server-signed Ed25519 entitlement locally.

### Step 3: Manage Licenses & Devices (Admin)
In **B.S License Manager** → **Licenses** → **View**:
- **Renew Plan** or **Extend Expiry Date** (by days or explicit date)
- **Suspend**, **Revoke**, or **Reactivate** licenses
- **Change Device Limit** (`1`–`100`)
- **Deactivate** individual devices or **Reset Device Activation**
- Inspect **Customer Activation History** and **License Activity Logs**
- Export license records to Excel (`.xlsx`)

### Step 4: Offline Support & Cloud Backups
- **Offline Grace Period:** After activation, the desktop app works offline for up to **3 days** (configurable via `OFFLINE_GRACE_DAYS`), verifies Ed25519 signatures locally, detects clock tampering, and automatically revalidates when internet connectivity returns.
- **Cloud Backup (Settings):** If R2 is configured on `license-server`, enable **Online Backup** in Settings to upload AES-256-GCM encrypted SQLite backups to Cloudflare R2 and restore using your recovery key.

---

## Verification, Building & Packaging

### Typecheck & Run Tests
```bash
npm run typecheck
npm test
```

### Production Builds
- **Desktop App (Renderer + Electron Main + Preload):**
  ```bash
  npm run build
  ```
- **License Manager Admin UI:**
  ```bash
  npm run license:manager:build
  ```
- **Windows NSIS Installer:**
  ```bash
  npm run dist:win
  ```
- **Linux AppImage & `.deb`:**
  ```bash
  npm run dist:linux
  ```

---

## Additional Docs

- [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md) — Core rules and invariants
- [RELEASE_CHECKLIST.md](./RELEASE_CHECKLIST.md) — Windows & Linux release checklist
