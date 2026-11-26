// One-off FIRST PULL + price filter for the B.Tech Egypt tracker.
// Usage: node src/first-pull.js [--limit N] [--concurrency N]
//   Fetches the current selling price for every product in
//   config/products.json, records each as the baseline in data/store.json,
//   then applies the user's price filter (keep only 150..40,000 EGP):
//   products outside that band, and products with no fetchable price,
//   are REMOVED from config/products.json and recorded in
//   config/products.removed-price-filter-2026-11-26.json.
//   The original 2,000-product list is backed up first to
//   config/products.json.bak-20261126-prefilter.
//   Every fetched price is also appended to data/prices-first-pull.jsonl
//   (one line per product: id, price, at, source).
//   Progress is saved incrementally to data/first-pull-progress.json
//   and the run is resumable: re-running skips already-fetched ids.
//   On HTTP 403 the run stops immediately (site block) and reports.
import { existsSync, readFileSync, writeFileSync, copyFileSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchSellingPrice } from './scraper.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PRODUCTS_FILE = join(ROOT, 'config', 'products.json');
const BACKUP_FILE = join(ROOT, 'config', 'products.json.bak-20261126-prefilter');
const STORE_FILE = join(ROOT, 'data', 'store.json');
const PROGRESS_FILE = join(ROOT, 'data', 'first-pull-progress.json');
const PULL_LOG_FILE = join(ROOT, 'data', 'prices-first-pull.jsonl');
const REMOVED_FILE = join(ROOT, 'config', 'products.removed-price-filter-2026-11-26.json');

const MIN_EGP = 150;
const MAX_EGP = 40000;

const args = process.argv.slice(2);
const limitIdx = args.indexOf('--limit');
const limit = limitIdx >= 0 ? parseInt(args[limitIdx + 1], 10) : null;
const concIdx = args.indexOf('--concurrency');
const CONCURRENCY = concIdx >= 0 ? parseInt(args[concIdx + 1], 10) : 5;
const DELAY_MS = 800; // per worker between requests -> ~6 req/s, modest

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadJson(path, fallback) {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function saveJson(path, obj) {
  writeFileSync(path, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

// 1) Backup the original list (first run only).
if (!existsSync(BACKUP_FILE)) {
  copyFileSync(PRODUCTS_FILE, BACKUP_FILE);
  console.log(`Backup written: ${BACKUP_FILE}`);
} else {
  console.log(`Backup already exists: ${BACKUP_FILE}`);
}

const list = loadJson(PRODUCTS_FILE, { products: [] });
let products = list.products || [];
if (limit && Number.isFinite(limit)) products = products.slice(0, limit);
console.log(`Products to pull: ${products.length} (concurrency ${CONCURRENCY}, ~${DELAY_MS}ms/worker)`);

// 2) Resume progress.
const progress = loadJson(PROGRESS_FILE, { startedAt: new Date().toISOString(), results: {} });
const results = progress.results || {};
let done = Object.keys(results).length;
console.log(`Resuming: ${done} already fetched, ${products.length - done} remaining.`);

const queue = products.filter((p) => !(p.id in results));
let blocked = false;
let processed = 0;

async function worker() {
  while (queue.length > 0 && !blocked) {
    const product = queue.shift();
    const res = await fetchSellingPrice(product);
    if (res.error === 'http-403-blocked') {
      blocked = true;
      results[product.id] = { ...res, at: new Date().toISOString() };
      console.log(`\n!! HTTP 403 BLOCKED on ${product.id} — stopping all workers.`);
      break;
    }
    results[product.id] = { ...res, at: new Date().toISOString() };
    appendFileSync(
      PULL_LOG_FILE,
      JSON.stringify({
        id: product.id,
        price: res.priceEgp ?? null,
        error: res.error ?? null,
        at: new Date().toISOString(),
        source: 'btech-direct',
      }) + '\n',
    );
    processed++;
    done++;
    if (res.priceEgp != null) {
      console.log(`[${done}/${products.length}] ${product.id}: ${res.priceEgp} EGP (${res.availability})`);
    } else {
      console.log(`[${done}/${products.length}] ${product.id}: ERROR ${res.error}`);
    }
    if (processed % 50 === 0) {
      progress.results = results;
      progress.updatedAt = new Date().toISOString();
      saveJson(PROGRESS_FILE, progress);
      console.log(`  -- progress saved (${done}/${products.length})`);
    }
    await sleep(DELAY_MS);
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

progress.results = results;
progress.updatedAt = new Date().toISOString();
progress.blocked = blocked;
saveJson(PROGRESS_FILE, progress);
console.log(`\nFetch phase done. Fetched ${done}/${products.length}. Blocked: ${blocked}`);

if (blocked) {
  console.log('STOPPED: B.Tech returned HTTP 403. Progress saved; re-run later to resume.');
  process.exit(3);
}

// 3) Build store.json (all successfully fetched prices as baselines).
const now = new Date().toISOString();
const store = loadJson(STORE_FILE, { createdAt: now, products: {}, alerts: [] });
if (!store.createdAt) store.createdAt = now;
if (!store.products) store.products = {};
if (!store.alerts) store.alerts = [];

let priced = 0;
for (const p of products) {
  const r = results[p.id];
  if (!r || r.priceEgp == null) continue;
  store.products[p.id] = {
    id: p.id,
    name: p.name,
    productUrl: p.productUrl,
    categoryId: p.categoryId,
    baselineEgp: r.priceEgp,
    baselineSetAt: r.at || now,
    baselineSetFrom: 'first-pull-actual-selling-price',
    currentEgp: r.priceEgp,
    lastCheckedAt: r.at || now,
    history: [{ at: r.at || now, priceEgp: r.priceEgp, source: 'btech-direct' }],
  };
  priced++;
}
saveJson(STORE_FILE, store);
console.log(`Store written: ${priced} baselines (data/store.json).`);

// 4) Apply the price filter.
const kept = [];
const removed = [];
for (const p of products) {
  const r = results[p.id];
  if (!r || r.priceEgp == null) {
    removed.push({ ...p, priceEgp: null, reason: 'no_price' });
  } else if (r.priceEgp < MIN_EGP) {
    removed.push({ ...p, priceEgp: r.priceEgp, reason: 'below_min' });
  } else if (r.priceEgp > MAX_EGP) {
    removed.push({ ...p, priceEgp: r.priceEgp, reason: 'above_max' });
  } else {
    kept.push(p);
  }
}
saveJson(PRODUCTS_FILE, { products: kept });
saveJson(REMOVED_FILE, removed);

const below = removed.filter((r) => r.reason === 'below_min').length;
const above = removed.filter((r) => r.reason === 'above_max').length;
const noPrice = removed.filter((r) => r.reason === 'no_price').length;
console.log(`\nFILTER ${MIN_EGP}–${MAX_EGP} EGP: kept ${kept.length}, removed ${removed.length} (below_min ${below}, above_max ${above}, no_price ${noPrice}).`);
console.log(`Kept list: config/products.json (${kept.length} products).`);
console.log(`Removed list: ${REMOVED_FILE}`);
