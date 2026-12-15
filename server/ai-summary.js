// AI summary of a Veille article, in French, for the Obsidian note.
// Local model (Ollama, on the server's GPU) when OLLAMA_URL is set, else Claude when
// ANTHROPIC_API_KEY is set; with neither, notes keep the extracted lead paragraphs.

import Anthropic from '@anthropic-ai/sdk';
import { onLocalModel, PRIORITY } from './model-queue.js';

// Override with WATCH_SUMMARY_MODEL (e.g. a cheaper model) in .env
const DEFAULT_MODEL = 'claude-opus-5';
// Chosen over qwen3:4b on real articles: better French, no invented facts, no timeouts
const DEFAULT_LOCAL_MODEL = 'ministral-3:3b';
// Claude: cost guard, ~25k tokens. Local: the article must fit the 8k-token context
// with the prompt and the answer. Longer pages are cut and the model is told so.
const MAX_INPUT_CHARS = 100_000;
const MAX_LOCAL_INPUT_CHARS = 20_000;

const SYSTEM = `Tu résumes des articles de veille technologique pour des notes Obsidian personnelles.
Écris en français, même si l'article est dans une autre langue. Garde les noms propres, noms de produits et termes techniques usuels tels quels.
Le résumé tient en 3 à 5 phrases : ce qui s'est passé ou ce qui est proposé, pourquoi c'est important, et le chiffre ou fait clé s'il y en a un.
Les points clés sont 3 à 5 éléments courts et concrets, sans répéter le résumé mot pour mot.
Ne t'appuie que sur le texte fourni ; si l'article est trop maigre pour un vrai résumé, dis-le brièvement dans le résumé.
N'écris jamais de guillemets droits (") dans le texte : pour citer un mot ou un nom, utilise les guillemets français « ».
Ignore les publicités, encarts promotionnels et invitations (webinaire, newsletter, démo) mêlés au texte : n'en parle pas et ne les commente pas, ne dis pas non plus qu'ils sont hors sujet.`;

// Local model: plain Markdown rather than JSON. Constrained to a JSON schema, ministral-3:3b
// breaks its own answers: it quotes with straight quotes it doesn't escape (style "slop"), and
// the schema reads that quote as the end of the text, cutting the sentence; it also closes the
// key point list early. On the same 20 real articles (2026-12-15): JSON gave 3 answers out of
// 17 with a single key point; Markdown gave 5 key points every time (18/18) and no cut summary,
// for ~7 s more on average (34 s vs 27 s).
const LOCAL_FORMAT = `Réponds uniquement dans ce format Markdown, sans rien avant ni après :
## Résumé
<le résumé, 3 à 5 phrases, en un seul paragraphe>

## Points clés
- <point clé>
- <point clé>
- <point clé>`;
// The answer is short: past this, the model is writing something else (a tutorial…)
const LOCAL_MAX_TOKENS = 1024;

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Résumé en français, 3 à 5 phrases' },
    keyPoints: { type: 'array', items: { type: 'string' }, description: '3 à 5 points clés en français' }
  },
  required: ['summary', 'keyPoints'],
  additionalProperties: false
};

const userMessage = ({ title, url, text }, maxChars) => {
  const body = text.length > maxChars ? `${text.slice(0, maxChars)}\n\n[Article tronqué ici]` : text;
  return `Titre : ${title}\nURL : ${url}\n\n<article>\n${body}\n</article>`;
};

// Marks that close what came before a sentence end: » ) ] ** and the English quotes ” ’
const CLOSERS = '[»)\\]*”’]*';
// A sentence ends with . ! ? or …, then its closing marks, then the end of the text or the start
// of the next sentence: a capital, a number, «, “, ( or **, or a name such as iOS or macOS
// ("ex. : …" or "2.6" aren't sentence ends)
const SENTENCE_END = new RegExp(`[.!?…]${CLOSERS}(?=\\s*$|\\s+(?:[A-ZÀ-ÖØ-Þ«“(*\\d]|\\p{Ll}+\\p{Lu}))`, 'gu');
// A period after an abbreviation doesn't end the sentence. Some never end one ("ex. :", "fig.
// 3", "le Dr. Smith"); months don't before a number or at the very end, where the text was cut
// ("le 3 déc. 2026", but "en sept. Il…"); "M." is a title unless it follows a number ("M.
// Dupont", but "180 M."); a single capital before a name or at the very end is an initial
// ("Simon W. Willison"); "1." after a colon numbers a list ("étapes : 1. Mettre…"). Unit
// symbols take no period ("30 min 20 s"): "5 min." ends a sentence. When in doubt — "le plan
// B. Le…", or a text ending with "W." or "déc." — it counts as an abbreviation: a cut text then
// loses one more sentence rather than keeping a broken one.
const ALWAYS_ABBREVIATION = /(?:^|[\s('’])(?:ex|cf|env|vs|p|n°|fig|art|vol|chap|réf|Dr|Pr|St)$/u;
const MONTH = /(?:^|[\s('’])(?:janv|févr|avr|juil|sept|oct|nov|déc)$/u;
const TITLE = /(?:^|(?<!\d)\s|\()M$/u;
const INITIAL = /(?:^|(?<!\d)\s|\()\p{Lu}$/u;
const LIST_NUMBER = /(?:^|:\s*)\d{1,2}$/u;
// before: the text up to the period; after: the text after it
const isAbbreviation = (before, after) => ALWAYS_ABBREVIATION.test(before) || TITLE.test(before)
  || LIST_NUMBER.test(before)
  || (INITIAL.test(before) && /^\s*(?:\p{Lu}|$)/u.test(after))
  || (MONTH.test(before) && /^\s*(?:\d|$)/.test(after));
const count = (s, mark) => s.split(mark).length - 1;
// What a cut can leave after the last word: spaces, punctuation, or marks being opened
const DANGLING = /[\s,;:–(«“*-]+$/u;
// A mark opened and never closed: the straight quote usually comes right after **, (, « or “
// (**"Opération Dystopie"**), so the cut ends there
const unbalanced = (s) => count(s, '**') % 2 === 1 || count(s, '(') > count(s, ')')
  || count(s, '«') > count(s, '»') || count(s, '“') > count(s, '”');
// A complete answer ends like a sentence. All 29 real summaries checked did; a text ending
// otherwise was cut, even right after a word that could close a sentence ("(Pro)", "20 %",
// "**Astra**"): the two can't be told apart, and losing one sentence beats keeping a broken one.
const FINAL_PUNCTUATION = new RegExp(`[.!?…]${CLOSERS}$`, 'u');
const finished = (s) => {
  const m = s.match(FINAL_PUNCTUATION);
  return Boolean(m) && !(s[m.index] === '.' && isAbbreviation(s.slice(0, m.index), '')) && !unbalanced(s);
};
// Marks the fragment fallback closes, in reverse order of opening
const CLOSING = { '(': ')', '«': ' »', '“': '”' };

// The local model sometimes stops a sentence midway: with the JSON schema, a straight quote it
// meant as text («modes "Ultra"») closes the string. Keep only the complete sentences then.
export const completeSentences = (text) => {
  const t = text.trim();
  if (finished(t)) return t;
  // Cut right after a finished sentence, on what the next one was opening: "… semaines. (**"
  const bare = t.replace(DANGLING, '');
  if (finished(bare)) return bare;
  // Last sentence end, without the marks left after the cut ("en sept. **" ends with "sept.")
  let end = 0;
  for (const m of bare.matchAll(SENTENCE_END)) {
    if (m[0][0] !== '.' || !isAbbreviation(bare.slice(0, m.index), bare.slice(m.index + m[0].length))) end = m.index + m[0].length;
  }
  if (end > 0) return bare.slice(0, end);   // all of it when only a mark earlier is unbalanced
  // Not even one complete sentence: keep the fragment, marked as cut, its marks closed in order
  let fragment = bare;
  if (count(fragment, '**') % 2 === 1) fragment = fragment.replace(/\*\*(?!.*\*\*)/su, '');
  // Nothing left (the model only wrote a mark): no summary
  if (!fragment.trim()) return '';
  const open = [];
  for (const ch of fragment) {
    if (CLOSING[ch]) open.push(CLOSING[ch]);
    else if (open.at(-1)?.trim() === ch) open.pop();
  }
  return `${fragment}…${open.reverse().join('')}`;
};

const parseAnswer = (json, model) => {
  const { summary, keyPoints } = JSON.parse(json);
  const complete = typeof summary === 'string' ? completeSentences(summary) : '';
  if (!complete) throw new Error('empty summary');
  return { summary: complete, keyPoints: (keyPoints ?? []).map((p) => String(p).trim()).filter(Boolean), model };
};

// A title alone on its line: "## Résumé", "**Points clés :**", "Points clés"…
const titleLine = (names) => new RegExp(`^[ \\t]*(?:#{1,4}[ \\t]*)?(?:\\*\\*)?[ \\t]*(?:${names})[ \\t]*(?:\\*\\*)?[ \\t]*:?[ \\t]*(?:\\*\\*)?[ \\t]*$`, 'iu');
const SUMMARY_TITLE = titleLine('Résumé|Synthèse|Summary');
// The model may name the list otherwise: a good summary must not be lost over its title
const POINTS_NAMES = 'Points?[ -]cl[ée]s|Points? importants?|Points? essentiels?|[ÀA] retenir|Key points';
const POINTS_TITLE = titleLine(POINTS_NAMES);
// The title with the points on the same line: "Points clés : A ; B ; C"
const POINTS_INLINE = new RegExp(`^[ \\t]*(?:#{1,4}[ \\t]*)?(?:\\*\\*)?[ \\t]*(?:${POINTS_NAMES})[ \\t]*(?:\\*\\*)?[ \\t]*:[ \\t]*(?:\\*\\*)?[ \\t]*(\\S.*)$`, 'iu');
const OTHER_HEADING = /^[ \t]*#{1,6}[ \t]/u;            // "# Titre de l'article"…
const RULE = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/u;     // ---, ***, ___
const BULLET = /^([ \t]*)(?:[-*•–—]|\d{1,2}[.)])[ \t]+/u;
const BOLD_LINE = /^[ \t]*\*\*[^*]+\*\*[ \t]*:?[ \t]*$/u;   // "**Résumé de l'article**": a title
// Sections a model adds around its list ("## Sources", "**Pour aller plus loin :**"): whole
// titles only, so a group of points such as "### Sources de la menace" stays a group
const OTHER_SECTION = titleLine('Sources?|Liens?|Références?|Ressources?|Pour aller plus loin|[ÀA] lire aussi|Voir aussi|Conclusion|Notes?');
// A bare URL is a source, not a key point (a link with its text, "[CVE-2026-1234](…)", is kept)
const BARE_URL = /^<?https?:\/\/\S+>?$/u;
const LONE_MARKER = /^[ \t]*(?:[-*•–—]|\d{1,2}[.)])[ \t]*$/u;  // a bullet with nothing after it
const MAX_KEY_POINTS = 8;
// Indent in columns: a tab counts as 4 spaces
const width = (indent) => indent.replace(/\t/g, '    ').length;
// A line that goes on with the point above it: indented, or the sentence continues ("et…",
// "(…"). An unindented line starting a new sentence is the model's comment on its list.
const CONTINUES = /^(?:[ \t]+|[\p{Ll}\d(,;:–—-])/u;

// { summary, keyPoints } from the local model's Markdown answer (see LOCAL_FORMAT). Sections
// are read in any order, each up to the next title. Throws when the answer has neither title:
// it isn't a summary (a tutorial, an apology…).
export function parseMarkdownAnswer(text, { cutOff = false } = {}) {
  const lines = text.replace(/^\s*```\w*\n?/u, '').replace(/\n?```\s*$/u, '').split('\n');
  const summaryAt = lines.findIndex((l) => SUMMARY_TITLE.test(l));
  let pointsAt = lines.findIndex((l) => POINTS_TITLE.test(l));
  // Points written on the title's own line start the list
  const keyPoints = [];
  if (pointsAt < 0) {
    pointsAt = lines.findIndex((l) => POINTS_INLINE.test(l));
    if (pointsAt >= 0) keyPoints.push(...lines[pointsAt].match(POINTS_INLINE)[1].split(/\s*[;•]\s*/u));
  }
  if (pointsAt < 0 && summaryAt < 0) throw new Error('answer not in the expected format');
  const sectionEnd = (start) => {
    const next = [summaryAt, pointsAt].filter((t) => t > start);
    return next.length ? Math.min(...next) : lines.length;
  };

  // Summary: its section, or the top of the answer when it has no title. Separators, titles
  // and bold title lines are left out. With an untitled list, the list starts at the first
  // bullet after a blank line or a paragraph; bullets before it are a summary written as such.
  const summary = [];
  let listAt = -1;
  const summaryFrom = summaryAt + 1;
  const summaryTo = summaryAt >= 0 ? sectionEnd(summaryAt) : pointsAt;
  let afterBreak = false;
  for (let i = summaryFrom; i < summaryTo; i++) {
    const line = lines[i];
    if (!line.trim()) { afterBreak = true; continue; }
    if (OTHER_SECTION.test(line)) break;   // "## Sources": nothing after it is the summary or the list
    if (RULE.test(line) || OTHER_HEADING.test(line) || BOLD_LINE.test(line)) continue;
    if (BULLET.test(line)) {
      if (pointsAt < 0 && afterBreak && summary.length) { listAt = i; break; }
      summary.push(line.replace(BULLET, '').trim());
      afterBreak = false;
    } else {
      summary.push(line.trim());
      afterBreak = true;   // a paragraph: a bullet right under it starts the list
    }
  }

  // Key points: bullets. A continuation line joins its point, a deeper bullet joins its point
  // too; a bold line, a separator or a title followed by bullets separates groups of points; a
  // comment, a blank line followed by text, or a title followed by text ends the list.
  // A title deeper than the list's own (### under ## Points clés) heads a group of points
  const listLevel = pointsAt >= 0 ? (lines[pointsAt].match(/^[ \t]*(#+)/)?.[1].length ?? 2) : 2;
  const nextIsBullet = (from) => {
    const next = lines.slice(from).find((l) => l.trim());
    return Boolean(next && BULLET.test(next) && !RULE.test(next));
  };
  const pointsFrom = pointsAt >= 0 ? pointsAt + 1 : listAt;
  const pointsTo = pointsAt >= 0 ? sectionEnd(pointsAt) : listAt >= 0 ? lines.length : -1;
  let indent = null;
  let blank = false;
  for (let i = pointsFrom; i >= 0 && i < pointsTo; i++) {
    const line = lines[i];
    if (!line.trim() || LONE_MARKER.test(line)) { blank = true; continue; }
    if (RULE.test(line)) { blank = true; continue; }   // only ends the list if text follows
    if (OTHER_SECTION.test(line)) break;
    if (OTHER_HEADING.test(line)) {
      const level = line.match(/^[ \t]*(#+)/)[1].length;
      if (level > listLevel && nextIsBullet(i + 1)) { blank = false; continue; }   // "### Impact" over its points
      break;                                                                       // "## Conclusion": another section
    }
    if (BOLD_LINE.test(line)) { blank = false; continue; }   // "**Impact**": a group label
    const bullet = line.match(BULLET);
    const content = line.replace(BULLET, '').trim();
    if (bullet) {
      indent ??= width(bullet[1]);
      if (width(bullet[1]) >= indent + 2 && keyPoints.length) keyPoints[keyPoints.length - 1] += ` — ${content}`;
      else keyPoints.push(content);
    } else if (keyPoints.length) {
      if (blank || !CONTINUES.test(line)) break;
      keyPoints[keyPoints.length - 1] += ` ${content}`;
    }
    blank = false;
  }
  // The answer stopped at the token limit: the last point may be cut
  if (cutOff) keyPoints.pop();
  return {
    summary: summary.join(' ').replace(/^(?:\*\*Résumé\s*:?\s*\*\*\s*:?|Résumé\s*:)\s*/iu, ''),
    keyPoints: keyPoints.filter((p) => p && !BARE_URL.test(p)).slice(0, MAX_KEY_POINTS)
  };
}

export const aiSummaryEnabled = () => Boolean(process.env.OLLAMA_URL || process.env.ANTHROPIC_API_KEY);

// options: { priority, key } for the local model queue (see model-queue.js)
export const summarizeArticle = (input, options = {}) =>
  (process.env.OLLAMA_URL ? summarizeWithOllama(input, options) : summarizeWithClaude(input));

// Someone now asks for a summary that was only prefetched: serve it before background work
export const promoteSummary = (key) => onLocalModel.promote(key, PRIORITY.interactive);

// ── Local model (Ollama) ─────────────────────────────────────────────────────

export async function summarizeWithOllama(input, {
  baseUrl = process.env.OLLAMA_URL,
  model = process.env.OLLAMA_MODEL || DEFAULT_LOCAL_MODEL,
  fetchImpl = fetch,
  queue = onLocalModel,
  // A summary someone asked for goes before the ones the page only prefetched
  // (article opened or saved)
  priority = PRIORITY.interactive,
  key                       // lets the route promote it if someone asks for it meanwhile
} = {}) {
  const data = await queue(async () => {
    // OLLAMA_URL comes from the server config (the compose service), never from a feed
    const r = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        think: false,            // reasoning models: answer directly, much faster on this GPU
        options: { temperature: 0.2, num_predict: LOCAL_MAX_TOKENS },
        messages: [
          { role: 'system', content: `${SYSTEM}\n\n${LOCAL_FORMAT}` },
          { role: 'user', content: userMessage(input, MAX_LOCAL_INPUT_CHARS) }
        ]
      }),
      // On the 4 GB card: ~20-30 s per summary, plus ~1 min the first time the model loads.
      // Created inside the queued call: time spent waiting in the queue doesn't count
      signal: AbortSignal.timeout(120_000)
    });
    if (!r.ok) throw new Error(`Ollama HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.json();
  }, { priority, key });
  const { summary, keyPoints } = parseMarkdownAnswer(data.message?.content ?? '', { cutOff: data.done_reason === 'length' });
  const complete = completeSentences(summary);
  if (!complete) throw new Error('empty summary');
  return { summary: complete, keyPoints, model: `${model} (local)` };
}

// Loading the model on the 4 GB card takes 1-2 min: do it at startup rather than on the
// first click. A request without messages only loads it; OLLAMA_KEEP_ALIVE keeps it there.
export async function warmUpLocalModel({ baseUrl = process.env.OLLAMA_URL, model = process.env.OLLAMA_MODEL || DEFAULT_LOCAL_MODEL, queue = onLocalModel } = {}) {
  if (!baseUrl) return;
  const started = Date.now();
  try {
    // Queued like the rest: calls behind it start their timeout once the model is loaded
    await queue(async () => {
      const r = await fetch(`${baseUrl.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: [] }),
        signal: AbortSignal.timeout(5 * 60_000)
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    }, { priority: PRIORITY.interactive });
    console.log(`🧠 Veille: modèle local ${model} chargé en ${Math.round((Date.now() - started) / 1000)} s`);
  } catch (err) {
    console.warn(`⚠️  Veille: chargement du modèle local ${model} — ${err.message}`);
  }
}

// ── Claude API ───────────────────────────────────────────────────────────────

let defaultClient = null;
// One retry, 20 s per attempt: the dashboard request waits for the answer
const getClient = () => (defaultClient ??= new Anthropic({ timeout: 20_000, maxRetries: 1 }));

export async function summarizeWithClaude(input, { client = getClient(), model = process.env.WATCH_SUMMARY_MODEL || DEFAULT_MODEL } = {}) {
  const response = await client.beta.messages.create({
    model,
    max_tokens: 16000,
    // A summary needs little reasoning: low effort keeps it fast and cheap
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    // If a safety classifier declines, the API retries on its recommended model
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [{ role: 'user', content: userMessage(input, MAX_INPUT_CHARS) }]
  });

  if (response.stop_reason === 'refusal') throw new Error(`refused (${response.stop_details?.category ?? 'no category'})`);
  if (response.stop_reason === 'max_tokens') throw new Error('summary cut off (max_tokens)');
  const textBlock = response.content.find((b) => b.type === 'text');
  if (!textBlock) throw new Error('no text in response');
  return parseAnswer(textBlock.text, response.model);
}
