import { useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowBigUp, Bookmark, BookmarkCheck, Check, CheckCheck, ChevronDown, FileText, Loader2, MessageSquare,
  Package, Rss, Sparkles, Star
} from 'lucide-react';
import { useDashboard } from '../../data/context';
import { API_BASE } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { useNow } from '../../lib/hooks';
import { NEW_RELEASE_DAYS, OBSIDIAN_FOLDER, OBSIDIAN_GENERAL_FOLDER, OBSIDIAN_VAULT, THEME_DOT } from '../../config/watch';
import type { WatchItem, WatchRelease, WatchSummary } from '../../types';
import { fadeUp } from '../ui/motion';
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
const DAY = 24 * 60 * 60 * 1000;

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

// A scraped paragraph must stay a paragraph: escape what Markdown would read as a heading, quote or list
const mdParagraph = (s: string) => s.replace(/^(#|>|[-*+] |\d+[.)] )/, '\\$1');
// Spaces and parentheses would end a Markdown link target
const mdUrl = (u: string) => u.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');

// Obsidian URI: creates "60-Veille/<section>/<date> <title>.md" in the vault and opens it.
// With Claude's summary when available, else the article's opening, else the feed excerpt.
const obsidianHref = (item: WatchItem, section: string, extract: WatchSummary | null) => {
  const date = new Date().toISOString().slice(0, 10);
  const safe = item.title.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const images = (extract?.images ?? []).flatMap((i) => [`![${i.alt.replace(/[[\]]/g, '')}](${mdUrl(i.url)})`, '']);
  const lead = extract?.summary ?? [];
  const summary = extract?.ai
    // Claude's summary, the images, then the article's opening folded away (Obsidian callout)
    ? ['## Résumé', '', mdParagraph(extract.ai.summary), '',
       ...(extract.ai.keyPoints.length ? ['### Points clés', '', ...extract.ai.keyPoints.map((p) => `- ${p}`), ''] : []),
       ...images,
       ...(lead.length ? ['> [!quote]- Début de l’article', ...lead.flatMap((p, i) => [...(i ? ['>'] : []), `> ${p}`]), ''] : [])]
    : lead.length
      ? ['## Résumé', '', ...lead.flatMap((p) => [mdParagraph(p), '']), ...images]
      : item.excerpt ? [`> ${item.excerpt}`, ''] : [];
  const content = [
    `# ${item.title}`,
    '',
    `- Source : ${item.source}`,
    `- Lien : ${item.url}`,
    item.publishedAt ? `- Publié : ${item.publishedAt.slice(0, 10)}` : null,
    `- Thèmes : #veille ${item.themes.map((t) => `#${t}`).join(' ')}`,
    '',
    ...summary,
    '## Notes',
    ''
  ].filter((l) => l !== null).join('\n');
  const q = new URLSearchParams({ vault: OBSIDIAN_VAULT, file: `${OBSIDIAN_FOLDER}/${section}/${date} ${safe}`, content });
  return `obsidian://new?${q.toString().replace(/\+/g, '%20')}`;
};

const post = (path: string, method: 'POST' | 'DELETE' = 'POST', body?: unknown) =>
  fetch(`${API_BASE}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });

// ── Stack releases ───────────────────────────────────────────────────────────

function ReleaseTile({ r, now }: { r: WatchRelease; now: number }) {
  const isNew = r.publishedAt ? now - new Date(r.publishedAt).getTime() < NEW_RELEASE_DAYS * DAY : false;
  const isMajor = /^\d+\.0(\.0)?$/.test(r.version);
  return (
    <motion.a
      variants={fadeUp}
      href={r.url}
      target="_blank"
      rel="noreferrer"
      className="tile tile-interactive group flex items-center gap-4 !p-4"
    >
      <img src={r.logo} alt="" aria-hidden className="pointer-events-none absolute -right-6 -bottom-6 h-24 w-24 -rotate-12 object-contain opacity-[0.1] transition-opacity group-hover:opacity-20" />
      <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/[0.06] ring-1 ring-inset ring-white/10">
        <img src={r.logo} alt="" className="h-6 w-6 object-contain" />
      </span>
      <div className="relative min-w-0 flex-1">
        <p className="truncate text-sm text-slate-400">{r.name}</p>
        <p className="font-display text-lg font-semibold tabular-nums text-white">{r.version}</p>
        <p className="text-xs text-slate-500">{ago(r.publishedAt)}</p>
      </div>
      <div className="relative flex flex-col items-end gap-1">
        {isNew && <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300 ring-1 ring-inset ring-emerald-400/30">Nouveau</span>}
        {isMajor && <span className="rounded-full bg-violet-400/15 px-2 py-0.5 text-[11px] font-semibold text-violet-300 ring-1 ring-inset ring-violet-400/30">Majeure</span>}
      </div>
    </motion.a>
  );
}

// ── Articles ─────────────────────────────────────────────────────────────────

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
  onObsidianHint: () => void;   // pointer / focus on the button: start reading the article
  themeLabel: (id: string) => string;
}) {
  const action = 'grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-500 transition-colors hover:bg-white/10 hover:text-white';
  const theme = item.themes[0];
  return (
    <li className={`group flex gap-3 rounded-2xl px-3 py-3 transition-colors hover:bg-white/[0.04] ${read ? 'opacity-55' : ''}`}>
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
        <button type="button" onClick={onToggleSaved} className={action} aria-label={saved ? 'Retirer de « À lire plus tard »' : 'Lire plus tard'} title={saved ? 'Retirer de « À lire plus tard »' : 'Lire plus tard'}>
          {saved ? <BookmarkCheck className="h-4 w-4 text-amber-300" aria-hidden /> : <Bookmark className="h-4 w-4" aria-hidden />}
        </button>
        <button
          type="button"
          onClick={onObsidian}
          onPointerEnter={onObsidianHint}
          onFocus={onObsidianHint}
          disabled={obsidian === 'loading'}
          aria-busy={obsidian === 'loading'}
          className={`${action} disabled:cursor-wait ${obsidian === 'ready' ? 'bg-violet-500/20 ring-1 ring-inset ring-violet-400/50' : ''}`}
          aria-label={obsidian === 'ready' ? `Résumé prêt — envoyer vers Obsidian (${section})` : `Envoyer vers Obsidian avec un résumé (${section})`}
          title={obsidian === 'loading' ? 'Lecture de l’article…' : obsidian === 'ready' ? `Résumé prêt — clique pour envoyer vers Obsidian (${section})` : `Envoyer vers Obsidian — ${section}`}
        >
          {obsidian === 'loading'
            ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            : <img src="/icons/obsidian.svg" alt="" className="h-4 w-4" />}
        </button>
        <button type="button" onClick={onToggleRead} className={action} aria-label={read ? 'Marquer comme non lu' : 'Marquer comme lu'} title={read ? 'Marquer comme non lu' : 'Marquer comme lu'}>
          <Check className={`h-4 w-4 ${read ? 'text-emerald-300' : ''}`} aria-hidden />
        </button>
      </div>
    </li>
  );
}

// ── Section ──────────────────────────────────────────────────────────────────

export function WatchSection() {
  const { watch } = useDashboard();
  const data = watch.data;
  const now = useNow(60_000).getTime();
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
      { id: 'stack', label: 'Ma stack', icon: Package, items: [] as WatchItem[] },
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

  const markRead = (ids: string[], value = true) => {
    setReadOverride((o) => ({ ...o, ...Object.fromEntries(ids.map((id) => [id, value])) }));
    const req = value ? post('/watch/read', 'POST', { ids }) : post(`/watch/read/${ids[0]}`, 'DELETE');
    void req.then(() => watch.refresh());
  };
  const toggleSaved = (item: WatchItem) => {
    const next = !isSaved(item.id);
    setSavedOverride((o) => ({ ...o, [item.id]: next }));
    if (next) void loadSummary(item.id);
    void post(`/watch/saved/${item.id}`, next ? 'POST' : 'DELETE').then(() => watch.refresh());
  };

  // Article summaries for Obsidian: fetched on hover (or on click), kept for the session
  const summaryRequests = useRef(new Map<string, Promise<WatchSummary | null>>());
  const summaryResults = useRef(new Map<string, WatchSummary | null>());
  const [obsidianState, setObsidianState] = useState<Record<string, ObsidianState>>({});
  const setObsidian = (id: string, state: ObsidianState) => setObsidianState((s) => ({ ...s, [id]: state }));

  const loadSummary = (id: string) => {
    let request = summaryRequests.current.get(id);
    if (!request) {
      // The server reads the page then asks the model (local: ~20-30 s, up to 2 min on first load)
      request = fetch(`${API_BASE}/watch/summary/${id}`, { signal: AbortSignal.timeout(160_000) })
        .then((r) => (r.ok ? r.json() as Promise<WatchSummary> : null))
        .catch(() => null)   // unreadable page: the note gets the feed excerpt instead
        .then((summary) => { summaryResults.current.set(id, summary); return summary; });
      summaryRequests.current.set(id, request);
    }
    return request;
  };

  const sendToObsidian = async (item: WatchItem) => {
    const section = sectionOf(item);
    if (summaryResults.current.has(item.id)) {
      setObsidian(item.id, 'idle');
      openInApp(obsidianHref(item, section, summaryResults.current.get(item.id) ?? null));
      return;
    }
    setObsidian(item.id, 'loading');
    const [summary, inTime] = await timed(loadSummary(item.id));
    // Browsers only open an app (obsidian://) shortly after a click: past that, a second click sends it
    if (inTime) {
      setObsidian(item.id, 'idle');
      openInApp(obsidianHref(item, section, summary));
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
          const unread = t.id === 'stack' ? 0 : unreadCount(t.items);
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
                active ? 'border-violet-400/40 bg-violet-500/15 text-white' : 'border-white/[0.07] bg-white/[0.03] text-slate-400 hover:text-white'
              }`}
            >
              {Icon ? <Icon className="h-3.5 w-3.5" aria-hidden /> : <span aria-hidden className={`h-2 w-2 rounded-full ${THEME_DOT[t.id] ?? 'bg-slate-500'}`} />}
              {t.label}
              {unread > 0 && <span className="rounded-full bg-white/10 px-1.5 text-xs tabular-nums text-slate-300">{unread}</span>}
            </button>
          );
        })}
      </div>

      {current?.id === 'stack' ? (
        data.releases.length === 0 ? (
          <Tile><EmptyMessage>Versions en cours de récupération…</EmptyMessage></Tile>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[...data.releases]
              .sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''))
              .map((r) => <ReleaseTile key={r.name} r={r} now={now} />)}
          </div>
        )
      ) : (
        <Tile className="!p-3 sm:!p-4">
          {/* Toolbar */}
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-2">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-400">
              <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} className="h-4 w-4 accent-violet-500" />
              Non lus seulement
            </label>
            <div className="flex items-center gap-3 text-xs text-slate-500">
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
              <ul className="divide-y divide-white/[0.04]">
                {visible.slice(0, limit).map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    section={sectionOf(item)}
                    read={isRead(item.id)}
                    saved={isSaved(item.id)}
                    // Reading or saving an article often comes before sending it to Obsidian: start its summary now
                    onOpen={() => { void loadSummary(item.id); if (!isRead(item.id)) markRead([item.id]); }}
                    onToggleRead={() => markRead([item.id], !isRead(item.id))}
                    onToggleSaved={() => toggleSaved(item)}
                    obsidian={obsidianState[item.id] ?? 'idle'}
                    onObsidian={() => void sendToObsidian(item)}
                    onObsidianHint={() => void loadSummary(item.id)}
                    themeLabel={themeLabel}
                  />
                ))}
              </ul>
              {visible.length > limit && (
                <button
                  type="button"
                  onClick={() => setLimit((l) => l + PAGE)}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-sm text-slate-400 transition-colors hover:bg-white/[0.05] hover:text-white"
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
