 <div align="center">

# ✨ B.S JEWELLERS

### PREMIUM JEWELLERY BILLING & MANAGEMENT SYSTEM

**Smart Billing. Secure Licensing. Seamless Management.**

<p>
  <img src="https://img.shields.io/badge/Version-0.1.0-D4AF37?style=for-the-badge&logo=github&logoColor=black" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20Linux-D4AF37?style=for-the-badge" />
  <img src="https://img.shields.io/badge/Electron-34-47848F?style=for-the-badge&logo=electron&logoColor=white" />
  <img src="https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=black" />
</p>

<p>
  <img src="https://readme-typing-svg.demolab.com?font=Orbitron&weight=600&size=22&pause=1000&color=D4AF37&center=true&vCenter=true&width=650&lines=Modern+Jewellery+Billing;Smart+Shop+Management;Secure+Online+License+System;Encrypted+Cloud+Backup" alt="Typing SVG" />
</p>

**Developed with ❤️ by B.S Tech**

</div>

---

## 💎 About The Project

**B.S Jewellers** is a modern, offline-first desktop application designed specifically for jewellery businesses.

It combines professional jewellery billing, shop management, secure local database storage, encrypted cloud backups, and centralized online license management into one powerful ecosystem.

Built with modern technologies, the application delivers a fast, reliable, and secure experience for jewellery retailers.

### ✨ What Makes It Special?

| Feature | Description |
|---|---|
| 💰 Smart Billing | Professional jewellery billing and invoicing |
| 🪙 Gold & Silver | Jewellery rate and item management |
| 📊 Business Management | Customer records and shop management |
| 🔐 Online Licensing | Centralized license generation and verification |
| ☁️ Cloud Backup | AES-256-GCM encrypted backups |
| 📴 Offline Support | Continue working without internet |
| 🖥️ Cross Platform | Windows and Linux support |

---

## 🚀 Features & Capabilities

### 💰 Smart Jewellery Billing
- Professional invoice generation.
- Accurate weight and monetary calculations.
- Integer-based weight storage in milligrams.
- Monetary calculations in integer paise.
- Customer billing management.
- Immutable saved bills with cancellation and return entries.

### 📊 Shop Management
- Customer management.
- Jewellery item management.
- Business reporting.
- Quotation and sales separation.
- Dashboard and accounting support.

### 🔐 Advanced Online License Management
- Generate customer-specific license keys.
- Secure Ed25519 digital signature verification.
- Device-bound license activation.
- License expiration management.
- Renew, suspend, revoke and reactivate licenses.
- Device activation history.
- License activity audit logs.
- Excel license record export.

### ☁️ Secure Cloud Backup
- Cloudflare R2 integration.
- AES-256-GCM encrypted SQLite backups.
- Recovery-key-based restoration.
- Secure presigned upload and download URLs.

### 📴 Offline-First Architecture
- Local SQLite database.
- Up to 3 days configurable offline grace period.
- Local cryptographic license verification.
- Automatic online revalidation.
- Clock tampering detection.

---

## 🏗️ System Architecture

The complete ecosystem consists of three independent components.

```mermaid
flowchart TD
    A["B.S Jewellers Desktop App"] --> B["Local SQLite Database"]
    A --> C["License Verification"]
    A --> D["Cloud Backup Client"]

    C --> E["Central License Server"]
    D --> E

    F["B.S License Manager"] --> E

    E --> G["MongoDB / JSON Storage"]
    E --> H["Cloudflare R2"]
```

### 1. B.S Jewellers Desktop App
The customer-facing desktop application responsible for billing, shop management, local database operations and license activation.

### 2. B.S License Manager
A separate administrative interface for generating, monitoring and managing customer licenses.

### 3. Central License Server
A Node.js and Express backend that handles license verification, activation, audit logs and encrypted cloud backup operations.

---

## 🛠️ Technology Stack

| Component | Technology |
|---|---|
| Desktop Framework | Electron 34 |
| Frontend | React 18 |
| Programming Language | TypeScript |
| Styling | Tailwind CSS v4 |
| Build Tool | Vite |
| Backend | Node.js + Express 5 |
| Database | SQLite + MongoDB |
| Cloud Storage | Cloudflare R2 |
| Encryption | AES-256-GCM |
| Digital Signatures | Ed25519 |
| Testing | Vitest |
| Packaging | electron-builder |

---

## 📂 Project Structure

```text
New-Billing-Softwere/
│
├── electron/
│   └── Main process, IPC, SQLite and licensing
│
├── src/
│   └── Customer desktop application
│
├── shared/
│   └── Shared types and license verification
│
├── license-server/
│   └── Central backend and cloud integrations
│
├── license-manager/
│   └── License administration dashboard
│
├── build/
│   └── Application icons and packaging assets
│
├── PROJECT_CONTEXT.md
├── RELEASE_CHECKLIST.md
└── package.json
```

---

## ⚙️ Installation & Setup

### Requirements

- Node.js 20 or higher
- npm
- Git
- Visual Studio Build Tools (Windows, if native compilation is required)
- Build essentials and Python 3 (Linux)

### Step 1 — Clone Repository

```bash
git clone YOUR_GITHUB_REPOSITORY_URL
cd New-Billing-Softwere
```

### Step 2 — Install Dependencies

```bash
npm install
```

### Step 3 — Configure License Server

Create a `.env` file inside `license-server/`.

```env
LICENSE_PORT=4100
ADMIN_SEED_PASSWORD=your-strong-admin-password

# MongoDB Configuration
MONGODB_URI=your_mongodb_connection_string
MONGODB_DB_NAME=bs_jewellers_licensing

# Cloudflare R2 Configuration
R2_ACCOUNT_ID=your_account_id
R2_ACCESS_KEY_ID=your_access_key
R2_SECRET_ACCESS_KEY=your_secret_access_key
R2_BUCKET_NAME=bs-jewellers-backups
R2_ENDPOINT=https://your_account_id.r2.cloudflarestorage.com
R2_REGION=auto
```

**Important:** Never upload `.env` files, passwords, private keys or cloud credentials to GitHub.

### Step 4 — Start Applications

Open three separate terminals.

**Terminal 1 — License Server**

```bash
npm run license:server
```

**Terminal 2 — License Manager**

```bash
npm run license:manager
```

**Terminal 3 — Desktop Application**

```bash
npm run dev
```

### Step 5 — Build Production Application

```bash
# Build desktop application
npm run build

# Build license manager
npm run license:manager:build

# Windows installer
npm run dist:win

# Linux packages
npm run dist:linux
```

---

## 🔑 License Management Workflow

```mermaid
flowchart TD
    A["Admin Login"] --> B["Generate License"]
    B --> C["Customer Receives License Key"]
    C --> D["Enter Key in Desktop App"]
    D --> E["Online License Verification"]
    E --> F["Device Activation"]
    F --> G["Signed License Entitlement"]
    G --> H["Software Activated"]
```

### License Management Features

- Customer-specific license generation.
- Configurable subscription plans.
- Device activation limits.
- License renewal and extension.
- License suspension and revocation.
- Device deactivation and reset.
- Activation history and audit logs.

---

## 🧪 Testing & Verification

Run the following commands before releasing a new version.

```bash
# TypeScript verification
npm run typecheck

# Run automated tests
npm test
```

---

## 📦 Download & Releases

Get the latest available version from the GitHub Releases section.

**Windows:** Download the `.exe` installer.

**Linux:** Download the AppImage or `.deb` package when available.

Check the release notes for version-specific changes and installation instructions.

---

## 🔒 Security Principles

Security is a core part of the B.S Jewellers architecture.

- Private signing keys remain on the trusted server.
- Customer application contains only the public Ed25519 verification key.
- Sensitive cloud backup data is encrypted using AES-256-GCM.
- SQLite access is restricted to the Electron main process.
- Renderer communication uses secure IPC through contextBridge.
- License activations are tracked centrally.
- Environment secrets are excluded from source control.

---

## 📚 Documentation

| Document | Description |
|---|---|
| PROJECT_CONTEXT.md | Architecture and development rules |
| RELEASE_CHECKLIST.md | Production release verification |
| README.md | Project overview and setup guide |

---

## 🏆 Project Vision

Our vision is to make jewellery business management smarter, faster and more secure.

B.S Jewellers brings traditional jewellery business requirements together with modern desktop technology, secure licensing and cloud infrastructure.

**One Platform. Complete Jewellery Business Management.**

---

<div align="center">

### ✨ B.S JEWELLERS ✨

**A Product by B.S Tech**

*Built for modern jewellery businesses.*

**Thank you for visiting our repository! ❤️**

</div>
