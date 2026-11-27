# B.S Jewellers — Commercial Distribution Implementation Roadmap

All phases below preserve existing billing, SQLite data, and customer functionality without rebuilding or deleting modules.

---

## Phase A — Production Config & Key Externalization (Code Prep)
1. **Render Port & Private Key Env Support:**
   - Update `license-server/server.mjs` to bind `process.env.PORT || process.env.LICENSE_PORT || 4100`.
   - Update `license-server/store.mjs` (`loadPrivateKey`) to read `process.env.LICENSE_PRIVATE_KEY_PEM` (supporting `\n`-escaped env strings) before falling back to `license-server/keys/ed25519-private.pem`.
2. **Strict CORS Allowlist:**
   - Update `license-server/server.mjs` to read `ALLOWED_ADMIN_ORIGINS` (comma-separated) for `Access-Control-Allow-Origin` in production instead of `*`.
3. **Externalize `localhost:4100` Defaults:**
   - Introduce a centralized `DEFAULT_SERVER_URL` config (`import.meta.env.VITE_LICENSE_SERVER_URL` / `process.env.BS_LICENSE_SERVER_URL` with dev-only `http://localhost:4100` fallback) across:
     - `electron/main/licensing.ts`, `electron/main/cloudBackupClient.ts`, `electron/main/whatsapp.ts`
     - `src/pages/LicenseLockScreen.tsx`, `src/pages/SettingsPage.tsx`
     - `license-manager/src/App.tsx`
   - Add a non-destructive SQLite migration (vNext) or runtime upgrade in `db.ts` only if approved, to update `shop.license_server_url` / `whatsapp_server_url` from `http://localhost:4100` to the production Render URL for existing installations.
4. **Repository Hygiene:**
   - Add `dist-license-manager/` to `.gitignore`.

## Phase B — Persistent Backup Metadata on MongoDB Atlas
1. **Migrate `cloud-backups.json` Index to MongoDB:**
   - Because Render uses an ephemeral filesystem, store backup metadata records (`backup_id`, `customer_key`, `object_key`, `size_bytes`, `sha256`, `created_at`) in a `cloud_backups` MongoDB collection (with JSON fallback for offline local dev).
   - Keep existing R2 object prefixing, AES-256-GCM header validation, and quota enforcement intact.

## Phase C — Cloud Deployment (Render + MongoDB Atlas + Cloudflare Pages + R2)
1. **Credential Rotation:**
   - Rotate MongoDB Atlas password and Cloudflare R2 API keys before going live.
2. **Deploy `license-server` to Render:**
   - Root/build command: `npm install --omit=dev`; Start command: `node license-server/server.mjs`.
   - Set Render env vars: `NODE_ENV=production`, `REQUIRE_HTTPS=true`, `MONGODB_URI`, `MONGODB_DB_NAME`, `LICENSE_PRIVATE_KEY_PEM`, `ADMIN_SEED_PASSWORD`, `ALLOWED_ADMIN_ORIGINS`, and `R2_*` variables.
   - Verify `https://<render-app>.onrender.com/health` returns `ok: true`, `license_store: "mongodb"`, `r2_configured: true`.
3. **Deploy `license-manager` to Cloudflare Pages:**
   - Build command: `npm run license:manager:build`; Output directory: `dist-license-manager`.
   - Set `VITE_LICENSE_SERVER_URL=https://<render-app>.onrender.com`.
   - Optionally enable Cloudflare Zero Trust Access in front of the Pages URL.

## Phase D — Windows Installer Packaging & Verification
1. **Build & Sign Windows Installer:**
   - Build with `VITE_LICENSE_SERVER_URL=https://<render-app>.onrender.com npm run dist:win`.
   - Configure `CSC_LINK` & `CSC_KEY_PASSWORD` for Authenticode signing to prevent Windows SmartScreen warnings.
2. **End-to-End Commercial Acceptance Test:**
   - Fresh Windows install -> License Checker activation against Render -> MongoDB Atlas record verification -> Offline 3-day grace test -> Encrypted R2 backup & cross-device restore -> Bill creation with Old Jewellery Exchange & A4/80mm printing -> Device deactivation/reset & renewal from Cloudflare Pages Admin UI.
