# Krishi Shop

Billing, stock and credit software for agri input shops (seeds, fertilizers, pesticides). Version 1 follows the PRD "Agri Shop Software: PRD (v1, without AI)".

## What v1 does

- **Billing with GST**: fast item search, earliest-expiry batch picked first, MRP check, cash / UPI / credit / mixed payment, 58 mm / 80 mm / A4 print, WhatsApp share, sales returns, owner-only cancel.
- **Stock**: products with batch and expiry, opening stock, expiry and low-stock lists, stock adjustments with reason, Excel export.
- **Farmer credit (khata)**: credit bills with due date and harvest season, bill-wise dues, payments (oldest first or chosen bills), statement print, credit limit warning, ageing.
- **Purchases and supplier credit**: purchase entry with batch, expiry, free qty and paper-total check, bill-wise payables and due dates, supplier payments, purchase returns with credit-note tracking.
- **Cash book**: daily cash flow, expenses, day close with counted cash; a closed day blocks back-dated bills.
- **Reports**: sales by product / company / category / day / farmer / village / staff, profit (owner), GST summary (rate-wise, HSN, B2B, purchases), Excel export.
- **Settings**: shop profile, licences with renewal alerts, users with PIN and roles (owner / billing staff / accountant), bill prefix per device, Excel import, JSON backup and restore.
- **Languages**: English, Hindi, Marathi (screens and bills).
- **Offline**: all data is stored on the device (IndexedDB) and the app shell is cached by a service worker, so it opens and works with no internet. Installable on Android from Chrome ("Add to Home screen").

Not in v1 (by plan): cloud sync and login (needs a Supabase project), WhatsApp API reminders, online orders, AI features.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # static site in ./out
```

The build is a static export, so `out/` can be hosted on Vercel or any static host.

## Code map

- `src/lib/types.ts` — data types (every record has sync fields for the later cloud sync)
- `src/lib/db.ts` — local database (Dexie / IndexedDB) and audit log + sync outbox
- `src/lib/calc.ts` — GST, totals, dates, money
- `src/lib/ops.ts` — business logic: stock, sales, purchases, returns, ledger, payments, cash book
- `src/lib/i18n.ts` — English / Hindi / Marathi text
- `src/app/*` — screens
- `public/sw.js` — offline service worker

## Important

Until cloud sync is added, data lives only on the device where it was entered. Take a backup from **Settings → Backup** every day.
