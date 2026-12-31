import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSwap } from './memory.js';

test('parseSwap: share of the swap in use, from /proc/meminfo', () => {
  const meminfo = 'MemTotal:       15719000 kB\nSwapCached:       120000 kB\nSwapTotal:       8000508 kB\nSwapFree:         345000 kB\n';
  assert.deepEqual(parseSwap(meminfo), { percent: 96, usedGb: 7.3, totalGb: 7.6 });
});

test('parseSwap: null without swap, or when the file can\'t be understood', () => {
  assert.equal(parseSwap('SwapTotal:             0 kB\nSwapFree:              0 kB\n'), null);
  assert.equal(parseSwap('SwapTotal:       8000508 kB\n'), null);
  assert.equal(parseSwap(''), null);
});
