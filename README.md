# B.Tech Egypt Price Tracker

> متتبّع أسعار خاص لمنتجات B.Tech Egypt — تنبيه عند نزول السعر 30% أو أكثر.
> Personal price tracker for B.Tech Egypt — alerts when a price drops 30% or more.

**Personal, non-profit use only. Public repo — the product list and price history are stored ENCRYPTED (AES-256); only `.enc` files are ever committed. Free tier only — no paid API, hosting or service.**

---

## ما هذا؟ | What is this?

A personal tracker that watches **1,852 products** on [btech.com](https://btech.com) (mobiles & tablets, home appliances, laptops, personal care, TVs & projectors, audio, gaming and more) and records their actual selling prices.

- **Baseline** = the actual selling price recorded on the first successful pull. Never the site's list / was price.
- **Alert** = when a product's current price falls **30% or more below its baseline**, an alert is written to `data/alerts-outbox.json.enc` (forwarded to the owner on WhatsApp by Muse).
- **Price range** = only products priced **150 – 80,000 EGP** are tracked. Out of the original 2,000 collected products, 21 were removed for being below 150 EGP and 188 for being above 40,000 EGP — mostly expensive mobiles and laptops (list kept in the local backup only — not in the repo).
- **2026-12-01 change (owner order):** cap raised 40,000 → 80,000 EGP; 62 products in 40,001–80,000 re-added after live verification (97 out of stock + 29 still above 80,000 skipped); all baselines reset to 2026-12-01 prices; 1 product removed (Generic USB Adapter, price fell to 106 EGP, below 150). Backup: `backups/rebaseline-80000-2026-12-01/` (local only).

## كيف يعمل؟ | How it works

- **Checker** (`src/check.js`, zero dependencies, Node 18+ stdlib only) fetches each product's selling price from the B.Tech page JSON-LD `offers` price (actual selling price; never the was/list price).
- **Rotating check every 15 minutes** — `node src/check.js --hour <0-23>` checks one batch (~309 products); the virtual hour advances every 15 min, so all 1,852 products are covered every 6 runs (every 90 minutes).
- **GitHub Actions** (`.github/workflows/check.yml`) runs the rotating check every 15 minutes with `DRY_RUN=0`, one batch per run, decrypts the committed `.enc` files with the repo secret `PRODUCTS_ENCRYPTION_KEY`, and commits `data/store.json.enc` + `data/alerts-outbox.json.enc` back to the repo. The repo is the store of record for baselines and price history. Plaintext lives only on the local machine and on ephemeral runners — it is never committed. For a faster full sweep, the same check can run hourly from Muse/local — the Amazon tracker uses this hybrid pattern.
- **Free tier** — public repo, so GitHub Actions minutes are unlimited. One GitHub batch (~309 products, 500 ms polite delay + fetch) takes ~4–5 minutes. No payment method is on file.
- **Polite** — 500 ms delay between requests, 20 s timeout. No paid service.

## التشغيل محليًا | Run locally

```bash
node --version            # Node 18+
node src/check.js --dry-run              # show what would be checked, no requests
DRY_RUN=0 node src/check.js --hour 17    # live rotating check for hour 17
DRY_RUN=0 node src/check.js              # live full check (all 1,852 products)
```

No install step — zero dependencies.

## الملفات | Files

| File | What it is |
|---|---|
| `config/products.json.enc` | The 1,852 tracked products, encrypted (id, name, productUrl, categoryId). Decrypt locally to change what is tracked — no code changes needed. |
| `data/store.json.enc` | Baselines, current prices and price history, encrypted (store of record). |
| `data/alerts-outbox.json.enc` | Alerts waiting to be forwarded (30%+ drops), encrypted. |
| `src/check.js` | The checker (full + rotating batches, 30% alert rule). |
| `src/scraper.js` | Price fetcher (page JSON-LD `offers` price). |
| `src/first-pull.js` | One-off first price pull with a resumable checkpoint. |
| `scripts/encrypt-commit-files.sh` / `scripts/decrypt-commit-files.sh` | Boundary encryption for the committed files (OpenSSL AES-256-CBC + PBKDF2 100k). |
| `.github/workflows/check.yml` | Rotating check every 15 minutes on GitHub Actions. |

Plaintext working copies (`config/products.json`, `data/store.json`, `data/alerts-outbox.json`) live only on the local machine — they are git-ignored and never committed.

## الأقسام | Categories (1,852 products)

| Category | Count | Category | Count |
|---|---|---|---|
| mobiles-tablets | 472 | tvs-projectors | 146 |
| small-home-appliances | 422 | electronics | 45 |
| large-home-appliances | 276 | audio-recording | 37 |
| laptop-pc | 219 | wearables | 20 |
| personal-care | 196 | gaming-area | 14 |
| non-electronics | 5 | | |

---

*Personal project. Prices are the site's own public selling prices, recorded for personal deal-hunting only.*
