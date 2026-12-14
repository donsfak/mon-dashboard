import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowBigUp, Bookmark, BookmarkCheck, Check, CheckCheck, ChevronDown, FileText, Loader2, MessageSquare,
  Package, RefreshCw, Rss, Sparkles, Star
} from 'lucide-react';
import { useDashboard } from '../../data/context';
import { API_BASE } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { useNow } from '../../lib/hooks';
import { NEW_RELEASE_DAYS, OBSIDIAN_FOLDER, OBSIDIAN_GENERAL_FOLDER, OBSIDIAN_MOC, OBSIDIAN_VAULT, THEME_DOT } from '../../config/watch';
import type { WatchArticle, WatchItem, WatchRelease, WatchSummary } from '../../types';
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

type NoteMode = 'summary' | 'article';

// Note body for "Résumé IA": the AI summary, the images, then the article's opening folded
// away; without AI the opening itself; when the page couldn't be read, the feed excerpt.
const summaryBody = (item: WatchItem, extract: WatchSummary | null) => {
  const images = (extract?.images ?? []).flatMap((i) => [`![${i.alt.replace(/[[\]]/g, '')}](${mdUrl(i.url)})`, '']);
  const lead = extract?.summary ?? [];
  return extract?.ai
    ? ['## Résumé', '', mdParagraph(extract.ai.summary), '',
       ...(extract.ai.keyPoints.length ? ['### Points clés', '', ...extract.ai.keyPoints.map((p) => `- ${p}`), ''] : []),
       ...images,
       ...(lead.length ? ['> [!quote]- Début de l’article', ...lead.flatMap((p, i) => [...(i ? ['>'] : []), `> ${p}`]), ''] : [])]
    : lead.length
      ? ['## Résumé', '', ...lead.flatMap((p) => [mdParagraph(p), '']), ...images]
      : item.excerpt ? [`> ${item.excerpt}`, ''] : [];
};

// Callout at the top of a translated article: says how much of it is actually in French
const translationNotice = (article: WatchArticle) => {
  const { translated, lines } = article;
  if (!translated) return [];
  const left = lines && lines.translated < lines.total ? ` ${lines.translated} lignes sur ${lines.total} traduites, les autres sont restées en version originale.` : '';
  return translated === 'partial'
    ? [`> [!warning] Traduction partielle — le modèle n’a pas répondu jusqu’au bout, la fin est en version originale.${left}`, '']
    : [`> [!info] Traduit automatiquement en français — vérifie les chiffres sur la page d’origine.${left}`, ''];
};

// Note body for "Article complet": the whole article in Markdown
const articleBody = (item: WatchItem, article: WatchArticle | null) =>
  article?.markdown
    ? ['## Article', '',
       ...translationNotice(article),
       article.markdown, '',
       ...(article.truncated ? ['> [!note] Article coupé ici — la suite est sur la page d’origine.', ''] : [])]
    : item.excerpt ? [`> ${item.excerpt}`, ''] : [];

// Obsidian URI: creates "60-Veille/<section>/<date> <title>.md" in the vault and opens it.
// Properties follow the vault's conventions (see "Films MOC"): every note is tagged #veille
// plus #veille/<theme>, and links to the Veille MOC, which lists them all.
const yaml = (v: string) => JSON.stringify(v);   // a JSON string is a valid YAML scalar
const obsidianHref = (item: WatchItem, section: string, body: string[], mode: NoteMode) => {
  const date = new Date().toISOString().slice(0, 10);
  const safe = item.title.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const content = [
    '---',
    'type: veille',
    'tags:',
    '  - veille',
    ...item.themes.map((t) => `  - veille/${t}`),
    `source: ${yaml(item.source)}`,
    `url: ${yaml(item.url)}`,
    item.publishedAt ? `publie: ${item.publishedAt.slice(0, 10)}` : null,
    `created: ${date}`,
    `contenu: ${mode === 'summary' ? 'résumé' : 'article'}`,
    '---',
    '',
    `# ${item.title}`,
    '',
    `[[${OBSIDIAN_MOC}]] · [Lire sur ${item.source}](${mdUrl(item.url)})`,
    '',
    ...body,
    '## Notes',
    ''
  ].filter((l) => l !== null).join('\n');
  const q = new URLSearchParams({ vault: OBSIDIAN_VAULT, file: `${OBSIDIAN_FOLDER}/${section}/${date} ${safe}`, content });
  return `obsidian://new?${q.toString().replace(/\+/g, '%20')}`;
};

// The OS hands the link to Obsidian as one argument (Linux: 128 KiB at most). Accented text
// grows a lot once encoded, so a long article is cut further, at a paragraph, until it fits.
const MAX_URI_LENGTH = 120_000;
const articleHref = (item: WatchItem, section: string, article: WatchArticle | null) => {
  let current = article;
  let href = obsidianHref(item, section, articleBody(item, current), 'article');
  while (current && href.length > MAX_URI_LENGTH) {
    const cut = current.markdown.lastIndexOf('\n\n', Math.floor(current.markdown.length * 0.8));
    current = { markdown: current.markdown.slice(0, Math.max(cut, 0)), truncated: true };
    href = obsidianHref(item, section, articleBody(item, current), 'article');
  }
  return href;
};

// Fetches /api/watch/<mode>/<id> once per item; null when the page couldn't be read.
// A result that keep() refuses (e.g. a partial translation) is still used for the note
// being sent, but the next send asks the server again.
// prefetch: the page reads ahead (article opened or saved); the server then serves it after
// work someone is waiting for. Asking for it later sends a real request even if the prefetch
// is still running, so the server moves it up the model queue.
function createLoader<T>(mode: NoteMode, timeoutMs: number, keep: (value: T | null) => boolean = () => true) {
  const requests = new Map<string, Promise<T | null>>();
  const prefetchOnly = new Set<string>();   // the request in flight is only a prefetch
  const results = new Map<string, T | null>();
  const kept = (id: string) => results.has(id) && keep(results.get(id) ?? null);

  const send = (id: string, prefetch: boolean) => {
    const request: Promise<T | null> = fetch(`${API_BASE}/watch/${mode}/${id}${prefetch ? '?prefetch=1' : ''}`, { signal: AbortSignal.timeout(timeoutMs) })
      .then((r) => (r.ok ? r.json() as Promise<T> : null))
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

// idle, or a note being prepared (loading) / prepared too late to open by itself (ready)
type ObsidianState = { state: 'idle' } | { state: 'loading' | 'ready'; mode: NoteMode; progress?: string };

const NOTE_MODES: { mode: NoteMode; label: string; hint: string; icon: typeof Sparkles }[] = [
  { mode: 'summary', label: 'Résumé IA', hint: 'En français, avec les points clés', icon: Sparkles },
  { mode: 'article', label: 'Article complet', hint: 'Traduit en français · ~1 min pour 5 000 caractères', icon: FileText },
];

// Height of the open menu (two entries + folder line), to pick a direction
const MENU_HEIGHT = 170;

// Obsidian button: a small menu to choose what goes in the note
function ObsidianMenu({ section, obsidian, onSend }: {
  section: string;
  obsidian: ObsidianState;
  onSend: (mode: NoteMode) => void;
}) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // The article tile clips its content (overflow-hidden): on the last rows, open upwards
  const toggle = () => {
    if (!open) {
      const button = root.current?.getBoundingClientRect();
      const tile = root.current?.closest('.tile')?.getBoundingClientRect();
      if (button && tile) {
        const below = tile.bottom - button.bottom;
        setUp(below < MENU_HEIGHT && button.top - tile.top > below);
      }
    }
    setOpen((o) => !o);
  };
  const loading = obsidian.state === 'loading';
  const ready = obsidian.state === 'ready' ? obsidian.mode : null;

  // Close on a click elsewhere or Escape
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={toggle}
        disabled={loading}
        aria-busy={loading}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-500 transition-colors hover:bg-white/10 hover:text-white disabled:cursor-wait ${ready ? 'bg-violet-500/20 ring-1 ring-inset ring-violet-400/50' : ''}`}
        aria-label={`Envoyer vers Obsidian (${section})`}
        title={loading ? (obsidian.mode === 'summary' ? 'Résumé en cours…' : 'Traduction de l’article…') : ready ? 'Note prête — clique pour l’envoyer' : `Envoyer vers Obsidian — ${section}`}
      >
        {loading
          ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          : <img src="/icons/obsidian.svg" alt="" className="h-4 w-4" />}
      </button>
      {open && (
        <div role="menu" aria-label="Contenu de la note" className={`absolute right-0 ${up ? 'bottom-9' : 'top-9'} z-30 w-60 rounded-xl border border-white/10 bg-background p-1.5 shadow-xl shadow-black/40`}>
          {NOTE_MODES.map(({ mode, label, hint, icon: Icon }, i) => (
            <button
              key={mode}
              type="button"
              role="menuitem"
              autoFocus={i === 0}
              onClick={() => { setOpen(false); onSend(mode); }}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/10 focus:bg-white/10 focus:outline-none"
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden />
              <span className="min-w-0">
                <span className="flex items-center gap-2 text-sm font-medium text-white">
                  {label}
                  {ready === mode && <span className="rounded-full bg-emerald-400/15 px-1.5 text-[11px] font-semibold text-emerald-300">prêt</span>}
                </span>
                <span className="block text-xs text-slate-400">{hint}</span>
              </span>
            </button>
          ))}
          <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-slate-500">Dossier : {section}</p>
        </div>
      )}
    </div>
  );
}

function ItemRow({ item, section, read, saved, obsidian, onOpen, onToggleRead, onToggleSaved, onObsidian, themeLabel }: {
  item: WatchItem;
  section: string;   // Obsidian sub-folder
  read: boolean;
  saved: boolean;
  obsidian: ObsidianState;
  onOpen: () => void;
  onToggleRead: () => void;
  onToggleSaved: () => void;
  onObsidian: (mode: NoteMode) => void;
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
          {obsidian.state === 'loading' && (
            <span className="flex items-center gap-1 text-violet-300" role="status">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              {obsidian.mode === 'summary' ? 'Résumé en cours…' : obsidian.progress ? `Traduction ${obsidian.progress}…` : 'Lecture de l’article…'}
            </span>
          )}
          {obsidian.state === 'ready' && <span className="text-emerald-300">Note prête — clique sur l’icône Obsidian</span>}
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
        <ObsidianMenu section={section} obsidian={obsidian} onSend={onObsidian} />
        <button type="button" onClick={onToggleRead} className={action} aria-label={read ? 'Marquer comme non lu' : 'Marquer comme lu'} title={read ? 'Marquer comme non lu' : 'Marquer comme lu'}>
          <Check className={`h-4 w-4 ${read ? 'text-emerald-300' : ''}`} aria-hidden />
        </button>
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
      <button
        type="button"
        onClick={() => void refresh()}
        disabled={busy}
        className="-my-0.5 -mr-1.5 grid h-6 w-6 place-items-center rounded-full text-slate-400 transition-colors hover:bg-white/10 hover:text-white disabled:cursor-wait"
        aria-label="Actualiser la veille"
        title="Actualiser la veille (récupère les flux maintenant)"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden />
      </button>
    </span>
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
    if (next) void loadSummary(item.id, { prefetch: true });
    void post(`/watch/saved/${item.id}`, next ? 'POST' : 'DELETE').then(() => watch.refresh());
  };

  // What goes in the Obsidian note, fetched ahead when possible and kept for the session:
  // the AI summary (~20 s on the local model) or the whole article (~1 s)
  const [loaders] = useState(() => ({
    // A failed summary (or a prefetch given up behind a translation) is asked for again
    summary: createLoader<WatchSummary>('summary', 160_000, (s) => s !== null),
    // Translating a long article on the local model takes several minutes
    article: createLoader<WatchArticle>('article', 20 * 60_000, (a) => !a?.incomplete),
  }));
  const loadSummary = (id: string, options?: { prefetch?: boolean }) => loaders.summary.load(id, options);
  const [obsidianState, setObsidianState] = useState<Record<string, ObsidianState>>({});
  const setObsidian = (id: string, state: ObsidianState) => setObsidianState((s) => ({ ...s, [id]: state }));

  const hrefFor = (item: WatchItem, mode: NoteMode) => {
    const section = sectionOf(item);
    return mode === 'summary'
      ? obsidianHref(item, section, summaryBody(item, loaders.summary.result(item.id)), 'summary')
      : articleHref(item, section, loaders.article.result(item.id));
  };

  const sendToObsidian = async (item: WatchItem, mode: NoteMode) => {
    const loader = loaders[mode];
    if (loader.has(item.id)) {
      setObsidian(item.id, { state: 'idle' });
      openInApp(hrefFor(item, mode));
      return;
    }
    setObsidian(item.id, { state: 'loading', mode });
    // Translation progress ("3/9") while the article is being translated
    const poll = mode === 'article' ? setInterval(() => {
      fetch(`${API_BASE}/watch/article/${item.id}/progress`)
        .then((r) => (r.ok ? r.json() as Promise<{ done: number; total: number }> : null))
        .then((p) => { if (p) setObsidianState((s) => (s[item.id]?.state === 'loading' ? { ...s, [item.id]: { state: 'loading', mode, progress: `${p.done}/${p.total}` } } : s)); })
        .catch(() => {});
    }, 3000) : undefined;
    const [, inTime] = await timed<unknown>(loader.load(item.id)).finally(() => clearInterval(poll));
    // Browsers only open an app (obsidian://) shortly after a click: past that, a second click sends it
    if (inTime) {
      setObsidian(item.id, { state: 'idle' });
      openInApp(hrefFor(item, mode));
    } else {
      setObsidian(item.id, { state: 'ready', mode });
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
                    onOpen={() => { void loadSummary(item.id, { prefetch: true }); if (!isRead(item.id)) markRead([item.id]); }}
                    onToggleRead={() => markRead([item.id], !isRead(item.id))}
                    onToggleSaved={() => toggleSaved(item)}
                    obsidian={obsidianState[item.id] ?? { state: 'idle' }}
                    onObsidian={(mode) => void sendToObsidian(item, mode)}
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
