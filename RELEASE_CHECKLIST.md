# Release & Shop Pilot Checklist

## Linux (Ubuntu / Linux Mint)
- **Preferred package for shops**: `.deb` (`sudo apt install ./jewellery-billing-app_0.1.0_amd64.deb`) — installs the desktop icon and application menu entry cleanly without FUSE dependencies.
- **AppImage**: Requires `chmod +x Jewellery-Billing-*.AppImage` and on Ubuntu 22.04+ / 24.04 may require `sudo apt install libfuse2`.
- **Display servers**: Test on both **X11** and **Wayland** sessions (printing dialog via CUPS, `CommandOrControl+S` shortcut, Hindi `Noto Sans Devanagari` + `₹` rendering).
- **Printing**: Test A4 and 80mm thermal receipts against a real CUPS printer; verify **"Save as PDF"** fallback works.

## Windows
- **Code signing**: Sign the NSIS installer (`CSC_LINK` and `CSC_KEY_PASSWORD` environment variables in CI or build machine) to avoid Windows SmartScreen warnings.
- **Printing**: Test A4 and 80mm thermal receipts on a real Windows printer and verify **"Save as PDF"**.

## 1-Week Shop Pilot
- Install on the actual shop counter machine staff use daily.
- Configure **Daily Auto-Backup Folder** (e.g. a synced/external drive or Documents backup folder) in Settings.
- Verify staff can switch between **English / हिन्दी**, enter daily rates, save bills with `Ctrl+S` / `Cmd+S`, record Khata payments, and restore from a backup file.
