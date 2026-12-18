import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completeSentences, parseMarkdownAnswer, splitArticle, summarizeWithClaude, summarizeWithOllama } from './ai-summary.js';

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

// The local model's answer, in the Markdown format it is asked for
const md = (summary, points) => `## Résumé\n${summary}\n\n## Points clés\n${points.map((p) => `- ${p}`).join('\n')}`;
const answer = (content, done_reason = 'stop') => ({ done_reason, message: { content } });

test('local model: French summary in plain Markdown, no JSON schema, thinking off', async () => {
  const { calls, fetchImpl } = fakeOllama(answer(md('Résumé local.', ['A', 'B', 'C'])));
  const out = await summarizeWithOllama({ title: 'T', url: 'u', text: 'x'.repeat(15_000) }, { baseUrl: 'http://ollama:11434/', model: 'qwen3:4b', fetchImpl });
  assert.deepEqual(out, { summary: 'Résumé local.', keyPoints: ['A', 'B', 'C'], model: 'qwen3:4b (local)' });
  const [{ url, body }] = calls;
  assert.equal(url, 'http://ollama:11434/api/chat');
  assert.equal(body.model, 'qwen3:4b');
  assert.equal(body.stream, false);
  assert.equal(body.think, false);
  // No schema: with one, the model's straight quotes ended its text midway
  assert.equal(body.format, undefined);
  assert.ok(body.options.num_predict > 0);
  assert.match(body.messages[0].content, /français/);
  assert.match(body.messages[0].content, /## Points clés/);
  // Ads mixed with the article: neither summed up nor commented on
  assert.match(body.messages[0].content, /Ignore les publicités/);
  // Fits one call: the whole article, in a single request
  assert.equal(calls.length, 1);
  assert.match(body.messages[1].content, /<article>\nx{15000}\n<\/article>/);
});

test('local model: straight quotes are plain text, whatever the model writes around the list', async () => {
  // Real habit of ministral-3:3b: unescaped straight quotes, which cut the text under a JSON schema
  const text = '```markdown\n**Résumé :**\nLe style "slop" viral domine. La version "Ultra" coûte plus cher.\n\n**Points clés :**\n1. Mode "Ultra" inclus\n2) Deuxième point\n* Troisième\n\nCes points résument l’article.\n## Notes\n- pas un point\n```';
  const { fetchImpl } = fakeOllama(answer(text));
  const out = await summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl });
  assert.equal(out.summary, 'Le style "slop" viral domine. La version "Ultra" coûte plus cher.');
  assert.deepEqual(out.keyPoints, ['Mode "Ultra" inclus', 'Deuxième point', 'Troisième']);
  // A label on the summary's own line goes, the word "Résumé" starting a sentence stays
  const inline = fakeOllama(answer('Résumé : Le patch sort.\nPoints clés :\n- A'));
  assert.equal((await summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl: inline.fetchImpl })).summary, 'Le patch sort.');
});

test('local model: errors, missing sections and empty answers are not summaries', async () => {
  const down = fakeOllama({ error: 'model not found' }, 404);
  await assert.rejects(summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl: down.fetchImpl }), /Ollama HTTP 404/);
  const prose = fakeOllama(answer('Voici un tutoriel complet sur le sujet…'));
  await assert.rejects(summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl: prose.fetchImpl }), /not in the expected format/);
  for (const summary of ['  ', '**', ' ( ']) {   // nothing but a mark is no summary either
    const empty = fakeOllama(answer(md(summary, ['A'])));
    await assert.rejects(summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl: empty.fetchImpl }), /empty summary/);
  }
});

test('parseMarkdownAnswer: the variants a model may write keep the summary and every key point', () => {
  const S = 'Le patch sort. Il corrige la faille.';
  const abc = ['A', 'B', 'C'];
  const variants = [
    ['separator line', `## Résumé\n${S}\n___\n## Points clés\n- A\n- B\n- C`, abc],
    ['point on two lines', `## Résumé\n${S}\n\n## Points clés\n- A qui est long\n  et continue ici\n- B\n- C`, ['A qui est long et continue ici', 'B', 'C']],
    ['en dash bullets', `## Résumé\n${S}\n\n## Points clés\n– A\n– B\n— C`, abc],
    ['"Points-clés"', `## Résumé\n${S}\n\n## Points-clés\n- A\n- B\n- C`, abc],
    ['"À retenir"', `## Résumé\n${S}\n\n**À retenir :**\n- A\n- B\n- C`, abc],
    ['untitled list', `## Résumé\n${S}\n\n- A\n- B\n- C`, abc],
    ['article title first', `# Astra is a beast\n${S}\n\n## Points clés\n- A\n- B\n- C`, abc],
    ['nested bullet', `## Résumé\n${S}\n\n## Points clés\n- A\n  - détail de A\n- B\n- C`, ['A — détail de A', 'B', 'C']],
    ['all bullets indented', `## Résumé\n${S}\n\n## Points clés\n  - A\n  - B\n  - C`, abc],
    ['comment after the list', `## Résumé\n${S}\n\n## Points clés\n- A\n- B\n\nCes points résument l’article.`, ['A', 'B']],
    ['summary in bullets', `## Résumé\n- Le patch sort.\n- Il corrige la faille.\n\n## Points clés\n- A\n- B\n- C`, abc],
    ['comment right under the list', `## Résumé\n${S}\n\n## Points clés\n- A\n- B\n- C\nCes points résument l’article.`, abc],
    ['unindented continuation', `## Résumé\n${S}\n\n## Points clés\n- A qui\net continue\n- B\n- C`, ['A qui et continue', 'B', 'C']],
    ['summary in bullets, untitled list', `## Résumé\n- Le patch sort.\n- Il corrige la faille.\n\n- A\n- B\n- C`, abc],
    ['bold title with more words', `**Résumé de l’article**\n${S}\n\n## Points clés\n- A\n- B\n- C`, abc],
    ['tab then spaces', `## Résumé\n${S}\n\n## Points clés\n\t- A\n  - B\n  - C`, abc],
    ['key points first', `## Points clés\n- A\n- B\n- C\n\n## Résumé\n${S}`, abc],
    ['bold group labels', `## Résumé\n${S}\n\n## Points clés\n**Impact**\n- A\n**Mesures**\n- B\n- C`, abc],
    ['untitled list right under the paragraph', `## Résumé\n${S}\n- A\n- B\n- C`, abc],
    ['separator between groups', `## Résumé\n${S}\n\n## Points clés\n- A\n- B\n---\n- C`, abc],
    ['### titles over groups', `## Résumé\n${S}\n\n## Points clés\n### Impact\n- A\n- B\n### Mesures\n- C`, abc],
    ['another section after the list', `## Résumé\n${S}\n\n## Points clés\n- A\n- B\n- C\n\n## Conclusion\nTexte final.`, abc],
    ['separator then a comment', `## Résumé\n${S}\n\n## Points clés\n- A\n- B\n- C\n---\nCes points résument.`, abc],
    ['lone bullet marker', `## Résumé\n${S}\n\n## Points clés\n- A\n- B\n- C\n-`, abc],
    ['points on the title line', `## Résumé\n${S}\n\nPoints clés : A ; B ; C`, abc],
    ['bold inline title', `## Résumé\n${S}\n\n**Points clés :** A ; B ; C`, abc],
    ['## Sources after the list', `## Résumé\n${S}\n\n## Points clés\n- A\n- B\n- C\n\n## Sources\n- https://example.com/a\n- [Article](https://example.com/b)`, abc],
    ['bold section after the list', `## Résumé\n${S}\n\n## Points clés\n- A\n- B\n- C\n\n**Pour aller plus loin**\n- Lire la doc`, abc],
    ['### Sources under the list', `## Résumé\n${S}\n\n## Points clés\n- A\n- B\n- C\n### Sources\n- https://x.y`, abc],
    ['bold list title, ### groups', `## Résumé\n${S}\n\n**Points clés**\n### Impact\n- A\n### Mesures\n- B\n- C`, abc],
    ['a point that is only a link', `## Résumé\n${S}\n\n## Points clés\n- A\n- https://example.com\n- B\n- C`, abc],
    ['## Sources between summary and list', `## Résumé\n${S}\n\n## Sources\n- Lire la doc officielle.\n\n## Points clés\n- A\n- B\n- C`, abc],
    ['## Sources and no list title', `## Résumé\n${S}\n\n## Sources\n- https://x.y\n- Lire la doc.`, []],
    ['a group named like a section', `## Résumé\n${S}\n\n## Points clés\n### Impact\n- A\n### Sources de la menace\n- B\n- C`, abc],
    ['a point that is a link with its text', `## Résumé\n${S}\n\n## Points clés\n- A\n- [CVE-2026-1234](https://nvd.nist.gov/x)\n- C`, ['A', '[CVE-2026-1234](https://nvd.nist.gov/x)', 'C']],
    ['runaway list', `## Résumé\n${S}\n\n## Points clés\n${Array.from({ length: 12 }, (_, i) => `- P${i}`).join('\n')}`, Array.from({ length: 8 }, (_, i) => `P${i}`)]
  ];
  for (const [name, text, keyPoints] of variants) {
    assert.deepEqual(parseMarkdownAnswer(text), { summary: S, keyPoints }, name);
  }
  assert.throws(() => parseMarkdownAnswer('Voici un tutoriel complet.\n## Étape 1\n- faire ceci'), /not in the expected format/);
});

test('local model: stopped at the token limit, the last key point may be cut and is dropped', async () => {
  const { fetchImpl } = fakeOllama(answer(md('Un résumé.', ['Un', 'Deux', 'Trois incompl']), 'length'));
  const out = await summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl });
  assert.deepEqual(out.keyPoints, ['Un', 'Deux']);
});

test('local summaries go through the model queue: asked for → interactive, prefetch → background', async () => {
  const calls = [];
  const queue = (fn, { priority, key }) => { calls.push({ priority, key }); return fn(); };
  const reply = answer(md('S.', ['A']));
  await summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl: fakeOllama(reply).fetchImpl, queue });
  await summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl: fakeOllama(reply).fetchImpl, queue, priority: 0, key: 'summary:abc' });
  assert.deepEqual(calls, [{ priority: 1, key: undefined }, { priority: 0, key: 'summary:abc' }]);   // PRIORITY.interactive, PRIORITY.background
});

test('a summary cut in the middle of its last sentence keeps only the complete sentences', async () => {
  // Real answer from ministral-3:3b (2026-12-15), when a JSON schema let a quote close its text;
  // kept as a safety net for any answer that stops midway
  const cut = "L'article explore **GPT-6.3 Astra**. Il détaille des projets 3D. L'article souligne aussi une tendance à l'utilisation de modes";
  const { fetchImpl, calls } = fakeOllama(answer(md(cut, ['A'])));
  const out = await summarizeWithOllama({ title: 'T', url: 'u', text: 'x' }, { baseUrl: 'http://o', fetchImpl });
  assert.equal(out.summary, "L'article explore **GPT-6.3 Astra**. Il détaille des projets 3D.");
  // The model is asked for French quotes, which can't close a JSON string
  assert.match(calls[0].body.messages[0].content, /« »/);
});

test('completeSentences: abbreviations, numbers and closing marks are not cuts', () => {
  const whole = 'Un clip (ex. : un pélican) sort en v2.6 le 3 déc. 2026. Il cite « Astra ! » Le budget reste élevé (env. 20 M$).';
  assert.equal(completeSentences(` ${whole} `), whole);
  assert.equal(completeSentences('Fin en gras **ici**.'), 'Fin en gras **ici**.');
  assert.equal(completeSentences('Première phrase. Voir ex. Sora qui'), 'Première phrase.');
  // A sentence may start with a number or a name such as iOS: not lost with the cut one after it
  assert.equal(completeSentences('Phrase un. Le modèle sort sur iOS 18. iOS 19 arrive ensuite et'), 'Phrase un. Le modèle sort sur iOS 18.');
  assert.equal(completeSentences('Phrase un. 3 failles sont corrigées. 2 restent ouvertes, dont'), 'Phrase un. 3 failles sont corrigées.');
  assert.equal(completeSentences('Publié le 3 déc. 2026 par Google. La suite'), 'Publié le 3 déc. 2026 par Google.');
  // Without its final punctuation, a text was cut, even after a word that could end a sentence
  for (const cut of ['Phrase un. Les crédits mensuels (Pro)', 'Phrase un. Le chiffre clé : 20 %', 'Phrase un. Le modèle **Astra**', 'Phrase un. Cité dans « Astra »', 'Phrase un. Le groupe a extorqué 355', 'Phrase un. Voir fig.']) {
    assert.equal(completeSentences(cut), 'Phrase un.', cut);
  }
  // The straight quote usually follows **, ( or «: the cut ends with the mark it was opening
  assert.equal(completeSentences('Phrase un. L’opération baptisée **'), 'Phrase un.');
  assert.equal(completeSentences('Phrase un. Les utilisateurs voient l’erreur ('), 'Phrase un.');
  assert.equal(completeSentences('Phrase un. Microsoft répond par «'), 'Phrase un.');
  assert.equal(completeSentences('Phrase un. Voir fig. 3 pour le détail et'), 'Phrase un.');
  // Unit symbols take no period, "M." after a number is millions: both end a sentence. Months and titles don't, before what they qualify
  for (const whole of ['Le service a été coupé. Le redémarrage prend 5 min.', 'Les pertes atteignent 180 M.', 'Le débit atteint 3 Go/s au max.']) {
    assert.equal(completeSentences(whole), whole);
  }
  assert.equal(completeSentences('Phrase un. La panne a duré 30 min. Puis le correctif est'), 'Phrase un. La panne a duré 30 min.');
  assert.equal(completeSentences('Phrase un. Selon M. Dupont, le'), 'Phrase un.');
  assert.equal(completeSentences('Phrase un. Le correctif arrive le 3 déc.'), 'Phrase un.');
  assert.equal(completeSentences('Phrase un. Le correctif sort en sept. Il couvre'), 'Phrase un. Le correctif sort en sept.');
  assert.equal(completeSentences('Phrase un. Le correctif arrive en sept. **'), 'Phrase un.');
  assert.equal(completeSentences('Phrase un. Le texte cite l’art.'), 'Phrase un.');
  assert.equal(completeSentences('Phrase un. Le redémarrage prend 5 min. 3 failles restent'), 'Phrase un. Le redémarrage prend 5 min.');
  // English quotes close a sentence too; initials, titles and list numbers don't end one
  assert.equal(completeSentences('Phrase un. Il dit “Nous corrigeons.”'), 'Phrase un. Il dit “Nous corrigeons.”');
  assert.equal(completeSentences('Phrase un. Selon Simon W. Willison, le'), 'Phrase un.');
  assert.equal(completeSentences('Phrase un. Selon le Dr. Smith, le'), 'Phrase un.');
  assert.equal(completeSentences('Phrase un. Deux étapes : 1. Mettre'), 'Phrase un.');
  // Nothing complete to keep: the fragment stays, marked as cut, without what it was opening
  assert.equal(completeSentences('Une seule phrase coupée au milieu,'), 'Une seule phrase coupée au milieu…');
  assert.equal(completeSentences('Le groupe **Akira** baptisé **'), 'Le groupe **Akira** baptisé…');
  assert.equal(completeSentences('Le groupe nommé **Akira a'), 'Le groupe nommé Akira a…');
  assert.equal(completeSentences('Des pertes de 180 M$ (environ'), 'Des pertes de 180 M$ (environ…)');
  assert.equal(completeSentences('Selon le prestataire (« Yotpo'), 'Selon le prestataire (« Yotpo… »)');
  // Cut on what the next sentence was opening: the finished one before it stays
  assert.equal(completeSentences('Phrase un. Deux semaines. (**'), 'Phrase un. Deux semaines.');
  assert.equal(completeSentences('Phrase un. (Voir aussi la note.) Puis'), 'Phrase un. (Voir aussi la note.)');
});

// ── Long articles: notes on each part, then the summary from the notes ─────────

const paragraphs = (n, size) => Array.from({ length: n }, (_, i) => `Paragraphe ${i}. ${'x'.repeat(size)}`);

test('splitArticle: parts of similar sizes, cut at paragraph breaks, never over the limit', () => {
  const text = paragraphs(30, 1900).join('\n\n');                      // ~57.5k characters
  const { parts, cut } = splitArticle(text);
  assert.equal(cut, false);
  assert.equal(parts.length, 3);
  assert.ok(parts.every((p) => p.length <= 20_000 && p.length > 17_000), parts.map((p) => p.length).join());
  assert.ok(parts.every((p) => p.startsWith('Paragraphe ')));            // whole paragraphs
  assert.equal(parts.join('\n\n'), text);                               // nothing lost, in order
  // Short: one part, as it is
  assert.deepEqual(splitArticle('Court.'), { parts: ['Court.'], cut: false });
});

test('splitArticle: a paragraph longer than a part is cut after a sentence; past 4 parts the end is dropped', () => {
  const sentences = Array.from({ length: 400 }, (_, i) => `Phrase numéro ${i} assez longue pour compter.`).join(' ');   // one 18k paragraph
  const { parts } = splitArticle(`${sentences} ${sentences}`, { maxChars: 20_000 });
  assert.ok(parts.length === 2 && parts.every((p) => p.length <= 20_000));
  assert.ok(parts.every((p) => p.endsWith('.')), 'cut after a sentence');
  const huge = splitArticle(paragraphs(60, 1900).join('\n\n'));        // ~115k characters
  assert.equal(huge.parts.length, 4);
  assert.equal(huge.cut, true);
  assert.ok(huge.parts.every((p) => p.length <= 20_000));
});

// An Ollama that answers part notes, then the summary, and records what it was asked
const fakeMapReduce = () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const user = body.messages[1].content;
    const part = user.match(/^Partie (\d+) sur (\d+)$/m);
    const content = part
      ? `## Notes\n**Partie ${part[1]}** : elle annonce le fait n°${part[1]}. Un chiffre clé y est donné. Phrase coupée sans fin`
      : md('Le résumé de tout l’article.', ['Fait 1', 'Fait 2', 'Fait 3']);
    return { ok: true, status: 200, json: async () => answer(content) };
  };
  return { calls, fetchImpl };
};

test('a long article: notes on each part in order, then one summary from all the notes', async () => {
  const { calls, fetchImpl } = fakeMapReduce();
  const text = paragraphs(30, 1900).join('\n\n');
  const out = await summarizeWithOllama({ title: 'Long', url: 'https://ex.com/long', text }, { baseUrl: 'http://o', fetchImpl });
  assert.deepEqual(out, { summary: 'Le résumé de tout l’article.', keyPoints: ['Fait 1', 'Fait 2', 'Fait 3'], model: 'ministral-3:3b (local)' });
  assert.equal(calls.length, 4);                                          // 3 parts + the summary
  const [p1, p2, p3, final] = calls;
  for (const [i, call] of [p1, p2, p3].entries()) {
    assert.match(call.messages[0].content, /notes sur une partie d'un long article/);
    assert.match(call.messages[1].content, new RegExp(`^Partie ${i + 1} sur 3$`, 'm'));
    assert.ok(call.messages[1].content.length < 21_000);                   // fits one call
    assert.ok(call.options.num_predict < final.options.num_predict);      // short notes
  }
  assert.ok(p3.messages[1].content.includes('Paragraphe 29.'));          // the end of the article is read
  // The summary is asked in the usual format, from the cleaned notes, in order
  assert.match(final.messages[0].content, /## Points clés/);
  const notes = final.messages[1].content;
  assert.match(notes, /voici des notes sur chacune de ses 3 parties, dans l'ordre/);
  assert.ok(notes.indexOf('fait n°1') < notes.indexOf('fait n°2') && notes.indexOf('fait n°2') < notes.indexOf('fait n°3'));
  assert.doesNotMatch(notes, /## Notes|\*\*|Phrase coupée/);              // no headings, bold or cut sentence
  assert.doesNotMatch(notes, /La fin de l'article manque/);
});

test('a very long article: the summary is told its end is missing', async () => {
  const { calls, fetchImpl } = fakeMapReduce();
  await summarizeWithOllama({ title: 'T', url: 'u', text: paragraphs(60, 1900).join('\n\n') }, { baseUrl: 'http://o', fetchImpl });
  assert.equal(calls.length, 5);                                          // 4 parts + the summary
  assert.match(calls[4].messages[1].content, /La fin de l'article manque/);
});

test('a long article: each call is queued with the priority wanted at that moment', async () => {
  const seen = [];
  let wanted = 0;                                                         // background: a prefetch
  const queue = (fn, { priority, key }) => {
    seen.push([priority, key]);
    if (seen.length === 1) wanted = 1;                                    // someone clicks during part 1
    return fn();
  };
  await summarizeWithOllama({ title: 'T', url: 'u', text: paragraphs(30, 1900).join('\n\n') },
    { baseUrl: 'http://o', fetchImpl: fakeMapReduce().fetchImpl, queue, priority: () => wanted, key: 'summary:abc' });
  assert.deepEqual(seen, [[0, 'summary:abc'], [1, 'summary:abc'], [1, 'summary:abc'], [1, 'summary:abc']]);
});

test('a long article: a part that fails or gives nothing fails the summary (the note keeps its extract)', async () => {
  const text = paragraphs(30, 1900).join('\n\n');
  let n = 0;
  const failing = async () => (++n === 2 ? { ok: false, status: 500, text: async () => 'boom' } : { ok: true, status: 200, json: async () => answer('Une note.') });
  await assert.rejects(summarizeWithOllama({ title: 'T', url: 'u', text }, { baseUrl: 'http://o', fetchImpl: failing }), /Ollama HTTP 500/);
  const empty = async () => ({ ok: true, status: 200, json: async () => answer('## Notes') });
  await assert.rejects(summarizeWithOllama({ title: 'T', url: 'u', text }, { baseUrl: 'http://o', fetchImpl: empty }), /empty notes for part 1\/3/);
});
