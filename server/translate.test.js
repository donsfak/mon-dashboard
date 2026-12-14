import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupBlocks, isFrench, splitBlocks, translateMarkdown } from './translate.js';

test('detects French and English text', () => {
  assert.equal(isFrench('Le serveur est en panne et les utilisateurs ne peuvent pas se connecter.'), true);
  assert.equal(isFrench('The server is down and the users are not able to log in.'), false);
  // Code and URLs don't count
  assert.equal(isFrench('Le correctif est simple.\n\n```js\nthe and is for in with on that\n```\n\n[lien](https://example.com/the-and-is)'), true);
});

test('blocks keep fenced code whole; code, images and separators are never sent', () => {
  const para = (n) => `Paragraph ${n} ${'word '.repeat(150)}`.trim();
  const blocks = splitBlocks([para(1), '```bash\necho one\n\necho two\n```', '![d](https://example.com/d.png)', '---', para(2), para(3)].join('\n\n'));
  assert.equal(blocks[1], '```bash\necho one\n\necho two\n```');   // blank line inside the fence kept
  const groups = groupBlocks(blocks);
  assert.deepEqual(groups.flat(), [0, 4, 5]);
  assert.ok(groups.every((g) => g.reduce((n, i) => n + blocks[i].length, 0) <= 1500 || g.length === 1));
});

// Answers like the model: a JSON array, one entry per paragraph
const fakeModel = (translate) => {
  const calls = [];
  const chatText = async (system, user, { format }) => {
    const texts = JSON.parse(user);
    calls.push({ texts, size: format.properties.traductions.minItems });
    return JSON.stringify({ traductions: texts.map(translate) });
  };
  return { calls, chatText };
};

test('translates paragraphs in order, leaves code untouched, reports progress', async () => {
  const md = 'First paragraph.\n\n```\ncode()\n```\n\nSecond paragraph.';
  const { calls, chatText } = fakeModel((t) => `FR(${t})`);
  const progress = [];
  const out = await translateMarkdown(md, { chatText, onProgress: (d, t) => progress.push(`${d}/${t}`) });
  assert.equal(out, 'FR(First paragraph.)\n\n```\ncode()\n```\n\nFR(Second paragraph.)');
  assert.deepEqual(calls, [{ texts: ['First paragraph.', 'Second paragraph.'], size: 2 }]);
  assert.deepEqual(progress, ['0/1', '1/1']);
});

test('an implausible translation keeps that paragraph in the original language', async () => {
  const { chatText } = fakeModel((t) => (t.startsWith('Create') ? `# Tutorial\n\n${'Step. '.repeat(100)}` : `FR(${t})`));
  const out = await translateMarkdown('Create a non-root user.\n\nLog out.', { chatText });
  assert.equal(out, 'Create a non-root user.\n\nFR(Log out.)');
});

test('a broken answer is retried once, then the group stays as is', async () => {
  let calls = 0;
  const chatText = async () => { calls++; return calls === 1 ? '{"traductions": ["only one"]}' : 'not json'; };
  const out = await translateMarkdown('One.\n\nTwo.', { chatText });
  assert.equal(calls, 2);
  assert.equal(out, 'One.\n\nTwo.');
});
