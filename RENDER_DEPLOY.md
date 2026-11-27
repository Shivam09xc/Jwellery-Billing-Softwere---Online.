# Deploying B.S Jewellers Backend API to Render

This guide walks you step-by-step through deploying `license-server/` (Node.js + Express + MongoDB Atlas + Cloudflare R2) to **Render**.

---

## Before You Start (Important Code Prep)

As noted in [PROJECT_AUDIT.md](./PROJECT_AUDIT.md) and **Phase A** of [IMPLEMENTATION_ROADMAP.md](./IMPLEMENTATION_ROADMAP.md), before deploying from GitHub make sure the following two Render-compatibility updates are in your `main` branch:
1. **`PORT` binding:** Render injects `process.env.PORT`. `license-server/server.mjs` should bind `process.env.PORT || process.env.LICENSE_PORT || 4100`.
2. **Private key via env var:** `license-server/keys/` is excluded by `.gitignore`, so `license-server/store.mjs` must read `process.env.LICENSE_PRIVATE_KEY_PEM` when running on Render.
3. **Trust proxy / CORS:** Enable `app.set('trust proxy', 1)` (so `X-Forwarded-Proto: https` works with `REQUIRE_HTTPS=true`) and restrict CORS to your Cloudflare Pages URL (`ALLOWED_ADMIN_ORIGINS`).

---

## Step 1: Prepare MongoDB Atlas for Render

1. Log in to **MongoDB Atlas** → **Security** → **Database Access**.
   - Create (or rotate) a dedicated production database user password.
2. Go to **Security** → **Network Access** → **Add IP Address**.
   - Add Render's static outbound IPs (if on a paid Render plan) **or** allow `0.0.0.0/0` (with strong username/password + TLS).
3. Copy your **Connection String** (e.g. `mongodb+srv://<user>:<password>@cluster0.5ckn2v7.mongodb.net/?appName=Cluster0`).

---

## Step 2: Prepare Your Ed25519 Private Key

1. On your PC, open `license-server/keys/ed25519-private.pem` in a text editor.
2. Copy the **entire** PEM contents (including `-----BEGIN PRIVATE KEY-----` and `-----END PRIVATE KEY-----`).
3. Verify that [shared/licensePublicKey.ts](./shared/licensePublicKey.ts) contains the matching public key (it is already committed to GitHub).

---

## Step 3: Create the Web Service on Render

1. Sign in to [Render](https://dashboard.render.com/) and click **New +** → **Web Service**.
2. Connect your GitHub repository: `Shivam09xc/Jwellery-Billing-Softwere---Online.`.
3. Configure the service settings:
   - **Name:** `bs-jewellers-license-api` (or any preferred name)
   - **Region:** Choose nearest to your customers (e.g., `Singapore` for India)
   - **Branch:** `main`
   - **Root Directory:** *(leave blank / repo root)*
   - **Runtime:** `Node`
   - **Build Command:**
     ```bash
     npm install --omit=dev --ignore-scripts
     ```
   - **Start Command:**
     ```bash
     node license-server/server.mjs
     ```
   - **Health Check Path:** `/health`

---

## Step 4: Add Environment Variables on Render

In the Render service → **Environment** tab, add the following variables (do **not** put secrets in Git):

| Key | Value |
|-----|-------|
| `NODE_ENV` | `production` |
| `REQUIRE_HTTPS` | `true` |
| `MONGODB_URI` | Your MongoDB Atlas connection string |
| `MONGODB_DB_NAME` | `bs_jewellers_licensing` |
| `ADMIN_SEED_PASSWORD` | Strong unique password for the initial `admin` user |
| `LICENSE_PRIVATE_KEY_PEM` | Full contents of `license-server/keys/ed25519-private.pem` |
| `ALLOWED_ADMIN_ORIGINS` | Your Cloudflare Pages URL (e.g. `https://bs-license-manager.pages.dev`) |
| `R2_ACCOUNT_ID` | Your Cloudflare Account ID |
| `R2_ACCESS_KEY_ID` | Your rotated R2 Access Key ID |
| `R2_SECRET_ACCESS_KEY` | Your rotated R2 Secret Access Key |
| `R2_BUCKET_NAME` | Your R2 bucket name |
| `R2_ENDPOINT` | `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `R2_REGION` | `auto` |
| `CLOUD_BACKUP_MAX_FILE_BYTES` | `52428800` |
| `CLOUD_BACKUP_QUOTA_BYTES` | `524288000` |
| `CLOUD_BACKUP_URL_TTL_SECONDS` | `300` |

Click **Save Changes** / **Deploy Web Service**.

---

## Step 5: Verify the Live Render Deployment

1. Wait for the Render build and startup logs to show:
   ```text
   B.S Jewellers Central Server listening on ... (store=mongodb)
   ```
2. Open your Render URL in a browser:
   ```text
   https://<your-render-service>.onrender.com/health
   ```
3. Confirm the JSON response shows:
   ```json
   {
     "ok": true,
     "r2_configured": true,
     "license_store": "mongodb"
   }
   ```
4. Test admin login from your **B.S License Manager** (Cloudflare Pages) using `https://<your-render-service>.onrender.com` as the Server URL.

---

## Step 6: Post-Deploy Checklist

- **Rotate Development Secrets:** Since dev MongoDB/R2 credentials were used locally, ensure production uses rotated keys in Render.
- **Persistent Backup Metadata:** Remember that Render's local disk resets on redeploys; complete **Phase B** of [IMPLEMENTATION_ROADMAP.md](./IMPLEMENTATION_ROADMAP.md) to store `cloud_backups` metadata in MongoDB Atlas.
- **Update Desktop App Default URL:** Build your Windows installer with your live `https://<your-render-service>.onrender.com` URL before distributing to customers.
