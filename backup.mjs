/**
 * 一键备份 data 文件夹（数据库 + 活动记录 + 图片）
 * 用法：node backup.mjs
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(ROOT, 'data');
const DB = path.join(DATA, 'greenleaf.db');
const pad = (n) => String(n).padStart(2, '0');
const now = new Date();
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
const target = path.join(ROOT, '备份', `活动数据_${stamp}`);

const exists = async (file) => {
  try { await fs.access(file); return true; } catch { return false; }
};

const hasJson = await exists(path.join(DATA, 'activities.json'));
const hasDb = await exists(DB);
if (!hasJson && !hasDb) {
  console.log('\n  还没有数据文件，暂时不需要备份。\n');
  process.exit(0);
}

let count = 0;
if (hasJson) {
  try {
    const raw = await fs.readFile(path.join(DATA, 'activities.json'), 'utf8');
    count = JSON.parse(raw).activities.length;
  } catch {
    count = 0;
  }
}
if (!count && hasDb) {
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(DB);
    count = db.prepare('SELECT COUNT(*) AS n FROM records WHERE kind = ?').get('activities')?.n || 0;
    db.close();
  } catch {
    count = 0;
  }
}

await fs.mkdir(path.dirname(target), { recursive: true });
await fs.cp(DATA, target, { recursive: true });

// 用 SQLite 的在线备份生成一致的数据库副本，避免直接复制到未提交的 WAL
if (hasDb) {
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const snapshot = path.join(target, 'greenleaf-snapshot.db');
    const db = new DatabaseSync(DB);
    db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
    db.close();
    await fs.rename(snapshot, path.join(target, 'greenleaf.db'));
    await fs.rm(path.join(target, 'greenleaf.db-wal'), { force: true });
    await fs.rm(path.join(target, 'greenleaf.db-shm'), { force: true });
  } catch {
    /* 数据库快照失败时保留直接复制的文件 */
  }
}

console.log('');
console.log('  备份完成');
console.log('  ------------------------------------');
console.log(`  保存位置：${target}`);
console.log(`  活动记录：${count} 条（含全部车位图、路线图）`);
console.log('  已包含 SQLite 数据库和每日备份。');
console.log('  把这个文件夹复制到 U 盘或网盘即可妥善保存。');
console.log('');
