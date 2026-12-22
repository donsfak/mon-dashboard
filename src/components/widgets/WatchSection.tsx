import { useMemo, useState } from 'react';
import {
  ArrowBigUp, Bookmark, BookmarkCheck, Check, CheckCheck, ChevronDown, FileText, Loader2, MessageSquare,
  Package, RefreshCw, Rss, ShieldAlert, Sparkles, Star
} from 'lucide-react';
import { useDashboard } from '../../data/context';
import { API_BASE, UNAUTHORIZED_EVENT } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { useNow } from '../../lib/hooks';
import { OBSIDIAN_FOLDER, OBSIDIAN_GENERAL_FOLDER, OBSIDIAN_MOC, OBSIDIAN_VAULT, THEME_DOT } from '../../config/watch';
import type { WatchData, WatchItem, WatchSummary } from '../../types';
import { IconButton } from '../ui/IconButton';
import { StackSecurity } from './StackSecurity';
import { StaleBadge } from '../ui/StaleBadge';
import { EmptyMessage, StateMessage } from '../ui/StateMessage';
import { Tile } from '../ui/Tile';

const PAGE = 15;
// Transient user activation lasts ~5 s in browsers: keep a margin
const CLICK_GRACE_MS = 4000;

// Resolves with the value and whether it came within CLICK_GRACE_MS
const timed = async <T,>(promise: Promise<T>): Promise<[T, boolean]> => {
  const started = performance.now();
  const value = await promise;
  return [value, performance.now() - started < CLICK_GRACE_MS];
};
const openInApp = (uri: string) => window.location.assign(uri);

const ago = (iso: string | null | undefined) => (iso ? timeAgo(new Date(iso)) : null);

// "À la une": best of each source first (points / stars, else newest), sources interleaved
// so a busy source like Hacker News doesn't fill the whole page
const interleaveBySource = (items: WatchItem[]) => {
  const groups = new Map<string, WatchItem[]>();
  for (const i of items) groups.set(i.sourceId, [...(groups.get(i.sourceId) ?? []), i]);
  const ranked = [...groups.values()].map((g) => [...g].sort((a, b) =>
    (b.score ?? -1) - (a.score ?? -1) || (b.publishedAt || '').localeCompare(a.publishedAt || '')));
  const out: WatchItem[] = [];
  for (let i = 0; out.length < items.length; i++) ranked.forEach((g) => { if (g[i]) out.push(g[i]); });
  return out;
};

// "Me concerne": news and saved items naming a program installed here, newest first
const concerning = (data: WatchData) => {
  const byId = new Map<string, WatchItem>();
  for (const i of [...data.items, ...data.saved]) if (i.concerns?.length && !byId.has(i.id)) byId.set(i.id, i);
  return [...byId.values()].sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));
};

// A scraped paragraph must stay a paragraph: escape what Markdown would read as a heading, quote or list
const mdParagraph = (s: string) => s.replace(/^(#|>|[-*+] |\d+[.)] )/, '\\$1');
// Spaces and parentheses would end a Markdown link target
const mdUrl = (u: string) => u.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');

// Note body: the AI summary in French, its key points and the article's images. Without
// the AI part (model unavailable), the note says so and keeps the article's opening, in its
// original language; when the page couldn't be read, the feed excerpt.
const summaryBody = (item: WatchItem, extract: WatchSummary | null) => {
  const images = (extract?.images ?? []).flatMap((i) => [`![${i.alt.replace(/[[\]]/g, '')}](${mdUrl(i.url)})`, '']);
  const lead = extract?.summary ?? [];
  if (extract?.ai) {
    return ['## Résumé', '', mdParagraph(extract.ai.summary), '',
      ...(extract.ai.keyPoints.length ? ['### Points clés', '', ...extract.ai.keyPoints.map((p) => `- ${p}`), ''] : []),
      ...images];
  }
  const unavailable = ['> [!warning] Résumé IA indisponible pour le moment — voici le début de l’article, en version originale.', ''];
  if (lead.length) return ['## Résumé', '', ...unavailable, ...lead.flatMap((p) => [mdParagraph(p), '']), ...images];
  return item.excerpt ? [...unavailable, `> ${item.excerpt}`, ''] : unavailable;
};

// Obsidian URI: creates "60-Veille/<section>/<date> <title>.md" in the vault and opens it.
// Properties follow the vault's conventions (see "Films MOC"): every note is tagged #veille
// plus #veille/<theme>, and links to the Veille MOC, which lists them all.
const yaml = (v: string) => JSON.stringify(v);   // a JSON string is a valid YAML scalar
const obsidianNote = (item: WatchItem, extract: WatchSummary | null) => {
  const date = new Date().toISOString().slice(0, 10);
  return [
    '---',
    'type: veille',
    'tags:',
    '  - veille',
    ...item.themes.map((t) => `  - veille/${t}`),
    `source: ${yaml(item.source)}`,
    `url: ${yaml(item.url)}`,
    item.publishedAt ? `publie: ${item.publishedAt.slice(0, 10)}` : null,
    `created: ${date}`,
    '---',
    '',
    `# ${item.title}`,
    '',
    `[[${OBSIDIAN_MOC}]] · [Lire sur ${item.source}](${mdUrl(item.url)})`,
    '',
    ...summaryBody(item, extract),
    '## Notes',
    ''
  ].filter((l) => l !== null).join('\n');
};
// Same file name as the server's (noteFileTitle in server/watch.js)
const obsidianHref = (item: WatchItem, section: string, extract: WatchSummary | null) => {
  const date = new Date().toISOString().slice(0, 10);
  const safe = item.title.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const q = new URLSearchParams({ vault: OBSIDIAN_VAULT, file: `${OBSIDIAN_FOLDER}/${section}/${date} ${safe}`, content: obsidianNote(item, extract) });
  return `obsidian://new?${q.toString().replace(/\+/g, '%20')}`;
};
// Opens a note the server already wrote (file: "<section>/<name>.md")
const obsidianOpenHref = (file: string) => {
  const q = new URLSearchParams({ vault: OBSIDIAN_VAULT, file: `${OBSIDIAN_FOLDER}/${file.replace(/\.md$/, '')}` });
  return `obsidian://open?${q.toString().replace(/\+/g, '%20')}`;
};

// Fetches /api/watch/summary/<id> once per item and keeps it for the session — unless it
// lacks the AI part (model unavailable, page unreadable): then the next send asks again.
// prefetch: the page reads ahead (article opened or saved, pointer on the icon); the server
// serves it after the summaries someone asked for. Asking for it later sends a real request
// even if the prefetch is still running, so the server moves it up the model queue.
function createSummaryLoader() {
  const requests = new Map<string, Promise<WatchSummary | null>>();
  const prefetchOnly = new Set<string>();   // the request in flight is only a prefetch
  const results = new Map<string, WatchSummary | null>();
  const kept = (id: string) => Boolean(results.get(id)?.ai);

  const send = (id: string, prefetch: boolean) => {
    // A bit over the server's 300 s: a long article is several calls to the local model
    const request: Promise<WatchSummary | null> = fetch(`${API_BASE}/watch/summary/${id}${prefetch ? '?prefetch=1' : ''}`, { signal: AbortSignal.timeout(310_000) })
      .then((r) => (r.ok ? r.json() as Promise<WatchSummary> : null))
      .catch(() => null)   // unreadable page: the note gets the feed excerpt instead
      .then((value) => {
        // Only the latest request records its result: a slow prefetch must not overwrite it
        if (requests.get(id) === request) results.set(id, value);
        return value;
      });
    requests.set(id, request);
    if (prefetch) prefetchOnly.add(id); else prefetchOnly.delete(id);
    return request;
  };

  return {
    has: kept,
    result: (id: string) => results.get(id) ?? null,
    load: (id: string, { prefetch = false } = {}) => {
      const request = requests.get(id);
      const stale = results.has(id) && !kept(id);
      const upgrade = !prefetch && prefetchOnly.has(id) && !results.has(id);
      return !request || stale || upgrade ? send(id, prefetch) : request;
    }
  };
}

const post = (path: string, method: 'POST' | 'DELETE' = 'POST', body?: unknown) =>
  fetch(`${API_BASE}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });

// ── Articles ─────────────────────────────────────────────────────────────────

// idle, or a summary being prepared (loading) / prepared too late to open by itself (ready)
type ObsidianState = 'idle' | 'loading' | 'ready';

function ItemRow({ item, section, read, saved, obsidian, onOpen, onToggleRead, onToggleSaved, onObsidian, onObsidianHint, themeLabel }: {
  item: WatchItem;
  section: string;   // Obsidian sub-folder
  read: boolean;
  saved: boolean;
  obsidian: ObsidianState;
  onOpen: () => void;
  onToggleRead: () => void;
  onToggleSaved: () => void;
  onObsidian: () => void;
  onObsidianHint: () => void;   // pointer / focus on the button: start the summary
  themeLabel: (id: string) => string;
}) {
  const theme = item.themes[0];
  return (
    <li className={`group flex gap-3 rounded-2xl px-3 py-3 transition-colors hover:bg-surface-1 ${read ? 'opacity-55' : ''}`}>
      <span aria-hidden className={`mt-2 h-2 w-2 shrink-0 rounded-full ${theme ? THEME_DOT[theme] ?? 'bg-slate-500' : 'bg-slate-500'}`} title={theme ? themeLabel(theme) : undefined} />
      <div className="min-w-0 flex-1">
        <a
          href={item.url}
          target="_blank"
          rel="noreferrer"
          onClick={onOpen}
          className={`line-clamp-2 font-medium leading-snug transition-colors hover:text-violet-300 ${read ? 'text-slate-400' : 'text-white'}`}
        >
          {item.kind === 'repo' && <Package className="mr-1.5 inline h-4 w-4 -translate-y-px text-slate-500" aria-hidden />}
          {item.kind === 'paper' && <FileText className="mr-1.5 inline h-4 w-4 -translate-y-px text-slate-500" aria-hidden />}
          {item.title}
        </a>
        {item.excerpt && <p className="mt-0.5 line-clamp-1 text-sm text-slate-500">{item.excerpt}</p>}
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
          <span className="font-medium text-slate-400">{item.source}</span>
          {item.publishedAt && <span>{ago(item.publishedAt)}</span>}
          {item.concerns?.length ? (
            <span className="flex items-center gap-1 rounded-md bg-violet-500/15 px-1.5 py-0.5 text-2xs font-medium text-violet-200 ring-1 ring-inset ring-violet-400/30" title="Cite un logiciel installé sur ce serveur">
              <ShieldAlert className="h-3 w-3" aria-hidden />Me concerne : {item.concerns.join(', ')}
            </span>
          ) : null}
          {obsidian === 'loading' && (
            <span className="flex items-center gap-1 text-violet-300" role="status">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />Résumé en cours…
            </span>
          )}
          {obsidian === 'ready' && <span className="text-emerald-300">Note prête — clique sur l’icône Obsidian</span>}
          {item.kind === 'repo' && item.score != null && (
            <span className="flex items-center gap-1"><Star className="h-3 w-3" aria-hidden />{item.score.toLocaleString('fr-FR')}</span>
          )}
          {item.kind === 'repo' && item.language && <span>{item.language}</span>}
          {item.kind !== 'repo' && item.score != null && (
            <span className="flex items-center gap-1"><ArrowBigUp className="h-3.5 w-3.5" aria-hidden />{item.score}</span>
          )}
          {item.commentsUrl && (
            <a href={item.commentsUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-violet-300">
              <MessageSquare className="h-3 w-3" aria-hidden />{item.comments ?? 0}
            </a>
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-start gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
        <IconButton onClick={onToggleSaved} label={saved ? 'Retirer de « À lire plus tard »' : 'Lire plus tard'}>
          {saved ? <BookmarkCheck className="h-4 w-4 text-amber-300" aria-hidden /> : <Bookmark className="h-4 w-4" aria-hidden />}
        </IconButton>
        <IconButton
          onClick={onObsidian}
          onPointerEnter={onObsidianHint}
          onFocus={onObsidianHint}
          busy={obsidian === 'loading'}
          className={obsidian === 'ready' ? 'bg-violet-500/20 ring-1 ring-inset ring-violet-400/50' : ''}
          label={obsidian === 'ready' ? `Résumé prêt — envoyer vers Obsidian (${section})` : `Envoyer le résumé vers Obsidian (${section})`}
          title={obsidian === 'loading' ? 'Résumé en cours…' : obsidian === 'ready' ? `Résumé prêt — clique pour l’envoyer (${section})` : `Envoyer le résumé vers Obsidian — ${section}`}
        >
          {obsidian === 'loading'
            ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            : <img src="/icons/obsidian.svg" alt="" className="h-4 w-4" />}
        </IconButton>
        <IconButton onClick={onToggleRead} label={read ? 'Marquer comme non lu' : 'Marquer comme lu'}>
          <Check className={`h-4 w-4 ${read ? 'text-emerald-300' : ''}`} aria-hidden />
        </IconButton>
      </div>
    </li>
  );
}

// ── Refresh (section header) ───────────────────────────────────────────────────

// Age of the freshest feed, and a button that has the server fetch the feeds now
export function WatchRefresh() {
  const { watch } = useDashboard();
  useNow(30_000);   // keeps "il y a … min" current
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const newest = Math.max(0, ...(watch.data?.sources ?? []).map((s) => (s.fetchedAt ? Date.parse(s.fetchedAt) : 0)));

  const refresh = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const r = await fetch(`${API_BASE}/watch/refresh`, { method: 'POST', signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await watch.refresh();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="flex items-center gap-2">
      <span className={failed ? 'text-rose-300' : undefined}>
        {failed ? 'Actualisation impossible' : busy ? 'Actualisation…' : newest ? `Flux mis à jour ${timeAgo(new Date(newest))}` : 'Flux en cours de chargement'}
      </span>
      <IconButton
        onClick={() => void refresh()}
        busy={busy}
        icon={RefreshCw}
        size="xs"
        shape="round"
        className="-my-0.5 -mr-1.5"
        label="Actualiser la veille"
        title="Actualiser la veille (récupère les flux maintenant)"
      />
    </span>
  );
}

// ── Section ──────────────────────────────────────────────────────────────────

export function WatchSection() {
  const { watch, stack } = useDashboard();
  const data = watch.data;
  const [tab, setTab] = useState('une');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  // Optimistic overrides until the next poll confirms them
  const [readOverride, setReadOverride] = useState<Record<string, boolean>>({});
  const [savedOverride, setSavedOverride] = useState<Record<string, boolean>>({});

  const readSet = useMemo(() => new Set(data?.read ?? []), [data?.read]);
  const savedSet = useMemo(() => new Set((data?.saved ?? []).map((i) => i.id)), [data?.saved]);
  const isRead = (id: string) => readOverride[id] ?? readSet.has(id);
  const isSaved = (id: string) => savedOverride[id] ?? savedSet.has(id);

  const tabs = useMemo(() => {
    if (!data) return [];
    const byTheme = (id: string) => data.items.filter((i) => i.themes.includes(id));
    return [
      { id: 'une', label: 'À la une', icon: Sparkles, items: interleaveBySource(data.items.filter((i) => i.featured)) },
      // The flaws touching the software running here (StackSecurity), then the news naming it
      { id: 'stack', label: 'Me concerne', icon: ShieldAlert, items: concerning(data) },
      ...data.themes.map((t) => ({ id: t.id, label: t.label, icon: null, items: byTheme(t.id) })),
      { id: 'saved', label: 'À lire plus tard', icon: Bookmark, items: data.saved }
    ];
  }, [data]);

  const current = tabs.find((t) => t.id === tab) ?? tabs[0];
  const visible = (current?.items ?? []).filter((i) => !unreadOnly || !isRead(i.id));
  const unreadCount = (items: WatchItem[]) => items.filter((i) => !isRead(i.id)).length;
  const themeLabel = (id: string) => data?.themes.find((t) => t.id === id)?.label ?? id;
  // Section an item goes to in Obsidian: the open theme tab, else the item's own theme
  const sectionOf = (item: WatchItem) => {
    const theme = data?.themes.some((t) => t.id === current?.id) ? current!.id : item.themes[0];
    return theme ? themeLabel(theme) : OBSIDIAN_GENERAL_FOLDER;
  };

  // The page shows a change at once, then sends it. If the server didn't record it (offline,
  // restarting, error), the change is undone, so the page shows what is saved, not what was
  // hoped for — else an item "saved for later" vanished after a reload. An expired session
  // goes back to the login screen.
  const forget = (ids: string[]) => (o: Record<string, boolean>) => {
    const next = { ...o };
    for (const id of ids) delete next[id];
    return next;
  };
  const send = async (request: () => Promise<Response>, undo: () => void) => {
    try {
      const res = await request();
      if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
      if (!res.ok) undo();
    } catch {
      undo();
    }
    void watch.refresh();
  };

  const markRead = (ids: string[], value = true) => {
    setReadOverride((o) => ({ ...o, ...Object.fromEntries(ids.map((id) => [id, value])) }));
    void send(
      () => (value ? post('/watch/read', 'POST', { ids }) : post(`/watch/read/${ids[0]}`, 'DELETE')),
      () => setReadOverride(forget(ids))
    );
  };
  const toggleSaved = (item: WatchItem) => {
    const next = !isSaved(item.id);
    setSavedOverride((o) => ({ ...o, [item.id]: next }));
    if (next) void loadSummary(item.id, { prefetch: true });
    void send(() => post(`/watch/saved/${item.id}`, next ? 'POST' : 'DELETE'), () => setSavedOverride(forget([item.id])));
  };

  // AI summaries for Obsidian (~20 s on the local model), kept for the session
  const [summaries] = useState(createSummaryLoader);
  const loadSummary = (id: string, options?: { prefetch?: boolean }) => summaries.load(id, options);
  const [obsidianState, setObsidianState] = useState<Record<string, ObsidianState>>({});
  const setObsidian = (id: string, state: ObsidianState) => setObsidianState((s) => ({ ...s, [id]: state }));

  // The server writes the note into the vault when it's mounted — that also works inside
  // Obsidian's Web viewer, which ignores obsidian:// links — then the app opens it (after a
  // short wait, so Obsidian has seen the new file). Otherwise the obsidian://new link creates it.
  const deliver = async (item: WatchItem) => {
    const section = sectionOf(item);
    const extract = summaries.result(item.id);
    try {
      const res = await post('/watch/obsidian', 'POST', { id: item.id, section, content: obsidianNote(item, extract) });
      if (res.ok) {
        const { file } = await res.json() as { file: string };
        setTimeout(() => openInApp(obsidianOpenHref(file)), 600);
        return;
      }
    } catch {
      // Server unreachable: the link below still creates the note from a browser
    }
    openInApp(obsidianHref(item, section, extract));
  };

  const sendToObsidian = async (item: WatchItem) => {
    if (summaries.has(item.id)) {
      setObsidian(item.id, 'idle');
      await deliver(item);
      return;
    }
    setObsidian(item.id, 'loading');
    const [, inTime] = await timed(summaries.load(item.id));
    // Browsers only open an app (obsidian://) shortly after a click: past that, a second click sends it
    if (inTime) {
      setObsidian(item.id, 'idle');
      await deliver(item);
    } else {
      setObsidian(item.id, 'ready');
    }
  };

  const sourcesOk = data?.sources.filter((s) => s.ok).length ?? 0;

  if (!data) {
    return <Tile><StateMessage state={watch.state} service="Veille" /></Tile>;
  }

  return (
    <div className="space-y-5">
      {/* Tabs */}
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="tablist" aria-label="Thèmes de veille">
        {tabs.map((t) => {
          const unread = unreadCount(t.items);
          const affected = t.id === 'stack' ? (stack.data?.software ?? []).filter((s) => s.status === 'affected').length : 0;
          const active = t.id === current?.id;
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => { setTab(t.id); setLimit(PAGE); }}
              className={`flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${
                active ? 'border-violet-400/40 bg-violet-500/15 text-white' : 'border-line bg-surface-1 text-slate-400 hover:text-white'
              }`}
            >
              {Icon ? <Icon className="h-3.5 w-3.5" aria-hidden /> : <span aria-hidden className={`h-2 w-2 rounded-full ${THEME_DOT[t.id] ?? 'bg-slate-500'}`} />}
              {t.label}
              {unread > 0 && <span className="rounded-full bg-white/10 px-1.5 text-xs tabular-nums text-slate-300">{unread}</span>}
              {affected > 0 && (
                <span className="rounded-full bg-rose-500/20 px-1.5 text-xs tabular-nums text-rose-300" title={`${affected} logiciel(s) touché(s) par une faille`}>{affected}</span>
              )}
            </button>
          );
        })}
      </div>

      {current?.id === 'stack' && (
        <Tile className="!p-3 sm:!p-4">
          <StackSecurity stack={stack} />
        </Tile>
      )}

      {(current?.id !== 'stack' || current.items.length > 0) && (
        <Tile className="!p-3 sm:!p-4">
          {current?.id === 'stack' && (
            <h3 className="mb-1 flex items-center gap-2 px-2 pt-1 text-sm font-semibold text-violet-200">
              <Rss className="h-4 w-4" aria-hidden />Dans l’actualité
            </h3>
          )}
          {/* Toolbar */}
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-2">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-400">
              <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} className="h-4 w-4 accent-violet-500" />
              Non lus seulement
            </label>
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <StaleBadge source={watch} />
              <span className="flex items-center gap-1" title={data.sources.filter((s) => !s.ok).map((s) => s.label).join(', ') || undefined}>
                <Rss className="h-3.5 w-3.5" aria-hidden />{sourcesOk}/{data.sources.length} sources
              </span>
              {visible.some((i) => !isRead(i.id)) && (
                <button
                  type="button"
                  onClick={() => markRead(visible.slice(0, limit).filter((i) => !isRead(i.id)).map((i) => i.id))}
                  className="flex items-center gap-1 rounded-lg px-2 py-1 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden />Tout marquer comme lu
                </button>
              )}
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="p-2">
              <EmptyMessage>{current?.id === 'saved' ? 'Rien à lire plus tard' : unreadOnly ? 'Tout est lu ici' : 'Aucun article pour le moment'}</EmptyMessage>
            </div>
          ) : (
            <>
              <ul className="divide-y divide-line">
                {visible.slice(0, limit).map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    section={sectionOf(item)}
                    read={isRead(item.id)}
                    saved={isSaved(item.id)}
                    // Reading or saving an article often comes before sending it to Obsidian: start its summary now
                    onOpen={() => { void loadSummary(item.id, { prefetch: true }); if (!isRead(item.id)) markRead([item.id]); }}
                    onToggleRead={() => markRead([item.id], !isRead(item.id))}
                    onToggleSaved={() => toggleSaved(item)}
                    obsidian={obsidianState[item.id] ?? 'idle'}
                    onObsidian={() => void sendToObsidian(item)}
                    onObsidianHint={() => void loadSummary(item.id, { prefetch: true })}
                    themeLabel={themeLabel}
                  />
                ))}
              </ul>
              {visible.length > limit && (
                <button
                  type="button"
                  onClick={() => setLimit((l) => l + PAGE)}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-sm text-slate-400 transition-colors hover:bg-surface-2 hover:text-white"
                >
                  <ChevronDown className="h-4 w-4" aria-hidden />Afficher plus ({visible.length - limit})
                </button>
              )}
            </>
          )}
        </Tile>
      )}
    </div>
  );
}
