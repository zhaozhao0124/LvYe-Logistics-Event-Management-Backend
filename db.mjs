import path from 'node:path';
import { mkdir, readdir, unlink } from 'node:fs/promises';

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch {
  /* Node 低于 22.5 时没有内置 SQLite，自动退回 JSON 存储 */
}

export function databaseAvailable() {
  return Boolean(DatabaseSync);
}

export async function openDatabase(file) {
  if (!DatabaseSync) return null;
  await mkdir(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS records (
      kind TEXT NOT NULL,
      position INTEGER NOT NULL,
      id TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at TEXT,
      PRIMARY KEY (kind, id)
    );
    CREATE INDEX IF NOT EXISTS idx_records_kind ON records(kind, position);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
  `);
  return db;
}

export function readRecords(db, kind) {
  if (!db) return null;
  try {
    const rows = db.prepare('SELECT data FROM records WHERE kind = ? ORDER BY position ASC').all(kind);
    return rows.map((row) => JSON.parse(row.data));
  } catch (err) {
    console.error(`  [warn] 数据库读取 ${kind} 失败：${err.message}`);
    return null;
  }
}

export function writeRecords(db, kind, items) {
  if (!db) return false;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM records WHERE kind = ?').run(kind);
    const stmt = db.prepare('INSERT INTO records (kind, position, id, data, updated_at) VALUES (?, ?, ?, ?, ?)');
    items.forEach((item, index) => {
      stmt.run(kind, index, String(item.id || index), JSON.stringify(item), item.updatedAt || item.createdAt || '');
    });
    db.exec('COMMIT');
    return true;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    console.error(`  [warn] 数据库写入 ${kind} 失败：${err.message}`);
    return false;
  }
}

/** 每天把数据库整库备份一份，最多保留 7 份 */
export async function backupDatabase(db, backupDir) {
  if (!db) return null;
  try {
    await mkdir(backupDir, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const target = path.join(backupDir, `greenleaf-${stamp}.db`);
    await unlink(target).catch(() => {});
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
    const files = (await readdir(backupDir)).filter((name) => /^greenleaf-\d{8}\.db$/.test(name)).sort();
    while (files.length > 7) {
      await unlink(path.join(backupDir, files.shift())).catch(() => {});
    }
    return target;
  } catch (err) {
    console.error(`  [warn] 数据库备份失败：${err.message}`);
    return null;
  }
}

export function closeDatabase(db) {
  if (!db) return;
  try { db.close(); } catch { /* ignore */ }
}
