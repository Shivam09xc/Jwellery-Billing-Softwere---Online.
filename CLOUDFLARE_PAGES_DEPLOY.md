# Deploying B.S License Manager to Cloudflare Pages

This guide explains how to deploy `license-manager/` (the Black & Gold Admin UI) to **Cloudflare Pages** and why the `npx wrangler deploy` / `@cloudflare/vite-plugin` error happened.

---

## Why Your Previous Deploy Failed

In your build log:
1. `npm run license:manager:build` **succeeded** (`dist-license-manager/` was built in `2.24s`).
2. Then Cloudflare ran **`Executing user deploy command: npx wrangler deploy`** — because the project was created as a **Cloudflare Worker** instead of **Cloudflare Pages**.
3. `wrangler deploy` tried to auto-patch `vite.config.ts` (the Electron desktop app config) with `@cloudflare/vite-plugin` and run `npm run build`, which failed.

**Fix:** Deploy `dist-license-manager` as **Cloudflare Pages** (not a Worker running `npx wrangler deploy` against `vite.config.ts`).

---

## Step 1: Delete the Failed Worker Project (Optional)

If you created a Worker project named `jwellery-billing-softwere---online`, you can delete it in **Cloudflare Dashboard** → **Workers & Pages** → select project → **Settings** → **Delete**.

---

## Step 2: Create a Cloudflare Pages Project (Correct Method)

1. Open [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages**.
2. Click **Create**.
3. At the bottom of the Create screen, click **Looking to deploy Pages? Get started** (or select the **Pages** tab → **Import an existing Git repository**).
   > **Important:** Make sure you are creating a **Pages** project, NOT a **Workers** project with a `wrangler deploy` command.
4. Connect your GitHub account and select repository:
   `Shivam09xc/Jwellery-Billing-Softwere---Online.`

---

## Step 3: Configure Build Settings

Use these exact settings:

| Setting | Value |
|---------|-------|
| **Project name** | `bs-license-manager` |
| **Production branch** | `main` |
| **Framework preset** | `None` (or `Vite`, then override the commands below) |
| **Build command** | `npm run license:manager:build` |
| **Build output directory** | `dist-license-manager` |
| **Root directory** | *(leave blank)* |

*(Optional faster build: If you want to skip `electron-rebuild` during Cloudflare builds, you can set **Build command** to `npm ci --ignore-scripts && npm run license:manager:build` or keep `npm run license:manager:build`.)*

---

## Step 4: Add Environment Variables (Optional / Recommended)

In the **Environment variables** section of the Pages setup:

| Variable | Value |
|----------|-------|
| `NODE_VERSION` | `20` (or `22`) |
| `VITE_LICENSE_SERVER_URL` | `https://<your-render-service>.onrender.com` |

Click **Save and Deploy**.

---

## Step 5: Get Your Live URL & Connect to Render

1. After deployment succeeds (takes ~15–30 seconds), Cloudflare Pages gives you a URL like:
   ```text
   https://bs-license-manager.pages.dev
   ```
2. Copy this exact `https://...pages.dev` URL.
3. Go to your **Render** service → **Environment** → set `ALLOWED_ADMIN_ORIGINS` to `https://bs-license-manager.pages.dev` and save.
4. Open `https://bs-license-manager.pages.dev` in your browser, enter your Render Server URL (`https://<your-render-service>.onrender.com`), username `admin`, and your `ADMIN_SEED_PASSWORD` to sign in.

---

## Alternative (If Cloudflare Forces a Deploy Command)

If Cloudflare's UI forces a **Deploy command** field (Workers + Pages unified flow):
- **Build command:** `npm run license:manager:build`
- **Deploy command:**
  ```bash
  npx wrangler pages deploy dist-license-manager --project-name=bs-license-manager
  ```
- Do **not** use `npx wrangler deploy` (which triggers the Worker auto-config on `vite.config.ts`).
