import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeWithClaude } from './ai-summary.js';

// Records the request and answers like the Messages API
const fakeClient = (response) => {
  const calls = [];
  return {
    calls,
    beta: { messages: { create: async (params) => { calls.push(params); return response; } } }
  };
};

const reply = (json, extra = {}) => ({
  model: 'claude-opus-5',
  stop_reason: 'end_turn',
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(json) }],
  ...extra
});

test('asks for a French JSON summary and parses it', async () => {
  const client = fakeClient(reply({ summary: ' Un résumé. ', keyPoints: ['Point A', ' ', 'Point B'] }));
  const out = await summarizeWithClaude({ title: 'T', url: 'https://example.com', text: 'Body' }, { client, model: 'claude-opus-5' });
  assert.deepEqual(out, { summary: 'Un résumé.', keyPoints: ['Point A', 'Point B'], model: 'claude-opus-5' });

  const [params] = client.calls;
  assert.equal(params.model, 'claude-opus-5');
  assert.equal(params.output_config.format.type, 'json_schema');
  assert.equal(params.output_config.effort, 'low');
  assert.equal(params.fallbacks, 'default');
  assert.deepEqual(params.betas, ['server-side-fallback-2026-07-01']);
  assert.match(params.system, /français/);
  assert.match(params.messages[0].content, /<article>\nBody\n<\/article>/);
});

test('very long articles are cut, and the model is told', async () => {
  const client = fakeClient(reply({ summary: 'S', keyPoints: [] }));
  await summarizeWithClaude({ title: 'T', url: 'u', text: 'x'.repeat(150_000) }, { client });
  const content = client.calls[0].messages[0].content;
  assert.ok(content.length < 101_000);
  assert.match(content, /\[Article tronqué ici\]/);
});

test('refusal and truncated answers are errors, not summaries', async () => {
  const refused = fakeClient(reply({}, { stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [] }));
  await assert.rejects(summarizeWithClaude({ title: 'T', url: 'u', text: 'x' }, { client: refused }), /refused \(cyber\)/);
  const cut = fakeClient(reply({}, { stop_reason: 'max_tokens' }));
  await assert.rejects(summarizeWithClaude({ title: 'T', url: 'u', text: 'x' }, { client: cut }), /max_tokens/);
});
