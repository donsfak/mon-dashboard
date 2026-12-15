// Article summary for "Envoyer vers Obsidian": fetches the page of a Veille item
// and extracts its first paragraphs and a few images (Firefox reader mode engine).
//
// The URL comes from a feed, i.e. from a third party: the fetch only reaches public
// addresses, so a crafted link can't read the Docker proxy, the LAN or the host.

import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';
import zlib from 'zlib';
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 10000;
const MAX_REDIRECTS = 4;
const SUMMARY_CHARS = 1200;   // lead paragraphs kept, about a screen of text
const MAX_IMAGES = 4;
// Some sites refuse unknown agents; this is a reader fetching one page on a click
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

// ── Public addresses only ────────────────────────────────────────────────────

const PRIVATE = new net.BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
]) PRIVATE.addSubnet(ip, bits, 'ipv4');
for (const [ip, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]]) {
  PRIVATE.addSubnet(ip, bits, 'ipv6');
}

export const isPublicAddress = (address) => {
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  if (mapped) return isPublicAddress(mapped);
  const family = net.isIP(address);
  return family !== 0 && !PRIVATE.check(address, family === 4 ? 'ipv4' : 'ipv6');
};

// Checked at connection time (no gap between the check and the connect)
const publicLookup = (hostname, options, callback) => {
  dns.lookup(hostname, options, (err, address, family) => {
    if (err) return callback(err);
    const list = Array.isArray(address) ? address : [{ address, family }];
    const blocked = list.find((a) => !isPublicAddress(a.address));
    if (blocked) return callback(Object.assign(new Error(`${hostname} resolves to a private address`), { code: 'EPRIVATE' }));
    callback(null, address, family);
  });
};

// Charset from the header, else from <meta charset> in the first bytes, else UTF-8
const decodeHtml = (buf, contentType = '') => {
  const charset = contentType.match(/charset=["']?([\w-]+)/i)?.[1]
    || buf.subarray(0, 2048).toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1]
    || 'utf-8';
  try { return new TextDecoder(charset).decode(buf); } catch { return buf.toString('utf8'); }
};

const decoders = { gzip: zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress };

const getOnce = (url) => new Promise((resolve, reject) => {
  // IP literals skip DNS, so the lookup above wouldn't see them
  if (net.isIP(url.hostname.replace(/^\[|\]$/g, '')) && !isPublicAddress(url.hostname.replace(/^\[|\]$/g, ''))) {
    return reject(Object.assign(new Error('private address'), { code: 'EPRIVATE' }));
  }
  const client = url.protocol === 'https:' ? https : http;
  const req = client.get(url, {
    lookup: publicLookup,
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Encoding': 'gzip, deflate, br', 'Accept-Language': 'fr,en;q=0.8' },
    timeout: TIMEOUT_MS
  }, (res) => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      return resolve({ redirect: new URL(res.headers.location, url) });
    }
    if (res.statusCode !== 200) {
      res.resume();
      return reject(new Error(`HTTP ${res.statusCode}`));
    }
    if (!/text\/html|application\/xhtml/i.test(res.headers['content-type'] || '')) {
      res.resume();
      return reject(new Error(`not an HTML page (${res.headers['content-type'] || 'no type'})`));
    }
    const decode = decoders[res.headers['content-encoding']];
    const body = decode ? res.pipe(decode()) : res;
    const chunks = [];
    let size = 0;
    body.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES) { req.destroy(); reject(new Error('page too large')); return; }
      chunks.push(chunk);
    });
    body.on('end', () => resolve({ html: decodeHtml(Buffer.concat(chunks), res.headers['content-type']), url }));
    body.on('error', reject);
  });
  req.on('timeout', () => req.destroy(Object.assign(new Error('timed out'), { name: 'TimeoutError' })));
  req.on('error', reject);
});

export async function fetchPage(rawUrl) {
  let url = new URL(rawUrl);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`unsupported protocol ${url.protocol}`);
    const r = await getOnce(url);
    if (!r.redirect) return r;
    url = r.redirect;
  }
  throw new Error('too many redirects');
}

// ── Extraction ───────────────────────────────────────────────────────────────

const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

// Badges, avatars, logos, tracking pixels and icons are not worth a place in a note
const DECORATIVE = /\.(svg|gif)(\?|$)|shields\.io|gravatar|(?<![a-z])(badges?|avatars?|logos?|icons?|favicon|sprites?|pixel|emoji|spinner|placeholder)(?![a-z])/i;

// Same, told by their alt text when the URL says nothing (GitHub serves badges through its camo proxy)
const DECORATIVE_ALT = /(?<![a-z])(badges?|logos?|icons?|avatars?|version|downloads?|build|coverage|license|status|sponsors?|discord|twitter)(?![a-z])/i;

const imageUrl = (img, base) => {
  const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset');
  // Largest candidate of a srcset, else src / lazy-loading attributes
  const fromSet = srcset?.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean).pop();
  const raw = img.getAttribute('data-src') || img.getAttribute('src') || fromSet;
  if (!raw || raw.startsWith('data:')) return null;
  try {
    const u = new URL(raw, base);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch { return null; }
};

const isSmall = (img) => ['width', 'height'].some((a) => {
  const v = parseInt(img.getAttribute(a), 10);
  return Number.isFinite(v) && v < 150;
});

// Ads and sponsor callouts inside an article (BleepingComputer: a "fl_ad" block mid-article, an
// "article-callout" webinar invitation at the end), else the summary sums them up or comments on
// them. Told apart without knowing the ad's text: a class that says so, or a small block whose
// every link carries campaign tracking to another organization (an advertiser).
const PROMO_CLASS = /(?:^|[\s_-])(?:ads?|advert\w*|sponsor\w*|promo\w*)(?:$|[\s_-])/i;
const TRACKED = /[?&](?:utm_[a-z]+|mc_cid|mkt_tok)=/i;
// Hosts of one organization share a name: gemini.google and one.google.com are both Google's,
// so a tracked link between them is the site's own navigation, not an advertiser's
const GENERIC_LABELS = new Set(['www', 'm', 'com', 'net', 'org', 'io', 'co', 'ai', 'app', 'dev', 'uk', 'fr', 'de', 'eu', 'us', 'blog', 'news', 'en', 'go']);
const names = (host) => host.toLowerCase().split('.').filter((l) => l && !GENERIC_LABELS.has(l));
const sameOrganization = (a, b) => names(a).some((n) => names(b).includes(n));
// An ad is a short block: a heading, a line or two, a link. One holding the article's title or
// several real paragraphs is the article itself, whatever its name ("ad-free-layout"…).
const PROMO_MAX_CHARS = { byClass: 1500, byLinks: 600 };
const holdsArticle = (el) => Boolean(el.querySelector('h1, article'))
  || [...el.querySelectorAll('p')].filter((p) => clean(p.textContent).length >= 100).length > 1;

const isPromo = (el, pageHost) => {
  if (holdsArticle(el)) return false;
  const length = clean(el.textContent).length;
  const named = PROMO_CLASS.test(el.getAttribute('class') || '') || PROMO_CLASS.test(el.getAttribute('id') || '');
  if (named) return length <= PROMO_MAX_CHARS.byClass;
  const links = [...el.querySelectorAll('a[href]')];
  if (links.length === 0 || length > PROMO_MAX_CHARS.byLinks) return false;
  return links.every((a) => {
    try {
      const u = new URL(a.getAttribute('href'), `https://${pageHost}/`);
      return TRACKED.test(u.search) && !sameOrganization(u.hostname, pageHost);
    } catch { return false; }
  });
};

export const removePromos = (document, pageUrl) => {
  let pageHost = '';
  try { pageHost = new URL(pageUrl).hostname.replace(/^www\./, ''); } catch { /* relative page: hosts not compared */ }
  // Outermost first: once a block goes, what it held goes with it
  for (const el of [...document.querySelectorAll('div, aside, section, figure')]) {
    if (el.isConnected !== false && isPromo(el, pageHost)) el.remove();
  }
};

// { summary: [lead paragraphs], images: [{ url, alt }], text: full article text (for the AI
// summary) } — throws when the page has no readable text
export function extractArticle(html, pageUrl) {
  const { document } = parseHTML(html);
  const meta = (name) => clean(document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content'));
  // Read before Readability, which rewrites the document
  const cover = meta('og:image') || meta('twitter:image');
  const description = meta('og:description') || meta('description') || meta('twitter:description');
  removePromos(document, pageUrl);

  const article = new Readability(document, { charThreshold: 300 }).parse();
  const { document: content } = parseHTML(`<!doctype html><html><body>${article?.content ?? ''}</body></html>`);

  const summary = [];
  let length = 0;
  for (const p of content.querySelectorAll('p')) {
    const t = clean(p.textContent);
    if (t.length < 60) continue; // captions, bylines, "Share this"…
    summary.push(t);
    length += t.length;
    if (length >= SUMMARY_CHARS) break;
  }
  if (summary.length === 0 && description) summary.push(description);
  if (summary.length === 0) throw new Error('no readable text');

  const images = [];
  const seen = new Set();
  const add = (url, alt) => {
    alt = alt || '';
    if (!url || seen.has(url) || DECORATIVE.test(url) || DECORATIVE_ALT.test(alt) || images.length >= MAX_IMAGES) return;
    seen.add(url);
    images.push({ url, alt: clean(alt).slice(0, 120) });
  };
  if (cover) { try { add(new URL(cover, pageUrl).href); } catch { /* bad og:image */ } }
  for (const img of content.querySelectorAll('img')) {
    if (!isSmall(img)) add(imageUrl(img, pageUrl), img.getAttribute('alt'));
  }

  // Full text for the AI summary: paragraphs keep their breaks, falls back to what was extracted
  const BLOCKS = 'p, li, h2, h3, h4, pre, blockquote';
  const text = [...content.querySelectorAll(BLOCKS)]
    .filter((e) => !e.parentElement?.closest(BLOCKS)) // outermost only: a <p> inside an <li> isn't repeated
    .map((e) => clean(e.textContent)).filter(Boolean).join('\n\n')
    || summary.join('\n\n');
  return { summary, images, text };
}

// "Ask HN" / "Show HN" posts have no article: their text comes from the HN API
const HN_ITEM = /^https:\/\/news\.ycombinator\.com\/item\?id=(\d+)$/;

const hnPost = async (id) => {
  const r = await fetch(`https://hn.algolia.com/api/v1/items/${id}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`HN API HTTP ${r.status}`);
  const { text } = await r.json();
  const { document } = parseHTML(`<!doctype html><html><body><p>${text || ''}</p></body></html>`);
  const summary = [...document.querySelectorAll('p')].map((p) => clean(p.textContent)).filter(Boolean);
  if (summary.length === 0) throw new Error('no readable text');
  return { summary, images: [], text: summary.join('\n\n') };
};

// { summary, images, text } of a Veille item's page
export async function readArticle(url) {
  const hn = url.match(HN_ITEM);
  if (hn) return hnPost(hn[1]);
  const page = await fetchPage(url);
  return extractArticle(page.html, page.url.href);
}
