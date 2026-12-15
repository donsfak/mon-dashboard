// parseMarkdownAnswer() against answers generated from every format variant it supports,
// combined at random: the summary and key points are known in advance, so each mismatch is a
// real interaction between the parser's rules, not a case someone thought of.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdownAnswer } from './ai-summary.js';

const SUMMARY = ['Le patch sort en urgence.', 'Il corrige la faille CVE-2026-1234.'];
const POINTS = ['Microsoft publie le correctif', 'La faille touche Windows 11', 'Les serveurs restent exposés', 'Mettre à jour sans attendre'];
const OPTIONS = {
  fence: ['', '```markdown\n', '```\n'],
  summaryTitle: ['## Résumé', '**Résumé**', '**Résumé :**', 'Résumé :', '### Résumé', null],
  summaryBody: ['paragraph', 'two lines', 'bullets'],
  separator: ['', '---\n', '***\n', '___\n'],
  pointsTitle: ['## Points clés', '**Points clés :**', '### Points-clés', 'À retenir :', 'Points clés', null],
  bullet: ['-', '*', '•', '–', '1.', '1)'],
  indent: ['', '  ', '\t', 'tab then spaces'],   // a tab is 4 columns: same level as 4 spaces
  pointOnTwoLines: [false, true],
  // groups of points: titled (#### or bold), or split by a separator
  groups: ['none', 'heading', 'bold', 'separator'],
  // after the list: nothing, a comment (after a blank line or right under it), closing sections
  ending: ['', '\nCes points résument l’article.', 'Ces points résument l’article.', '\n## Sources\n- https://example.com/a',
    '\n**Pour aller plus loin**\n- Lire la doc', '\n## Conclusion\nTexte final.', '\n---\nCes points résument l’article.',
    // A section the parser doesn't know by name, as high as the list's title: it still ends the list
    '\n## Autres lectures\n- Un autre article'],
  order: ['summary first', 'points first']
};

// mulberry32: every bit well mixed, so the options vary independently of each other
const random = (seed) => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (t ^ (t >>> 14)) >>> 0;
};

// Combinations with nothing to split on are not supported, by design
const supported = (o) => (o.summaryTitle || o.pointsTitle)
  && (o.order === 'summary first' || (o.summaryTitle && o.pointsTitle))
  && (o.pointsTitle || (o.summaryBody !== 'bullets' && o.groups === 'none'))   // untitled list after bullets: ambiguous
  && !(o.groups === 'heading' && o.pointsTitle?.startsWith('###'));          // group titles sit deeper than the list's

const answer = (o) => {
  const marker = (i) => (/^1[.)]$/.test(o.bullet) ? `${i + 1}${o.bullet[1]}` : o.bullet);
  const body = o.summaryBody === 'paragraph' ? SUMMARY.join(' ')
    : o.summaryBody === 'two lines' ? SUMMARY.join('\n') : SUMMARY.map((s) => `- ${s}`).join('\n');
  const summary = `${o.summaryTitle ? `${o.summaryTitle}\n` : ''}${body}\n`;
  const indent = (i) => (o.indent === 'tab then spaces' ? (i === 0 ? '\t' : '    ') : o.indent);
  const lines = [];
  POINTS.forEach((p, i) => {
    if (o.groups === 'separator' && i === 2) lines.push('---');
    else if (['heading', 'bold'].includes(o.groups) && (i === 0 || i === 2)) lines.push(o.groups === 'heading' ? `#### Groupe ${i}` : `**Groupe ${i}**`);
    const cut = o.pointOnTwoLines && i === 1 ? p.indexOf(' ', 10) : -1;
    if (cut > 0) lines.push(`${indent(i)}${marker(i)} ${p.slice(0, cut)}`, `${indent(i)}  ${p.slice(cut + 1)}`);
    else lines.push(`${indent(i)}${marker(i)} ${p}`);
  });
  const points = `${o.pointsTitle ? `${o.pointsTitle}\n` : ''}${lines.join('\n')}\n`;
  const text = o.order === 'summary first' ? `${summary}\n${o.separator}${points}${o.ending}` : `${points}\n${o.separator}${summary}`;
  return `${o.fence}${text}${o.fence ? '\n```' : ''}`;
};

test('every supported combination of format variants gives the summary and all key points', () => {
  const next = random(7);
  const failures = [];
  let cases = 0;
  while (cases < 5000) {
    const o = Object.fromEntries(Object.entries(OPTIONS).map(([key, values]) => [key, values[next() % values.length]]));
    if (!supported(o)) continue;
    cases++;
    const text = answer(o);
    let got;
    try { got = parseMarkdownAnswer(text); } catch (err) { got = { error: err.message }; }
    if (got.summary !== SUMMARY.join(' ') || JSON.stringify(got.keyPoints) !== JSON.stringify(POINTS)) failures.push({ text, got });
  }
  assert.deepEqual(failures.slice(0, 3), [], `${failures.length} failures out of ${cases} answers`);
});
