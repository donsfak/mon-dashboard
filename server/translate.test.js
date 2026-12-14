import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faithful, groupUnits, isFrench, splitBlocks, translateMarkdown, translationUnits } from './translate.js';
import { AnswerError } from './ai-summary.js';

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
  const groups = groupUnits(translationUnits(blocks));
  assert.deepEqual(groups.flat().map((u) => u.block), [0, 4, 5]);
  assert.ok(groups.every((g) => g.reduce((n, u) => n + u.text.length, 0) <= 1500 || g.length === 1));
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
  const { markdown: out } = await translateMarkdown(md, { chatText, onProgress: (d, t) => progress.push(`${d}/${t}`) });
  assert.equal(out, 'FR(First paragraph.)\n\n```\ncode()\n```\n\nFR(Second paragraph.)');
  assert.deepEqual(calls, [{ texts: ['First paragraph.', 'Second paragraph.'], size: 2 }]);
  assert.deepEqual(progress, ['0/1', '1/1']);
});

test('an implausible translation keeps that paragraph in the original language', async () => {
  const { chatText } = fakeModel((t) => (t.startsWith('Create') ? `# Tutorial\n\n${'Step. '.repeat(100)}` : `FR(${t})`));
  const { markdown: out } = await translateMarkdown('Create a non-root user.\n\nLog out.', { chatText });
  assert.equal(out, 'Create a non-root user.\n\nFR(Log out.)');
});

test('broken answers: the group, then each line alone, then left as is', async () => {
  let calls = 0;
  const chatText = async () => { calls++; return calls === 1 ? '{"traductions": ["only one"]}' : 'not json'; };
  const { markdown: out } = await translateMarkdown('One.\n\nTwo.', { chatText });
  assert.equal(calls, 3);   // the group, then each of the 2 lines
  assert.equal(out, 'One.\n\nTwo.');
});

test('a list is sent one item per entry, markers kept aside and put back', async () => {
  const md = 'Key points\n\n- First item with 814 files\n- Second item\n  1. Nested step\n\n> Quoted line';
  const { calls, chatText } = fakeModel((t) => `# FR(${t})`);   // the model adds a heading marker
  const { markdown: out } = await translateMarkdown(md, { chatText });
  assert.deepEqual(calls[0].texts, ['Key points', 'First item with 814 files', 'Second item', 'Nested step', 'Quoted line']);
  assert.equal(out, 'FR(Key points)\n\n- FR(First item with 814 files)\n- FR(Second item)\n  1. FR(Nested step)\n\n> FR(Quoted line)');
});

test('a shifted answer fails the anchor check instead of swapping content', async () => {
  // The model answers line 2 with line 3's content and vice versa
  const chatText = async () => JSON.stringify({ traductions: ['Le modèle a analysé 814 fichiers.', 'Il a tourné 24 heures.', 'Il a trouvé 12 clés.'] });
  const { markdown: out } = await translateMarkdown('It analyzed 814 files.\n\nIt found 12 keys.\n\nIt ran for 24 hours.', { chatText });
  assert.equal(out, 'Le modèle a analysé 814 fichiers.\n\nIt found 12 keys.\n\nIt ran for 24 hours.');
});

test('faithful: URLs, inline code and numbers must survive', () => {
  assert.equal(faithful('Run `ssh-keygen` first.', 'Lance d’abord `ssh-keygen`.'), true);
  assert.equal(faithful('Run `ssh-keygen` first.', 'Lance d’abord la commande.'), false);
  assert.equal(faithful('Run `ssh-keygen` first.', 'Lance d’abord **ssh-keygen**.'), true);   // formatting may change
  assert.equal(faithful('See [docs](https://example.com/a).', 'Voir la [doc](https://example.com/a).'), true);
  assert.equal(faithful('Covers 303 models.', 'Couvre des modèles.'), false);
});

test('lines rejected in a group get a second chance on their own', async () => {
  const requests = [];
  const chatText = async (system, user) => {
    const texts = JSON.parse(user);
    requests.push(texts);
    // First pass: line 2 loses its number; alone, it is translated properly
    return JSON.stringify({ traductions: texts.map((t) => (texts.length > 1 && t.includes('12') ? 'Il a trouvé des clés.' : `FR(${t})`)) });
  };
  const { markdown: out } = await translateMarkdown('Intro line.\n\nIt found 12 keys.', { chatText });
  assert.equal(out, 'FR(Intro line.)\n\nFR(It found 12 keys.)');
  assert.deepEqual(requests, [['Intro line.', 'It found 12 keys.'], ['It found 12 keys.']]);
});

test('when the whole group fails (wrong entry count), each line is retried alone', async () => {
  const requests = [];
  const chatText = async (system, user) => {
    const texts = JSON.parse(user);
    requests.push(texts.length);
    // With several lines the model splits one of them: one entry too many, every time
    if (texts.length > 1) return JSON.stringify({ traductions: [...texts.map((t) => `FR(${t})`), 'extra'] });
    return JSON.stringify({ traductions: [`FR(${texts[0]})`] });
  };
  const { markdown: out } = await translateMarkdown('One.\n\nTwo.\n\nThree.', { chatText });
  assert.equal(out, 'FR(One.)\n\nFR(Two.)\n\nFR(Three.)');
  assert.deepEqual(requests, [3, 1, 1, 1]);   // the group once, then each line
});

test('rejected lines retried together would sink each other: they go one by one', async () => {
  const requests = [];
  const chatText = async (system, user) => {
    const texts = JSON.parse(user);
    requests.push(texts);
    // In the group, lines with a number lose it; alone, they are fine
    return JSON.stringify({ traductions: texts.map((t) => (texts.length > 1 && /\d/.test(t) ? 'perdu' : `FR(${t})`)) });
  };
  const { markdown: out } = await translateMarkdown('Intro.\n\nFound 12 keys.\n\nRan 24 hours.', { chatText });
  assert.equal(out, 'FR(Intro.)\n\nFR(Found 12 keys.)\n\nFR(Ran 24 hours.)');
  assert.deepEqual(requests.slice(1), [['Found 12 keys.'], ['Ran 24 hours.']]);
});

// Three groups of one long line each
const threeGroups = ['A'.repeat(1400) + ' first.', 'B'.repeat(1400) + ' second.', 'C'.repeat(1400) + ' third.'].join('\n\n');

test('the model failing stops the translation: no per-line retries, what is done is kept', async () => {
  let calls = 0;
  const chatText = async (system, user) => {
    calls++;
    if (calls === 2) throw new Error('fetch failed: ECONNREFUSED');   // the model goes down at group 2
    return JSON.stringify({ traductions: JSON.parse(user).map((t) => `FR(${t})`) });
  };
  const out = await translateMarkdown(threeGroups, { chatText });
  assert.equal(calls, 2);   // nothing after the failure, no retry of the failed lines
  assert.equal(out.complete, false);
  assert.equal(out.translatedLines, 1);
  assert.match(out.error, /ECONNREFUSED/);
  const [first, second, third] = out.markdown.split('\n\n');
  assert.match(first, /^FR\(A+ first\.\)$/);
  assert.match(second, /^B+ second\.$/);
  assert.match(third, /^C+ third\.$/);
});

test('cut-off or refused answers are retried per line, they are not model failures', async () => {
  let calls = 0;
  const chatText = async (system, user) => {
    calls++;
    const texts = JSON.parse(user);
    if (texts.length > 1) throw new AnswerError('answer cut off (context length)');
    return JSON.stringify({ traductions: [`FR(${texts[0]})`] });
  };
  const out = await translateMarkdown('One.\n\nTwo.', { chatText });
  assert.equal(out.complete, true);
  assert.equal(out.markdown, 'FR(One.)\n\nFR(Two.)');
  assert.equal(calls, 3);
});

test('the deadline stops the translation and keeps what is done', async () => {
  let clock = 0;
  const chatText = async (system, user) => {
    clock += 10 * 60_000;   // each group takes 10 minutes
    return JSON.stringify({ traductions: JSON.parse(user).map((t) => `FR(${t})`) });
  };
  const out = await translateMarkdown(threeGroups, { chatText, now: () => clock, deadlineMs: 15 * 60_000 });
  assert.equal(out.complete, false);
  assert.equal(out.error, 'deadline reached');
  assert.equal(out.translatedLines, 2);   // started at 0 and 10 min, stopped before the 3rd (20 min)
});

test('each call gets a timeout sized to its text', async () => {
  const timeouts = [];
  const chatText = async (system, user, { timeoutMs }) => {
    timeouts.push(timeoutMs);
    return JSON.stringify({ traductions: JSON.parse(user).map((t) => `FR(${t})`) });
  };
  await translateMarkdown('Short line.\n\n' + 'x'.repeat(1400) + ' long.', { chatText });
  // 90 s floor (the model may have to load first), plus 60 ms per character
  assert.ok(timeouts.every((t) => t >= 90_000 && t <= 90_000 + 60 * 1500));
  assert.ok(timeouts.some((t) => t > 90_000 + 60 * 1000));   // the long line got more time
});
