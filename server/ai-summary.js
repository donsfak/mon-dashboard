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
N'écris jamais de guillemets droits (") dans le texte : pour citer un mot ou un nom, utilise les guillemets français « ».`;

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
        format: SCHEMA,          // constrained to the JSON schema
        think: false,            // reasoning models: answer directly, much faster on this GPU
        options: { temperature: 0.2 },
        messages: [
          { role: 'system', content: SYSTEM },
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
  if (data.done_reason === 'length') throw new Error('summary cut off (context length)');
  return parseAnswer(data.message?.content ?? '', `${model} (local)`);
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
