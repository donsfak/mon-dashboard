// AI summary of a Veille article, in French, for the Obsidian note.
// Enabled when ANTHROPIC_API_KEY is set; otherwise notes keep the extracted lead paragraphs.

import Anthropic from '@anthropic-ai/sdk';

// Override with WATCH_SUMMARY_MODEL (e.g. a cheaper model) in .env
const DEFAULT_MODEL = 'claude-opus-5';
// Cost guard: ~25k tokens. Longer pages are cut and the model is told so.
const MAX_INPUT_CHARS = 100_000;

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

export const aiSummaryEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY);

let defaultClient = null;
// One retry, 20 s per attempt: the dashboard request waits for the answer
const getClient = () => (defaultClient ??= new Anthropic({ timeout: 20_000, maxRetries: 1 }));

export async function summarizeWithClaude({ title, url, text }, { client = getClient(), model = process.env.WATCH_SUMMARY_MODEL || DEFAULT_MODEL } = {}) {
  const truncated = text.length > MAX_INPUT_CHARS;
  const body = truncated ? `${text.slice(0, MAX_INPUT_CHARS)}\n\n[Article tronqué ici]` : text;

  const response = await client.beta.messages.create({
    model,
    max_tokens: 16000,
    // A summary needs little reasoning: low effort keeps it fast and cheap
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    // If a safety classifier declines, the API retries on its recommended model
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [{ role: 'user', content: `Titre : ${title}\nURL : ${url}\n\n<article>\n${body}\n</article>` }]
  });

  if (response.stop_reason === 'refusal') throw new Error(`refused (${response.stop_details?.category ?? 'no category'})`);
  if (response.stop_reason === 'max_tokens') throw new Error('summary cut off (max_tokens)');
  const textBlock = response.content.find((b) => b.type === 'text');
  if (!textBlock) throw new Error('no text in response');
  const { summary, keyPoints } = JSON.parse(textBlock.text);
  return { summary: summary.trim(), keyPoints: keyPoints.map((p) => p.trim()).filter(Boolean), model: response.model };
}
