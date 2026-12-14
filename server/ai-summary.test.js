import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatText, summarizeWithClaude, summarizeWithOllama } from './ai-summary.js';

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

// Records the request and answers like Ollama's /api/chat
const fakeOllama = (answer, status = 200) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: status === 200, status, json: async () => answer, text: async () => JSON.stringify(answer) };
  };
  return { calls, fetchImpl };
};

test('local model: schema-constrained French summary, thinking off', async () => {
  const { calls, fetchImpl } = fakeOllama({ done_reason: 'stop', message: { content: JSON.stringify({ summary: 'Résumé local.', keyPoints: ['A'] }) } });
  const out = await summarizeWithOllama({ title: 'T', url: 'u', text: 'x'.repeat(50_000) }, { baseUrl: 'http://ollama:11434/', model: 'qwen3:4b', fetchImpl });
  assert.deepEqual(out, { summary: 'Résumé local.', keyPoints: ['A'], model: 'qwen3:4b (local)' });
  const [{ url, body }] = calls;
  assert.equal(url, 'http://ollama:11434/api/chat');
  assert.equal(body.model, 'qwen3:4b');
  assert.equal(body.stream, false);
  assert.equal(body.think, false);
  assert.deepEqual(body.format.required, ['summary', 'keyPoints']);
  assert.match(body.messages[0].content, /français/);
  // Cut to fit the 8k-token context
  assert.ok(body.messages[1].content.length < 21_000);
  assert.match(body.messages[1].content, /\[Article tronqué ici\]/);
});

test('local model: errors and empty answers are not summaries', async () => {
  const down = fakeOllama({ error: 'model not found' }, 404);
  await assert.rejects(summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl: down.fetchImpl }), /Ollama HTTP 404/);
  const cut = fakeOllama({ done_reason: 'length', message: { content: '{"summ' } });
  await assert.rejects(summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl: cut.fetchImpl }), /context length/);
  const empty = fakeOllama({ done_reason: 'stop', message: { content: '{"summary":"  ","keyPoints":[]}' } });
  await assert.rejects(summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl: empty.fetchImpl }), /empty summary/);
});

test('chatText: schema sent to Ollama as is, to Claude without array sizes', async () => {
  const format = { type: 'object', properties: { t: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 2 } } };
  const local = fakeOllama({ done_reason: 'stop', message: { content: '{"t":["a","b"]}' } });
  assert.equal(await chatText('S', 'U', { baseUrl: 'http://o', fetchImpl: local.fetchImpl, format, temperature: 0 }), '{"t":["a","b"]}');
  assert.deepEqual(local.calls[0].body.format, format);
  assert.equal(local.calls[0].body.options.temperature, 0);

  const client = fakeClient(reply({ t: ['a', 'b'] }));
  await chatText('S', 'U', { baseUrl: '', client, format });
  assert.deepEqual(client.calls[0].output_config.format.schema.properties.t, { type: 'array', items: { type: 'string' } });
});

test('local calls go through the model queue: summaries interactive, translations background', async () => {
  const priorities = [];
  const queue = (fn, { priority }) => { priorities.push(priority); return fn(); };
  const summary = fakeOllama({ done_reason: 'stop', message: { content: JSON.stringify({ summary: 'S.', keyPoints: [] }) } });
  await summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl: summary.fetchImpl, queue });
  const chat = fakeOllama({ done_reason: 'stop', message: { content: 'ok' } });
  await chatText('S', 'U', { baseUrl: 'http://o', fetchImpl: chat.fetchImpl, queue });
  assert.deepEqual(priorities, [1, 0]);   // PRIORITY.interactive, PRIORITY.background
});
