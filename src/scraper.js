// B.Tech Egypt price scraper — FREE ONLY, no paid service.
//
// B.Tech product pages return HTTP 200 with a browser User-Agent (the
// site never blocked ~14,000 fetches during list collection).
// Price source: the Product JSON-LD structured data on the page
// (<script type="application/ld+json">, @type Product -> offers).
// The Offer "price" is the ACTUAL SELLING price in EGP; the advertised
// was/list price (if any) lives elsewhere and is NEVER used as the price.
//
// Returns { priceEgp, availability } or { priceEgp: null, error }.
// Retries transient failures; HTTP 403 is NOT retried (caller should stop).
export const BTECH_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const FETCH_TIMEOUT_MS = 25_000;
const MAX_RETRIES = 2; // retries on network/5xx/429 only, with backoff

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Parse the selling price out of a B.Tech product page's HTML. */
export function extractSellingPrice(html) {
  if (!html || typeof html !== 'string') return { priceEgp: null, error: 'empty-page' };
  // Bot-challenge page has no product JSON-LD.
  if (/Just a moment|Attention Required|cf-challenge|are you a robot/i.test(html)) {
    return { priceEgp: null, error: 'bot-challenge' };
  }

  const blocks = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g) || [];
  for (const block of blocks) {
    const jsonText = block
      .replace(/^<script type="application\/ld\+json">/, '')
      .replace(/<\/script>$/, '');
    let data;
    try {
      data = JSON.parse(jsonText);
    } catch {
      continue;
    }
    const nodes = Array.isArray(data) ? data : data['@graph'] ? data['@graph'] : [data];
    for (const node of nodes) {
      if (!node || node['@type'] !== 'Product') continue;
      const offers = node.offers;
      const list = Array.isArray(offers) ? offers : offers ? [offers] : [];
      for (const offer of list) {
        if (!offer || offer.price == null) continue;
        if (offer.priceCurrency && offer.priceCurrency !== 'EGP') continue;
        const price = parseFloat(String(offer.price).replace(/,/g, ''));
        if (!Number.isFinite(price) || price <= 0) continue;
        const availability = typeof offer.availability === 'string' ? offer.availability : '';
        return {
          priceEgp: price,
          availability: /OutOfStock/i.test(availability) ? 'out_of_stock' : 'in_stock',
        };
      }
    }
  }

  // Regex fallback: first Offer price with EGP currency.
  const m = html.match(/"@type"\s*:\s*"Offer"[^}]{0,500}?"price"\s*:\s*"?([\d.,]+)"?/);
  if (m) {
    const price = parseFloat(m[1].replace(/,/g, ''));
    if (Number.isFinite(price) && price > 0) return { priceEgp: price, availability: 'unknown' };
  }

  return { priceEgp: null, error: 'price-not-found' };
}

/**
 * Fetch one product page and return the selling price.
 * Returns { priceEgp, availability } or { priceEgp: null, error, httpStatus }.
 * A 403 returns error 'http-403-blocked' (do not retry, stop the run).
 */
export async function fetchSellingPrice(product, { signal } = {}) {
  const url = product.productUrl;
  let lastError = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        signal: signal ?? ctrl.signal,
        headers: {
          'User-Agent': BTECH_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (res.status === 403) {
        return { priceEgp: null, error: 'http-403-blocked', httpStatus: 403 };
      }
      if (res.status === 429 || res.status >= 500) {
        lastError = `http_${res.status}`;
        await sleep(1000 * (attempt + 1));
        continue;
      }
      if (!res.ok) {
        return { priceEgp: null, error: `http_${res.status}`, httpStatus: res.status };
      }
      const html = await res.text();
      return extractSellingPrice(html);
    } catch (e) {
      lastError = e.name === 'AbortError' ? 'timeout' : `fetch_${e.message}`;
      await sleep(1000 * (attempt + 1));
    } finally {
      clearTimeout(t);
    }
  }
  return { priceEgp: null, error: lastError || 'fetch_failed' };
}
