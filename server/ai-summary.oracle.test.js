// completeSentences() against texts whose sentence ends are known in advance: they are built
// from whole sentences — tricky ones, and real summaries from the local model — so the check
// never relies on the function itself to say where a sentence ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { completeSentences } from './ai-summary.js';

// Real answers of ministral-3:3b (2026-12-14/15), each complete
const REAL = JSON.parse(readFileSync(new URL('./fixtures/ai-summaries.json', import.meta.url), 'utf8'));
// One complete sentence each, with what could fool the sentence detection
const TRICKY = [
  'Le redémarrage prend 5 min.', 'La panne a duré 30 min 20 s au total.', 'Les pertes atteignent 180 M.',
  'Selon M. Dupont, le correctif est prêt.', 'Le correctif arrive le 3 déc. 2026.', 'Voir fig. 3 pour le détail.',
  'Le débit atteint 3 Go/s au max.', 'iOS 19 corrige la faille.', '3 failles restent ouvertes.',
  '(Voir aussi la note de Microsoft.)', 'Le groupe **Akira** revendique l’attaque.',
  'Le modèle « Astra » impressionne (ex. : un pélican à vélo).', 'La version 2.6 est disponible !', 'Pourquoi maintenant ?',
  'Le score CVSS atteint 9.8 (critique).', 'Les crédits (Pro, env. 25 h) suffisent.', 'macOS suit la semaine prochaine…',
  'Le texte cite l’art. 5 du RGPD.', 'Le taux d’échec est de 20 %.', '**Important** : le patch est urgent.',
  'Elle coûte 10 € par mois (cf. la FAQ).', 'Le rapport compte 40 p. au total.', 'L’attaque date de sept. 2025 selon Europol.',
  '« Nous avons corrigé la faille », indique **Microsoft**.', 'Le correctif (KB5143899) est disponible.',
  'Selon Simon W. Willison, Astra domine.', 'Selon le Dr. Smith, le patch suffit.',
  'La procédure : 1. Mettre à jour, puis redémarrer.', 'Microsoft déclare “Nous corrigeons la faille.”',
  'Le mode porte le nom ‘Ultra.’'
];
// What the model may have been opening when its straight quote cut the text
const TAILS = ['', ' **', ' (', ' «', ' “', ' : ', ' (**'];

const count = (s, m) => s.split(m).length - 1;
const balanced = (s) => count(s, '**') % 2 === 0 && count(s, '(') <= count(s, ')')
  && count(s, '«') <= count(s, '»') && count(s, '“') <= count(s, '”');
const ENDS_LIKE_SENTENCE = /[.!?…][»)\]*”’]*$/u;
const FRAGMENT = /…[) »”]*$/u;
const noBold = (s) => s.replace(/\*\*/g, '');

// Texts: each real summary, each tricky sentence, and fixed random mixes of both
const texts = [...REAL.map((s) => [{ s, real: true }]), ...TRICKY.map((s) => [{ s, real: false }])];
let seed = 42;
const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
for (let k = 0; k < 250; k++) {
  const units = rand(4) === 0 ? [{ s: REAL[rand(REAL.length)], real: true }] : [];
  for (let j = 2 + rand(4); j > 0; j--) units.push({ s: TRICKY[rand(TRICKY.length)], real: false });
  texts.push(units);
}

test('complete texts are kept, cut texts keep exactly their complete sentences', () => {
  const failures = [];
  const fail = (why, context) => failures.push({ why, ...context });
  let cases = 0;
  for (const units of texts) {
    const text = units.map((u) => u.s).join(' ');
    const bounds = [];
    for (let pos = 0, i = 0; i < units.length; pos += units[i].s.length + 1, i++) bounds.push({ end: pos + units[i].s.length, real: units[i].real });
    cases++;
    if (completeSentences(text) !== text) fail('complete text changed', { text, result: completeSentences(text) });
    for (const space of text.matchAll(/ /g)) {
      const at = space.index;
      const cutIn = bounds.find((b) => b.end >= at);         // the unit the cut falls in
      const done = bounds.filter((b) => b.end <= at).at(-1);  // the last unit before the cut
      for (const tail of TAILS) {
        const cut = text.slice(0, at) + tail;
        const result = completeSentences(cut);
        const context = { cut: cut.slice(-80), result: result.slice(-80) };
        cases++;
        if (!balanced(result)) fail('open mark', context);
        if (!done) {   // cut in the first sentence: a fragment, unless inside a real summary
          if (result === '') {   // no summary: only right when the cut left nothing but marks
            if (cut.replace(/[\s,;:–(«“*-]/gu, '')) fail('summary dropped', context);
          } else if (FRAGMENT.test(result)) {
            if (!noBold(text).startsWith(noBold(result.replace(FRAGMENT, '')))) fail('fragment not from the text', context);
          } else if (!cutIn.real) fail('cut sentence kept as complete', context);
          else if (!text.startsWith(result) || !ENDS_LIKE_SENTENCE.test(result)) fail('wrong result', context);
          continue;
        }
        if (!text.startsWith(result)) { fail('not the start of the text', context); continue; }
        if (!ENDS_LIKE_SENTENCE.test(result)) fail('does not end like a sentence', context);
        if (result.length < done.end) fail('complete sentence lost', context);
        // Past the last whole unit, only the sentences of a real summary may be kept
        if (result.length > done.end && !cutIn.real) fail('cut sentence kept as complete', context);
      }
    }
  }
  assert.ok(cases > 100_000, `${cases} cases`);
  assert.deepEqual(failures.slice(0, 5), [], `${failures.length} failures out of ${cases} cases`);
});
