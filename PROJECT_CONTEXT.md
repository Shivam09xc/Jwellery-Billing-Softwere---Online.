Project: Jewellery Billing Desktop App (Windows + Linux, offline-first)
Stack: Electron + React + TypeScript + Tailwind + SQLite (better-sqlite3) + Recharts
Rules:
- Store weight as INTEGER milligrams. Store money as INTEGER paise. Never floats.
- Saved bills are never edited or deleted; use cancel/return entries.
- All DB access in Electron main process, exposed via IPC (contextBridge).
- CROSS-PLATFORM: never hardcode paths or use "\" . Use path.join() and app.getPath('userData')
  for the DB, backups and logs. No Windows-only APIs (no registry, no .bat, no PowerShell).
- Bundle fonts (Noto Sans + Noto Sans Devanagari) so Hindi and the ₹ symbol render on every OS.
- Native modules (better-sqlite3) must be rebuilt per OS using electron-rebuild.
- Test every phase on both Windows and Linux before moving on.
- Quotations are NOT sales: excluded from dashboard, sales reports, GST and khata until converted.
- Quote stores the rate snapshot used. Converting to a bill must ask: keep quoted rate or use today's rate.
- Expired quotes stay readable but cannot be converted without re-validating the rate.