# B.Tech Egypt Price Tracker

> متتبّع أسعار خاص لمنتجات B.Tech Egypt — تنبيه عند نزول السعر 30% أو أكثر.
> Private price tracker for B.Tech Egypt — alerts when a price drops 30% or more.

**Private, personal, non-profit use only. Free tier only — no paid API, hosting or service.**

---

## ما هذا؟ | What is this?

A private tracker that watches **1,791 products** on [btech.com](https://btech.com) (mobiles & tablets, home appliances, laptops, personal care, TVs & projectors, audio, gaming and more) and records their actual selling prices.

- **Baseline** = the actual selling price recorded on the first successful pull. Never the site's list / was price.
- **Alert** = when a product's current price falls **30% or more below its baseline**, an alert is written to `data/alerts-outbox.json` (forwarded to the owner on WhatsApp by Muse).
- **Price range** = only products priced **150 – 40,000 EGP** are tracked. Out of the original 2,000 collected products, 21 were removed for being below 150 EGP and 188 for being above 40,000 EGP — mostly expensive mobiles and laptops (see `config/products.removed-price-filter-2026-11-26.json`).

## كيف يعمل؟ | How it works

- **Checker** (`src/check.js`, zero dependencies, Node 18+ stdlib only) fetches each product's selling price from the B.Tech page JSON-LD `offers` price (actual selling price; never the was/list price).
- **Rotating check** — `node src/check.js --hour <0-23>` checks one batch (hour % 6, ~299 products), so all 1,791 products are covered over 6 runs.
- **GitHub Actions** (`.github/workflows/check.yml`) runs the rotating check every 6 hours (02:00, 08:00, 14:00, 20:00 EET) with `DRY_RUN=0`, one batch per run, and commits `data/store.json` + `data/alerts-outbox.json` back to the repo. The repo is the store of record for baselines and price history. The batch for each run is derived from the run index (`epoch / 6h % 6`), so all 6 batches are covered over 36 hours on GitHub. For a faster full sweep, the same rotating check can run hourly from Muse/local — the Amazon tracker uses this hybrid pattern.
- **Free tier** — measured first pull: 2,000 products in ~10 minutes, 0 errors (0.30 s/product). One GitHub batch (~299 products, 500 ms polite delay + fetch) takes ~4 minutes. 4 runs/day × 30 days ≈ 420 Actions minutes/month. This account (`hemma78`) is shared with the Dream 2000 tracker, whose hourly workflow uses ~1,440 minutes/month — combined ≈ 1,860 minutes/month, inside GitHub Free's 2,000 minutes/month for private repos, but tight: if the allowance runs out, runs stop (blocked, never billed — no payment method is on file). An hourly GitHub schedule for B.Tech would NOT fit alongside Dream on this shared account — that is why GitHub runs every 6 hours.
- **Polite** — 500 ms delay between requests, 20 s timeout. No paid service.

## التشغيل محليًا | Run locally

```bash
node --version            # Node 18+
node src/check.js --dry-run              # show what would be checked, no requests
DRY_RUN=0 node src/check.js --hour 17    # live rotating check for hour 17
DRY_RUN=0 node src/check.js              # live full check (all 1,791 products)
```

No install step — zero dependencies.

## الملفات | Files

| File | What it is |
|---|---|
| `config/products.json` | The 1,791 tracked products (id, name, productUrl, categoryId). Edit this file to change what is tracked — no code changes needed. |
| `config/products.removed-price-filter-2026-11-26.json` | The 209 products removed by the 150–40,000 EGP filter, with reason + price. |
| `data/store.json` | Baselines, current prices and price history (store of record). |
| `data/alerts-outbox.json` | Alerts waiting to be forwarded (30%+ drops). |
| `src/check.js` | The checker (full + rotating batches, 30% alert rule). |
| `src/scraper.js` | Price fetcher (page JSON-LD `offers` price). |
| `src/first-pull.js` | One-off first price pull with a resumable checkpoint. |
| `.github/workflows/check.yml` | Rotating check on GitHub Actions, every 6 hours. |

## الأقسام | Categories (1,791 products)

| Category | Count | Category | Count |
|---|---|---|---|
| mobiles-tablets | 459 | tvs-projectors | 144 |
| small-home-appliances | 421 | electronics | 46 |
| large-home-appliances | 262 | audio-recording | 37 |
| personal-care | 196 | wearables | 20 |
| laptop-pc | 188 | gaming-area | 13 |
| non-electronics | 5 | | |

---

*Private project. Prices are the site's own public selling prices, recorded for personal deal-hunting only.*
