import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { backupState } from './backup.js';

const setup = async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'backup-'));
  const dataDir = path.join(root, 'data');
  const backupDir = path.join(root, 'backups');
  await mkdir(dataDir);
  await writeFile(path.join(dataDir, 'watch-state.json'), '{"read":{"a":1},"saved":[]}');
  await writeFile(path.join(dataDir, 'alerts-state.json'), '{"notified":[]}');
  await writeFile(path.join(dataDir, 'watch-state.json.tmp'), 'half-written');   // never copied
  return { dataDir, backupDir };
};

test('copies the state files into a folder for the day', async () => {
  const { dataDir, backupDir } = await setup();
  const { target, files } = await backupState({ dataDir, backupDir, now: new Date('2026-12-17T03:00:00Z') });
  assert.equal(target, path.join(backupDir, '2026-12-17'));
  assert.deepEqual(files.sort(), ['alerts-state.json', 'watch-state.json']);
  assert.equal(await readFile(path.join(target, 'watch-state.json'), 'utf8'), '{"read":{"a":1},"saved":[]}');
  assert.deepEqual((await readdir(target)).sort(), ['alerts-state.json', 'watch-state.json']);   // no .tmp left
});

test('a second run the same day replaces that day\'s copy', async () => {
  const { dataDir, backupDir } = await setup();
  const now = new Date('2026-12-17T03:00:00Z');
  await backupState({ dataDir, backupDir, now });
  await writeFile(path.join(dataDir, 'watch-state.json'), '{"read":{},"saved":[{"id":"x"}]}');
  await backupState({ dataDir, backupDir, now });
  assert.equal(await readFile(path.join(backupDir, '2026-12-17', 'watch-state.json'), 'utf8'), '{"read":{},"saved":[{"id":"x"}]}');
});

test('keeps the last days only, and leaves other folders alone', async () => {
  const { dataDir, backupDir } = await setup();
  await mkdir(path.join(backupDir, 'manual-before-upgrade'), { recursive: true });
  for (let d = 1; d <= 5; d++) {
    await backupState({ dataDir, backupDir, keep: 3, now: new Date(`2026-12-0${d}T03:00:00Z`) });
  }
  assert.deepEqual((await readdir(backupDir)).sort(), ['2026-12-03', '2026-12-04', '2026-12-05', 'manual-before-upgrade']);
});

test('the daily run reports its last success and error, for the alerts', async () => {
  const { dataDir, backupDir } = await setup();
  let clock = 1_000;
  const quiet = [console.log, console.error];
  console.log = () => {}; console.error = () => {};
  try {
    const { startDailyBackup } = await import('./backup.js');
    const ok = startDailyBackup({ dataDir, backupDir, now: () => clock });
    assert.deepEqual(ok.status(), { startedAt: 1_000, lastSuccessAt: null, lastError: null });
    clock = 2_000;
    await ok.run();
    assert.deepEqual(ok.status(), { startedAt: 1_000, lastSuccessAt: 2_000, lastError: null });

    const broken = startDailyBackup({ dataDir: path.join(dataDir, 'missing'), backupDir, now: () => clock });
    await broken.run();
    assert.equal(broken.status().lastSuccessAt, null);
    assert.match(broken.status().lastError, /ENOENT/);
    assert.equal(startDailyBackup({ dataDir, backupDir: '' }), null);
  } finally {
    [console.log, console.error] = quiet;
  }
});
