// Daily copy of the dashboard's state — the Veille's read and saved items, the alerts already
// sent — out of its Docker volume, to BACKUP_DIR (a host folder), one folder per day, the last
// KEEP_DAYS kept. Restore: copy a day's files back into the data volume and restart.

import path from 'path';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'fs/promises';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_FOLDER = /^\d{4}-\d{2}-\d{2}$/;

export async function backupState({ dataDir, backupDir, keep = 14, now = new Date() }) {
  const day = now.toISOString().slice(0, 10);
  const target = path.join(backupDir, day);
  await mkdir(target, { recursive: true });
  const files = (await readdir(dataDir)).filter((f) => f.endsWith('.json'));
  for (const file of files) {
    // Through a temporary name: a copy cut short never replaces a good one. Read then written,
    // not copyFile: that one also copies the file mode, which NTFS (/mnt/Data) refuses (EPERM)
    const tmp = path.join(target, `${file}.tmp`);
    await writeFile(tmp, await readFile(path.join(dataDir, file)));
    await rename(tmp, path.join(target, file));
  }
  // Oldest days beyond `keep`; other folders in BACKUP_DIR are left alone
  const days = (await readdir(backupDir)).filter((d) => DAY_FOLDER.test(d)).sort();
  const pruned = days.slice(0, Math.max(0, days.length - keep));
  for (const d of pruned) await rm(path.join(backupDir, d), { recursive: true, force: true });
  return { target, files, pruned };
}

export function startDailyBackup({ dataDir, backupDir = process.env.BACKUP_DIR, keep = Number(process.env.BACKUP_KEEP_DAYS) || 14, now = Date.now }) {
  if (!backupDir) return null;
  // For the alerts (server/alerts.js): a backup that keeps failing must not go unnoticed
  const status = { startedAt: now(), lastSuccessAt: null, lastError: null };
  const run = () => backupState({ dataDir, backupDir, keep })
    .then(({ target, files, pruned }) => {
      status.lastSuccessAt = now();
      status.lastError = null;
      console.log(`💾 Sauvegarde : ${files.length} fichier(s) → ${target}${pruned.length ? ` (${pruned.length} jour(s) ancien(s) supprimé(s))` : ''}`);
    })
    .catch((err) => {
      status.lastError = err.message;
      console.error(`❌ Sauvegarde de l'état — ${err.message}`);
    });
  // Once shortly after start (a deploy is a good moment), then every day
  setTimeout(run, 30_000).unref();
  setInterval(run, DAY_MS).unref();
  return { run, status: () => ({ ...status }) };
}
