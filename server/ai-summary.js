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
Ne t'appuie que sur le texte fourni ; si l'article est trop maigre pour un vrai résumé, dis-le brièvement dans le résumé.`;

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

const parseAnswer = (json, model) => {
  const { summary, keyPoints } = JSON.parse(json);
  if (typeof summary !== 'string' || !summary.trim()) throw new Error('empty summary');
  return { summary: summary.trim(), keyPoints: (keyPoints ?? []).map((p) => String(p).trim()).filter(Boolean), model };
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
  // A summary someone asked for goes before the next line of a translation; one the page
  // only prefetched (article opened or saved) waits its turn behind it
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

// The model answered, but the answer can't be used (cut off, refused): worth retrying
// with less text. Any other error from chatText means the model itself failed.
export class AnswerError extends Error {}

const withoutArraySizes = (schema) => JSON.parse(JSON.stringify(schema, (k, v) => (k === 'minItems' || k === 'maxItems' ? undefined : v)));

// Plain-text answer from the configured model (local first, else Claude), e.g. a translation
export async function chatText(system, user, {
  baseUrl = process.env.OLLAMA_URL,
  model = process.env.OLLAMA_MODEL || DEFAULT_LOCAL_MODEL,
  fetchImpl = fetch,
  client,
  temperature = 0.2,  // local model only (recent Claude models take no sampling settings)
  format,             // JSON schema the answer must follow (then returned as a JSON string)
  timeoutMs = 180_000, // ~12 s per 1000 characters on the 4 GB card: callers size it
  queue = onLocalModel
} = {}) {
  if (baseUrl) {
    // Background work (a translation): a summary someone waits for goes first
    const data = await queue(async () => {
      const r = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, stream: false, think: false, options: { temperature }, ...(format ? { format } : {}),
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
        }),
        // Created inside the queued call: time spent waiting in the queue doesn't count
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!r.ok) throw new Error(`Ollama HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
      return r.json();
    }, { priority: PRIORITY.background });
    if (data.done_reason === 'length') throw new AnswerError('answer cut off (context length)');
    return data.message?.content ?? '';
  }
  const response = await (client ?? getClient()).beta.messages.create({
    model: process.env.WATCH_SUMMARY_MODEL || DEFAULT_MODEL,
    max_tokens: 16000,
    // Structured outputs don't support array sizes: the caller checks them
    output_config: { effort: 'low', ...(format ? { format: { type: 'json_schema', schema: withoutArraySizes(format) } } : {}) },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system,
    messages: [{ role: 'user', content: user }]
  }, { timeout: timeoutMs });
  if (response.stop_reason === 'refusal') throw new AnswerError(`refused (${response.stop_details?.category ?? 'no category'})`);
  if (response.stop_reason === 'max_tokens') throw new AnswerError('answer cut off (max_tokens)');
  return response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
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
