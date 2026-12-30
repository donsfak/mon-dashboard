import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scripts/set-password.cjs', import.meta.url));

// Always a refused password (too short): the script must stop before it writes .env
const type = (keys) => spawnSync(process.execPath, [SCRIPT], { input: keys, encoding: 'utf8', timeout: 10_000 });

const BACKSPACE = '\x7f';
const LEFT = '\x1b[D';

for (const [name, keys] of [
  ['typing', 'zqxjk\r'],
  ['a backspace', `zqxjkw${BACKSPACE}\r`],
  ['an insertion in the middle', `zqxj${LEFT}k\r`],
]) {
  test(`the password prompt shows nothing of the input after ${name}`, () => {
    const { stdout, stderr, status } = type(keys);
    assert.equal(status, 1);
    assert.match(stderr, /Trop court/);
    assert.match(stdout, /Nouveau mot de passe/);
    assert.doesNotMatch(stdout, /zq/);
  });
}
