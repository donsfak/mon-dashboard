// Tech watch ("Veille") — aggregates RSS/Atom feeds, Hacker News, GitHub
// trending and Hugging Face daily papers.
//
// Every source is fetched on its own schedule, in the background, and keeps
// its last good items when it fails, so one broken feed never empties the page.
// Read / saved state lives in DATA_DIR/watch-state.json (Docker volume).

import crypto from 'crypto';
import path from 'path';
import { readFile, writeFile, rename, mkdir } from 'fs/promises';
import { XMLParser } from 'fast-xml-parser';
import { THEMES, FEEDS, THEME_KEYWORDS } from './watch-config.js';
import { readArticle as defaultReadArticle } from './article.js';
import { aiSummaryEnabled, promoteSummary, summarizeArticle } from './ai-summary.js';
import { PRIORITY } from './model-queue.js';

const UA = 'mediahub-dashboard/1.0 (personal tech watch)';
const MIN = 60 * 1000;
const RETRY_AFTER_FAILURE = 5 * MIN;
const PER_SOURCE = 20;   // items kept per source
const PER_THEME = 40;    // items sent per theme
const MIN_PER_SOURCE = 6; // …of which at least this many from every source of the theme
const ID = /^[a-f0-9]{16}$/;

// ── Helpers ──────────────────────────────────────────────────────────────────

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', textNodeName: '#text' });

const idOf = (url) => crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
const text = (v) => (v == null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v));
const decode = (s) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[e]);
// Decode first: some feeds escape their HTML (&lt;p&gt;), which must become tags to be stripped
const stripHtml = (s) => decode(decode(String(s)).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const excerpt = (s, max = 220) => {
  const t = stripHtml(s || '');
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};
const toIso = (d) => {
  const t = d ? new Date(d) : null;
  return t && !Number.isNaN(t.getTime()) ? t.toISOString() : null;
};
const classify = (s) => Object.entries(THEME_KEYWORDS).filter(([, re]) => re.test(s)).map(([id]) => id);
const item = (o) => ({ id: idOf(o.url), ...o });

const ghHeaders = () => ({
  Accept: 'application/vnd.github+json',
  ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {})
});

const get = async (url, headers = {}) => {
  const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
};
const getJson = async (url, headers) => (await get(url, headers)).json();

// Links shown on the page and fetched for summaries: web pages only (no javascript:, data:…)
// "Envoyer vers Obsidian": same file name as the page's obsidian:// link (src/components/widgets/WatchSection.tsx)
const GENERAL_SECTION = 'À la une';
const NOTE_MAX_CHARS = 200_000;
export const noteFileTitle = (title) => String(title || 'Sans titre').replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Sans titre';

export const isWebUrl = (url) => /^https?:\/\/[^\s]/i.test(String(url || ''));

// RSS 2.0, Atom and RDF → { title, url, date, summary }
const parseFeed = (body) => {
  const doc = xml.parse(body);
  const entries = [].concat(doc.rss?.channel?.item ?? doc.feed?.entry ?? doc['rdf:RDF']?.item ?? []);
  return entries.map((e) => {
    const links = [].concat(e.link ?? []);
    const link = links.map((l) => (typeof l === 'string' ? l : l.rel && l.rel !== 'alternate' ? '' : l.href || text(l))).find(Boolean)
      || text(e.guid);
    return {
      title: stripHtml(text(e.title)),
      url: String(link || '').trim(),
      date: text(e.pubDate || e.published || e.updated || e['dc:date']),
      summary: text(e.description || e.summary || e.content || e['content:encoded'])
    };
  }).filter((e) => e.title && isWebUrl(e.url));
};

// ── Sources ──────────────────────────────────────────────────────────────────

const feedSource = (f) => ({
  id: f.id,
  label: f.label,
  ttl: 30 * MIN,
  fetch: async () => parseFeed(await (await get(f.url)).text()).slice(0, PER_SOURCE).map((e) => item({
    url: e.url,
    title: e.title,
    excerpt: excerpt(e.summary),
    source: f.label,
    sourceId: f.id,
    kind: 'article',
    themes: f.theme ? [f.theme] : classify(`${e.title} ${stripHtml(e.summary)}`),
    featured: !f.theme,
    publishedAt: toIso(e.date)
  }))
});

const hackerNews = {
  id: 'hn',
  label: 'Hacker News',
  ttl: 15 * MIN,
  fetch: async () => {
    const d = await getJson('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=30');
    return d.hits.filter((h) => h.title).map((h) => {
      const discussion = `https://news.ycombinator.com/item?id=${h.objectID}`;
      return item({
        // Ask/Show HN posts have no link; a link that isn't a web page falls back to the thread
        url: isWebUrl(h.url) ? h.url : discussion,
        title: h.title,
        source: 'Hacker News',
        sourceId: 'hn',
        kind: 'article',
        themes: classify(`${h.title} ${h.url || ''}`),
        featured: true,
        publishedAt: toIso(h.created_at),
        score: h.points,
        comments: h.num_comments,
        commentsUrl: discussion
      });
    });
  }
};

// "Trending": repositories created this week with the most stars
const githubTrending = {
  id: 'github',
  label: 'GitHub',
  ttl: 3 * 60 * MIN,
  fetch: async () => {
    const since = new Date(Date.now() - 7 * 24 * 60 * MIN).toISOString().slice(0, 10);
    const d = await getJson(`https://api.github.com/search/repositories?q=created:>${since}&sort=stars&order=desc&per_page=${PER_SOURCE}`, ghHeaders());
    return d.items.map((r) => item({
      url: r.html_url,
      title: r.full_name,
      excerpt: excerpt(r.description || '', 180),
      source: 'GitHub',
      sourceId: 'github',
      kind: 'repo',
      themes: classify(`${r.full_name} ${r.description || ''} ${(r.topics || []).join(' ')}`),
      featured: true,
      publishedAt: toIso(r.created_at),
      score: r.stargazers_count,
      language: r.language || null
    }));
  }
};

const hfPapers = {
  id: 'hf-papers',
  label: 'Hugging Face Papers',
  ttl: 60 * MIN,
  fetch: async () => {
    const d = await getJson(`https://huggingface.co/api/daily_papers?limit=${PER_SOURCE}`);
    return d.filter((p) => p.paper?.id).map((p) => item({
      url: `https://huggingface.co/papers/${p.paper.id}`,
      title: stripHtml(p.paper.title || p.title || ''),
      excerpt: excerpt(p.paper.summary || ''),
      source: 'Hugging Face Papers',
      sourceId: 'hf-papers',
      kind: 'paper',
      themes: ['data-ia'],
      publishedAt: toIso(p.publishedAt || p.paper.publishedAt),
      score: p.paper.upvotes ?? null
    })).filter((p) => p.title);
  }
};

const SOURCES = [hackerNews, githubTrending, hfPapers, ...FEEDS.map(feedSource)];

// ── State ────────────────────────────────────────────────────────────────────

// matchSoftware: () => Promise<(text) => names>, the installed programs a text names ("Me concerne").
// sources: the feeds (tests pass their own, so nothing fetches the network)
export function watchRoutes(app, { dataDir, vaultDir = null, readArticle = defaultReadArticle, summarizeAi = summarizeArticle, aiEnabled = aiSummaryEnabled, promoteAi = promoteSummary, matchSoftware = async () => () => [], sources = SOURCES }) {
  const stateFile = path.join(dataDir, 'watch-state.json');
  const cache = new Map();                  // source id → { items, ok, fetchedAt, triedAt, error }
  // read: id → timestamp
  let store = { read: {}, saved: [] };
  let refreshing = null;

  // Every handler waits for this, so nothing is written before the saved state is loaded
  const loaded = readFile(stateFile, 'utf8')
    .then((raw) => {
      // "releases" (the former "Ma stack" tab) is dropped from older files on the next save
      const { read = {}, saved = [] } = JSON.parse(raw);
      store = { read, saved };
    })
    .catch(async (err) => {
      if (err.code === 'ENOENT') return; // first run
      // Unreadable file: set it aside rather than overwrite the saved items with an empty state
      const aside = `${stateFile}.corrupt-${Date.now()}`;
      console.error(`❌ Veille: ${stateFile} unreadable (${err.message}) — moved to ${aside}`);
      await rename(stateFile, aside).catch(() => {});
    });

  // Writes run one at a time: concurrent ones would share the temp file
  let writing = Promise.resolve();
  const persist = () => {
    const write = async () => {
      await loaded;
      // Forget read marks after 120 days so the file stays small
      const cutoff = Date.now() - 120 * 24 * 60 * MIN;
      for (const [id, at] of Object.entries(store.read)) if (at < cutoff) delete store.read[id];
      const tmp = `${stateFile}.tmp`;
      await writeFile(tmp, JSON.stringify(store));
      await rename(tmp, stateFile);
    };
    writing = writing.then(write, write);
    return writing;
  };

  const isStale = (entry, ttl) => !entry || Date.now() - (entry.ok ? entry.fetchedAt : entry.triedAt) > (entry.ok ? ttl : RETRY_AFTER_FAILURE);

  // force: the refresh button — every source not fetched in the last 2 minutes, whatever its TTL
  // (a burst of clicks can't hammer the feeds or burn the GitHub quota)
  const FORCED_MIN_AGE = 2 * MIN;
  let refreshingForced = false;
  const refresh = ({ force = false } = {}) => {
    if (refreshing && (refreshingForced || !force)) return refreshing;
    // A background refresh only fetches stale sources: let it finish, then force
    if (refreshing) return refreshing.catch(() => {}).then(() => refresh({ force }));
    refreshingForced = force;
    refreshing = (async () => {
      await Promise.allSettled(sources.filter((s) => isStale(cache.get(s.id), force ? Math.min(s.ttl, FORCED_MIN_AGE) : s.ttl)).map(async (s) => {
        try {
          // Every source goes through the same check, whatever its API returns
          cache.set(s.id, { items: (await s.fetch()).filter((i) => isWebUrl(i.url)), ok: true, fetchedAt: Date.now() });
        } catch (err) {
          const prev = cache.get(s.id);
          cache.set(s.id, { items: prev?.items ?? [], ok: false, fetchedAt: prev?.fetchedAt ?? 0, triedAt: Date.now(), error: err.message });
          console.warn(`⚠️  Veille: ${s.label} — ${err.message}`);
        }
      }));
    })().finally(() => { refreshing = null; refreshingForced = false; });
    return refreshing;
  };

  // Warm up shortly after start, then keep every source fresh in the background
  // refresh() never rejects (each source catches its errors), .catch is a last guard
  const refreshInBackground = () => refresh().catch((err) => console.error(`❌ Veille: refresh failed — ${err.message}`));
  setTimeout(refreshInBackground, 5000).unref();
  setInterval(refreshInBackground, 10 * MIN).unref();

  const snapshot = () => {
    const byId = new Map();
    for (const s of sources) for (const it of cache.get(s.id)?.items ?? []) if (!byId.has(it.id)) byId.set(it.id, it);
    const all = [...byId.values()].sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));

    // Every featured item ("À la une"), then per theme: a few from each source so
    // low-volume feeds (CERT-FR…) aren't drowned by busy ones, topped up by date
    const keep = new Set(all.filter((i) => i.featured).map((i) => i.id));
    for (const t of THEMES) {
      const inTheme = all.filter((i) => i.themes.includes(t.id));
      const picked = new Set();
      const perSource = new Map();
      for (const i of inTheme) {
        const n = perSource.get(i.sourceId) ?? 0;
        if (n < MIN_PER_SOURCE) { picked.add(i.id); perSource.set(i.sourceId, n + 1); }
      }
      for (const i of inTheme) { if (picked.size >= PER_THEME) break; picked.add(i.id); }
      picked.forEach((id) => keep.add(id));
    }
    return all.filter((i) => keep.has(i.id));
  };

  // Items naming a program installed here get concerns: [names]. Docker unreachable: no tags
  const tagConcerns = async (lists) => {
    let match;
    try {
      match = await matchSoftware();
    } catch (err) {
      console.warn(`⚠️  Veille: logiciels installés indisponibles — ${err.message}`);
      return lists;
    }
    return lists.map((items) => items.map((i) => {
      const names = match(`${i.title} ${i.excerpt ?? ''}`);
      return names.length ? { ...i, concerns: names } : i;
    }));
  };

  const sendWatch = async (res) => {
    const [items, saved] = await tagConcerns([snapshot(), store.saved]);
    const visible = new Set([...items.map((i) => i.id), ...saved.map((i) => i.id)]);
    res.json({
      themes: THEMES,
      items,
      read: Object.keys(store.read).filter((id) => visible.has(id)),
      saved,
      sources: sources.map((s) => {
        const c = cache.get(s.id);
        return { id: s.id, label: s.label, ok: Boolean(c?.ok), fetchedAt: c?.fetchedAt ? new Date(c.fetchedAt).toISOString() : null };
      })
    });
  };

  app.get('/api/watch', async (req, res) => {
    try {
      // Only the very first request waits; afterwards stale sources refresh in the background
      await loaded;
      if (cache.size === 0) await refresh(); else void refreshInBackground();
      await sendWatch(res);
    } catch (error) {
      console.error('Watch error:', error.message);
      res.status(500).json({ error: 'Upstream service error' });
    }
  });

  // Refresh button: fetch the sources now and answer with the new items
  app.post('/api/watch/refresh', async (req, res) => {
    try {
      await loaded;
      await refresh({ force: true });
      await sendWatch(res);
    } catch (error) {
      console.error('Watch refresh error:', error.message);
      res.status(500).json({ error: 'Upstream service error' });
    }
  });

  // Mark one or several items as read: { ids: [...] }
  app.post('/api/watch/read', async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id) => ID.test(id)).slice(0, 300) : [];
    if (ids.length === 0) return res.status(400).json({ error: 'No valid ids' });
    await loaded;
    const now = Date.now();
    ids.forEach((id) => { store.read[id] = now; });
    await persist();
    res.json({ ok: true });
  });

  app.delete('/api/watch/read/:id', async (req, res) => {
    if (!ID.test(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
    await loaded;
    delete store.read[req.params.id];
    await persist();
    res.json({ ok: true });
  });

  // ── Summary for the Obsidian note ─────────────────────────────────────────────
  // The URL is always the server's own copy of the item (never client data).

  // One promise per item id, shared by concurrent requests. Complete results are kept a
  // day; failures and partial results (summary without its AI part) 10 min, to retry soon.
  const cachePerItem = () => {
    const entries = new Map(); // id → { promise, at, ok }
    return (id, build) => {
      let entry = entries.get(id);
      if (!entry || Date.now() - entry.at > (entry.ok === true ? DAY : entry.ok === false ? 10 * MIN : Infinity)) {
        const built = build();
        entry = { at: Date.now(), ok: null, promise: built.then((b) => b.result) };
        built.then((b) => { entry.ok = b.complete; }, () => { entry.ok = false; });
        entries.set(id, entry);
        while (entries.size > 200) entries.delete(entries.keys().next().value); // drop the oldest
      }
      return entry.promise;
    };
  };
  const DAY = 24 * 60 * MIN;
  const pages = cachePerItem();
  const summaries = cachePerItem();

  // The page is kept apart from the summary: when only the AI part failed, the retry
  // 10 min later doesn't read the page again
  const readPage = (item) => pages(item.id, () => readArticle(item.url)
    .then((result) => ({ result, complete: true }))
    .catch((err) => {
      console.warn(`⚠️  Veille: lecture de ${item.url} — ${err.message || err.code || err.name}`);
      throw err;
    }));

  // Priority wanted for each item's summary: a prefetch (article opened or saved) waits behind
  // the summaries someone asked for; an explicit "Résumé IA" goes first. Read when the summary
  // reaches the model queue, after the page is read, so a click during the read counts too.
  const summaryPriority = new Map(); // id → PRIORITY
  const summaryKey = (id) => `summary:${id}`;

  // Lead paragraphs + images, plus the AI summary (local model or Claude, see ai-summary.js).
  // The full text only goes to the model, never to the browser.
  const buildSummary = async (item) => {
    const { text, ...article } = await readPage(item);
    if (!aiEnabled()) return { result: article, complete: true };
    try {
      // Read before each call to the model: a long article is several calls, and someone may
      // ask for it (interactive) while its first parts run as a prefetch (background)
      const options = { priority: () => summaryPriority.get(item.id) ?? PRIORITY.background, key: summaryKey(item.id) };
      return { result: { ...article, ai: await summarizeAi({ title: item.title, url: item.url, text }, options) }, complete: true };
    } catch (err) {
      console.warn(`⚠️  Veille: résumé IA de ${item.url} — ${err.message}`);
      return { result: article, complete: false };   // the note keeps the extract
    } finally {
      // Done: a prefetch of the same item tomorrow (cache expired) starts as background again
      summaryPriority.delete(item.id);
    }
  };

  const findItem = async (req, res) => {
    if (!ID.test(req.params.id)) { res.status(400).json({ error: 'Invalid id' }); return null; }
    await loaded;
    const item = snapshot().find((i) => i.id === req.params.id) ?? store.saved.find((i) => i.id === req.params.id);
    if (!item) res.status(404).json({ error: 'Unknown item' });
    return item;
  };

  // ?prefetch=1: the page only reads ahead (article opened or saved), nobody is waiting yet
  app.get('/api/watch/summary/:id', async (req, res) => {
    // Reading the page (10 s) then the model exceeds the default 30 s: local, ~30 s per call and
    // a long article is up to 5 calls (4 parts and the summary); Claude, 20 s and one retry
    res.setTimeout(300_000);
    const item = await findItem(req, res);
    if (!item) return;
    if (req.query.prefetch !== '1') {
      // Someone asks for it: first in line, even if a prefetch already queued it as background
      summaryPriority.set(item.id, PRIORITY.interactive);
      promoteAi(summaryKey(item.id));
    } else if (!summaryPriority.has(item.id)) {
      summaryPriority.set(item.id, PRIORITY.background);
    }
    while (summaryPriority.size > 500) summaryPriority.delete(summaryPriority.keys().next().value);
    try {
      res.json(await summaries(item.id, () => buildSummary(item)));
    } catch {
      res.status(502).json({ error: 'Article unreadable' });
    } finally {
      // Built now or served from the cache: forget the wanted priority either way
      summaryPriority.delete(item.id);
    }
  });

  // Save for later: the server stores its own copy of the item (never client data)
  app.post('/api/watch/saved/:id', async (req, res) => {
    const { id } = req.params;
    if (!ID.test(id)) return res.status(400).json({ error: 'Invalid id' });
    await loaded;
    if (!store.saved.some((i) => i.id === id)) {
      const found = snapshot().find((i) => i.id === id);
      if (!found) return res.status(404).json({ error: 'Unknown item' });
      store.saved = [{ ...found, savedAt: new Date().toISOString() }, ...store.saved].slice(0, 300);
      await persist();
    }
    res.json({ ok: true });
  });

  app.delete('/api/watch/saved/:id', async (req, res) => {
    if (!ID.test(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
    await loaded;
    store.saved = store.saved.filter((i) => i.id !== req.params.id);
    await persist();
    res.json({ ok: true });
  });

  // "Envoyer vers Obsidian" written by the server into the vault's 60-Veille folder (mounted at
  // vaultDir): works where the obsidian:// link doesn't, e.g. inside Obsidian's own Web viewer.
  // Folder and file name come from the server (a known section, the item's own title); only the
  // Markdown body comes from the page, which built it from the summary.
  const NOTE_SECTIONS = new Set([...THEMES.map((t) => t.label), GENERAL_SECTION]);
  app.post('/api/watch/obsidian', async (req, res) => {
    if (!vaultDir) return res.status(503).json({ error: 'Vault not mounted' });
    const { id, section, content } = req.body ?? {};
    if (!ID.test(String(id)) || !NOTE_SECTIONS.has(section) || typeof content !== 'string' || !content || content.length > NOTE_MAX_CHARS) {
      return res.status(400).json({ error: 'Invalid note' });
    }
    await loaded;
    const item = snapshot().find((i) => i.id === id) ?? store.saved.find((i) => i.id === id);
    if (!item) return res.status(404).json({ error: 'Unknown item' });
    const base = `${new Date().toISOString().slice(0, 10)} ${noteFileTitle(item.title)}`;
    const dir = path.join(vaultDir, section);
    try {
      await mkdir(dir, { recursive: true });
      // Never overwrite: like Obsidian, a name already taken gets " 1", " 2"…
      for (let n = 0; n < 50; n++) {
        const name = `${base}${n ? ` ${n}` : ''}.md`;
        try {
          await writeFile(path.join(dir, name), content, { flag: 'wx' });
          return res.json({ ok: true, file: `${section}/${name}` });
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
      res.status(409).json({ error: 'Too many notes with this name' });
    } catch (error) {
      console.error('Obsidian note error:', error.message);
      res.status(500).json({ error: 'Note not written' });
    }
  });
}
