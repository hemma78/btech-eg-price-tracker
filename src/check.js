// B.Tech Egypt price tracker — FREE ONLY, no paid service.
// One check cycle. Self-contained (Node 18+ stdlib only).
// Usage:
//   DRY_RUN=0 node src/check.js                 (live full check, all products)
//   node src/check.js --dry-run                 (no requests; prints what it would do)
//   DRY_RUN=0 node src/check.js --hour 17       (Muse hourly rotating check:
//                                                batch = hour % 6, ~1/6 of the list)
//   DRY_RUN=0 node src/check.js --batch 2 --batches 6
// Behaviour per product:
//   1. Fetch the actual selling price (B.Tech page JSON-LD offers -> price;
//      never the was/list price).
//   2. If no baseline yet, set it from this first pull — never overwrite it.
//   3. Record price history.
//   4. If current is >= 30% below baseline, emit a WhatsApp alert to
//      data/alerts-outbox.json (Muse forwards it), de-duplicated per price.
//   5. Products outside the 150–40,000 EGP tracking range are NOT
//      re-added; the list in config/products.json is already filtered.
// Concurrency: products are fetched by a bounded pool of 8 workers.
// Each worker waits 500ms between its own requests, so the site sees
// at most ~16 requests/second and is never hammered. Store mutations
// are synchronous (single-threaded event loop), so no locking is needed.
// The store is saved incrementally every 100 processed products, plus
// at the end, so a killed run keeps the work already done.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchSellingPrice } from './scraper.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PRODUCTS_FILE = join(root, 'config', 'products.json');
const STORE_FILE = join(root, 'data', 'store.json');
const OUTBOX_FILE = join(root, 'data', 'alerts-outbox.json');

const ALERT_THRESHOLD_PCT = 30;
const BATCHES = 6;
const DELAY_MS = 500;

const dryRun = process.argv.includes('--dry-run') || process.env.DRY_RUN !== '0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadProducts() {
  return JSON.parse(readFileSync(PRODUCTS_FILE, 'utf8')).products;
}
function loadStore() {
  if (!existsSync(STORE_FILE)) return { createdAt: new Date().toISOString(), products: {}, alerts: [] };
  return JSON.parse(readFileSync(STORE_FILE, 'utf8'));
}
// Price history is CHANGE-ONLY (2026-12-19 size fix): every check used to
// append a history entry even when the price had not moved, so the store
// grew until data/store.json.enc crossed GitHub's 100 MB per-file limit
// (GH001) and every commit/push was rejected. Keeping the first entry of
// each run of equal prices preserves every actual price change (and when
// it happened); only redundant same-price timestamps are dropped.
// Baselines, current prices and alerts are never touched.
function compactHistory(history) {
  if (!Array.isArray(history)) return [];
  const out = [];
  for (const e of history) {
    if (out.length === 0 || out[out.length - 1].priceEgp !== e.priceEgp) out.push(e);
  }
  return out;
}
function saveStore(store) {
  mkdirSync(join(root, 'data'), { recursive: true });
  // Compact JSON (no pretty-print): same data, ~40% smaller on disk.
  writeFileSync(STORE_FILE, JSON.stringify(store) + '\n', 'utf8');
}
function loadOutbox() {
  if (!existsSync(OUTBOX_FILE)) return [];
  return JSON.parse(readFileSync(OUTBOX_FILE, 'utf8'));
}
function appendOutbox(alert) {
  const outbox = loadOutbox();
  outbox.push(alert);
  writeFileSync(OUTBOX_FILE, JSON.stringify(outbox, null, 2) + '\n', 'utf8');
}
function dropPct(baseline, current) {
  if (baseline == null || current == null || baseline <= 0 || current < 0) return null;
  return ((baseline - current) / baseline) * 100;
}

// Parse --hour N / --batch N [--batches M].
let batch = null, batches = BATCHES;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--hour') {
    const h = Number(args[++i]);
    if (!Number.isInteger(h) || h < 0 || h > 23) { console.error('hour must be 0-23'); process.exit(2); }
    batch = h % batches;
  } else if (args[i] === '--batch') {
    batch = Number(args[++i]);
  } else if (args[i] === '--batches') {
    batches = Number(args[++i]);
  }
}
if (batch !== null && (!Number.isInteger(batch) || batch < 0 || batch >= batches)) {
  console.error(`batch must be 0-${batches - 1}`);
  process.exit(2);
}

const allProducts = loadProducts().sort((a, b) => String(a.id).localeCompare(String(b.id)));
let products = allProducts;
if (batch !== null) {
  const base = Math.floor(allProducts.length / batches);
  const rem = allProducts.length % batches;
  const start = batch * base + Math.min(batch, rem);
  const size = base + (batch < rem ? 1 : 0);
  products = allProducts.slice(start, start + size);
  console.log(`Rotating check: batch ${batch}/${batches} — ${products.length} of ${allProducts.length} products.`);
} else {
  console.log(`Full check: ${products.length} products.`);
}
if (dryRun) {
  console.log(`DRY RUN — no requests. Would check ${products.length} products.`);
  process.exit(0);
}

const store = loadStore();
// One-time compaction of the existing history (see compactHistory above);
// after this, new entries are appended only on an actual price change.
for (const entry of Object.values(store.products ?? {})) {
  entry.history = compactHistory(entry.history);
}
let checked = 0, baselinesSet = 0, alerts = 0, errors = 0;

const CONCURRENCY = 8;
const SAVE_EVERY = 100;
let processed = 0; // products attempted (checked + errors)
let nextIndex = 0;

// One product: fetch + record + alert, exactly as the old sequential
// loop did. The whole block after the fetch is synchronous, so store
// updates and alert de-duplication are atomic across workers.
async function processOne(p) {
  const { priceEgp, error } = await fetchSellingPrice(p);
  if (priceEgp == null) {
    console.log(`  ERR ${p.id}: ${error}`);
    errors++;
    return;
  }
  const entry = store.products[p.id] ?? (store.products[p.id] = {
    id: p.id, name: p.name, productUrl: p.productUrl, categoryId: p.categoryId, history: [],
  });
  if (entry.baselineEgp == null) {
    entry.baselineEgp = priceEgp;
    entry.baselineSetAt = new Date().toISOString();
    entry.baselineSetFrom = 'first-pull-actual-selling-price';
    baselinesSet++;
  }
  entry.currentEgp = priceEgp;
  entry.lastCheckedAt = new Date().toISOString();
  if (!Array.isArray(entry.history)) entry.history = [];
  const lastHist = entry.history[entry.history.length - 1];
  if (!lastHist || lastHist.priceEgp !== priceEgp) {
    entry.history.push({ at: entry.lastCheckedAt, priceEgp, source: 'btech-direct' });
  }
  checked++;
  const drop = dropPct(entry.baselineEgp, priceEgp);
  if (drop !== null && drop >= ALERT_THRESHOLD_PCT) {
    const already = (store.alerts ?? []).some(
      (a) => a.productId === p.id && a.currentEgp === priceEgp,
    );
    if (!already) {
      const alert = {
        alertedAt: new Date().toISOString(),
        baselineEgp: entry.baselineEgp,
        channel: 'whatsapp-via-muse',
        currentEgp: priceEgp,
        dropPct: Number(drop.toFixed(2)),
        message:
          `🔻 سعر نزل 30% أو أكتر على بي تك\n${p.name}\n` +
          `السعر الأساسي: ${entry.baselineEgp} جنيه\nالسعر الحالي: ${priceEgp} جنيه\n` +
          `النزول: ${drop.toFixed(1)}%\n${p.productUrl}`,
        productId: p.id,
        productName: p.name,
        productUrl: p.productUrl,
      };
      appendOutbox(alert);
      store.alerts = store.alerts ?? [];
      store.alerts.push({ productId: p.id, currentEgp: priceEgp, alertedAt: alert.alertedAt });
      alerts++;
      console.log(`  ALERT ${p.id}: ${entry.baselineEgp} -> ${priceEgp} (${drop.toFixed(1)}%)`);
    }
  }
}

// Worker: pull the next product, process it, wait 500ms, repeat.
// The 500ms delay is per worker, so the site is never hammered.
async function worker() {
  for (;;) {
    const i = nextIndex++;
    if (i >= products.length) return;
    await processOne(products[i]);
    processed++;
    if (processed % SAVE_EVERY === 0) saveStore(store);
    await sleep(DELAY_MS);
  }
}

await Promise.all(
  Array.from({ length: Math.min(CONCURRENCY, products.length) }, () => worker()),
);
saveStore(store);
console.log(`DONE. checked: ${checked}, new baselines: ${baselinesSet}, alerts: ${alerts}, errors: ${errors}`);
