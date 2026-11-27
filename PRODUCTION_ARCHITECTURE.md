# B.S Jewellers — Production Architecture

## Target Topology

```text
+-----------------------------------+        HTTPS (TLS)        +-----------------------------------+
|  B.S Jewellers Desktop App        | ------------------------> |  License & Backup API             |
|  (Windows NSIS / Linux .deb)      |   /api/licenses/*         |  Node.js + Express on Render      |
|  - Electron + React + TypeScript  |   /backup/*               |  - Ed25519 Private Key (Env Var)  |
|  - Local SQLite (better-sqlite3)  |   /whatsapp/*             |  - RBAC + Rate Limiting           |
|  - Public Key Only (Ed25519)      |   x-client-app header     |  - Strict CORS Allowlist          |
+-----------------------------------+                           +-----------------+-----------------+
                                                                                  |
+-----------------------------------+        HTTPS (TLS)                          |
|  B.S License Manager (Admin UI)   | --------------------------------------------+
|  Hosted on Cloudflare Pages       |   /api/admin/* (Bearer Admin Token)         |
|  - React + Vite (dist-license-mgr)|                                             |
+-----------------------------------+                                             |
                                                                 +----------------+----------------+
                                                                 |                                 |
                                                                 v                                 v
                                                   +---------------------------+     +---------------------------+
                                                   |  MongoDB Atlas            |     |  Cloudflare R2 (Private)  |
                                                   |  - licenses               |     |  - AES-256-GCM .enc blobs |
                                                   |  - customers              |     |  - Account-scoped prefix  |
                                                   |  - activations            |     |  - Presigned URLs (300s)  |
                                                   |  - admin_users            |     +---------------------------+
                                                   |  - license_audit_logs     |
                                                   |  - cloud_backups (target) |
                                                   +---------------------------+
```

---

## Component Responsibilities

### 1. Customer Desktop Application (`electron/` + `src/`)
- **Offline-First Billing:** All customer bills, stock/purchases, quotations, khata, and reports remain stored locally in SQLite (`app.getPath('userData')/data/jewellery-billing.db`).
- **Production Endpoint Configuration:** Configured at build time via `VITE_LICENSE_SERVER_URL` / `DEFAULT_LICENSE_SERVER_URL` (`https://<render-service>.onrender.com`), with `assertSecureServerUrl` blocking non-HTTPS remote URLs.
- **Zero Secrets:** Contains only `LICENSE_PUBLIC_KEY_PEM` in [shared/licensePublicKey.ts](shared/licensePublicKey.ts); never ships private keys, R2 credentials, MongoDB URIs, or admin credentials.
- **Device Binding & Offline Grace:** Binds to an encrypted random installation ID (`device-identity.dat`) + hardware fingerprint, with a 3-day default offline grace period and automatic online revalidation.

### 2. License & Backup API on Render (`license-server/`)
- **Runtime:** Node.js 20+ Web Service on Render, binding `process.env.PORT || process.env.LICENSE_PORT || 4100`.
- **HTTPS:** Terminated at Render's TLS edge (`X-Forwarded-Proto: https`), with `REQUIRE_HTTPS=true`.
- **Signing Key Management:** Reads `LICENSE_PRIVATE_KEY_PEM` from Render secret environment variables (with local file fallback for dev).
- **CORS:** Restricted via `ALLOWED_ADMIN_ORIGINS` (e.g. `https://<admin-site>.pages.dev`) so only the authorized Cloudflare Pages Admin UI can make browser requests to `/api/admin/*`.
- **Desktop Isolation:** Requests carrying `x-client-app: bs-jewellers-desktop` are rejected (`403`) on all `/api/admin/*` routes.

### 3. Central Database on MongoDB Atlas
- **Collections:** `licenses`, `customers`, `activations`, `admin_users`, `license_audit_logs`, `schema_migrations`, plus `cloud_backups` (planned migration from `cloud-backups.json` so backup metadata survives Render redeploys).
- **Indexes:** Unique indexes on `license_id`, `license_key`, `(license_id, machine_hash)`, `customer_id`, `admin_id`, `username`, and `log_id`.
- **Network & Credentials:** Dedicated production database user with rotated password; Render egress IPs (or Atlas VPC/peering) configured in Atlas Network Access.

### 4. Admin License Manager on Cloudflare Pages (`license-manager/`)
- **Deployment:** Static Vite build (`npm run license:manager:build` -> `dist-license-manager/`).
- **Configuration:** Defaults server URL from `import.meta.env.VITE_LICENSE_SERVER_URL` pointing to the Render HTTPS API.
- **Security:** Protected by admin login (`POST /api/admin/login`), PBKDF2-SHA256 password verification, signed 12-hour `ADMIN_SESSION` Bearer tokens, and Cloudflare Access (optional extra zero-trust layer).

### 5. Encrypted Backups on Cloudflare R2
- **Client-Side Encryption:** SQLite backups are encrypted with AES-256-GCM inside Electron before upload.
- **Private Bucket & Presigned URLs:** Backend verifies the customer's active Ed25519 license token and `x-machine-hash`, isolates keys under per-license prefixes, and issues short-lived (`300s`) presigned `PUT`/`GET` URLs.
