#!/usr/bin/env node
/**
 * 绿叶物流 · 活动管理平台
 * 零依赖 Node.js 服务端（仅使用 Node 内置模块）
 *
 * 数据：data/activities.json     图片：data/uploads/
 * 启动：node server.mjs          默认端口 8787
 */
import http from 'node:http';
import { promises as fsp, createReadStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { hashPassword, verifyPassword, isHashed } from './password.mjs';
import { databaseAvailable, openDatabase, readRecords, writeRecords, backupDatabase, closeDatabase } from './db.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DATA_FILE = path.join(DATA_DIR, 'activities.json');
const DB_FILE = path.join(DATA_DIR, 'greenleaf.db');
const DB_BACKUP_DIR = path.join(DATA_DIR, 'backups');
const NOTICE_IMAGE_DIR = path.join(DATA_DIR, 'notice-images');
const BACKGROUND_DIR = path.join(DATA_DIR, 'backgrounds');
const NOTICE_DEFAULT_FILE = path.join(DATA_DIR, 'notice-default-image.json');
const SAVES_DIR = path.join(DATA_DIR, 'saves');
const SAVES_FILE = path.join(DATA_DIR, 'saves.json');
const GALLERY_DIR = path.join(DATA_DIR, 'gallery');
const GALLERY_THUMB_DIR = path.join(GALLERY_DIR, 'thumbs');
const GALLERY_FILE = path.join(DATA_DIR, 'gallery.json');
const CONFIG_FILE = path.join(ROOT, 'config.json');

let savesData = { saves: [] };
try {
  const parsed = JSON.parse(await fsp.readFile(SAVES_FILE, 'utf8'));
  if (Array.isArray(parsed.saves)) savesData = parsed;
} catch {
  /* 首次运行没有存档库 */
}

async function persistSaves() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const temp = `${SAVES_FILE}.tmp`;
  await fsp.writeFile(temp, `${JSON.stringify(savesData, null, 2)}\n`, 'utf8');
  await fsp.rename(temp, SAVES_FILE);
}

let galleryData = { version: 1, items: [] };
try {
  const parsed = JSON.parse(await fsp.readFile(GALLERY_FILE, 'utf8'));
  if (parsed && Array.isArray(parsed.items)) galleryData = { version: 1, items: parsed.items };
} catch {
  /* 首次运行还没有图床元数据 */
}

async function persistGallery() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const temp = `${GALLERY_FILE}.tmp`;
  await fsp.writeFile(temp, `${JSON.stringify(galleryData, null, 2)}\n`, 'utf8');
  await fsp.rename(temp, GALLERY_FILE);
}

// SQLite 数据库（Node 22.5+ 内置）；不可用时自动退回 JSON
let db = await openDatabase(DB_FILE);
let tmpEventsCache = { at: 0, data: null };
const tmpImageCache = new Map();
let tmpSearchCache = { at: 0, items: null };
const tmpSearchQueryCache = new Map();
let tmpMapServersCache = { at: 0, data: null };
const tmpMapPlayersCache = new Map();
let tmpMapHmpCache = { at: 0, data: null };
let tmpCompanyCache = { at: 0, data: null };
const TMP_MAP_BOUNDS = { x1: -100000, y1: -124000, x2: 89000, y2: 92000 };
const TMP_MAP_IMAGE = { width: 1400, height: 1574, x1: -100000, y1: -124000, x2: 89000, y2: 92000 };

/** 读取 config.json（可选）：端口、访问密码、是否自动打开浏览器 */
let config = {};
try {
  config = JSON.parse(await fsp.readFile(CONFIG_FILE, 'utf8'));
} catch (err) {
  if (err.code !== 'ENOENT') {
    console.warn('  [warn] config.json 格式不正确，已忽略：', err.message);
  }
}

const PORT = Number(process.env.PORT || config.port || 8787);
const HOST = String(process.env.HOST || config.host || '0.0.0.0');
const AUTO_OPEN = process.env.NO_OPEN ? false : config.openBrowser !== false;
const PUBLIC_BASE_URL = String(
  config.publicUrl || config.siteUrl || process.env.PUBLIC_URL || 'https://www.cnxtteam.top',
).replace(/\/+$/, '');
const SAVE_LOADER_KEY = String(config.saveLoaderKey || 'lvye-desktop-2026');

function publicActivityUrl(id) {
  return `${PUBLIC_BASE_URL}/share.html?id=${encodeURIComponent(id)}`;
}

function appendActivityLinks(text, items) {
  const source = String(text || '').trim();
  if (!items.length) return source;
  const missing = items
    .map((item) => `活动详情：${publicActivityUrl(item.id)}`)
    .filter((line) => !source.includes(line.replace('活动详情：', '')));
  if (!missing.length) return source;
  return `${source}\n\n${missing.join('\n')}`.trim();
}

/** QQ 群机器人（OneBot 协议，如 NapCat / Lagrange） */
const QQ_BOT = config.qqBot && typeof config.qqBot === 'object' ? config.qqBot : {};

function normalizeGroupIds(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[\s,，;；]+/);
  const list = raw
    .map((item) => String(item).trim())
    .filter(Boolean)
    // 纯数字的统一去掉前导零，避免 "0123" 和 "123" 被当成两个群
    .map((item) => (/^\d+$/.test(item) ? String(Number(item)) : item));
  return [...new Set(list)];
}

function normalizeSendTimes(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[\s,，;；]+/);
  const times = raw
    .map((item) => String(item).trim())
    .filter((item) => /^\d{1,2}:\d{2}$/.test(item))
    .map((item) => {
      const [hour, minute] = item.split(':');
      return `${String(Number(hour)).padStart(2, '0')}:${minute}`;
    });
  const unique = [...new Set(times)];
  unique.sort();
  return unique.length ? unique : ['09:00'];
}

const QQ_GROUP_IDS = normalizeGroupIds(QQ_BOT.groupIds ?? QQ_BOT.groupId);
const QQ_ENABLED = Boolean(QQ_BOT.enabled && QQ_BOT.apiUrl && QQ_GROUP_IDS.length);
const QQ_SEND_TIMES = normalizeSendTimes(QQ_BOT.sendTimes ?? QQ_BOT.sendTime);
const QQ_API_READY = Boolean(QQ_BOT.apiUrl);

function normalizeOneTime(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) return '';
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return '';
  return `${String(hour).padStart(2, '0')}:${match[2]}`;
}

const TMP_MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };

function decodeTmpText(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#0?39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTmpDate(text) {
  const match = /([A-Z][a-z]{2}), ([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) (\d{2}):(\d{2})/.exec(String(text || ''));
  if (!match || TMP_MONTHS[match[2]] === undefined) return '';
  const year = Number(match[4]);
  const month = String(TMP_MONTHS[match[2]] + 1).padStart(2, '0');
  const day = String(Number(match[3])).padStart(2, '0');
  return `${year}-${month}-${day} ${match[5]}:${match[6]}:00`;
}

// 直接解析 TMP 搜索页的活动卡片，省掉逐条查详情
function parseTmpSearchCards(html) {
  const chunks = String(html || '').split('<div class="col-md-4').slice(1);
  const seen = new Set();
  const items = [];
  for (const chunk of chunks) {
    const link = /href="https:\/\/truckersmp\.com\/events\/(\d+)-([^"]*)"/.exec(chunk);
    if (!link) continue;
    const id = Number(link[1]);
    if (seen.has(id)) continue;
    const title = /<h4[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/.exec(chunk);
    const date = /([A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, \d{4} \d{2}:\d{2})/.exec(chunk);
    const vtc = /href="https:\/\/truckersmp\.com\/vtc\/[^"]+"[^>]*>([\s\S]*?)<\/a>/.exec(chunk);
    const name = decodeTmpText(title ? title[1] : '');
    if (!name) continue;
    const startAt = parseTmpDate(date ? date[1] : '');
    if (!startAt) continue;
    seen.add(id);
    items.push({
      id,
      name,
      vtc: decodeTmpText(vtc ? vtc[1] : ''),
      game: '',
      startAt,
      url: `https://truckersmp.com/events/${id}-${link[2]}`,
    });
  }
  return items;
}

const QQ_NOTICE_SLOT = normalizeOneTime(QQ_BOT.noticeTime ?? '16:00');
const QQ_NOTICE_ENABLED = QQ_BOT.noticeEnabled !== false && Boolean(QQ_NOTICE_SLOT);
const QQ_NOTICE_PINNED = QQ_BOT.noticePinned !== false;
const QQ_REPLY_ENABLED = QQ_BOT.replyEnabled !== false;
const QQ_NOTICE_AUTO_DELETE = QQ_BOT.noticeAutoDelete !== false;
const QQ_REPLY_POLL_SECONDS = Math.max(2, Number(QQ_BOT.replyPollSeconds) || 4);

/**
 * 账号：优先读 config.users；密码支持 passwordHash（scrypt）或明文 password。
 * 发现明文密码时自动转成哈希并写回 config.json。
 * 老配置的 authUser/authPass 兼容为管理员，同样会自动转换。
 */
const OWNER_DISPLAY_FALLBACK = { zhaozhao: '昭昭', lingyun: '凌云' };

async function loadUsers() {
  const users = [];
  let migrated = false;
  const list = Array.isArray(config.users) ? config.users : [];

  for (const raw of list) {
    if (!raw || typeof raw.username !== 'string' || !raw.username.trim()) continue;

    let hash = typeof raw.passwordHash === 'string' && isHashed(raw.passwordHash) ? raw.passwordHash : '';

    if (!hash && typeof raw.password === 'string' && raw.password) {
      hash = await hashPassword(raw.password);
      raw.passwordHash = hash;
      delete raw.password;
      migrated = true;
    }
    if (!hash) continue;

    const role = raw.role === 'owner' || raw.role === 'admin' ? 'owner' : raw.role === 'manager' ? 'manager' : 'viewer';
    if (raw.role !== role) {
      raw.role = role;
      migrated = true;
    }

    users.push({
      username: raw.username.trim(),
      passwordHash: hash,
      role,
      displayName: typeof raw.displayName === 'string' && raw.displayName.trim()
        ? raw.displayName.trim().slice(0, 20)
        : (OWNER_DISPLAY_FALLBACK[raw.username.trim()] || ''),
    });
  }

  if (!users.length) {
    const legacyUser = String(process.env.AUTH_USER || config.authUser || '');
    const legacyPass = String(process.env.AUTH_PASS || config.authPass || '');
    if (legacyUser && legacyPass) {
      const hash = await hashPassword(legacyPass);
      config.users = [{ username: legacyUser, passwordHash: hash, role: 'owner' }];
      delete config.authUser;
      delete config.authPass;
      users.push({ username: legacyUser, passwordHash: hash, role: 'owner' });
      migrated = true;
    }
  }

  if (migrated) {
    try {
      await fsp.writeFile(CONFIG_FILE, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
      console.log('  已把 config.json 中的明文密码转换为加密存储（scrypt）。');
    } catch (err) {
      console.warn('  [warn] 明文密码已转为加密存储，但写回 config.json 失败：', err.message);
    }
  }

  return users;
}

const USERS = await loadUsers();
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const CHUXIN_USERS_FILE = path.join(DATA_DIR, 'chuxin-users.json');
const CHUXIN_OWNER_FILE = path.join(DATA_DIR, 'chuxin-owner.json');
const CHUXIN_ACTIVITIES_FILE = path.join(DATA_DIR, 'chuxin-activities.json');
const CHUXIN_ACCOUNTS_FILE = path.join(DATA_DIR, 'chuxin-accounts.json');
const CHUXIN_REQUESTS_FILE = path.join(DATA_DIR, 'chuxin-requests.json');
let chuxinAccounts = [];
let chuxinRequests = [];
const CHUXIN_SAVES_DIR = path.join(DATA_DIR, 'chuxin-saves');
let chuxinActivities = [];
// 初恋车队主管理：直接改这里，或在 config.json 里加 chuxinOwnerUsername / chuxinOwnerPassword
const CHUXIN_OWNER_USERNAME = String(config.chuxinOwnerUsername || 'chuxin');
const CHUXIN_OWNER_PASSWORD = String(config.chuxinOwnerPassword || 'chuxin123');
const CHUXIN_OWNER_DISPLAY = String(config.chuxinOwnerDisplayName || '初恋车队主管理');
let chuxinUsers = [];
let chuxinOwnerHash = '';

/** 注册用户（待审核 / 已通过 / 已拒绝 / 已停用），存在 data/users.json */
let dynamicUsers = [];

async function loadDynamicUsers() {
  const cached = readRecords(db, 'users');
  if (cached && cached.length) {
    dynamicUsers = cached;
    // 数据库有数据时同步写回 JSON，方便备份和人工查看
    await saveDynamicUsers();
  } else {
    try {
      const raw = await fsp.readFile(USERS_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      dynamicUsers = Array.isArray(parsed.users) ? parsed.users : [];
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.warn('  [warn] data/users.json 读取失败：', err.message);
      }
      dynamicUsers = [];
    }
    if (dynamicUsers.length) writeRecords(db, 'users', dynamicUsers);
  }

  // 旧数据里的 admin 统一降为「管理」，主管理只保留 config.json 里的账号
  let migrated = false;
  dynamicUsers = dynamicUsers.map((user) => {
    if (user && user.role === 'admin') {
      migrated = true;
      return { ...user, role: 'manager' };
    }
    return user;
  });
  if (migrated) await saveDynamicUsers();
}

async function saveDynamicUsers() {
  const tmp = `${USERS_FILE}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify({ version: 1, users: dynamicUsers }, null, 2)}\n`, 'utf8');
  try {
    await fsp.copyFile(USERS_FILE, `${USERS_FILE}.bak`);
  } catch {
    /* 首次保存没有旧文件 */
  }
  await fsp.rename(tmp, USERS_FILE);
  writeRecords(db, 'users', dynamicUsers);
}

/** 合并 config 里的固定账号和注册用户，返回账号（含状态） */
function findAccount(username) {
  const name = String(username || '').trim();
  if (!name) return null;

  const fixed = USERS.find((item) => item.username === name);
  if (fixed) return { ...fixed, status: 'approved', source: 'config' };

  const dynamic = dynamicUsers.find((item) => item.username === name);
  if (dynamic) return { ...dynamic, source: 'dynamic' };

  return null;
}

await loadDynamicUsers();

async function loadChuxinData() {
  chuxinUsers = [];
  try {
    const raw = await fsp.readFile(CHUXIN_USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    chuxinUsers = (Array.isArray(parsed.users) ? parsed.users : [])
      .filter((user) => user && typeof user.username === 'string' && user.username.trim())
      .map((user) => ({
        username: user.username.trim(),
        passwordHash: String(user.passwordHash || ''),
        displayName: String(user.displayName || '').trim().slice(0, 20),
        role: 'manager',
        status: user.status === 'disabled' ? 'disabled' : 'approved',
        createdAt: user.createdAt || new Date().toISOString(),
      }))
      .filter((user) => user.passwordHash);
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('  [warn] data/chuxin-users.json 读取失败：', err.message);
  }

  try {
    const raw = await fsp.readFile(CHUXIN_OWNER_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    chuxinOwnerHash = typeof parsed.passwordHash === 'string' && isHashed(parsed.passwordHash)
      ? parsed.passwordHash
      : '';
  } catch {
    chuxinOwnerHash = '';
  }
  if (!chuxinOwnerHash) {
    chuxinOwnerHash = await hashPassword(CHUXIN_OWNER_PASSWORD);
  }
}

async function saveChuxinUsers() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${CHUXIN_USERS_FILE}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify({ version: 1, users: chuxinUsers }, null, 2)}\n`, 'utf8');
  await fsp.rename(tmp, CHUXIN_USERS_FILE);
}

async function saveChuxinOwnerHash(hash) {
  chuxinOwnerHash = hash;
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.writeFile(CHUXIN_OWNER_FILE, `${JSON.stringify({ passwordHash: hash }, null, 2)}\n`, 'utf8');
}

async function loadChuxinActivities() {
  chuxinActivities = [];
  try {
    const raw = await fsp.readFile(CHUXIN_ACTIVITIES_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    chuxinActivities = (Array.isArray(parsed.activities) ? parsed.activities : [])
      .filter((item) => item && item.id)
      .map((item) => ({
        id: Number(item.id) || 0,
        name: String(item.name || '').slice(0, 120),
        date: String(item.date || ''),
        server: String(item.server || '').slice(0, 80),
        startTime: String(item.startTime || ''),
        endTime: String(item.endTime || ''),
        save: item.save && item.save.file ? {
          file: String(item.save.file),
          name: String(item.save.name || ''),
          size: Number(item.save.size) || 0,
          uploadedAt: String(item.save.uploadedAt || ''),
        } : null,
        createdAt: String(item.createdAt || ''),
        updatedAt: String(item.updatedAt || ''),
      }))
      .filter((item) => item.id && item.name);
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('  [warn] data/chuxin-activities.json 读取失败：', err.message);
  }
}

async function saveChuxinActivities() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${CHUXIN_ACTIVITIES_FILE}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify({ version: 1, activities: chuxinActivities }, null, 2)}\n`, 'utf8');
  await fsp.rename(tmp, CHUXIN_ACTIVITIES_FILE);
}

function chuxinPublicActivity(item) {
  return {
    id: item.id,
    name: item.name,
    date: item.date,
    server: item.server,
    startTime: item.startTime,
    endTime: item.endTime,
    save: item.save ? { name: item.save.name, size: item.save.size, uploadedAt: item.save.uploadedAt } : null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

async function loadChuxinAccounts() {
  chuxinAccounts = [];
  try {
    const raw = await fsp.readFile(CHUXIN_ACCOUNTS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    chuxinAccounts = (Array.isArray(parsed.accounts) ? parsed.accounts : [])
      .filter((item) => item && item.account)
      .map((item) => ({
        id: Number(item.id) || 0,
        account: String(item.account).slice(0, 40),
        displayName: String(item.displayName || '').slice(0, 20),
        qq: String(item.qq || '').slice(0, 20),
        team: String(item.team || '初恋车队').slice(0, 40),
        teamCode: String(item.teamCode || '').slice(0, 30),
        position: String(item.position || '').slice(0, 30),
        email: String(item.email || '').slice(0, 80),
        hmpId: String(item.hmpId || '').slice(0, 40),
        passwordHash: String(item.passwordHash || ''),
        status: item.status === 'disabled' ? 'disabled' : 'active',
        createdAt: String(item.createdAt || ''),
      }));
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('  [warn] data/chuxin-accounts.json 读取失败：', err.message);
  }
}

async function saveChuxinAccounts() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${CHUXIN_ACCOUNTS_FILE}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify({ version: 1, accounts: chuxinAccounts }, null, 2)}\n`, 'utf8');
  await fsp.rename(tmp, CHUXIN_ACCOUNTS_FILE);
}

function chuxinPublicAccount(item) {
  return {
    id: item.id,
    account: item.account,
    displayName: item.displayName || '',
    qq: item.qq,
    team: item.team,
    teamCode: item.teamCode,
    position: item.position,
    email: item.email,
    hmpId: item.hmpId,
    status: item.status,
    createdAt: item.createdAt,
  };
}

async function loadChuxinRequests() {
  chuxinRequests = [];
  try {
    const raw = await fsp.readFile(CHUXIN_REQUESTS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    chuxinRequests = (Array.isArray(parsed.requests) ? parsed.requests : [])
      .filter((item) => item && item.account)
      .map((item) => ({
        id: Number(item.id) || 0,
        account: String(item.account).slice(0, 40),
        displayName: String(item.displayName || '').slice(0, 20),
        qq: String(item.qq || '').slice(0, 20),
        team: String(item.team || '初恋车队').slice(0, 40),
        teamCode: String(item.teamCode || '').slice(0, 30),
        position: String(item.position || '').slice(0, 30),
        email: String(item.email || '').slice(0, 80),
        hmpId: String(item.hmpId || '').slice(0, 40),
        passwordHash: String(item.passwordHash || ''),
        createdAt: String(item.createdAt || ''),
      }));
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('  [warn] data/chuxin-requests.json 读取失败：', err.message);
  }
}

async function saveChuxinRequests() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${CHUXIN_REQUESTS_FILE}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify({ version: 1, requests: chuxinRequests }, null, 2)}\n`, 'utf8');
  await fsp.rename(tmp, CHUXIN_REQUESTS_FILE);
}

function chuxinPublicRequest(item) {
  return {
    id: item.id,
    account: item.account,
    displayName: item.displayName || '',
    qq: item.qq,
    team: item.team,
    teamCode: item.teamCode,
    position: item.position,
    email: item.email,
    hmpId: item.hmpId,
    createdAt: item.createdAt,
  };
}

function findChuxinAccount(username) {
  const name = String(username || '').trim();
  if (!name) return null;
  if (name === CHUXIN_OWNER_USERNAME) {
    return {
      username: CHUXIN_OWNER_USERNAME,
      passwordHash: chuxinOwnerHash,
      role: 'owner',
      displayName: CHUXIN_OWNER_DISPLAY,
      status: 'approved',
      source: 'chuxin-owner',
      platform: 'chuxin',
    };
  }
  const sharedOwner = USERS.find((user) => user.username === name && user.role === 'owner');
  if (sharedOwner) {
    return {
      username: sharedOwner.username,
      passwordHash: sharedOwner.passwordHash,
      role: 'owner',
      displayName: sharedOwner.displayName || OWNER_DISPLAY_FALLBACK[sharedOwner.username] || sharedOwner.username,
      status: 'approved',
      source: 'lvye-owner',
      platform: 'chuxin',
    };
  }
  const dynamic = chuxinUsers.find((user) => user.username === name);
  if (dynamic) return { ...dynamic, source: 'chuxin-dynamic', platform: 'chuxin' };
  const client = chuxinAccounts.find((item) => item.account === name && item.status === 'active');
  if (client) {
    return {
      username: client.account,
      passwordHash: client.passwordHash,
      role: 'member',
      displayName: client.displayName || client.account,
      status: 'approved',
      source: 'chuxin-client',
      platform: 'chuxin',
    };
  }
  return null;
}

await loadChuxinData();
await loadChuxinActivities();
await loadChuxinAccounts();
await loadChuxinRequests();

/**
 * 登录默认强制开启：即使 config.json 里没有账号，也不放行（登录页会提示去配置）。
 * 只有显式设置环境变量 ALLOW_ANONYMOUS=1 时才回到免登录模式，仅供本机开发调试。
 */
const AUTH_ENABLED = process.env.ALLOW_ANONYMOUS !== '1';
const SESSION_COOKIE = 'gl_session';
/** 会话空闲有效期：关闭页面后超过这个时间没有请求就要重新登录（默认 5 分钟） */
const SESSION_MINUTES = Math.max(1, Number(config.sessionMinutes) || 5);
const SESSION_TTL = SESSION_MINUTES * 60 * 1000;
const PUBLIC_FILES = new Set(['/login.html', '/login.css', '/login.js', '/favicon.png', '/logo.png', '/styles.css', '/register.html', '/register.js', '/forgot.html', '/forgot.js', '/guard.js', '/footer.js', '/footer.css', '/qq.html', '/terms.html', '/privacy.html', '/legal.css', '/share.html', '/share.css', '/share.js', '/save-loader.html', '/save-loader.css', '/save-loader.js', '/chuxin.html', '/chuxin.css', '/chuxin.js', '/chuxin-bg.js', '/chuxin-logo.jpg', '/jszip.min.js', '/theme-glass.css', '/theme-glass.js', '/tmp-map-ets2.jpg', '/map-locations.json', '/hmp-map.js', '/hmp-style.js', '/maplibre-gl.mjs', '/maplibre-gl-shared.mjs', '/maplibre-gl-worker.mjs', '/maplibre-gl.css', '/bg/bg-1.jpg', '/bg/bg-2.jpg', '/bg/bg-3.jpg', '/downloads/LvYeSaveLoaderSetup.exe']);
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const sessions = new Map();   // token -> { username, role, expires }
const loginAttempts = new Map(); // ip -> { count, first }
const registerAttempts = new Map(); // ip -> { count, first }
const qqCheckAttempts = new Map(); // ip -> { count, first }
const accountLookupAttempts = new Map(); // ip -> { count, first }
const forgotAttempts = new Map(); // ip -> { count, first }

setInterval(() => {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (session.expires < now) sessions.delete(token);
  }
  for (const [ip, record] of loginAttempts) {
    if (now - record.first > 10 * 60 * 1000) loginAttempts.delete(ip);
  }
}, 10 * 60 * 1000).unref();

const MAX_BODY = 40 * 1024 * 1024;        // 单次请求上限 40MB（两张压缩图）
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;  // 单张图片上限 8MB
const GALLERY_MAX_BYTES = 16 * 1024 * 1024;       // 图床原图上限 16MB
const GALLERY_THUMB_MAX_BYTES = 2 * 1024 * 1024;  // 图床缩略图上限 2MB

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/* ------------------------------------------------------------------ */
/* 网站底部（可在 data/site.json 里改）                                */
/* ------------------------------------------------------------------ */

const SITE_FILE = path.join(DATA_DIR, 'site.json');
const SITE_DEFAULT = {
  brand: '绿叶物流',
  slogan: '活动管理平台',
  about: '绿叶物流车队活动登记与通知平台，记录每一场联运。',
  copyright: '© {year} 绿叶物流 · 保留所有权利',
  icp: '备案号请填写',
  icpUrl: 'https://beian.miit.gov.cn/',
  links: [
    { label: '活动首页', url: '/' },
    { label: '申请账号', url: '/register.html' },
    { label: '找回密码', url: '/forgot.html' },
    { label: '管理登录', url: '/login.html' }
  ],
  contact: {
    qq: '',
    qqUrl: '',
    qqGroup: '',
    email: '',
    note: '有问题请加 QQ 联系管理员'
  }
};

async function readSite() {
  try {
    const raw = JSON.parse(await fsp.readFile(SITE_FILE, 'utf8'));
    return {
      ...SITE_DEFAULT,
      ...raw,
      links: Array.isArray(raw.links) ? raw.links : SITE_DEFAULT.links,
      contact: { ...SITE_DEFAULT.contact, ...(raw.contact || {}) },
    };
  } catch {
    return SITE_DEFAULT;
  }
}

/* ------------------------------------------------------------------ */
/* 更新日志（changelog.json，底部版本号点开可见）                      */
/* ------------------------------------------------------------------ */

const CHANGELOG_FILE = path.join(ROOT, 'changelog.json');
const CHANGELOG_DEFAULT = { version: '1.0.0', updatedAt: '', entries: [] };

async function readChangelog() {
  try {
    const raw = JSON.parse(await fsp.readFile(CHANGELOG_FILE, 'utf8'));
    return {
      version: String(raw.version || CHANGELOG_DEFAULT.version),
      updatedAt: String(raw.updatedAt || ''),
      entries: Array.isArray(raw.entries) ? raw.entries : [],
    };
  } catch {
    return CHANGELOG_DEFAULT;
  }
}

/* ------------------------------------------------------------------ */
/* 数据读写                                                            */
/* ------------------------------------------------------------------ */

let store = { version: 1, activities: [] };
let storeMtime = 0;
let writeQueue = Promise.resolve();

function withLock(fn) {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.catch(() => {});
  return run;
}

async function loadStoreFrom(file) {
  const raw = await fsp.readFile(file, 'utf8');
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed.activities)) throw new Error('数据格式不正确');
  return { version: 1, activities: parsed.activities };
}

async function syncStoreMtime() {
  try {
    storeMtime = (await fsp.stat(DATA_FILE)).mtimeMs;
  } catch {
    /* 文件不存在时忽略 */
  }
}

/**
 * 如果数据文件被其它进程改过，就重新读取。
 * 避免同一台机器跑了多个实例时，一个实例一直显示启动时读到的旧数据。
 */
async function ensureFreshStore() {
  try {
    const info = await fsp.stat(DATA_FILE);
    if (info.mtimeMs !== storeMtime) {
      store = await loadStoreFrom(DATA_FILE);
      storeMtime = info.mtimeMs;
    }
  } catch {
    /* 读不到就沿用内存里的数据 */
  }
}

async function backupJsonBeforeDb() {
  if (!db) return;
  const dbHasData = (readRecords(db, 'activities') || []).length > 0
    || (readRecords(db, 'users') || []).length > 0;
  if (dbHasData) return;

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const dir = path.join(DATA_DIR, `backup-before-db-${stamp}`);
  let copied = false;
  try {
    await fsp.mkdir(dir, { recursive: true });
    for (const file of [DATA_FILE, USERS_FILE]) {
      try {
        await fsp.copyFile(file, path.join(dir, path.basename(file)));
        copied = true;
      } catch {
        /* 文件不存在就跳过 */
      }
    }
    if (copied) {
      console.log(`  数据库首次导入前，已备份原 JSON 到：${dir}`);
    } else {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  } catch (err) {
    console.warn(`  [warn] 导入数据库前备份 JSON 失败：${err.message}`);
  }
}

async function initStorage() {
  await fsp.mkdir(UPLOAD_DIR, { recursive: true });
  await fsp.mkdir(GALLERY_THUMB_DIR, { recursive: true });
  await backupJsonBeforeDb();

  // 优先从 SQLite 数据库恢复；数据库为空时才读 JSON（并自动导入数据库）
  const cached = readRecords(db, 'activities');
  if (cached && cached.length) {
    store = { version: 1, activities: cached };
    await migrateStore();
    await saveStore();
    console.log(`  数据库：SQLite 已加载 ${cached.length} 条活动`);
    return;
  }

  try {
    store = await loadStoreFrom(DATA_FILE);
    await syncStoreMtime();
    await migrateStore();
    await saveStore();
    if (store.activities.length) {
      console.log(`  数据库：已把 ${store.activities.length} 条活动导入 SQLite`);
    }
    return;
  } catch (err) {
    // 首次使用：文件不存在，创建空数据
    if (err.code === 'ENOENT') {
      await saveStore();
      return;
    }

    // 文件存在但读不出来：绝不覆盖原文件
    console.error(`\n  数据文件读取失败：${err.message}`);
    try {
      store = await loadStoreFrom(`${DATA_FILE}.bak`);
      console.error('  已从备份 activities.json.bak 恢复数据，请确认内容是否完整。\n');
      await saveStore();
      await migrateStore();
      return;
    } catch {
      const broken = `${DATA_FILE}.broken-${Date.now()}`;
      await fsp.rename(DATA_FILE, broken).catch(() => {});
      console.error(`  原文件已另存为：${broken}`);
      console.error('  为避免用空数据覆盖，服务不会启动。请检查该文件后再重新启动。\n');
      process.exit(1);
    }
  }
}

async function saveStore() {
  const tmp = `${DATA_FILE}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(store, null, 2), 'utf8');
  // 保留上一版作为 .bak，写入异常时还能恢复
  try {
    await fsp.copyFile(DATA_FILE, `${DATA_FILE}.bak`);
  } catch {
    /* 第一次保存时没有旧文件 */
  }
  await fsp.rename(tmp, DATA_FILE);
  await syncStoreMtime();
  writeRecords(db, 'activities', store.activities);
}

/* ------------------------------------------------------------------ */
/* 数据库备份 / 恢复                                                   */
/* ------------------------------------------------------------------ */

function backupStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function createDbSnapshot(prefix = 'manual') {
  if (!db) throw new HttpError(400, '数据库未启用，暂时无法备份');
  await fsp.mkdir(DB_BACKUP_DIR, { recursive: true });
  const name = `${prefix}-${backupStamp()}.db`;
  const file = path.join(DB_BACKUP_DIR, name);
  await fsp.rm(file, { force: true });
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return { name, file, size: (await fsp.stat(file)).size };
}

async function listDbBackups() {
  await fsp.mkdir(DB_BACKUP_DIR, { recursive: true });
  const names = (await fsp.readdir(DB_BACKUP_DIR)).filter((name) => name.endsWith('.db'));
  const items = [];
  for (const name of names) {
    try {
      const info = await fsp.stat(path.join(DB_BACKUP_DIR, name));
      items.push({ name, size: info.size, mtime: info.mtime.toISOString() });
    } catch {
      /* 文件被删了就跳过 */
    }
  }
  return items.sort((a, b) => b.mtime.localeCompare(a.mtime));
}

async function reloadFromDatabase() {
  store = { version: 1, activities: readRecords(db, 'activities') || [] };
  await migrateStore();
  await saveStore();
  dynamicUsers = readRecords(db, 'users') || [];
  await saveDynamicUsers();
}

async function verifyDbFile(file) {
  if (!databaseAvailable()) return false;
  let handle = null;
  try {
    const { DatabaseSync } = await import('node:sqlite');
    handle = new DatabaseSync(file, { readOnly: true });
    const row = handle.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'records'").get();
    return Boolean(row);
  } catch {
    return false;
  } finally {
    try { handle?.close(); } catch { /* ignore */ }
  }
}

async function restoreDbBackup(name) {
  const safe = path.basename(String(name || ''));
  if (!/^[\w.-]+\.db$/.test(safe)) throw new HttpError(400, '备份文件名不正确');
  const file = path.join(DB_BACKUP_DIR, safe);
  if (!(await verifyDbFile(file))) throw new HttpError(400, '这个文件不是有效的本站备份');

  // 恢复前先给当前数据库留一份，万一恢复失败还能回去
  const safety = await createDbSnapshot('before-restore');
  closeDatabase(db);
  try {
    await fsp.copyFile(file, DB_FILE);
    await fsp.rm(`${DB_FILE}-wal`, { force: true });
    await fsp.rm(`${DB_FILE}-shm`, { force: true });
    db = await openDatabase(DB_FILE);
    await reloadFromDatabase();
  } catch (err) {
    try {
      await fsp.copyFile(safety.file, DB_FILE);
      await fsp.rm(`${DB_FILE}-wal`, { force: true });
      await fsp.rm(`${DB_FILE}-shm`, { force: true });
      db = await openDatabase(DB_FILE);
      await reloadFromDatabase();
    } catch {
      /* 回滚也失败时保留现场，交给人工处理 */
    }
    throw new HttpError(500, `恢复失败：${err.message}`);
  }
  return { restored: safe, safety: safety.name };
}

/* ------------------------------------------------------------------ */
/* 操作日志 / 通知记录                                                 */
/* ------------------------------------------------------------------ */

const AUDIT_FILE = path.join(DATA_DIR, 'audit-log.json');
const NOTIFY_LOG_FILE = path.join(DATA_DIR, 'notify-log.json');
const CREW_FILE = path.join(DATA_DIR, 'crew.json');

async function readCrew() {
  try {
    const data = JSON.parse(await fsp.readFile(CREW_FILE, 'utf8'));
    return Array.isArray(data.members) ? data.members : [];
  } catch {
    return [];
  }
}

async function saveCrew(members) {
  const tmp = `${CREW_FILE}.tmp`;
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.writeFile(tmp, `${JSON.stringify({ version: 1, members }, null, 2)}\n`, 'utf8');
  try {
    await fsp.copyFile(CREW_FILE, `${CREW_FILE}.bak`);
  } catch {
    /* 第一次保存没有旧文件 */
  }
  await fsp.rename(tmp, CREW_FILE);
}

async function readLogFile(file) {
  try {
    const data = JSON.parse(await fsp.readFile(file, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

async function appendLogFile(file, entry, max = 1000) {
  try {
    const list = await readLogFile(file);
    list.unshift(entry);
    await fsp.writeFile(file, JSON.stringify(list.slice(0, max), null, 2), 'utf8');
  } catch (err) {
    console.warn('  [warn] 写日志失败：', err.message);
  }
}

function audit(user, action, detail) {
  return appendLogFile(AUDIT_FILE, {
    at: new Date().toISOString(),
    user: user?.username || 'system',
    role: user?.role || '',
    action,
    detail,
  });
}

function logNotify(entry) {
  return appendLogFile(NOTIFY_LOG_FILE, {
    at: new Date().toISOString(),
    ...entry,
  }, 300);
}

function isStaffRole(role) {
  return role === 'owner' || role === 'manager';
}

function migrateActivity(item) {
  let changed = false;
  if (!Array.isArray(item.parkingMaps)) {
    item.parkingMaps = item.parkingMap ? [item.parkingMap] : [];
    changed = true;
  }
  if (!Array.isArray(item.routeMaps)) {
    item.routeMaps = item.routeMap ? [item.routeMap] : [];
    changed = true;
  }
  if (!Array.isArray(item.parkingThumbs)) { item.parkingThumbs = []; changed = true; }
  if (!Array.isArray(item.routeThumbs)) { item.routeThumbs = []; changed = true; }
  if (!item.status) { item.status = 'published'; changed = true; }
  if (item.deletedAt === undefined) { item.deletedAt = ''; changed = true; }
  const positions = normalizePositions(item.positions);
  if (JSON.stringify(positions) !== JSON.stringify(item.positions)) {
    item.positions = positions;
    changed = true;
  }
  delete item.parkingMap;
  delete item.routeMap;
  return changed;
}

async function migrateStore() {
  let changed = false;
  for (const item of store.activities) {
    if (migrateActivity(item)) changed = true;
  }
  if (changed) await saveStore();
}

/** 日期已经过去的已发布活动，自动标记为已完成 */
async function autoCompletePastActivities() {
  const today = todayDateString();
  let changed = false;
  for (const item of store.activities) {
    if (item.deletedAt || item.status !== 'published') continue;
    if (item.eventDoneManual) continue;
    if (!item.eventDone && item.date && item.date < today) {
      item.eventDone = true;
      item.updatedAt = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) {
    await withLock(async () => { await saveStore(); });
  }
}

/* ------------------------------------------------------------------ */
/* 图片处理                                                            */
/* ------------------------------------------------------------------ */

async function saveDataUrl(dataUrl) {
  const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!match) throw new HttpError(400, '图片格式不支持，请上传 JPG / PNG 图片');
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
  if (!buffer.length) throw new HttpError(400, '图片内容为空，请重新上传');
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new HttpError(413, '单张图片不能超过 8MB，请压缩后重试');
  }
  const name = `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  await fsp.writeFile(path.join(UPLOAD_DIR, name), buffer);
  return `/uploads/${name}`;
}

async function removeUpload(url) {
  if (typeof url !== 'string' || !url.startsWith('/uploads/')) return;
  const name = path.basename(url);
  if (!/^[\w.-]+$/.test(name)) return;
  try {
    await fsp.unlink(path.join(UPLOAD_DIR, name));
  } catch {
    /* 文件不存在时忽略 */
  }
}

async function resolveImage(value, previous) {
  if (value === undefined) return previous || '';
  if (value === null || value === '') {
    if (previous) await removeUpload(previous);
    return '';
  }
  if (typeof value !== 'string') throw new HttpError(400, '图片数据不正确');
  if (value.startsWith('/uploads/')) return value;
  if (value.startsWith('data:image/')) {
    const saved = await saveDataUrl(value);
    if (previous && previous !== saved) await removeUpload(previous);
    return saved;
  }
  throw new HttpError(400, '图片数据不正确');
}

const MAX_IMAGES = 6;

/** 多图处理：支持字符串数组；旧图不在新列表里会被删除 */
async function resolveImages(input, previous) {
  const prev = Array.isArray(previous) ? previous : [];
  if (input === undefined) return prev;
  if (input === null) {
    for (const url of prev) await removeUpload(url);
    return [];
  }
  if (!Array.isArray(input)) throw new HttpError(400, '图片数据格式不正确');

  const next = [];
  for (const value of input.slice(0, MAX_IMAGES)) {
    if (typeof value !== 'string') continue;
    if (value.startsWith('/uploads/')) next.push(value);
    else if (value.startsWith('data:image/')) next.push(await saveDataUrl(value));
    else if (value) throw new HttpError(400, '图片数据不正确');
  }
  for (const url of prev) {
    if (!next.includes(url)) await removeUpload(url);
  }
  return next;
}

async function removeUploads(list) {
  for (const url of Array.isArray(list) ? list : []) await removeUpload(url);
}

/* ------------------------------------------------------------------ */
/* 绿叶物流专用图床                                                    */
/* ------------------------------------------------------------------ */

const GALLERY_MIME_BY_EXT = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

function publicOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
    || (req.socket?.encrypted ? 'https' : 'http');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
  return `${proto}://${host}`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function galleryAltName(fileName) {
  return String(fileName || '图片')
    .replace(/[\\\[\]()\r\n\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || '图片';
}

function sanitizeGalleryName(value) {
  let name = String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  name = name.split(/[\\/]/).pop() || '';
  name = name.replace(/\s+/g, ' ').trim().slice(0, 140);
  return name || '图片';
}

function decodeGalleryImage(dataUrl, maxBytes, label) {
  const match = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!match) throw new HttpError(400, `${label}格式不支持，只能上传 JPG / PNG / WebP / GIF`);
  let ext = match[1].toLowerCase();
  if (ext === 'jpeg') ext = 'jpg';
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length) throw new HttpError(400, `${label}内容为空，请重新选择`);
  if (buffer.length > maxBytes) {
    throw new HttpError(413, `${label}不能超过 ${Math.round(maxBytes / 1024 / 1024)}MB，请压缩后重试`);
  }

  let actual = '';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) actual = 'jpg';
  else if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
      && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) actual = 'png';
  else if (/^GIF8[79]a$/.test(buffer.subarray(0, 6).toString('latin1'))) actual = 'gif';
  else if (buffer.length >= 12 && buffer.subarray(0, 4).toString('latin1') === 'RIFF'
      && buffer.subarray(8, 12).toString('latin1') === 'WEBP') actual = 'webp';
  if (!actual || actual !== ext) throw new HttpError(400, `${label}内容与声明的格式不一致，请重新选择图片`);
  return { buffer, ext: actual, mime: GALLERY_MIME_BY_EXT[actual] };
}

function galleryItemView(req, item, viewer) {
  const base = publicOrigin(req);
  const url = `${base}/gallery/${item.storedName}`;
  const thumbnailUrl = item.thumbName ? `${base}/gallery/thumb/${item.thumbName}` : url;
  const canDelete = Boolean(viewer && viewer.platform !== 'chuxin' && isStaffRole(viewer.role));
  const deleteUrl = canDelete ? `${base}/gallery/delete/${item.deleteToken}` : '';
  const htmlAlt = galleryAltName(item.fileName);
  const markdownAlt = htmlAlt.replace(/[*_`~]/g, '');
  return {
    id: item.id,
    fileName: item.fileName,
    size: item.size,
    width: item.width || 0,
    height: item.height || 0,
    createdAt: item.createdAt,
    uploader: item.uploader || '',
    uploaderName: item.uploaderName || item.uploader || '',
    canDelete,
    links: {
      url,
      html: `<img src="${escapeHtml(url)}" alt="${escapeHtml(htmlAlt)}" loading="lazy">`,
      bbcode: `[img]${url}[/img]`,
      markdown: `![${markdownAlt}](${url})`,
      markdownLink: `[![${markdownAlt}](${thumbnailUrl})](${url})`,
      thumbnailUrl,
      deleteUrl,
    },
  };
}

function galleryListPayload(req, viewer) {
  const items = galleryData.items
    .slice()
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return {
    images: items.map((item) => galleryItemView(req, item, viewer)),
    stats: {
      count: items.length,
      totalBytes: items.reduce((sum, item) => sum + (Number(item.size) || 0), 0),
    },
  };
}

async function deleteGalleryItem(predicate) {
  let removed = null;
  await withLock(async () => {
    const index = galleryData.items.findIndex(predicate);
    if (index < 0) return;
    removed = galleryData.items[index];
    galleryData.items.splice(index, 1);
    await persistGallery();
  });
  if (!removed) return null;
  const files = [path.join(GALLERY_DIR, path.basename(String(removed.storedName || '')))];
  if (removed.thumbName) files.push(path.join(GALLERY_THUMB_DIR, path.basename(String(removed.thumbName))));
  await Promise.allSettled(files.map((file) => fsp.unlink(file)));
  return removed;
}

async function createGalleryImage(req, currentUser, body) {
  if (!body || typeof body !== 'object') throw new HttpError(400, '上传数据格式不正确');
  const fileName = sanitizeGalleryName(body.fileName);
  const image = decodeGalleryImage(body.dataUrl, GALLERY_MAX_BYTES, '图片');
  let thumbnail = null;
  if (body.thumbnailDataUrl) {
    try {
      thumbnail = decodeGalleryImage(body.thumbnailDataUrl, GALLERY_THUMB_MAX_BYTES, '缩略图');
    } catch {
      thumbnail = null;
    }
  }

  const id = `g-${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;
  const storedName = `${id}.${image.ext}`;
  const thumbName = thumbnail ? `${id}.thumb.${thumbnail.ext}` : '';
  const width = Number(body.width);
  const height = Number(body.height);
  const item = {
    id,
    fileName,
    storedName,
    thumbName,
    size: image.buffer.length,
    width: Number.isFinite(width) ? Math.max(0, Math.min(200000, Math.round(width))) : 0,
    height: Number.isFinite(height) ? Math.max(0, Math.min(200000, Math.round(height))) : 0,
    createdAt: new Date().toISOString(),
    uploader: currentUser?.username || '',
    uploaderName: currentUser?.displayName || currentUser?.username || '',
    deleteToken: crypto.randomBytes(16).toString('hex'),
  };

  await fsp.mkdir(GALLERY_THUMB_DIR, { recursive: true });
  await fsp.writeFile(path.join(GALLERY_DIR, storedName), image.buffer);
  if (thumbnail) await fsp.writeFile(path.join(GALLERY_THUMB_DIR, thumbName), thumbnail.buffer);
  try {
    await withLock(async () => {
      galleryData.items.unshift(item);
      try {
        await persistGallery();
      } catch (err) {
        const index = galleryData.items.indexOf(item);
        if (index >= 0) galleryData.items.splice(index, 1);
        throw err;
      }
    });
  } catch (err) {
    await Promise.allSettled([
      fsp.unlink(path.join(GALLERY_DIR, storedName)),
      ...(thumbName ? [fsp.unlink(path.join(GALLERY_THUMB_DIR, thumbName))] : []),
    ]);
    throw err;
  }
  await audit(currentUser, '上传图床图片', `${fileName} · ${image.buffer.length} bytes`);
  return galleryItemView(req, item, currentUser);
}

function sendHtmlPage(res, status, html) {
  const body = Buffer.from(html, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function galleryDeleteExpiredHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#146b3a">
<title>删除链接已失效 · 绿叶物流图床</title>
<link rel="icon" href="/favicon.png" type="image/png">
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/theme-glass.css">
<style>
.gd-shell { max-width: 760px; margin: 0 auto; padding: 44px 22px 80px; }
.gd-card { padding: 38px 34px; text-align: center; }
.gd-icon { width: 64px; height: 64px; margin: 0 auto 18px; display: grid; place-items: center; border-radius: 20px; background: rgba(143, 230, 177, .14); color: #8fe6b1; font-size: 30px; }
.gd-card h1 { margin: 0 0 10px; font-size: 25px; }
.gd-card p { margin: 0 auto 22px; max-width: 460px; color: var(--glass-muted, var(--muted)); }
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <a class="brand" href="/" style="text-decoration:none;color:inherit">
      <span class="brand-mark"><img src="/logo.png" alt="绿叶物流"></span>
      <span class="brand-text"><strong>绿叶物流</strong><small>活动管理平台</small></span>
    </a>
    <div class="topbar-actions"><span class="btn ghost" style="pointer-events:none">图床 · 删除确认</span></div>
  </div>
</header>
<main class="gd-shell">
  <section class="card gd-card">
    <div class="gd-icon" aria-hidden="true">!</div>
    <h1>删除链接已失效</h1>
    <p>这张图片可能已经被删除，或者链接不完整。</p>
    <a class="btn ghost" href="/">返回活动管理</a>
  </section>
</main>
</body>
</html>`;
}

function galleryDeletePageHtml(token, item) {
  const fileName = escapeHtml(item.fileName || '图片');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#146b3a">
<title>删除图片 · 绿叶物流图床</title>
<link rel="icon" href="/favicon.png" type="image/png">
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/theme-glass.css">
<style>
.gd-shell { max-width: 760px; margin: 0 auto; padding: 44px 22px 80px; }
.gd-card { padding: 38px 34px; text-align: center; }
.gd-icon { width: 64px; height: 64px; margin: 0 auto 18px; display: grid; place-items: center; border-radius: 20px; background: rgba(255, 160, 140, .16); color: #ffb8a8; font-size: 30px; font-weight: 800; }
.gd-icon.gd-success { background: rgba(143, 230, 177, .14); color: #8fe6b1; }
.gd-kicker { display: block; margin-bottom: 8px; color: #8fe6b1; font-size: 12px; font-weight: 700; letter-spacing: .14em; }
.gd-card h1 { margin: 0 0 10px; font-size: 26px; }
.gd-file { display: inline-block; max-width: 100%; margin: 0 auto 14px; padding: 6px 12px; border-radius: 9px; background: rgba(255, 255, 255, .07); color: #eef7f1; font-size: 13px; word-break: break-all; }
.gd-desc { margin: 0 auto 22px; max-width: 470px; color: var(--glass-muted, var(--muted)); }
.gd-actions { display: flex; justify-content: center; flex-wrap: wrap; gap: 10px; }
.gd-status { min-height: 20px; margin: 16px 0 0; color: #ffb8a8; font-size: 13px; }
@media (max-width: 560px) { .gd-shell { padding: 24px 14px 60px; } .gd-card { padding: 28px 18px; } }
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <a class="brand" href="/" style="text-decoration:none;color:inherit">
      <span class="brand-mark"><img src="/logo.png" alt="绿叶物流"></span>
      <span class="brand-text"><strong>绿叶物流</strong><small>活动管理平台</small></span>
    </a>
    <div class="topbar-actions"><span class="btn ghost" style="pointer-events:none">图床 · 删除确认</span></div>
  </div>
</header>
<main class="gd-shell">
  <section class="card gd-card" id="deleteCard">
    <div class="gd-icon" aria-hidden="true">!</div>
    <span class="gd-kicker">绿叶物流 · 专属图床</span>
    <h1>删除这张图片？</h1>
    <p class="gd-file">${fileName}</p>
    <p class="gd-desc">确认后，图片直链和缩略图都会立即失效，且无法恢复。</p>
    <div class="gd-actions">
      <button type="button" class="btn danger" id="confirmDelete">确认删除</button>
      <a class="btn ghost" href="/image-host.html">取消并返回图床</a>
    </div>
    <p class="gd-status" id="deleteStatus" role="status"></p>
  </section>
</main>
<script>
(() => {
  const token = ${JSON.stringify(token)};
  const button = document.getElementById('confirmDelete');
  const status = document.getElementById('deleteStatus');
  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = '正在删除…';
    try {
      const res = await fetch('/api/gallery/delete/' + encodeURIComponent(token), { method: 'POST', headers: { Accept: 'application/json' } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '删除失败，请稍后再试');
      document.getElementById('deleteCard').innerHTML = '<div class="gd-icon gd-success">✓</div><span class="gd-kicker">绿叶物流 · 专属图床</span><h1>图片已删除</h1><p class="gd-desc">这个删除链接已经失效，图片直链和缩略图链接均不可再访问。</p><div class="gd-actions"><a class="btn primary" href="/image-host.html">返回图床</a><a class="btn ghost" href="/">返回活动管理</a></div>';
    } catch (error) {
      button.disabled = false;
      status.textContent = error.message || '删除失败，请稍后再试';
    }
  });
})();
</script>
</body>
</html>`;
}

/* ------------------------------------------------------------------ */
/* 字段校验                                                            */
/* ------------------------------------------------------------------ */

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

const POSITION_KEYS = ['head', 'viceHead', 'middle', 'viceMiddle', 'viceTail', 'tail'];
const POSITION_LABELS = {
  head: '头车',
  viceHead: '备头',
  middle: '中车',
  viceMiddle: '备中',
  viceTail: '备尾',
  tail: '尾车',
};

function normalizePositions(value) {
  const source = value && typeof value === 'object' ? value : {};
  const result = {};
  for (const key of POSITION_KEYS) {
    const item = source[key];
    result[key] = item && item.name
      ? { id: text(item.id, 60), name: text(item.name, 40) }
      : null;
  }
  return result;
}

function normalize(input, previous = {}, options = {}) {
  const pick = (key, max) => text(input[key] ?? previous[key], max);

  const name = pick('name', 120);
  if (!name) throw new HttpError(400, '请填写活动名称');

  const date = pick('date', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00`))) {
    throw new HttpError(400, '请选择正确的活动日期');
  }

  const number = (key, max) => {
    const value = Number(input[key] ?? previous[key] ?? 0);
    return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), max) : 0;
  };

  const flag = (key) => Boolean(input[key] ?? previous[key] ?? false);

  const statusInput = String(input.status ?? previous.status ?? 'published');
  const status = ['draft', 'published', 'cancelled'].includes(statusInput) ? statusInput : 'published';
  const platformInput = String(input.platform ?? previous.platform ?? '').trim().toLowerCase();
  const platform = platformInput === 'haulmp' || platformInput === 'tmp' ? platformInput : '';

  return {
    name,
    date,
    platform,
    server: pick('server', 60),
    departTime: pick('departTime', 10),
    yy: pick('yy', 30),
    distanceKm: number('distanceKm', 99999),
    parkingSlot: pick('parkingSlot', 120),
    startPoint: pick('startPoint', 80),
    endPoint: pick('endPoint', 80),
    registrar: pick('registrar', 40),
    eventDone: flag('eventDone'),
    eventDoneManual: options.manualReset
      ? false
      : (options.manualEventDone ? true : Boolean(previous.eventDoneManual)),
    status,
    positions: normalizePositions(input.positions ?? previous.positions),
    notes: text(input.notes ?? previous.notes, 3000),
  };
}

/* ------------------------------------------------------------------ */
/* 今日活动 / QQ 群通知                                                */
/* ------------------------------------------------------------------ */

const WEEKDAYS_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function todayDateString() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayActivities() {
  const today = todayDateString();
  return store.activities
    .filter((item) => item.date === today && !item.deletedAt && item.status === 'published')
    .slice()
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

function upcomingActivities(days = 14) {
  const today = todayDateString();
  const end = new Date(`${today}T00:00:00`);
  end.setDate(end.getDate() + days);
  const endKey = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`;
  return store.activities
    .filter((item) => item.date
      && !item.deletedAt
      && item.status === 'published'
      && item.date >= today
      && item.date <= endKey)
    .slice()
    .sort((a, b) => String(a.date).localeCompare(String(b.date))
      || String(a.departTime || '').localeCompare(String(b.departTime || '')));
}

function buildUpcomingReply() {
  const items = upcomingActivities(14);
  if (!items.length) return '近期活动：暂无安排。';
  return `近期活动：\n${items.slice(0, 12).map((item, index) => `${index + 1}. ${formatDateCN(item.date)} ${String(item.name || '未命名活动')}`).join('\n')}`;
}

function buildTodayReply() {
  const items = todayActivities();
  if (!items.length) return '今日活动：今天没有活动安排。';
  return `今日活动：\n${items.slice(0, 8).map((item, index) => `${index + 1}. ${formatDateCN(item.date)} ${String(item.name || '未命名活动')}`).join('\n')}`;
}

function buildKeywordReply(text) {
  if (/近期活动|近期活動/.test(text)) return buildUpcomingReply();
  if (/今日活动|今日活動/.test(text)) return buildTodayReply();
  return '';
}

function buildRouteReply(text) {
  if (!/活动路线|活動路線/.test(text)) return null;
  const items = todayActivities();
  if (!items.length) return { text: '今日活动：今天没有活动，暂无路线图。', urls: [] };

  const names = [];
  const urls = [];
  for (const item of items) {
    const maps = Array.isArray(item.routeMaps) ? item.routeMaps : [];
    if (!maps.length) continue;
    names.push(`${item.name}（${maps.length} 张）`);
    for (const url of maps) {
      const name = path.basename(String(url));
      urls.push(`${PUBLIC_BASE_URL}/api/public/image?id=${encodeURIComponent(item.id)}&name=${encodeURIComponent(name)}`);
    }
  }
  if (!urls.length) return { text: '今日活动：今天还没有上传路线图。', urls: [] };
  return {
    text: `今日路线图：\n${names.join('\n')}`,
    urls: Array.from(new Set(urls)),
  };
}

function buildParkingReply(text) {
  if (!/活动车位|活動車位/.test(text)) return null;
  const items = todayActivities();
  if (!items.length) return { text: '今日活动：今天没有活动，暂无车位图。', urls: [] };

  const names = [];
  const urls = [];
  for (const item of items) {
    const maps = Array.isArray(item.parkingMaps) ? item.parkingMaps : [];
    if (!maps.length) continue;
    names.push(`${item.name}（${maps.length} 张）`);
    for (const url of maps) {
      const name = path.basename(String(url));
      urls.push(`${PUBLIC_BASE_URL}/api/public/image?id=${encodeURIComponent(item.id)}&name=${encodeURIComponent(name)}`);
    }
  }
  if (!urls.length) return { text: '今日活动：今天还没有上传车位图。', urls: [] };
  return {
    text: `今日车位图：\n${names.join('\n')}`,
    urls: Array.from(new Set(urls)),
  };
}

const NOTICE_TEMPLATE_FILE = path.join(DATA_DIR, 'notice-template.txt');
const ANNOUNCEMENT_TEMPLATE_FILE = path.join(DATA_DIR, 'announcement-template.txt');

/** 今日通知模板：一场活动一段，空字段会自动省略整行 */
const NOTICE_TEMPLATE_DEFAULT = `【活动通知】{{dateCN}}（{{weekday}}）
{{name}}
服务器：{{server}}
发车时间：{{time}}
YY：{{yy}}
路线：{{route}}
公里数：{{km}}
车位：{{slot}}
登记人：{{registrar}}
备注：{{notes}}
活动详情：{{link}}`;

/** 群公告模板：单独一套，末尾统一加平台署名 */
const ANNOUNCEMENT_TEMPLATE_DEFAULT = `【活动公告】{{dateCN}}（{{weekday}}）
{{name}}
服务器：{{server}}
发车时间：{{time}}
YY：{{yy}}
路线：{{route}}
公里数：{{km}}
车位：{{slot}}
登记人：{{registrar}}
备注：{{notes}}
活动详情：{{link}}`;

async function readTemplateFile(file, fallback) {
  try {
    const text = await fsp.readFile(file, 'utf8');
    if (text.trim()) return text;
  } catch {
    /* 没有模板文件就用默认模板 */
  }
  return fallback;
}

async function readNoticeTemplate() {
  return readTemplateFile(NOTICE_TEMPLATE_FILE, NOTICE_TEMPLATE_DEFAULT);
}

async function readAnnouncementTemplate() {
  return readTemplateFile(ANNOUNCEMENT_TEMPLATE_FILE, ANNOUNCEMENT_TEMPLATE_DEFAULT);
}

function formatDateCN(date) {
  const month = Number(String(date).slice(5, 7));
  const day = Number(String(date).slice(8, 10));
  if (!month || !day) return date;
  return `${month}月${day}日`;
}

function renderNoticeBlock(template, item, total) {
  const date = item.date || todayDateString();
  const weekday = WEEKDAYS_CN[new Date(`${date}T00:00:00`).getDay()] || '';
  const time = String(item.departTime || '').trim().replace(/^0(\d:)/, '$1');
  const notes = String(item.notes || '').replace(/\s+/g, ' ').slice(0, 200);

  const values = {
    date,
    dateCN: formatDateCN(date),
    weekday,
    count: String(total),
    name: item.name || '',
    server: item.server || '',
    time: time || '',
    yy: item.yy || '',
    km: item.distanceKm ? `${item.distanceKm} km` : '',
    start: item.startPoint || '',
    end: item.endPoint || '',
    route: [item.startPoint, item.endPoint].filter(Boolean).join(' → '),
    slot: item.parkingSlot || '',
    registrar: item.registrar || '',
    link: publicActivityUrl(item.id),
    notes,
    site: '绿叶物流活动管理平台',
  };

  const text = String(template).replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (match, key) => (
    Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match
  ));

  // 字段为空时，把“服务器：”这种只剩标签的行整行去掉
  const cleaned = text
    .split('\n')
    .filter((line) => !/^\s*[^：:\s]{1,12}[：:]\s*$/.test(line))
    .join('\n')
    .trim();
  return appendActivityLinks(cleaned, [item]);
}

async function buildTodayText(items) {
  if (!items.length) return '今天没有活动安排。';
  const template = await readNoticeTemplate();
  return items
    .map((item) => renderNoticeBlock(template, item, items.length))
    .filter(Boolean)
    .join('\n\n');
}

async function buildAnnouncementText(items) {
  if (!items.length) return '今天没有活动安排。';
  const template = await readAnnouncementTemplate();
  const blocks = items
    .map((item) => renderNoticeBlock(template, item, items.length))
    .filter(Boolean);
  return `${blocks.join('\n\n')}\n\n—— 绿叶物流活动管理平台`;
}

const NOTICE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

function noticeImageFile(name) {
  const safe = path.basename(String(name || ''));
  if (!safe || safe.startsWith('.')) return '';
  if (/[\\/:*?"<>|\x00-\x1f]/.test(safe)) return '';
  if (safe.length > 120) return '';
  if (!/\.(jpe?g|png|webp)$/i.test(safe)) return '';
  return path.join(NOTICE_IMAGE_DIR, safe);
}

function sanitizeNoticeImageName(raw, ext) {
  let base = path.basename(String(raw || '')).replace(/\.[^.]+$/, '');
  base = base.replace(/[\\/:*?"<>|\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!base) base = `公告图片-${backupStamp()}`;
  return `${base}.${ext}`;
}

async function uniqueNoticeImageName(name) {
  const ext = (/\.[^.]+$/.exec(name) || [''])[0];
  const base = name.slice(0, name.length - ext.length);
  let candidate = name;
  let index = 2;
  while (true) {
    try {
      await fsp.access(path.join(NOTICE_IMAGE_DIR, candidate));
      candidate = `${base} (${index})${ext}`;
      index += 1;
    } catch {
      return candidate;
    }
  }
}

async function listNoticeImages() {
  await fsp.mkdir(NOTICE_IMAGE_DIR, { recursive: true });
  const names = (await fsp.readdir(NOTICE_IMAGE_DIR)).filter((name) => /\.(jpe?g|png|webp)$/i.test(name));
  const images = [];
  for (const name of names) {
    try {
      const info = await fsp.stat(path.join(NOTICE_IMAGE_DIR, name));
      images.push({ name, size: info.size, createdAt: info.mtime.toISOString() });
    } catch {
      /* 跳过已删除文件 */
    }
  }
  return images.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function readNoticeDefaultImage() {
  try {
    const data = JSON.parse(await fsp.readFile(NOTICE_DEFAULT_FILE, 'utf8'));
    return typeof data.name === 'string' ? data.name : '';
  } catch {
    return '';
  }
}

async function writeNoticeDefaultImage(name) {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.writeFile(NOTICE_DEFAULT_FILE, JSON.stringify({ name: name || '' }), 'utf8');
}

async function noticeImageBase64(name) {
  const file = noticeImageFile(name);
  if (!file) return '';
  try {
    const buffer = await fsp.readFile(file);
    if (!buffer.length || buffer.length > NOTICE_IMAGE_MAX_BYTES) return '';
    return `base64://${buffer.toString('base64')}`;
  } catch {
    return '';
  }
}

async function sendGroupNotice(content, groupId, pinned = true, image = '') {
  if (!QQ_API_READY) throw new HttpError(400, '尚未配置 QQ 机器人（config.json 的 qqBot）');

  const base = new URL(QQ_BOT.apiUrl);
  base.pathname = '/';
  base.search = '';
  base.hash = '';
  const endpoint = new URL('_send_group_notice', base);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(QQ_BOT.token ? { Authorization: `Bearer ${QQ_BOT.token}` } : {}),
      },
      body: JSON.stringify({
        group_id: Number(groupId) || groupId,
        content,
        ...(image ? { image } : {}),
        pinned: pinned ? 1 : 0,
        type: 1,
        confirm_required: 1,
        is_show_edit_card: 0,
        tip_window_type: 0,
      }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    const failed = !res.ok || data.status === 'failed' || Number(data.retcode) > 0;
    if (failed) {
      const reason = data.wording || data.message || data.msg || `机器人接口返回 ${res.status}`;
      throw new HttpError(502, `群公告发送失败：${reason}`);
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new HttpError(504, 'QQ 机器人连接超时，请检查机器人服务');
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, `无法连接 QQ 机器人：${err.message}`);
  } finally {
    clearTimeout(timer);
  }
}

const BACKGROUND_MAX_BYTES = 12 * 1024 * 1024;
const STATIC_BACKGROUNDS = ['/bg/bg-1.jpg', '/bg/bg-2.jpg', '/bg/bg-3.jpg'];

function backgroundFile(name) {
  const safe = path.basename(String(name || ''));
  if (!safe || !/\.(jpe?g|png|webp)$/i.test(safe)) return '';
  return path.join(BACKGROUND_DIR, safe);
}

async function listUploadedBackgrounds() {
  try {
    await fsp.mkdir(BACKGROUND_DIR, { recursive: true });
    const names = (await fsp.readdir(BACKGROUND_DIR)).filter((name) => /\.(jpe?g|png|webp)$/i.test(name));
    names.sort();
    return names.map((name) => `/api/backgrounds/file?name=${encodeURIComponent(name)}`);
  } catch {
    return [];
  }
}

async function allBackgroundUrls() {
  return [...STATIC_BACKGROUNDS, ...(await listUploadedBackgrounds())];
}

async function sendQQPayload(message, groupId) {
  if (!QQ_ENABLED) throw new HttpError(400, '尚未配置 QQ 机器人（config.json 的 qqBot）');
  const group = Number(groupId) || groupId;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  // 兼容两种 OneBot HTTP 写法：
  //   http://host:3000/                  -> { action, params }
  //   http://host:3000/send_group_msg    -> { group_id, message }
  const params = { group_id: group, message };
  let payload = { action: 'send_group_msg', params };
  try {
    const target = new URL(QQ_BOT.apiUrl);
    if (/\/send_group_msg\/?$/.test(target.pathname)) payload = params;
  } catch {
    /* 地址不合法时按通用格式发送，交给下面报错 */
  }

  try {
    const res = await fetch(QQ_BOT.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(QQ_BOT.token ? { Authorization: `Bearer ${QQ_BOT.token}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    const failed = !res.ok || (data && data.status === 'failed') || (data && Number(data.retcode) > 0);
    if (failed) {
      const reason = data.message || data.wording || data.msg || `机器人接口返回 ${res.status}`;
      throw new HttpError(502, `QQ 机器人发送失败：${reason}`);
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new HttpError(504, 'QQ 机器人连接超时，请检查机器人服务');
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, `无法连接 QQ 机器人：${err.message}`);
  } finally {
    clearTimeout(timer);
  }
}

async function sendQQMessage(text, groupId) {
  return sendQQPayload(text, groupId);
}

async function sendQQImages(urls, groupId) {
  for (let index = 0; index < urls.length; index += 6) {
    const chunk = urls.slice(index, index + 6);
    await sendQQPayload(chunk.map((url) => ({ type: 'image', data: { file: url } })), groupId);
  }
}

async function sendRouteReply(route, groupId) {
  if (route.text) await sendQQMessage(route.text, groupId);
  if (route.urls && route.urls.length) await sendQQImages(route.urls, groupId);
}

async function acquireSendLock(ttlMs) {
  const lockFile = path.join(DATA_DIR, '.qq-send.lock');
  try {
    const info = await fsp.stat(lockFile);
    if (Date.now() - info.mtimeMs < ttlMs) return false;
  } catch {
    /* 还没有锁文件 */
  }
  try {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    await fsp.writeFile(lockFile, String(Date.now()), 'utf8');
  } catch {
    /* 写不了锁文件时不阻塞发送 */
  }
  return true;
}

async function releaseSendLock() {
  try {
    await fsp.unlink(path.join(DATA_DIR, '.qq-send.lock'));
  } catch {
    /* 没有锁文件 */
  }
}

const QQ_STATE_FILE = path.join(DATA_DIR, '.qq-sent-state.json');
const QQ_NOTICE_STATE_FILE = path.join(DATA_DIR, '.qq-notice-state.json');

function noticeIdFromResponse(data) {
  const body = data && data.data ? data.data : (data || {});
  return String(body.notice_id || body.noticeId || body.fid || body.id || '').trim();
}

function collectNoticeEntries(value, output = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectNoticeEntries(item, output);
    return output;
  }
  if (!value || typeof value !== 'object') return output;
  const id = value.notice_id || value.noticeId || value.fid;
  if (id) output.push(value);
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') collectNoticeEntries(child, output);
  }
  return output;
}

async function lookupGroupNoticeId(groupId, content) {
  try {
    const data = await callQQEndpoint('_get_group_notice', { group_id: Number(groupId) || groupId });
    const entries = collectNoticeEntries(data);
    if (!entries.length) return '';
    const head = String(content || '').replace(/\s+/g, ' ').slice(0, 24);
    const matched = head
      ? entries.find((item) => String(item.content || (item.message && item.message.text) || '').replace(/\s+/g, ' ').includes(head))
      : null;
    const chosen = matched || entries.sort((a, b) => {
      const ta = Number(a.publish_time || a.time || a.timestamp || 0);
      const tb = Number(b.publish_time || b.time || b.timestamp || 0);
      return tb - ta;
    })[0];
    return String(chosen.notice_id || chosen.noticeId || chosen.fid || '').trim();
  } catch {
    return '';
  }
}

async function resolveNoticeId(groupId, data, content) {
  const direct = noticeIdFromResponse(data);
  if (direct) return direct;
  return lookupGroupNoticeId(groupId, content);
}

async function readGroupNoticeState() {
  try {
    const data = JSON.parse(await fsp.readFile(QQ_NOTICE_STATE_FILE, 'utf8'));
    if (data && data.notices && typeof data.notices === 'object') {
      return { notices: data.notices };
    }
  } catch {
    /* 还没有记录 */
  }
  return { notices: {} };
}

async function writeGroupNoticeState(state) {
  try {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    await fsp.writeFile(QQ_NOTICE_STATE_FILE, JSON.stringify(state), 'utf8');
  } catch {
    /* 写状态失败不影响发送 */
  }
}

async function rememberGroupNotice(groupId, noticeId) {
  if (!noticeId) return;
  const state = await readGroupNoticeState();
  const day = todayDateString();
  if (!state.notices[day] || typeof state.notices[day] !== 'object') state.notices[day] = {};
  state.notices[day][String(groupId)] = String(noticeId);
  const keep = new Set([day]);
  for (let i = 1; i <= 6; i += 1) {
    const d = new Date(`${day}T00:00:00`);
    d.setDate(d.getDate() - i);
    keep.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  }
  for (const key of Object.keys(state.notices)) {
    if (!keep.has(key)) delete state.notices[key];
  }
  await writeGroupNoticeState(state);
}

async function callQQEndpoint(endpoint, params, timeoutMs = 10000) {
  if (!QQ_API_READY) throw new HttpError(400, '尚未配置 QQ 机器人（config.json 的 qqBot）');
  const base = new URL(QQ_BOT.apiUrl);
  base.pathname = '/';
  base.search = '';
  base.hash = '';
  const url = new URL(endpoint.replace(/^\/+/, ''), base);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(QQ_BOT.token ? { Authorization: `Bearer ${QQ_BOT.token}` } : {}),
      },
      body: JSON.stringify(params || {}),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = data.wording || data.message || data.msg || `机器人接口返回 ${res.status}`;
      throw new Error(reason);
    }
    if (data && (data.status === 'failed' || Number(data.retcode) > 0)) {
      const reason = data.wording || data.message || data.msg || '机器人接口返回失败';
      throw new Error(reason);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function deleteGroupNotice(groupId, noticeId) {
  return callQQEndpoint('_del_group_notice', {
    group_id: Number(groupId) || groupId,
    notice_id: String(noticeId),
  });
}

async function deleteGroupNoticesForDay(day, existingState) {
  const state = existingState || await readGroupNoticeState();
  const ids = state.notices && state.notices[day];
  if (!ids || typeof ids !== 'object') return { deleted: 0, total: 0, results: [] };
  const results = [];
  for (const [groupId, noticeId] of Object.entries(ids)) {
    try {
      await deleteGroupNotice(groupId, noticeId);
      results.push({ groupId, ok: true });
      delete ids[groupId];
    } catch (err) {
      results.push({ groupId, ok: false, error: err.message });
      console.error(`[群公告] 删除群 ${groupId} 公告失败：`, err.message);
    }
  }
  if (!Object.keys(ids).length) delete state.notices[day];
  await writeGroupNoticeState(state);
  return { deleted: results.filter((item) => item.ok).length, total: results.length, results };
}

async function purgeExpiredGroupNotices() {
  if (!QQ_API_READY) return;
  const state = await readGroupNoticeState();
  const today = todayDateString();
  for (const day of Object.keys(state.notices || {})) {
    if (day >= today) continue;
    const result = await deleteGroupNoticesForDay(day, state);
    if (result.deleted) console.log(`[群公告] ${day} 的群公告已自动删除 ${result.deleted} 条`);
  }
}

async function readSentState() {
  try {
    const data = JSON.parse(await fsp.readFile(QQ_STATE_FILE, 'utf8'));
    if (data.date === todayDateString()) {
      return {
        date: data.date,
        times: Array.isArray(data.times) ? data.times.map(String) : [],
        manualAt: Number(data.manualAt) || 0,
        notice: String(data.notice || ''),
        noticeTry: Number(data.noticeTry) || 0,
      };
    }
  } catch {
    /* 没有状态文件 */
  }
  return { date: todayDateString(), times: [], manualAt: 0, notice: '', noticeTry: 0 };
}

async function writeSentState(state) {
  try {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    await fsp.writeFile(QQ_STATE_FILE, JSON.stringify(state), 'utf8');
  } catch {
    /* 写状态失败不影响发送 */
  }
}

async function markManualSend() {
  const state = await readSentState();
  state.manualAt = Date.now();
  await writeSentState(state);
}

function qqActionTarget(action) {
  const target = new URL(QQ_BOT.apiUrl);
  if (/\/send_group_msg\/?$/.test(target.pathname)) {
    target.pathname = target.pathname.replace(/send_group_msg\/?$/, action);
    return { url: target.toString(), direct: true };
  }
  return { url: target.toString(), direct: false };
}

async function callQQAction(action, params, timeoutMs = 8000) {
  const { url, direct } = qqActionTarget(action);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(QQ_BOT.token ? { Authorization: `Bearer ${QQ_BOT.token}` } : {}),
      },
      body: JSON.stringify(direct ? params : { action, params }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`接口返回 ${res.status}`);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/** 用机器人查 QQ 号是否存在（OneBot get_stranger_info） */
async function checkQQExists(qq) {
  if (!QQ_API_READY) return { verified: false, exists: false };

  const data = await callQQAction('get_stranger_info', { user_id: Number(qq), no_cache: true });
  if (data && data.status === 'failed') {
    return { verified: true, exists: false, reason: data.message || data.wording || '' };
  }
  if (data && Number(data.retcode) > 0) {
    return { verified: true, exists: false, reason: data.message || data.wording || '' };
  }

  const info = data && data.data ? data.data : {};
  const id = Number(info.user_id || info.uin || 0);
  const nickname = String(info.nickname || info.remark || info.card || '').trim();
  const retcode = Number(data && data.retcode !== undefined ? data.retcode : -1);
  console.log(`[QQ校验] ${qq} retcode=${retcode} id=${id} 昵称=${nickname ? '有' : '空'}`);

  // 必须同时拿到对应的 QQ 号和昵称才认为存在，避免机器人把空数据当成功
  if (id === Number(qq) && nickname) {
    return { verified: true, exists: true, qq: String(id), nickname };
  }
  return { verified: true, exists: false, nickname: '' };
}

let qqStatusCache = { at: 0, online: false };

async function getQQStatus() {
  if (!QQ_API_READY) return { configured: false, online: false, groups: 0 };
  if (Date.now() - qqStatusCache.at < 30000) {
    return { configured: true, online: qqStatusCache.online, groups: QQ_GROUP_IDS.length };
  }

  let online = false;
  try {
    const data = await callQQAction('get_login_info', {});
    const info = data && data.data ? data.data : {};
    online = Boolean(data && Number(data.retcode) === 0 && (info.user_id || info.nickname));
  } catch {
    online = false;
  }
  qqStatusCache = { at: Date.now(), online };
  return { configured: true, online, groups: QQ_GROUP_IDS.length };
}

async function sendQQToAll(text, groups = QQ_GROUP_IDS) {
  const results = [];
  for (const groupId of groups) {
    try {
      await sendQQMessage(text, groupId);
      results.push({ groupId, ok: true });
    } catch (err) {
      results.push({ groupId, ok: false, error: err.message });
      console.error(`[QQ通知] 群 ${groupId} 发送失败：`, err.message);
    }
  }

  if (!results.some((item) => item.ok)) {
    throw new HttpError(502, results[0]?.error || '所有群都发送失败');
  }
  return results;
}

const qqReplyCooldowns = new Map();

function messageMentionsBot(message, selfId, selfName) {
  const botId = String(selfId || '').trim();
  const botName = String(selfName || '').trim();
  if (!botId && !botName) return false;

  if (Array.isArray(message.message)) {
    return message.message.some((segment) => {
      if (!segment || segment.type !== 'at') return false;
      const qq = String((segment.data && segment.data.qq) || '');
      const name = String((segment.data && (segment.data.name || segment.data.nickname)) || '');
      return (botId && qq === botId) || (!botId && botName && name === botName);
    });
  }

  const raw = String(message.raw_message || message.message || '');
  if (botId && new RegExp(`\\[CQ:at,qq=${botId}(?:,[^\\]]*)?\\]`).test(raw)) return true;
  if (botName && raw.includes(`@${botName}`)) return true;
  return false;
}

function extractQQMessageText(body) {
  if (Array.isArray(body.message)) {
    return body.message
      .filter((segment) => segment && segment.type === 'text')
      .map((segment) => String((segment.data && segment.data.text) || ''))
      .join('')
      .trim();
  }
  return String(body.raw_message || body.message || '').replace(/\[CQ:[^\]]+\]/g, '').trim();
}

async function handleQQEvent(req, res) {
  let body;
  try {
    body = await readJson(req);
  } catch {
    return sendJson(res, 400, { ok: false });
  }

  const expectedToken = String(QQ_BOT.eventToken || '').trim();
  if (expectedToken) {
    const auth = String(req.headers.authorization || '');
    const provided = auth.startsWith('Bearer ') ? auth.slice(7).trim() : String(body.token || '').trim();
    if (provided !== expectedToken) return sendJson(res, 403, { ok: false });
  }

  if (body.post_type !== 'message' || body.message_type !== 'group') {
    return sendJson(res, 200, { ok: true, ignored: true });
  }

  const groupId = String(body.group_id || '');
  const userId = String(body.user_id || '');
  const selfId = String(body.self_id || '');
  if (!groupId || (selfId && userId === selfId)) return sendJson(res, 200, { ok: true, ignored: true });
  if (QQ_GROUP_IDS.length && !QQ_GROUP_IDS.map(String).includes(groupId)) {
    return sendJson(res, 200, { ok: true, ignored: true });
  }

  const text = extractQQMessageText(body);
  const apology = /^\s*道歉\s*$/.test(text)
    && messageMentionsBot(body, selfId || qqSelfId, qqSelfName);
  const imageReply = apology ? null : (buildRouteReply(text) || buildParkingReply(text));
  const reply = apology ? '对不起TvT' : (imageReply ? '' : buildKeywordReply(text));
  if (!apology && !imageReply && !reply) return sendJson(res, 200, { ok: true, ignored: true });
  if (!QQ_ENABLED) return sendJson(res, 200, { ok: false, error: '机器人未启用' });

  const now = Date.now();
  if (now - (qqReplyCooldowns.get(groupId) || 0) < 8000) {
    return sendJson(res, 200, { ok: true, ignored: true, reason: 'cooldown' });
  }
  qqReplyCooldowns.set(groupId, now);

  if (apology) {
    await sendQQMessage(reply, groupId);
    return sendJson(res, 200, { ok: true, replied: reply });
  }
  if (imageReply) {
    await sendRouteReply(imageReply, groupId);
    return sendJson(res, 200, { ok: true, replied: imageReply.text, images: imageReply.urls.length });
  }
  await sendQQMessage(reply, groupId);
  return sendJson(res, 200, { ok: true, replied: reply });
}

const qqReplySeen = new Map();
let qqReplyPolling = false;
let qqReplyPollTimer = null;
let qqSelfId = '';
let qqSelfName = '';
let qqReplyUnsupported = false;

function extractHistoryMessages(data) {
  const body = data && data.data !== undefined ? data.data : data;
  if (Array.isArray(body)) return body;
  if (body && Array.isArray(body.messages)) return body.messages;
  if (data && Array.isArray(data.messages)) return data.messages;
  return [];
}

async function loadQQSelfId() {
  if (qqSelfId || qqSelfName) return qqSelfId;
  qqSelfId = String(QQ_BOT.selfId || QQ_BOT.uin || '').trim();
  qqSelfName = String(QQ_BOT.selfName || QQ_BOT.nickname || '').trim();
  if (qqSelfId || qqSelfName) return qqSelfId;
  try {
    const data = await callQQAction('get_login_info', {});
    const info = data && data.data ? data.data : {};
    qqSelfId = String(info.user_id || info.uin || '').trim();
    qqSelfName = String(info.nickname || info.card || '').trim();
  } catch {
    /* 拿不到就靠消息里的 self_id */
  }
  return qqSelfId;
}

async function pollGroupKeywordReplies() {
  if (!QQ_ENABLED || qqReplyPolling || qqReplyUnsupported) return;
  qqReplyPolling = true;
  try {
    const selfId = await loadQQSelfId();
    for (const groupId of QQ_GROUP_IDS) {
      try {
        const data = await callQQAction('get_group_msg_history', {
          group_id: Number(groupId) || groupId,
          count: 10,
        });
        const messages = extractHistoryMessages(data);
        if (!messages.length) continue;
        const key = String(groupId);
        const seen = qqReplySeen.get(key);
        if (!seen) {
          qqReplySeen.set(key, new Set(messages.map((item) => String(item.message_id || item.id || '')).filter(Boolean)));
          continue;
        }

        const ordered = messages.slice().sort((a, b) => Number(a.time || 0) - Number(b.time || 0));
        for (const item of ordered) {
          const messageId = String(item.message_id || item.id || '');
          if (!messageId || seen.has(messageId)) continue;
          seen.add(messageId);
          if (seen.size > 300) {
            const first = seen.values().next().value;
            if (first) seen.delete(first);
          }

          const senderId = String((item.sender && item.sender.user_id) || item.user_id || '');
          if (selfId && senderId === selfId) continue;
          const text = extractQQMessageText(item);
          const apology = /^\s*道歉\s*$/.test(text)
            && messageMentionsBot(item, selfId || item.self_id || qqSelfId, qqSelfName);
          const imageReply = apology ? null : (buildRouteReply(text) || buildParkingReply(text));
          const reply = apology ? '对不起TvT' : (imageReply ? '' : buildKeywordReply(text));
          if (!apology && !imageReply && !reply) continue;

          const now = Date.now();
          if (now - (qqReplyCooldowns.get(key) || 0) < 8000) continue;
          qqReplyCooldowns.set(key, now);
          if (apology) {
            await sendQQMessage(reply, key);
            continue;
          }
          if (imageReply) {
            await sendRouteReply(imageReply, key);
            console.log(`[QQ关键词] 已回复路线图到群 ${key}`);
            continue;
          }
          const sent = await sendQQMessage(reply, key);
          const sentBody = sent && sent.data ? sent.data : (sent || {});
          const sentId = String(sentBody.message_id || sentBody.messageId || '').trim();
          if (sentId) seen.add(sentId);
          console.log(`[QQ关键词] 已回复群 ${key}`);
        }
      } catch (err) {
        console.error('[QQ关键词] 读取群消息失败，下一轮自动重试：', err.message);
      }
    }
  } finally {
    qqReplyPolling = false;
  }
}

function startQQKeywordPolling() {
  if (!QQ_REPLY_ENABLED || qqReplyPollTimer || !QQ_ENABLED) return;
  qqReplyPollTimer = setInterval(pollGroupKeywordReplies, QQ_REPLY_POLL_SECONDS * 1000);
  qqReplyPollTimer.unref();
  console.log(`  QQ 关键词：群消息轮询已开启（每 ${QQ_REPLY_POLL_SECONDS} 秒）`);
}

async function sendNoticeToAll(text, pinned = QQ_NOTICE_PINNED, image = '') {
  const results = [];
  const imageData = image ? await noticeImageBase64(image) : '';
  for (const groupId of QQ_GROUP_IDS) {
    try {
      const data = await sendGroupNotice(text, groupId, pinned, imageData);
      const noticeId = await resolveNoticeId(groupId, data, text);
      if (noticeId) await rememberGroupNotice(groupId, noticeId);
      results.push({ groupId, ok: true, noticeId });
    } catch (err) {
      results.push({ groupId, ok: false, error: err.message });
      console.error(`[群公告] 群 ${groupId} 发送失败：`, err.message);
    }
  }
  if (!results.some((item) => item.ok)) {
    throw new HttpError(502, results[0]?.error || '所有群公告都发送失败');
  }
  return results;
}

let qqSending = false;
let lastNoticePurgeDay = '';

function startQqScheduler() {
  if (!QQ_ENABLED) return;

  console.log(`  QQ 群通知：每天 ${QQ_SEND_TIMES.join('、')} 自动推送今日活动（群 ${QQ_GROUP_IDS.join('、')}）`);
  if (QQ_NOTICE_ENABLED) {
    console.log(`  QQ 群公告：每天 ${QQ_NOTICE_SLOT} 自动发布${QQ_NOTICE_PINNED ? '并置顶' : ''}（群 ${QQ_GROUP_IDS.join('、')}）`);
  }
  startQQKeywordPolling();

  setInterval(async () => {
    if (qqSending) return;

    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const todayKey = todayDateString();
    if (QQ_NOTICE_AUTO_DELETE && lastNoticePurgeDay !== todayKey) {
      lastNoticePurgeDay = todayKey;
      await purgeExpiredGroupNotices();
    }
    const state = await readSentState();
    let changed = false;

    for (const slot of QQ_SEND_TIMES) {
      if (state.times.includes(slot)) continue;

      const [hour, minute] = slot.split(':').map(Number);
      const due = hour * 60 + minute;
      if (nowMinutes < due) continue;

      // 错过超过 30 分钟就不补发，避免一次补一堆
      if (nowMinutes - due > 30) {
        state.times.push(slot);
        changed = true;
        continue;
      }

      // 10 分钟内刚手动发过，就算这个时间点已完成
      if (Date.now() - state.manualAt < 10 * 60 * 1000) {
        state.times.push(slot);
        changed = true;
        continue;
      }

      const items = todayActivities();
      if (!items.length) {
        state.times.push(slot);
        changed = true;
        continue;
      }

      // 另一个实例正在发
      if (!(await acquireSendLock(60000))) {
        state.times.push(slot);
        changed = true;
        continue;
      }

      qqSending = true;
      try {
        const text = await buildTodayText(items);
        const results = await sendQQToAll(text);
        state.times.push(slot);
        changed = true;
        const okCount = results.filter((item) => item.ok).length;
        await logNotify({
          trigger: `schedule ${slot}`,
          by: 'system',
          text: text.slice(0, 500),
          groups: results.map((item) => item.groupId),
          sent: okCount,
          failed: results.filter((item) => !item.ok).map((item) => item.groupId),
        });
        console.log(`[QQ通知] ${slot} 已推送 ${items.length} 场今日活动到 ${okCount}/${results.length} 个群`);
      } catch (err) {
        console.error(`[QQ通知] ${slot} 发送失败：`, err.message);
      } finally {
        qqSending = false;
        await releaseSendLock();
      }
      break; // 一次只发一个时间点
    }

    // 每天固定时间自动发群公告（默认 16:00，置顶）
    if (QQ_NOTICE_ENABLED && state.notice !== QQ_NOTICE_SLOT) {
      const [noticeHour, noticeMinute] = QQ_NOTICE_SLOT.split(':').map(Number);
      const noticeDue = noticeHour * 60 + noticeMinute;
      const withinWindow = nowMinutes >= noticeDue && nowMinutes - noticeDue <= 30;
      if (withinWindow && Date.now() - state.noticeTry >= 5 * 60 * 1000) {
        const items = todayActivities();
        if (!items.length) {
          state.notice = QQ_NOTICE_SLOT;
          changed = true;
        } else if (await acquireSendLock(60000)) {
          qqSending = true;
          try {
            const text = await buildAnnouncementText(items);
            const defaultImage = await readNoticeDefaultImage();
            const results = await sendNoticeToAll(text, QQ_NOTICE_PINNED, defaultImage);
            state.notice = QQ_NOTICE_SLOT;
            changed = true;
            const okCount = results.filter((item) => item.ok).length;
            await logNotify({
              trigger: `notice ${QQ_NOTICE_SLOT}`,
              by: 'system',
              text: text.slice(0, 500),
              groups: results.map((item) => item.groupId),
              sent: okCount,
              failed: results.filter((item) => !item.ok).map((item) => item.groupId),
            });
            console.log(`[群公告] ${QQ_NOTICE_SLOT} 已发布${QQ_NOTICE_PINNED ? '并置顶' : ''}到 ${okCount}/${results.length} 个群`);
          } catch (err) {
            state.noticeTry = Date.now();
            changed = true;
            console.error(`[群公告] ${QQ_NOTICE_SLOT} 发送失败：`, err.message);
          } finally {
            qqSending = false;
            await releaseSendLock();
          }
        }
      }
    }

    if (changed) await writeSentState(state);
  }, 30000).unref();
}

/* ------------------------------------------------------------------ */
/* HTTP 工具                                                           */
/* ------------------------------------------------------------------ */

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, '提交内容过大，请压缩图片后重试'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new HttpError(400, '提交的数据格式不正确'));
      }
    });
    req.on('error', reject);
  });
}

function readRawBody(req, limit = 60 * 1024 * 1024, tooLarge = '文件过大，备份文件不能超过 60MB') {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, tooLarge));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/* ------------------------------------------------------------------ */
/* 登录与会话                                                          */
/* ------------------------------------------------------------------ */

function parseCookies(header) {
  const result = {};
  String(header || '').split(';').forEach((pair) => {
    const index = pair.indexOf('=');
    if (index <= 0) return;
    const key = pair.slice(0, index).trim();
    if (!key) return;
    try {
      result[key] = decodeURIComponent(pair.slice(index + 1).trim());
    } catch {
      result[key] = pair.slice(index + 1).trim();
    }
  });
  return result;
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded) return forwarded.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

function isSecureRequest(req) {
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function setSessionCookie(req, res, token) {
  const secure = isSecureRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL / 1000)}${secure}`,
  );
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function getSessionUser(req) {
  if (!AUTH_ENABLED) return { username: 'local', role: 'owner', platform: 'lvye' };
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expires < Date.now()) {
    sessions.delete(token);
    return null;
  }

  // 每次都按最新账号状态判断：被停用/删除的账号会立即失效
  const platform = session.platform === 'chuxin' ? 'chuxin' : 'lvye';
  const account = platform === 'chuxin'
    ? findChuxinAccount(session.username)
    : findAccount(session.username);
  if (!account || account.status !== 'approved') {
    sessions.delete(token);
    return null;
  }

  // 有请求就续期：页面一直开着 / 5 分钟内回来都算“在线”
  session.expires = Date.now() + SESSION_TTL;

  return { username: account.username, role: account.role, token, platform, displayName: account.displayName || '' };
}

async function handleLogin(req, res) {
  const body = await readJson(req);
  const platform = body.platform === 'chuxin' ? 'chuxin' : 'lvye';
  if (platform === 'lvye' && !USERS.length) {
    throw new HttpError(503, '系统尚未配置主管理账号，请在 config.json 的 users 里添加管理员后重启服务');
  }

  const ip = clientIp(req);
  const record = loginAttempts.get(ip) || { count: 0, first: Date.now() };
  if (record.count >= 10) {
    throw new HttpError(429, '尝试次数过多，请 10 分钟后再试');
  }

  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  const account = platform === 'chuxin' ? findChuxinAccount(username) : findAccount(username);
  const matched = account ? await verifyPassword(password, account.passwordHash) : false;

  if (!account || !matched) {
    record.count += 1;
    if (record.count === 1) record.first = Date.now();
    loginAttempts.set(ip, record);
    await new Promise((resolve) => setTimeout(resolve, 300));
    throw new HttpError(401, '账号或密码不正确');
  }

  if (account.status === 'pending') {
    throw new HttpError(403, '账号正在等待管理员审核，审核通过后即可登录');
  }
  if (account.status === 'rejected') {
    throw new HttpError(403, '注册申请未通过，请联系管理员');
  }
  if (account.status === 'disabled') {
    throw new HttpError(403, '账号已停用，请联系管理员');
  }

  loginAttempts.delete(ip);
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, {
    username: account.username,
    role: account.role,
    platform,
    expires: Date.now() + SESSION_TTL,
  });
  setSessionCookie(req, res, token);
  return sendJson(res, 200, { ok: true, username: account.username, role: account.role, platform });
}

/** 注册申请：只创建 pending 账号，等管理员审核 */
async function handleRegister(req, res) {
  if (!USERS.length) {
    throw new HttpError(400, '系统尚未配置主管理账号，暂时无法接收注册申请');
  }

  const ip = clientIp(req);
  const record = registerAttempts.get(ip) || { count: 0, first: Date.now() };
  if (Date.now() - record.first > 60 * 60 * 1000) {
    record.count = 0;
    record.first = Date.now();
  }
  if (record.count >= 5) {
    throw new HttpError(429, '申请过于频繁，请稍后再试');
  }

  const body = await readJson(req);
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  const displayName = String(body.displayName || '').replace(/\s+/g, ' ').trim();

  if (!/^[1-9]\d{4,11}$/.test(username)) {
    throw new HttpError(400, '账号必须是 5–12 位的真实 QQ 号');
  }
  if (displayName && !/^[\u4e00-\u9fa5A-Za-z0-9·\-_ ]{2,20}$/.test(displayName)) {
    throw new HttpError(400, '昵称需 2–20 位：中文、字母、数字、空格、· - _');
  }
  if (password.length < 6 || password.length > 64) {
    throw new HttpError(400, '密码长度需为 6–64 位');
  }
  if (QQ_API_READY) {
    let check;
    try {
      check = await checkQQExists(username);
    } catch {
      throw new HttpError(503, 'QQ 号校验服务暂时不可用，请稍后再试');
    }
    if (!check.exists) {
      throw new HttpError(400, '该 QQ 号不存在，请检查后重新输入');
    }
  }
  if (findAccount(username) || dynamicUsers.some((u) => u.username === username)) {
    throw new HttpError(409, '该账号已被注册，请直接登录或换一个账号');
  }

  const user = {
    id: crypto.randomUUID(),
    username,
    displayName,
    passwordHash: await hashPassword(password),
    role: 'viewer',
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  dynamicUsers.push(user);
  await saveDynamicUsers();

  record.count += 1;
  if (record.count === 1) record.first = Date.now();
  registerAttempts.set(ip, record);

  console.log(`[注册申请] ${username}${displayName ? `（${displayName}）` : ''}`);
  return sendJson(res, 201, { ok: true, message: '申请已提交，等待管理员审核' });
}

/** 忘记密码：只提交重置申请，等管理员同意后才重置为 123456 */
async function handleForgot(req, res) {
  const ip = clientIp(req);
  const record = forgotAttempts.get(ip) || { count: 0, first: Date.now() };
  if (Date.now() - record.first > 60 * 60 * 1000) {
    record.count = 0;
    record.first = Date.now();
  }
  if (record.count >= 5) {
    throw new HttpError(429, '申请过于频繁，请稍后再试');
  }

  const body = await readJson(req);
  const username = String(body.username || '').trim();

  record.count += 1;
  if (record.count === 1) record.first = Date.now();
  forgotAttempts.set(ip, record);

  const user = dynamicUsers.find((u) => u.username === username && u.status === 'approved');
  if (user) {
    user.resetStatus = 'pending';
    user.resetRequestedAt = new Date().toISOString();
    delete user.resetHandledAt;
    delete user.resetHandledBy;
    await saveDynamicUsers();
    console.log(`[重置申请] ${username}`);
  }

  // 不暴露账号是否存在
  return sendJson(res, 200, {
    ok: true,
    message: '如果该账号存在，重置申请已提交给管理员；管理员同意后密码会重置为 123456',
  });
}

/** 给管理员看的账号列表（不含密码哈希） */
function publicUser(user, online = false) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || '',
    role: user.role,
    status: user.status,
    online: Boolean(online),
    createdAt: user.createdAt,
    reviewedAt: user.reviewedAt || '',
    reviewedBy: user.reviewedBy || '',
    resetStatus: user.resetStatus || '',
    resetRequestedAt: user.resetRequestedAt || '',
  };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

async function serveFile(res, filePath, cacheControl) {
  let info;
  try {
    info = await fsp.stat(filePath);
  } catch {
    throw new HttpError(404, '文件不存在');
  }
  if (!info.isFile()) throw new HttpError(404, '文件不存在');

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': cacheControl,
  });
  createReadStream(filePath).pipe(res);
}

/* ------------------------------------------------------------------ */
/* API 路由                                                            */
/* ------------------------------------------------------------------ */

async function handleApi(req, res, pathname) {
  const method = req.method || 'GET';
  const currentUser = req.user || getSessionUser(req);

  if (pathname === '/api/chuxin/client/register' && method === 'POST') {
    const suppliedKey = String(req.headers['x-lvye-key'] || '');
    if (suppliedKey !== SAVE_LOADER_KEY) throw new HttpError(401, '接档器密钥不正确');
    const body = await readJson(req);
    const account = String(body.account || '').trim();
    const password = String(body.password || '');
    const qq = String(body.qq || '').trim();
    const displayName = String(body.displayName || '').trim().slice(0, 20);
    const hmpId = String(body.hmpId || '').trim().slice(0, 40);
    if (!/^[A-Za-z0-9_\-\u4e00-\u9fa5]{2,24}$/.test(account)) {
      throw new HttpError(400, '账号需为 2–24 位字母、数字、下划线或中文');
    }
    if (password.length < 6 || password.length > 64) throw new HttpError(400, '密码长度需为 6–64 位');
    if (!/^\d{5,12}$/.test(qq)) throw new HttpError(400, '请填写正确的 QQ 号');
    if (!hmpId) throw new HttpError(400, '请填写 HMP ID');
    if (chuxinAccounts.some((item) => item.account === account)
        || chuxinRequests.some((item) => item.account === account)) {
      throw new HttpError(409, '这个账号已注册或正在审核');
    }
    const nextId = chuxinRequests.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
    const item = {
      id: nextId,
      account,
      displayName,
      qq,
      team: String(body.team || '初恋车队').trim().slice(0, 40) || '初恋车队',
      teamCode: String(body.teamCode || '').trim().slice(0, 30),
      position: String(body.position || '').trim().slice(0, 30),
      email: String(body.email || '').trim().slice(0, 80),
      hmpId,
      passwordHash: await hashPassword(password),
      createdAt: new Date().toISOString(),
    };
    chuxinRequests.push(item);
    await saveChuxinRequests();
    return sendJson(res, 200, { ok: true, pending: true, request: chuxinPublicRequest(item) });
  }

  const chuxinAdminItem = /^\/api\/chuxin\/admins\/([^/]+)$/.exec(pathname);
  if (chuxinAdminItem) {
    if (!currentUser || currentUser.platform !== 'chuxin' || currentUser.role !== 'owner') {
      throw new HttpError(403, '只有主管理可以管理账号');
    }
    if (method !== 'PUT') throw new HttpError(405, '不支持的请求方法');
    const username = decodeURIComponent(chuxinAdminItem[1]);
    if (username === CHUXIN_OWNER_USERNAME) throw new HttpError(400, '主管理账号不能在这里修改');
    const target = chuxinUsers.find((user) => user.username === username);
    if (!target) throw new HttpError(404, '管理账号不存在');
    const body = await readJson(req);
    if (Object.prototype.hasOwnProperty.call(body, 'displayName')) {
      target.displayName = String(body.displayName || '').trim().slice(0, 20);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'password') && String(body.password || '').length > 0) {
      const password = String(body.password || '');
      if (password.length < 6 || password.length > 64) throw new HttpError(400, '密码长度需为 6–64 位');
      target.passwordHash = await hashPassword(password);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'status')) {
      target.status = body.status === 'disabled' ? 'disabled' : 'approved';
    }
    await saveChuxinUsers();
    await audit(currentUser, target.status === 'disabled' ? '停用管理账号' : '编辑管理账号', username);
    return sendJson(res, 200, {
      ok: true,
      admin: {
        username: target.username,
        displayName: target.displayName || '',
        role: 'manager',
        status: target.status,
        createdAt: target.createdAt,
      },
    });
  }
  if (pathname === '/api/chuxin/admins') {
    if (!currentUser || currentUser.platform !== 'chuxin' || !isStaffRole(currentUser.role)) {
      throw new HttpError(403, '没有权限');
    }
    if (method === 'GET') {
      const teamByAccount = new Map(chuxinAccounts.map((account) => [account.account, account.team || '']));
      const owners = [{
        username: CHUXIN_OWNER_USERNAME,
        displayName: CHUXIN_OWNER_DISPLAY,
        team: teamByAccount.get(CHUXIN_OWNER_USERNAME) || '',
        role: 'owner',
      }];
      const seenOwners = new Set([CHUXIN_OWNER_USERNAME]);
      for (const user of USERS) {
        if (user.role !== 'owner' || seenOwners.has(user.username)) continue;
        seenOwners.add(user.username);
        owners.push({
          username: user.username,
          displayName: user.displayName || OWNER_DISPLAY_FALLBACK[user.username] || user.username,
          team: teamByAccount.get(user.username) || '',
          role: 'owner',
        });
      }
      return sendJson(res, 200, {
        owner: owners[0],
        owners,
        admins: chuxinUsers.map((user) => ({
          username: user.username,
          displayName: user.displayName || '',
          team: teamByAccount.get(user.username) || '',
          role: 'manager',
          status: user.status,
          createdAt: user.createdAt,
        })),
      });
    }
    if (method === 'POST') {
      if (currentUser.role !== 'owner') throw new HttpError(403, '只有主管理可以添加管理');
      const body = await readJson(req);
      const username = String(body.username || '').trim();
      if (!username) throw new HttpError(400, '请选择已有用户账号');
      if (username === CHUXIN_OWNER_USERNAME || chuxinUsers.some((user) => user.username === username)) {
        throw new HttpError(409, '这个用户已经是管理');
      }
      const client = chuxinAccounts.find((item) => item.account === username && item.status === 'active');
      if (!client) throw new HttpError(404, '用户不存在或已停用');
      chuxinUsers.push({
        username,
        passwordHash: client.passwordHash,
        displayName: client.displayName || client.account,
        role: 'manager',
        status: 'approved',
        createdAt: new Date().toISOString(),
      });
      await saveChuxinUsers();
      await audit(currentUser, '从用户添加初恋车队管理', username);
      return sendJson(res, 200, { ok: true, username });
    }
    if (method === 'DELETE') {
      if (currentUser.role !== 'owner') throw new HttpError(403, '只有主管理可以删除管理');
      const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const username = String(requestUrl.searchParams.get('username') || '').trim();
      if (!username || username === CHUXIN_OWNER_USERNAME) throw new HttpError(400, '不能删除主管理');
      const before = chuxinUsers.length;
      chuxinUsers = chuxinUsers.filter((user) => user.username !== username);
      if (chuxinUsers.length === before) throw new HttpError(404, '管理账号不存在');
      await saveChuxinUsers();
      await audit(currentUser, '删除初恋车队管理', username);
      return sendJson(res, 200, { ok: true });
    }
    throw new HttpError(405, '不支持的请求方法');
  }

  if (pathname === '/api/chuxin/activities') {
    if (!currentUser || currentUser.platform !== 'chuxin' || !isStaffRole(currentUser.role)) {
      throw new HttpError(403, '没有权限');
    }
    if (method === 'GET') {
      return sendJson(res, 200, { activities: chuxinActivities.map(chuxinPublicActivity) });
    }
    if (method === 'POST') {
      const body = await readJson(req);
      const name = String(body.name || '').trim().slice(0, 120);
      const date = String(body.date || '').trim();
      const server = String(body.server || '').trim().slice(0, 80);
      const startTime = String(body.startTime || '').trim();
      const endTime = String(body.endTime || '').trim();
      if (!name) throw new HttpError(400, '请填写活动名称');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, '活动日期格式不正确');
      if (startTime && !/^\d{2}:\d{2}$/.test(startTime)) throw new HttpError(400, '开始时间格式不正确');
      if (endTime && !/^\d{2}:\d{2}$/.test(endTime)) throw new HttpError(400, '结束时间格式不正确');
      const nextId = chuxinActivities.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
      const now = new Date().toISOString();
      const item = { id: nextId, name, date, server, startTime, endTime, save: null, createdAt: now, updatedAt: now };
      chuxinActivities.push(item);
      await saveChuxinActivities();
      await audit(currentUser, '初恋车队新建活动', name);
      return sendJson(res, 200, { ok: true, activity: chuxinPublicActivity(item) });
    }
    throw new HttpError(405, '不支持的请求方法');
  }

  const chuxinActivityMatch = /^\/api\/chuxin\/activities\/(\d+)(\/save)?$/.exec(pathname);
  if (chuxinActivityMatch) {
    if (!currentUser || currentUser.platform !== 'chuxin' || !isStaffRole(currentUser.role)) {
      throw new HttpError(403, '没有权限');
    }
    const id = Number(chuxinActivityMatch[1]);
    const item = chuxinActivities.find((row) => Number(row.id) === id);
    if (!item) throw new HttpError(404, '活动不存在');

    if (chuxinActivityMatch[2] && method === 'GET') {
      if (!item.save) throw new HttpError(404, '这个活动还没有存档');
      const file = path.join(CHUXIN_SAVES_DIR, item.save.file);
      let stat;
      try { stat = await fsp.stat(file); } catch { throw new HttpError(404, '存档文件不存在'); }
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': stat.size,
        'Content-Disposition': `attachment; filename="${encodeURIComponent(item.save.name || 'save')}.zip"`,
      });
      createReadStream(file).pipe(res);
      return;
    }

    if (method === 'PUT') {
      const body = await readJson(req);
      const name = String(body.name || '').trim().slice(0, 120);
      const date = String(body.date || '').trim();
      if (!name) throw new HttpError(400, '请填写活动名称');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, '活动日期格式不正确');
      item.name = name;
      item.date = date;
      item.server = String(body.server || '').trim().slice(0, 80);
      item.startTime = String(body.startTime || '').trim();
      item.endTime = String(body.endTime || '').trim();
      item.updatedAt = new Date().toISOString();
      await saveChuxinActivities();
      await audit(currentUser, '初恋车队编辑活动', name);
      return sendJson(res, 200, { ok: true, activity: chuxinPublicActivity(item) });
    }

    if (method === 'DELETE' && !chuxinActivityMatch[2]) {
      if (item.save) {
        await fsp.rm(path.join(CHUXIN_SAVES_DIR, item.save.file), { force: true });
      }
      chuxinActivities = chuxinActivities.filter((row) => Number(row.id) !== id);
      await saveChuxinActivities();
      await audit(currentUser, '初恋车队删除活动', item.name);
      return sendJson(res, 200, { ok: true });
    }

    if (chuxinActivityMatch[2] && method === 'DELETE') {
      if (item.save) {
        await fsp.rm(path.join(CHUXIN_SAVES_DIR, item.save.file), { force: true });
        item.save = null;
        item.updatedAt = new Date().toISOString();
        await saveChuxinActivities();
      }
      return sendJson(res, 200, { ok: true });
    }

    if (chuxinActivityMatch[2] && method === 'POST') {
      const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const originalName = String(requestUrl.searchParams.get('name') || 'save.zip').slice(-120);
      const buffer = await readRawBody(req, 400 * 1024 * 1024, '存档文件不能超过 400MB');
      if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
        throw new HttpError(400, '请上传 ZIP 存档文件');
      }
      await fsp.mkdir(CHUXIN_SAVES_DIR, { recursive: true });
      if (item.save) await fsp.rm(path.join(CHUXIN_SAVES_DIR, item.save.file), { force: true });
      const storedName = `chuxin-${id}-${Date.now()}.zip`;
      await fsp.writeFile(path.join(CHUXIN_SAVES_DIR, storedName), buffer);
      item.save = {
        file: storedName,
        name: originalName.toLowerCase().endsWith('.zip') ? originalName : `${originalName}.zip`,
        size: buffer.length,
        uploadedAt: new Date().toISOString(),
      };
      item.updatedAt = new Date().toISOString();
      await saveChuxinActivities();
      await audit(currentUser, '初恋车队上传存档', item.name);
      return sendJson(res, 200, { ok: true, save: chuxinPublicActivity(item).save });
    }

    throw new HttpError(405, '不支持的请求方法');
  }

  if (pathname === '/api/chuxin/requests') {
    if (!currentUser || currentUser.platform !== 'chuxin' || !isStaffRole(currentUser.role)) {
      throw new HttpError(403, '没有权限');
    }
    if (method === 'GET') {
      return sendJson(res, 200, { requests: chuxinRequests.map(chuxinPublicRequest) });
    }
    throw new HttpError(405, '不支持的请求方法');
  }

  const chuxinRequestMatch = /^\/api\/chuxin\/requests\/(\d+)(\/approve|\/reject)?$/.exec(pathname);
  if (chuxinRequestMatch) {
    if (!currentUser || currentUser.platform !== 'chuxin' || !isStaffRole(currentUser.role)) {
      throw new HttpError(403, '没有权限');
    }
    const id = Number(chuxinRequestMatch[1]);
    const request = chuxinRequests.find((row) => Number(row.id) === id);
    if (!request) throw new HttpError(404, '注册申请不存在');

    if (chuxinRequestMatch[2] === '/approve' && method === 'POST') {
      if (chuxinAccounts.some((item) => item.account === request.account)) {
        throw new HttpError(409, '这个账号已经在用户管理中');
      }
      const nextId = chuxinAccounts.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
      const account = {
        id: nextId,
        account: request.account,
        displayName: request.displayName || '',
        qq: request.qq,
        team: request.team,
        teamCode: request.teamCode,
        position: request.position,
        email: request.email,
        hmpId: request.hmpId,
        passwordHash: request.passwordHash,
        status: 'active',
        createdAt: new Date().toISOString(),
      };
      chuxinAccounts.push(account);
      chuxinRequests = chuxinRequests.filter((row) => Number(row.id) !== id);
      await saveChuxinAccounts();
      await saveChuxinRequests();
      await audit(currentUser, '通过接档器注册申请', request.account);
      return sendJson(res, 200, { ok: true, account: chuxinPublicAccount(account) });
    }

    if (chuxinRequestMatch[2] === '/reject' && (method === 'POST' || method === 'DELETE')) {
      chuxinRequests = chuxinRequests.filter((row) => Number(row.id) !== id);
      await saveChuxinRequests();
      await audit(currentUser, '拒绝接档器注册申请', request.account);
      return sendJson(res, 200, { ok: true });
    }

    throw new HttpError(405, '不支持的请求方法');
  }

  if (pathname === '/api/chuxin/accounts') {
    if (!currentUser || currentUser.platform !== 'chuxin' || !isStaffRole(currentUser.role)) {
      throw new HttpError(403, '没有权限');
    }
    if (method === 'GET') {
      return sendJson(res, 200, { accounts: chuxinAccounts.map(chuxinPublicAccount) });
    }
    throw new HttpError(405, '不支持的请求方法');
  }

  const chuxinAccountMatch = /^\/api\/chuxin\/accounts\/(\d+)(\/status|\/reset-password)?$/.exec(pathname);
  if (chuxinAccountMatch) {
    if (!currentUser || currentUser.platform !== 'chuxin' || !isStaffRole(currentUser.role)) {
      throw new HttpError(403, '没有权限');
    }
    const id = Number(chuxinAccountMatch[1]);
    const account = chuxinAccounts.find((row) => Number(row.id) === id);
    if (!account) throw new HttpError(404, '用户不存在');

    if (chuxinAccountMatch[2] === '/status' && method === 'POST') {
      const body = await readJson(req);
      account.status = body.status === 'disabled' ? 'disabled' : 'active';
      await saveChuxinAccounts();
      await audit(currentUser, account.status === 'disabled' ? '禁用接档器用户' : '启用接档器用户', account.account);
      return sendJson(res, 200, { ok: true, account: chuxinPublicAccount(account) });
    }

    if (chuxinAccountMatch[2] === '/reset-password' && method === 'POST') {
      const body = await readJson(req);
      let password = String(body.password || '');
      if (!password) password = Math.random().toString(36).slice(2, 10);
      if (password.length < 6 || password.length > 64) throw new HttpError(400, '密码长度需为 6–64 位');
      account.passwordHash = await hashPassword(password);
      await saveChuxinAccounts();
      await audit(currentUser, '重置接档器用户密码', account.account);
      return sendJson(res, 200, { ok: true, password });
    }

    if (method === 'PUT') {
      const body = await readJson(req);
      account.displayName = String(body.displayName || '').trim().slice(0, 20);
      account.teamCode = String(body.teamCode || '').trim().slice(0, 30);
      account.position = String(body.position || '').trim().slice(0, 30);
      account.email = String(body.email || '').trim().slice(0, 80);
      account.hmpId = String(body.hmpId || '').trim().slice(0, 40);
      await saveChuxinAccounts();
      await audit(currentUser, '编辑接档器用户', account.account);
      return sendJson(res, 200, { ok: true, account: chuxinPublicAccount(account) });
    }

    if (method === 'DELETE') {
      chuxinAccounts = chuxinAccounts.filter((row) => Number(row.id) !== id);
      await saveChuxinAccounts();
      await audit(currentUser, '删除接档器用户', account.account);
      return sendJson(res, 200, { ok: true });
    }

    throw new HttpError(405, '不支持的请求方法');
  }

  if (pathname === '/api/chuxin/client/activities') {
    if (!currentUser || currentUser.platform !== 'chuxin') throw new HttpError(401, '请先登录');
    return sendJson(res, 200, { activities: chuxinActivities.map(chuxinPublicActivity) });
  }

  const chuxinClientSaveMatch = /^\/api\/chuxin\/client\/activities\/(\d+)\/save$/.exec(pathname);
  if (chuxinClientSaveMatch) {
    if (!currentUser || currentUser.platform !== 'chuxin') throw new HttpError(401, '请先登录');
    const item = chuxinActivities.find((row) => Number(row.id) === Number(chuxinClientSaveMatch[1]));
    if (!item || !item.save) throw new HttpError(404, '这个活动还没有存档');
    const file = path.join(CHUXIN_SAVES_DIR, item.save.file);
    let stat;
    try { stat = await fsp.stat(file); } catch { throw new HttpError(404, '存档文件不存在'); }
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Length': stat.size,
      'Content-Disposition': `attachment; filename="${encodeURIComponent(item.save.name || 'save')}.zip"`,
    });
    createReadStream(file).pipe(res);
    return;
  }

  if (currentUser?.platform === 'chuxin'
      && pathname.startsWith('/api/')
      && !pathname.startsWith('/api/chuxin/')
      && !['/api/me', '/api/password', '/api/logout'].includes(pathname)) {
    throw new HttpError(403, '初恋车队账号不能访问绿叶物流接口');
  }

  if (pathname === '/api/gallery/images' && method === 'GET') {
    return sendJson(res, 200, galleryListPayload(req, currentUser));
  }

  if (pathname === '/api/gallery/images' && method === 'POST') {
    if (!isStaffRole(currentUser?.role)) throw new HttpError(403, '只读账号没有上传图床图片的权限');
    const body = await readJson(req);
    const image = await createGalleryImage(req, currentUser, body);
    return sendJson(res, 201, { ok: true, image });
  }

  const galleryImageMatch = /^\/api\/gallery\/images\/([\w-]+)$/.exec(pathname);
  if (galleryImageMatch && method === 'DELETE') {
    if (!isStaffRole(currentUser?.role)) throw new HttpError(403, '只读账号没有删除图床图片的权限');
    const removed = await deleteGalleryItem((item) => item.id === galleryImageMatch[1]);
    if (!removed) throw new HttpError(404, '图片不存在或已删除');
    await audit(currentUser, '删除图床图片', removed.fileName || removed.id);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname.startsWith('/api/hmp-map/proxy/') && method === 'GET') {
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const upstreamPath = pathname.slice('/api/hmp-map/proxy'.length);
    if (!/^\/(tiles|fonts|sprites|water\.geojson|countries\.geojson)/.test(upstreamPath)) {
      throw new HttpError(404, 'HMP 地图资源不存在');
    }
    try {
      const response = await fetch(`https://map.haulmp.com${upstreamPath}${requestUrl.search}`, {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Referer: 'https://map.haulmp.com/',
          Accept: '*/*',
        },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const type = response.headers.get('content-type') || 'application/octet-stream';
      const buffer = Buffer.from(await response.arrayBuffer());
      res.writeHead(200, {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=86400',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(buffer);
      return;
    } catch (err) {
      throw new HttpError(502, `HMP 地图资源读取失败：${err.message}`);
    }
  }

  // 先同步磁盘上的最新数据（多实例 / 手工改文件时也能看到最新内容）
  await ensureFreshStore();
  await autoCompletePastActivities();

  if (pathname.startsWith('/api/admin/') && currentUser?.role !== 'owner') {
    throw new HttpError(403, '只有主管理可以访问账号管理');
  }

  const savePublic = (item) => ({
    id: item.id,
    name: item.name,
    version: item.version || '',
    note: item.note || '',
    size: item.size || 0,
    createdAt: item.createdAt,
    uploadedBy: item.uploadedBy || '',
  });

  if (pathname === '/api/saves' && method === 'GET') {
    if (!currentUser) throw new HttpError(401, '请先登录');
    const saves = savesData.saves
      .slice()
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(savePublic);
    return sendJson(res, 200, { saves });
  }

  if (pathname === '/api/saves' && method === 'POST') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '只有主管理或管理可以上传存档');
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const name = String(requestUrl.searchParams.get('name') || '').trim().slice(0, 60);
    const version = String(requestUrl.searchParams.get('version') || '').trim().slice(0, 30);
    const note = String(requestUrl.searchParams.get('note') || '').trim().slice(0, 300);
    if (!name) throw new HttpError(400, '请填写存档名称');
    const buffer = await readRawBody(req, 400 * 1024 * 1024, '存档文件不能超过 400MB');
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      throw new HttpError(400, '请上传 ZIP 格式的存档压缩包');
    }
    await fsp.mkdir(SAVES_DIR, { recursive: true });
    const id = crypto.randomUUID();
    const file = `${id}.zip`;
    await fsp.writeFile(path.join(SAVES_DIR, file), buffer);
    const item = {
      id,
      name,
      version,
      note,
      file,
      size: buffer.length,
      createdAt: new Date().toISOString(),
      uploadedBy: currentUser.username,
    };
    savesData.saves.push(item);
    await persistSaves();
    await audit(currentUser, '上传存档', name);
    return sendJson(res, 201, { ok: true, save: savePublic(item) });
  }

  const saveMatch = /^\/api\/saves\/([\w-]+)(\/download)?$/.exec(pathname);
  if (saveMatch) {
    if (!currentUser) throw new HttpError(401, '请先登录');
    const item = savesData.saves.find((row) => row.id === saveMatch[1]);
    if (!item) throw new HttpError(404, '存档不存在');
    if (saveMatch[2] && method === 'GET') {
      let info;
      try {
        info = await fsp.stat(path.join(SAVES_DIR, item.file));
      } catch {
        throw new HttpError(404, '存档文件已丢失');
      }
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': info.size,
        'Content-Disposition': `attachment; filename="${item.id}.zip"; filename*=UTF-8''${encodeURIComponent(item.name)}.zip`,
        'Cache-Control': 'private, max-age=0',
      });
      createReadStream(path.join(SAVES_DIR, item.file)).pipe(res);
      return true;
    }
    if (method === 'DELETE') {
      if (!isStaffRole(currentUser.role)) throw new HttpError(403, '只有主管理或管理可以删除存档');
      await fsp.rm(path.join(SAVES_DIR, item.file), { force: true });
      savesData.saves = savesData.saves.filter((row) => row.id !== item.id);
      await persistSaves();
      await audit(currentUser, '删除存档', item.name);
      return sendJson(res, 200, { ok: true });
    }
  }

  if (pathname === '/api/db-maintenance') {
    if (currentUser?.role !== 'owner') {
      throw new HttpError(403, '只有主管理可以维护数据库');
    }
    const fileSize = async (file) => {
      try {
        return (await fsp.stat(file)).size;
      } catch {
        return 0;
      }
    };
    const stats = async () => {
      const backups = await listDbBackups();
      return {
        enabled: Boolean(db),
        dbSize: await fileSize(DB_FILE),
        walSize: await fileSize(`${DB_FILE}-wal`),
        activities: store.activities.length,
        deleted: store.activities.filter((item) => item.deletedAt).length,
        users: dynamicUsers.length,
        backups: backups.length,
        backupSize: backups.reduce((sum, item) => sum + (Number(item.size) || 0), 0),
        lastBackup: backups[0]?.name || '',
      };
    };

    if (method === 'GET') {
      return sendJson(res, 200, await stats());
    }
    if (method === 'POST') {
      if (!db) throw new HttpError(400, '当前没有启用 SQLite 数据库');
      const body = await readJson(req);
      const action = String(body.action || '');
      let message = '';
      if (action === 'vacuum') {
        await withLock(async () => {
          db.exec('VACUUM');
          db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        });
        message = '数据库已压缩整理完成';
      } else if (action === 'optimize') {
        db.exec('PRAGMA optimize');
        message = '数据库优化完成';
      } else if (action === 'check') {
        const rows = db.prepare('PRAGMA integrity_check').all();
        const text = rows.map((row) => Object.values(row).join(' ')).join('; ');
        message = `完整性检查：${text || 'ok'}`;
      } else if (action === 'backup') {
        const backup = await withLock(() => createDbSnapshot('manual'));
        message = `已生成备份：${backup.name}`;
      } else {
        throw new HttpError(400, '不支持的操作');
      }
      await audit(currentUser, '数据库维护', action);
      return sendJson(res, 200, { ok: true, message, stats: await stats() });
    }
  }

  if (pathname.startsWith('/api/backups')) {
    if (currentUser?.role !== 'owner') {
      throw new HttpError(403, '只有主管理可以备份或恢复数据');
    }

    if (pathname === '/api/backups' && method === 'GET') {
      return sendJson(res, 200, {
        enabled: Boolean(db),
        backups: await listDbBackups(),
      });
    }

    if (pathname === '/api/backups' && method === 'POST') {
      const backup = await withLock(() => createDbSnapshot('manual'));
      await audit(currentUser, '数据备份', backup.name);
      return sendJson(res, 200, {
        ok: true,
        backup,
        backups: await listDbBackups(),
      });
    }

    if (pathname === '/api/backups/restore' && method === 'POST') {
      const body = await readJson(req);
      const result = await withLock(() => restoreDbBackup(body.name));
      await audit(currentUser, '恢复数据', `从 ${result.restored} 恢复，恢复前备份 ${result.safety}`);
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (pathname === '/api/backups/download' && method === 'GET') {
      const name = path.basename(url.searchParams.get('name') || '');
      if (!/^[\w.-]+\.db$/.test(name)) throw new HttpError(400, '备份文件名不正确');
      const file = path.join(DB_BACKUP_DIR, name);
      if (!(await verifyDbFile(file))) throw new HttpError(404, '备份文件不存在');
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      return await serveFile(res, file, 'no-store');
    }

    if (pathname === '/api/backups/upload' && method === 'POST') {
      const buffer = await readRawBody(req);
      if (!buffer.length) throw new HttpError(400, '没有收到文件内容');
      await fsp.mkdir(DB_BACKUP_DIR, { recursive: true });
      const name = `upload-${backupStamp()}.db`;
      const file = path.join(DB_BACKUP_DIR, name);
      await fsp.writeFile(file, buffer);
      if (!(await verifyDbFile(file))) {
        await fsp.rm(file, { force: true });
        throw new HttpError(400, '这个文件不是有效的本站数据库备份');
      }
      await audit(currentUser, '上传备份', name);
      return sendJson(res, 200, { ok: true, name, backups: await listDbBackups() });
    }
  }

  // TruckersMP 活动封面（转存，避免对方防盗链导致图片不显示）
  if (pathname === '/api/tmp-image' && method === 'GET') {
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const src = String(requestUrl.searchParams.get('url') || '');
    if (!/^https:\/\/static\.truckersmp\.com\//.test(src)) {
      throw new HttpError(400, '图片地址不正确');
    }
    const cached = tmpImageCache.get(src);
    if (cached) {
      res.writeHead(200, { 'Content-Type': cached.type, 'Cache-Control': 'private, max-age=86400' });
      return res.end(cached.buffer);
    }
    try {
      const image = await fetch(src, {
        headers: { 'User-Agent': 'GreenLeafActivity/1.0', Referer: 'https://truckersmp.com/' },
        signal: AbortSignal.timeout(2000),
      });
      if (!image.ok) throw new Error(`HTTP ${image.status}`);
      const buffer = Buffer.from(await image.arrayBuffer());
      const type = image.headers.get('content-type') || 'image/jpeg';
      if (tmpImageCache.size > 80) tmpImageCache.clear();
      tmpImageCache.set(src, { buffer, type });
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400' });
      return res.end(buffer);
    } catch {
      // 服务器拉不到时，让浏览器直接去取
      res.writeHead(302, { Location: src, 'Cache-Control': 'no-store' });
      return res.end();
    }
  }

  // 活动名称联想：在 TMP 官网活动里搜索名称 / 车队
  if (pathname === '/api/tmp-search' && method === 'GET') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有查询权限');
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const query = String(requestUrl.searchParams.get('q') || '').trim();
    if (query.length < 2) return sendJson(res, 200, { items: [] });

    const cacheKey = query.toLowerCase();
    const cached = tmpSearchQueryCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) {
      return sendJson(res, 200, cached.data);
    }

    // 站点搜索失败时，退回官方 API 的近期活动列表
    const searchFromApi = async () => {
      const now = Date.now();
      if (!tmpSearchCache.items || now - tmpSearchCache.at >= 10 * 60 * 1000) {
        const resp = await fetch('https://api.truckersmp.com/v2/events?type=future', {
          headers: { Accept: 'application/json', 'User-Agent': 'GreenLeafActivity/1.0' },
          signal: AbortSignal.timeout(5000),
        });
        if (!resp.ok) throw new Error(`TMP 返回 ${resp.status}`);
        const payload = await resp.json();
        const response = payload.response || {};
        const lists = [response.featured, response.today, response.upcoming, response.other].filter(Array.isArray);
        const seen = new Set();
        const items = [];
        for (const list of lists) {
          for (const item of list) {
            if (!item || seen.has(item.id) || !item.name) continue;
            seen.add(item.id);
            items.push({
              id: item.id,
              name: String(item.name),
              vtc: item.vtc?.name ? String(item.vtc.name) : '',
              game: item.game || '',
              startAt: item.start_at || item.meetup_at || '',
              url: `https://truckersmp.com${item.url || ''}`,
            });
          }
        }
        tmpSearchCache = { at: now, items };
      }
      const needle = query.toLowerCase();
      return tmpSearchCache.items
        .filter((item) => item.name.toLowerCase().includes(needle)
          || item.vtc.toLowerCase().includes(needle))
        .sort((a, b) => {
          const ta = Date.parse(`${String(a.startAt).replace(' ', 'T')}Z`);
          const tb = Date.parse(`${String(b.startAt).replace(' ', 'T')}Z`);
          return (Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb);
        })
        .slice(0, 8);
    };

    // 按车队名搜索：TMP 的 VTC 搜索支持中文，能拿到该车队所有未来活动
    const searchVtcEvents = async () => {
      const res = await fetch(`https://api.truckersmp.com/v2/vtc/search?name=${encodeURIComponent(query)}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'GreenLeafActivity/1.0' },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return [];
      const data = await res.json();
      const vtcs = Array.isArray(data.response) ? data.response.slice(0, 3) : [];
      const lists = await Promise.all(vtcs.map(async (vtc) => {
        try {
          const eventsRes = await fetch(`https://api.truckersmp.com/v2/vtc/${vtc.id}/events`, {
            headers: { Accept: 'application/json', 'User-Agent': 'GreenLeafActivity/1.0' },
            signal: AbortSignal.timeout(5000),
          });
          if (!eventsRes.ok) return [];
          const eventsData = await eventsRes.json();
          return Array.isArray(eventsData.response) ? eventsData.response : [];
        } catch {
          return [];
        }
      }));
      return lists.flat().map((item) => ({
        id: item.id,
        name: String(item.name || ''),
        vtc: item.vtc?.name ? String(item.vtc.name) : '',
        game: item.game || '',
        startAt: item.start_at || item.meetup_at || '',
        url: `https://truckersmp.com${item.url || ''}`,
      }));
    };

    // 官网搜索页和车队搜索同时发起，谁先有用谁先返回
    const searchUrl = `https://truckersmp.com/events/search?event_name=${encodeURIComponent(query)}&time=future`;
    const websiteHtmlPromise = fetch(searchUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) GreenLeafActivity/1.0' },
      signal: AbortSignal.timeout(5000),
    }).then((res) => (res.ok ? res.text() : '')).catch(() => '');

    let vtcItems = [];
    try {
      vtcItems = await searchVtcEvents();
    } catch {
      vtcItems = [];
    }

    // 车队名命中时直接返回，省掉官网页面和逐条详情查询
    if (vtcItems.length) {
      const nowVtc = Date.now();
      const items = vtcItems
        .filter((item) => {
          const ts = Date.parse(`${String(item.startAt).replace(' ', 'T')}Z`);
          return Number.isFinite(ts) && ts >= nowVtc - 60 * 60 * 1000;
        })
        .sort((a, b) => Date.parse(`${String(a.startAt).replace(' ', 'T')}Z`) - Date.parse(`${String(b.startAt).replace(' ', 'T')}Z`))
        .slice(0, 8);
      if (items.length) {
        const data = { items };
        tmpSearchQueryCache.set(cacheKey, { at: nowVtc, data });
        if (tmpSearchQueryCache.size > 60) {
          tmpSearchQueryCache.delete(tmpSearchQueryCache.keys().next().value);
        }
        return sendJson(res, 200, data);
      }
    }

    try {
      // 用官网搜索页（event_name + time=future），可搜到几周后的活动
      const html = await websiteHtmlPromise;
      if (!html) throw new Error('TMP 页面暂时不可用');
      const cards = parseTmpSearchCards(html);
      if (!cards.length) throw new Error('没有匹配活动');

      const now = Date.now();
      const merged = new Map();
      for (const item of [...vtcItems, ...cards]) {
        if (item && item.name && !merged.has(item.id)) merged.set(item.id, item);
      }
      const items = [...merged.values()]
        .filter((item) => {
          const ts = Date.parse(`${String(item.startAt).replace(' ', 'T')}Z`);
          return Number.isFinite(ts) && ts >= now - 60 * 60 * 1000;
        })
        .sort((a, b) => {
          const ta = Date.parse(`${String(a.startAt).replace(' ', 'T')}Z`);
          const tb = Date.parse(`${String(b.startAt).replace(' ', 'T')}Z`);
          return ta - tb;
        })
        .slice(0, 8);

      const data = { items };
      tmpSearchQueryCache.set(cacheKey, { at: now, data });
      if (tmpSearchQueryCache.size > 60) {
        tmpSearchQueryCache.delete(tmpSearchQueryCache.keys().next().value);
      }
      return sendJson(res, 200, data);
    } catch {
      if (vtcItems.length) {
        const now = Date.now();
        const items = vtcItems
          .filter((item) => {
            const ts = Date.parse(`${String(item.startAt).replace(' ', 'T')}Z`);
            return Number.isFinite(ts) && ts >= now - 60 * 60 * 1000;
          })
          .sort((a, b) => Date.parse(`${String(a.startAt).replace(' ', 'T')}Z`) - Date.parse(`${String(b.startAt).replace(' ', 'T')}Z`))
          .slice(0, 8);
        tmpSearchQueryCache.set(cacheKey, { at: now, data: { items } });
        return sendJson(res, 200, { items });
      }
      try {
        return sendJson(res, 200, { items: await searchFromApi() });
      } catch (err) {
        return sendJson(res, 200, { items: [], error: `TMP 查询失败：${err.message}` });
      }
    }
  }

  // TMP 活动详情：选中联想项后自动填表
  const tmpEventMatch = /^\/api\/tmp-event\/(\d+)$/.exec(pathname);
  if (tmpEventMatch && method === 'GET') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有查询权限');
    const id = Number(tmpEventMatch[1]);
    try {
      const response = await fetch(`https://api.truckersmp.com/v2/events/${id}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'GreenLeafActivity/1.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`TMP 返回 ${response.status}`);
      const payload = await response.json();
      const item = payload.response;
      if (!item || !item.name) throw new Error('活动不存在');
      return sendJson(res, 200, {
        event: {
          id,
          name: String(item.name),
          vtc: item.vtc?.name ? String(item.vtc.name) : '',
          game: item.game || '',
          server: item.server?.name || '',
          startAt: item.start_at || item.meetup_at || '',
          startPoint: item.departure?.city || item.departure?.location || '',
          endPoint: item.arrive?.city || item.arrive?.location || '',
          url: `https://truckersmp.com${item.url || ''}`,
        },
      });
    } catch (err) {
      throw new HttpError(502, `TMP 活动详情获取失败：${err.message}`);
    }
  }

  // TruckersMP 官方近期活动（服务端缓存 10 分钟，避免频繁请求）
  if (pathname === '/api/tmp-map/servers' && method === 'GET') {
    const now = Date.now();
    if (tmpMapServersCache.data && now - tmpMapServersCache.at < 30000) {
      return sendJson(res, 200, tmpMapServersCache.data);
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const response = await fetch('https://truckersmp.krashnz.com/servers', {
        headers: { 'User-Agent': 'GreenLeafActivity/1.0', Accept: 'application/json' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const servers = (Array.isArray(data.servers) ? data.servers : []).map((item) => ({
        id: Number(item.id) || 0,
        map: Number(item.map) || 0,
        name: String(item.name || ''),
        game: String(item.game || ''),
        status: Boolean(item.status),
        players: Number(item.players) || 0,
      }));
      const events = (Array.isArray(data.events) ? data.events : []).map((item) => ({
        id: Number(item.id) || 0,
        map: Number(item.map) || 0,
        name: String(item.name || ''),
        game: String(item.game || ''),
        status: Boolean(item.status),
        players: Number(item.players) || 0,
      }));
      const result = { servers, events, total: servers.reduce((sum, item) => sum + item.players, 0) };
      tmpMapServersCache = { at: now, data: result };
      return sendJson(res, 200, result);
    } catch (err) {
      throw new HttpError(502, `TMP 服务器列表读取失败：${err.message}`);
    }
  }

  if (pathname === '/api/tmp-map/players' && method === 'GET') {
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const server = Number(requestUrl.searchParams.get('server') || 0);
    if (!server) throw new HttpError(400, '缺少服务器编号');
    const now = Date.now();
    const cached = tmpMapPlayersCache.get(server);
    if (cached && now - cached.at < 4000) return sendJson(res, 200, cached.data);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      const query = new URLSearchParams({
        x1: String(TMP_MAP_BOUNDS.x1),
        y1: String(TMP_MAP_BOUNDS.y1),
        x2: String(TMP_MAP_BOUNDS.x2),
        y2: String(TMP_MAP_BOUNDS.y2),
        server: String(server),
      });
      const response = await fetch(`https://tracker.ets2map.com/v3/area?${query}`, {
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://map.truckersmp.com/' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const rows = data && Array.isArray(data.Data) ? data.Data : (data && data.Data && typeof data.Data === 'object' ? Object.values(data.Data) : []);
      const players = rows
        .map((row) => ({
          id: String(row.PlayerId || ''),
          mpId: String(row.MpId || ''),
          name: String(row.Name || ''),
          x: Number(row.X) || 0,
          y: Number(row.Y) || 0,
          heading: Number(row.Heading) || 0,
          serverId: Number(row.ServerId) || server,
        }))
        .filter((row) => row.x || row.y);
      const result = { server, players, updatedAt: Date.now() };
      tmpMapPlayersCache.set(server, { at: now, data: result });
      return sendJson(res, 200, result);
    } catch (err) {
      throw new HttpError(502, `TMP 玩家位置读取失败：${err.message}`);
    }
  }

  if (pathname === '/api/tmp-map/company' && method === 'GET') {
    const now = Date.now();
    if (tmpCompanyCache.data && now - tmpCompanyCache.at < 10 * 60 * 1000) {
      return sendJson(res, 200, tmpCompanyCache.data);
    }
    try {
      const vtcName = String(config.tmpVtcName || config.companyVtcName || '绿叶物流').trim();
      const configuredId = Number(config.tmpVtcId || 0);
      let vtc = configuredId ? { id: configuredId, name: vtcName } : null;
      if (!vtc) {
        const search = await fetch(`https://api.truckersmp.com/v2/vtc/search?name=${encodeURIComponent(vtcName)}`, {
          headers: { 'User-Agent': 'GreenLeafActivity/1.0' },
        });
        const result = await search.json();
        const list = Array.isArray(result.response) ? result.response : [];
        vtc = list.find((item) => String(item.name || '').includes(vtcName)) || list[0] || null;
      }
      if (!vtc) {
        const empty = { vtc: null, memberIds: [], names: [] };
        tmpCompanyCache = { at: now, data: empty };
        return sendJson(res, 200, empty);
      }
      const membersResponse = await fetch(`https://api.truckersmp.com/v2/vtc/${vtc.id}/members`, {
        headers: { 'User-Agent': 'GreenLeafActivity/1.0' },
      });
      const membersData = await membersResponse.json();
      const members = membersData && membersData.response && Array.isArray(membersData.response.members)
        ? membersData.response.members : [];
      const data = {
        vtc: { id: Number(vtc.id) || 0, name: String(vtc.name || '') },
        memberIds: members.map((member) => String(member.user_id || member.id || '')).filter(Boolean),
        names: members.map((member) => String(member.username || '')).filter(Boolean),
      };
      tmpCompanyCache = { at: now, data };
      return sendJson(res, 200, data);
    } catch (err) {
      throw new HttpError(502, `绿叶物流 VTC 成员读取失败：${err.message}`);
    }
  }

  if (pathname === '/api/tmp-map/hmp' && method === 'GET') {
    const now = Date.now();
    if (tmpMapHmpCache.data && now - tmpMapHmpCache.at < 5000) {
      return sendJson(res, 200, tmpMapHmpCache.data);
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const response = await fetch('https://map.haulmp.com/api/live', {
        headers: { 'User-Agent': 'GreenLeafActivity/1.0', Accept: 'application/json' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const players = (Array.isArray(data.players) ? data.players : [])
        .map((row) => ({
          id: String(row.id || ''),
          name: String(row.name || ''),
          x: Number(row.x) || 0,
          y: Number(row.z) || 0,
          heading: Number(row.h) || 0,
          server: Number(row.l) || 0,
          ghost: Boolean(row.ghost),
        }))
        .filter((row) => row.x || row.y);
      const result = { online: Boolean(data.online), players, updatedAt: Number(data.updatedAt) || now };
      tmpMapHmpCache = { at: now, data: result };
      return sendJson(res, 200, result);
    } catch (err) {
      throw new HttpError(502, `HMP 玩家位置读取失败：${err.message}`);
    }
  }

  if (pathname === '/api/tmp-events' && method === 'GET') {
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const force = requestUrl.searchParams.get('refresh') === '1';
    const now = Date.now();
    if (!force && tmpEventsCache.data && now - tmpEventsCache.at < 10 * 60 * 1000) {
      return sendJson(res, 200, tmpEventsCache.data);
    }
    try {
      const resp = await fetch('https://api.truckersmp.com/v2/events?type=future', {
        headers: { Accept: 'application/json', 'User-Agent': 'GreenLeafActivity/1.0' },
        signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) throw new Error(`TMP 返回 ${resp.status}`);
      const payload = await resp.json();
      const response = payload.response || {};
      const lists = [response.featured, response.today, response.upcoming, response.other].filter(Array.isArray);
      const seen = new Set();
      const events = [];
      for (const list of lists) {
        for (const item of list) {
          if (!item || seen.has(item.id)) continue;
          seen.add(item.id);
          const startRaw = item.start_at || item.meetup_at;
          if (!startRaw) continue;
          const startTs = Date.parse(`${startRaw.replace(' ', 'T')}Z`);
          if (!Number.isFinite(startTs) || startTs < now - 2 * 60 * 60 * 1000) continue;
          events.push({
            id: item.id,
            name: item.name,
            game: item.game,
            type: item.event_type?.name || '',
            server: item.server?.name || '',
            fromCity: item.departure?.city || '',
            fromLocation: item.departure?.location || '',
            toCity: item.arrive?.city || '',
            toLocation: item.arrive?.location || '',
            meetupAt: item.meetup_at || '',
            startAt: item.start_at || '',
            banner: item.banner || '',
            url: `https://truckersmp.com${item.url || ''}`,
            confirmed: item.attendances?.confirmed || 0,
            vtc: item.vtc?.name || '',
          });
        }
      }
      events.sort((a, b) => Date.parse(`${a.startAt.replace(' ', 'T')}Z`) - Date.parse(`${b.startAt.replace(' ', 'T')}Z`));
      const data = { events: events.slice(0, 12), updatedAt: new Date().toISOString() };
      tmpEventsCache = { at: now, data };
      return sendJson(res, 200, data);
    } catch (err) {
      return sendJson(res, 200, { events: [], error: `TMP 活动暂时获取失败：${err.message}` });
    }
  }

  if (pathname === '/api/admin/users' && method === 'GET') {
    const now = Date.now();
    const onlineNames = new Set([...sessions.values()]
      .filter((session) => session.expires > now)
      .map((session) => session.username));
    const users = dynamicUsers.map((user) => publicUser(user, onlineNames.has(user.username)));
    const pending = users.filter((u) => u.status === 'pending').length;
    const resets = users.filter((u) => u.resetStatus === 'pending').length;
    return sendJson(res, 200, { users, pending, resets });
  }

  const adminMatch = /^\/api\/admin\/users\/([\w-]+)(?:\/(approve|reject|reset-password|reset-reject))?$/.exec(pathname);
  if (adminMatch) {
    const id = adminMatch[1];
    const action = adminMatch[2];
    const target = dynamicUsers.find((u) => u.id === id);
    if (!target) throw new HttpError(404, '账号不存在');

    if (action === 'reset-password' && method === 'POST') {
      target.passwordHash = await hashPassword('123456');
      target.resetStatus = 'approved';
      target.resetHandledAt = new Date().toISOString();
      target.resetHandledBy = currentUser.username;
      await saveDynamicUsers();
      for (const [token, session] of sessions) {
        if (session.username === target.username) sessions.delete(token);
      }
      console.log(`[密码重置] ${target.username} -> 123456`);
      return sendJson(res, 200, { ok: true, user: publicUser(target) });
    }

    if (action === 'reset-reject' && method === 'POST') {
      target.resetStatus = 'rejected';
      target.resetHandledAt = new Date().toISOString();
      target.resetHandledBy = currentUser.username;
      await saveDynamicUsers();
      console.log(`[重置拒绝] ${target.username}`);
      return sendJson(res, 200, { ok: true, user: publicUser(target) });
    }

    if (action === 'approve' && method === 'POST') {
      const body = await readJson(req);
      target.status = 'approved';
      target.role = body.role === 'manager' ? 'manager' : 'viewer';
      target.reviewedAt = new Date().toISOString();
      target.reviewedBy = currentUser.username;
      await saveDynamicUsers();
      console.log(`[审核通过] ${target.username}（${target.role === 'manager' ? '管理' : '只读'}）`);
      return sendJson(res, 200, { ok: true, user: publicUser(target) });
    }

    if (action === 'reject' && method === 'POST') {
      target.status = 'rejected';
      target.reviewedAt = new Date().toISOString();
      target.reviewedBy = currentUser.username;
      await saveDynamicUsers();
      console.log(`[审核拒绝] ${target.username}`);
      return sendJson(res, 200, { ok: true, user: publicUser(target) });
    }

    if ((method === 'PUT' || method === 'PATCH') && !action) {
      const body = await readJson(req);
      if (body.role === 'manager' || body.role === 'viewer') target.role = body.role;
      if (['approved', 'disabled', 'rejected'].includes(body.status)) target.status = body.status;
      await saveDynamicUsers();

      // 停用/删除后，已登录的会话立即失效（getSessionUser 会重新校验）
      if (target.status !== 'approved') {
        for (const [token, session] of sessions) {
          if (session.username === target.username) sessions.delete(token);
        }
      }
      console.log(`[账号更新] ${target.username} -> ${target.status}/${target.role}`);
      return sendJson(res, 200, { ok: true, user: publicUser(target) });
    }

    if (method === 'DELETE' && !action) {
      dynamicUsers = dynamicUsers.filter((u) => u.id !== id);
      await saveDynamicUsers();
      for (const [token, session] of sessions) {
        if (session.username === target.username) sessions.delete(token);
      }
      console.log(`[账号删除] ${target.username}`);
      return sendJson(res, 200, { ok: true });
    }

    throw new HttpError(405, '不支持的请求方法');
  }

  if (pathname === '/api/me' && method === 'GET') {
    const user = getSessionUser(req);
    return sendJson(res, 200, { username: user.username, role: user.role, platform: user.platform || 'lvye', displayName: user.displayName || '', authEnabled: AUTH_ENABLED });
  }

  if (pathname === '/api/admin/notice-template' && method === 'GET') {
    const template = await readNoticeTemplate();
    const announcementTemplate = await readAnnouncementTemplate();
    return sendJson(res, 200, {
      template,
      announcementTemplate,
      defaultTemplate: NOTICE_TEMPLATE_DEFAULT,
      defaultAnnouncementTemplate: ANNOUNCEMENT_TEMPLATE_DEFAULT,
      placeholders: [
        '{{dateCN}}', '{{date}}', '{{weekday}}', '{{count}}', '{{name}}', '{{server}}',
        '{{time}}', '{{yy}}', '{{km}}', '{{start}}', '{{end}}', '{{slot}}',
        '{{registrar}}', '{{notes}}', '{{link}}', '{{site}}',
      ],
    });
  }

  if (pathname === '/api/admin/notice-template' && method === 'PUT') {
    const body = await readJson(req);
    const template = body.template === undefined ? null : String(body.template || '').slice(0, 8000).trim();
    const announcementTemplate = body.announcementTemplate === undefined
      ? null
      : String(body.announcementTemplate || '').slice(0, 8000).trim();
    if (template === null && announcementTemplate === null) {
      throw new HttpError(400, '没有要保存的模板');
    }
    for (const [label, value] of [['通知模板', template], ['公告模板', announcementTemplate]]) {
      if (value === null) continue;
      if (!value) throw new HttpError(400, `${label}不能为空`);
      if (!/\{\{\s*[A-Za-z]+\s*\}\}/.test(value)) {
        throw new HttpError(400, `${label}里至少要有一个占位符，例如 {{name}}`);
      }
    }
    await fsp.mkdir(DATA_DIR, { recursive: true });
    if (template !== null) {
      await fsp.writeFile(NOTICE_TEMPLATE_FILE, `${template}\n`, 'utf8');
      console.log('[通知模板] 已更新');
    }
    if (announcementTemplate !== null) {
      await fsp.writeFile(ANNOUNCEMENT_TEMPLATE_FILE, `${announcementTemplate}\n`, 'utf8');
      console.log('[公告模板] 已更新');
    }
    return sendJson(res, 200, { ok: true, template, announcementTemplate });
  }

  if (pathname === '/api/password' && method === 'POST') {
    const body = await readJson(req);
    const oldPassword = String(body.oldPassword || '');
    const newPassword = String(body.newPassword || '');

    if (newPassword.length < 6 || newPassword.length > 64) {
      throw new HttpError(400, '新密码长度需为 6–64 位');
    }

    const chuxinAccount = currentUser.platform === 'chuxin';
    const account = chuxinAccount
      ? findChuxinAccount(currentUser.username)
      : findAccount(currentUser.username);
    if (!account) throw new HttpError(404, '账号不存在');

    const matched = await verifyPassword(oldPassword, account.passwordHash);
    if (!matched) throw new HttpError(400, '原密码不正确');

    const hash = await hashPassword(newPassword);

    if (chuxinAccount) {
      if (account.source === 'chuxin-owner') {
        await saveChuxinOwnerHash(hash);
      } else {
        const record = chuxinUsers.find((u) => u.username === account.username);
        if (record) {
          record.passwordHash = hash;
          await saveChuxinUsers();
        }
      }
    } else if (account.source === 'dynamic') {
      const record = dynamicUsers.find((u) => u.username === account.username);
      if (record) {
        record.passwordHash = hash;
        record.resetStatus = 'approved'; // 自己改成功后，作废未处理的重置申请
        await saveDynamicUsers();
      }
    } else if (Array.isArray(config.users)) {
      const record = config.users.find((u) => u.username === account.username);
      if (record) {
        record.passwordHash = hash;
        delete record.password;
      }
      // 同步内存里的账号，修改后无需重启即可用新密码登录
      const cached = USERS.find((u) => u.username === account.username);
      if (cached) cached.passwordHash = hash;
      await fsp.writeFile(CONFIG_FILE, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    }

    console.log(`[修改密码] ${account.username}`);
    return sendJson(res, 200, { ok: true, message: '密码已修改' });
  }

  if (pathname === '/api/logout' && method === 'POST') {
    const user = getSessionUser(req);
    if (user?.token) sessions.delete(user.token);
    clearSessionCookie(res);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/health' && method === 'GET') {
    return sendJson(res, 200, { ok: true, count: store.activities.length });
  }

  if (pathname === '/api/activities' && method === 'GET') {
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const trash = requestUrl.searchParams.get('trash') === '1' && isStaffRole(currentUser.role);
    const list = store.activities.filter((item) => {
      if (trash) return Boolean(item.deletedAt);
      if (item.deletedAt) return false;
      if (item.status === 'draft' && !isStaffRole(currentUser.role)) return false;
      return true;
    });
    return sendJson(res, 200, {
      activities: list,
      trashCount: isStaffRole(currentUser.role)
        ? store.activities.filter((item) => item.deletedAt).length
        : 0,
    });
  }

  if (pathname === '/api/activities/batch' && method === 'POST') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有批量操作权限');
    const body = await readJson(req);
    const ids = Array.isArray(body.ids) ? body.ids.map(String).slice(0, 100) : [];
    const action = String(body.action || '');
    if (!ids.length) throw new HttpError(400, '请先选择活动');

    const result = await withLock(async () => {
      await ensureFreshStore();
      const targets = store.activities.filter((item) => ids.includes(item.id));
      let count = 0;

      if (action === 'done' || action === 'undone') {
        for (const item of targets) {
          item.eventDone = action === 'done';
          item.eventDoneManual = true;
          item.updatedAt = new Date().toISOString();
          count += 1;
        }
      } else if (action === 'delete') {
        const now = new Date().toISOString();
        for (const item of targets) {
          if (item.deletedAt) continue;
          item.deletedAt = now;
          item.updatedAt = now;
          count += 1;
        }
      } else if (action === 'restore') {
        for (const item of targets) {
          if (!item.deletedAt) continue;
          item.deletedAt = '';
          item.updatedAt = new Date().toISOString();
          count += 1;
        }
      } else if (action === 'purge') {
        const keep = [];
        for (const item of store.activities) {
          if (ids.includes(item.id) && item.deletedAt) {
            await removeUploads(item.parkingMaps);
            await removeUploads(item.routeMaps);
            await removeUploads(item.parkingThumbs);
            await removeUploads(item.routeThumbs);
            count += 1;
          } else {
            keep.push(item);
          }
        }
        store.activities = keep;
      } else {
        throw new HttpError(400, '不支持的批量操作');
      }

      await saveStore();
      return { count };
    });

    const actionNames = {
      done: '批量标记完成', undone: '批量取消完成', delete: '批量移入回收站',
      restore: '批量恢复', purge: '批量彻底删除',
    };
    await audit(currentUser, actionNames[action] || action, `${result.count} 条活动`);
    return sendJson(res, 200, { ok: true, count: result.count });
  }

  const actionMatch = /^\/api\/activities\/([\w-]+)\/(restore|purge)$/.exec(pathname);
  if (actionMatch) {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有操作权限');
    const id = actionMatch[1];
    const action = actionMatch[2];
    if (action === 'restore' && method === 'POST') {
      const item = await withLock(async () => {
        await ensureFreshStore();
        const current = store.activities.find((entry) => entry.id === id);
        if (!current) throw new HttpError(404, '活动不存在');
        current.deletedAt = '';
        current.updatedAt = new Date().toISOString();
        await saveStore();
        return current;
      });
      await audit(currentUser, '恢复活动', `${item.date} ${item.name}`);
      return sendJson(res, 200, { ok: true, activity: item });
    }
    if (action === 'purge' && method === 'DELETE') {
      const item = await withLock(async () => {
        await ensureFreshStore();
        const current = store.activities.find((entry) => entry.id === id);
        if (!current) throw new HttpError(404, '活动不存在');
        store.activities = store.activities.filter((entry) => entry.id !== id);
        await saveStore();
        await removeUploads(current.parkingMaps);
        await removeUploads(current.routeMaps);
        await removeUploads(current.parkingThumbs);
        await removeUploads(current.routeThumbs);
        return current;
      });
      await audit(currentUser, '彻底删除活动', `${item.date} ${item.name}`);
      return sendJson(res, 200, { ok: true });
    }
    throw new HttpError(405, '不支持的请求方法');
  }

  if (pathname === '/api/today' && method === 'GET') {
    const items = todayActivities();
    return sendJson(res, 200, {
      date: todayDateString(),
      count: items.length,
      activities: items,
      text: await buildTodayText(items),
      qqConfigured: QQ_ENABLED,
      qqGroups: QQ_GROUP_IDS.length,
      groups: QQ_GROUP_IDS,
    });
  }

  if (pathname === '/api/backgrounds' && (method === 'POST' || method === 'DELETE')) {
    if (currentUser.role !== 'owner') throw new HttpError(403, '只有主管理可以管理背景图');

    if (method === 'DELETE') {
      const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const file = backgroundFile(requestUrl.searchParams.get('name'));
      if (!file) throw new HttpError(400, '背景图名称不正确');
      await fsp.rm(file, { force: true });
      await audit(currentUser, '删除背景图', path.basename(file));
      return sendJson(res, 200, { ok: true, urls: await allBackgroundUrls(), uploads: await listUploadedBackgrounds() });
    }

    const buffer = await readRawBody(req, BACKGROUND_MAX_BYTES, '背景图不能超过 12MB');
    if (!buffer.length) throw new HttpError(400, '没有收到图片');
    if (buffer.length > BACKGROUND_MAX_BYTES) throw new HttpError(413, '背景图不能超过 12MB');

    let ext = '';
    if (buffer[0] === 0xff && buffer[1] === 0xd8) ext = 'jpg';
    else if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) ext = 'png';
    else if (buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') ext = 'webp';
    if (!ext) throw new HttpError(400, '只支持 JPG / PNG / WebP 图片');

    await fsp.mkdir(BACKGROUND_DIR, { recursive: true });
    const name = `bg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
    await fsp.writeFile(path.join(BACKGROUND_DIR, name), buffer);
    await audit(currentUser, '上传背景图', name);
    return sendJson(res, 200, { ok: true, name, urls: await allBackgroundUrls(), uploads: await listUploadedBackgrounds() });
  }

  if (pathname === '/api/notice-images' && method === 'GET') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有查看权限');
    return sendJson(res, 200, {
      images: await listNoticeImages(),
      defaultName: await readNoticeDefaultImage(),
    });
  }

  if (pathname === '/api/notice-images' && method === 'POST') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有上传权限');
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const requestedName = requestUrl.searchParams.get('name') || '';
    const buffer = await readRawBody(req, 8 * 1024 * 1024);
    if (!buffer.length) throw new HttpError(400, '没有收到图片');
    if (buffer.length > NOTICE_IMAGE_MAX_BYTES) throw new HttpError(413, '公告图片不能超过 5MB');

    let ext = '';
    if (buffer[0] === 0xff && buffer[1] === 0xd8) ext = 'jpg';
    else if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) ext = 'png';
    else if (buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') ext = 'webp';
    if (!ext) throw new HttpError(400, '只支持 JPG / PNG / WebP 图片');

    await fsp.mkdir(NOTICE_IMAGE_DIR, { recursive: true });
    const name = await uniqueNoticeImageName(sanitizeNoticeImageName(requestedName, ext));
    await fsp.writeFile(path.join(NOTICE_IMAGE_DIR, name), buffer);
    await audit(currentUser, '上传公告图片', name);
    return sendJson(res, 200, {
      ok: true,
      name,
      images: await listNoticeImages(),
      defaultName: await readNoticeDefaultImage(),
    });
  }

  if (pathname === '/api/notice-images/file' && method === 'GET') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有查看权限');
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const file = noticeImageFile(requestUrl.searchParams.get('name'));
    if (!file) throw new HttpError(404, '图片不存在');
    try {
      await fsp.access(file);
    } catch {
      throw new HttpError(404, '图片不存在');
    }
    return await serveFile(res, file, 'private, max-age=3600');
  }

  if (pathname === '/api/notice-images/default' && method === 'POST') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有设置权限');
    const body = await readJson(req);
    const name = String(body.name || '').trim();
    if (name) {
      const file = noticeImageFile(name);
      if (!file) throw new HttpError(400, '图片名称不正确');
      try {
        await fsp.access(file);
      } catch {
        throw new HttpError(404, '图片不存在');
      }
    }
    await writeNoticeDefaultImage(name);
    return sendJson(res, 200, { ok: true, defaultName: name });
  }

  if (pathname === '/api/notice-images' && method === 'DELETE') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有删除权限');
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const name = String(requestUrl.searchParams.get('name') || '');
    const file = noticeImageFile(name);
    if (!file) throw new HttpError(400, '图片名称不正确');
    await fsp.rm(file, { force: true });
    if ((await readNoticeDefaultImage()) === path.basename(name)) {
      await writeNoticeDefaultImage('');
    }
    await audit(currentUser, '删除公告图片', path.basename(name));
    return sendJson(res, 200, {
      ok: true,
      images: await listNoticeImages(),
      defaultName: await readNoticeDefaultImage(),
    });
  }

  if (pathname === '/api/group-notice' && method === 'GET') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有发送公告的权限');
    const items = todayActivities();
    const noticeState = await readGroupNoticeState();
    const todayNoticeIds = noticeState.notices[todayDateString()] || {};
    return sendJson(res, 200, {
      configured: QQ_API_READY && QQ_GROUP_IDS.length > 0,
      groups: QQ_GROUP_IDS,
      pinned: QQ_NOTICE_PINNED,
      defaultText: await buildAnnouncementText(items),
      sentCount: Object.keys(todayNoticeIds).length,
      sentGroups: Object.keys(todayNoticeIds),
    });
  }

  if (pathname === '/api/group-notice' && method === 'POST') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有发送公告的权限');
    const body = await readJson(req);
    const content = appendActivityLinks(String(body.content || '').trim(), todayActivities());
    if (!content) throw new HttpError(400, '请输入公告内容');
    if (content.length > 3000) throw new HttpError(400, '公告内容不能超过 3000 字');

    const requested = Array.isArray(body.groupIds) ? body.groupIds.map(String) : [];
    const groups = QQ_GROUP_IDS.filter((id) => !requested.length || requested.includes(String(id)));
    if (!groups.length) throw new HttpError(400, '没有可发送的群');

    const pinned = body.pinned !== false;
    const results = [];
    for (const group of groups) {
      try {
        const imageData = body.image ? await noticeImageBase64(String(body.image)) : '';
        const data = await sendGroupNotice(content, group, pinned, imageData);
        const noticeId = await resolveNoticeId(group, data, content);
        if (noticeId) await rememberGroupNotice(group, noticeId);
        results.push({ group, ok: true, noticeId });
      } catch (err) {
        results.push({ group, ok: false, error: err.message });
      }
    }
    const okCount = results.filter((item) => item.ok).length;
    await audit(currentUser, '发送群公告', `${okCount}/${results.length} 个群`);
    return sendJson(res, 200, { ok: okCount > 0, results });
  }

  if (pathname === '/api/group-notice' && method === 'DELETE') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有删除公告的权限');
    if (!QQ_API_READY) throw new HttpError(400, '尚未配置 QQ 机器人（config.json 的 qqBot）');
    const day = todayDateString();
    const result = await deleteGroupNoticesForDay(day);
    if (!result.total) {
      return sendJson(res, 200, { ok: true, deleted: 0, total: 0, results: [], message: '今天还没有记录到群公告' });
    }
    await audit(currentUser, '删除群公告', `${result.deleted}/${result.total} 个群`);
    const failed = result.results.filter((item) => !item.ok);
    const detail = failed.length
      ? `；失败：${failed.map((item) => `群 ${item.groupId}（${item.error}）`).join('；')}`
      : '';
    return sendJson(res, 200, {
      ok: result.deleted > 0,
      ...result,
      message: (result.deleted === result.total
        ? `已删除今天 ${result.deleted} 条群公告`
        : `已删除 ${result.deleted}/${result.total} 条，失败的请检查机器人权限`) + detail,
    });
  }

  if (pathname === '/api/qq-status' && method === 'GET') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有查看权限');
    return sendJson(res, 200, await getQQStatus());
  }

  if (pathname === '/api/notify-log' && method === 'GET') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有查看权限');
    const entries = await readLogFile(NOTIFY_LOG_FILE);
    return sendJson(res, 200, { entries: entries.slice(0, 20) });
  }

  if (pathname === '/api/activity-log' && method === 'GET') {
    if (currentUser.role !== 'owner') throw new HttpError(403, '只有主管理可以查看操作日志');
    const entries = await readLogFile(AUDIT_FILE);
    return sendJson(res, 200, { entries: entries.slice(0, 100) });
  }

  if (pathname === '/api/registrars' && method === 'GET') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有查看权限');
    const map = new Map();
    const addMember = (user, role) => {
      const name = String(user.displayName || '').trim() || String(user.username || '').trim();
      if (!name) return;
      const existing = map.get(name);
      if (!existing || role === 'owner') map.set(name, { name, role });
    };
    for (const user of dynamicUsers) {
      if (user.status !== 'approved') continue;
      if (user.role !== 'owner' && user.role !== 'manager') continue;
      addMember(user, user.role);
    }
    for (const user of USERS) {
      if (user.role !== 'owner' && user.role !== 'manager') continue;
      addMember(user, user.role);
    }
    const members = [...map.values()].sort((a, b) => {
      if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-Hans-CN');
    });
    return sendJson(res, 200, {
      members,
      names: members.map((member) => member.name),
    });
  }

  if (pathname === '/api/crew' && method === 'GET') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有查看权限');
    return sendJson(res, 200, { members: await readCrew() });
  }

  if (pathname === '/api/crew' && method === 'POST') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有添加权限');
    const body = await readJson(req);
    const name = String(body.name || '').trim();
    if (!/^[\u4e00-\u9fa5A-Za-z0-9·\-_ ]{2,20}$/.test(name)) {
      throw new HttpError(400, '人员名称需 2–20 个字，可用中文、字母、数字、空格和 · - _');
    }
    const members = await readCrew();
    if (members.some((member) => member.name === name)) {
      throw new HttpError(400, '这个人员已经在列表里了');
    }
    const member = { id: crypto.randomUUID(), name, createdAt: new Date().toISOString() };
    members.push(member);
    await saveCrew(members);
    await audit(currentUser, '添加人员', name);
    return sendJson(res, 200, { ok: true, member, members });
  }

  const crewMatch = /^\/api\/crew\/([\w-]+)$/.exec(pathname);
  if (crewMatch && method === 'DELETE') {
    if (!isStaffRole(currentUser.role)) throw new HttpError(403, '没有删除权限');
    const id = crewMatch[1];
    const members = await readCrew();
    const target = members.find((member) => member.id === id);
    if (!target) throw new HttpError(404, '人员不存在');
    const next = members.filter((member) => member.id !== id);
    await saveCrew(next);
    await audit(currentUser, '删除人员', target.name);
    return sendJson(res, 200, { ok: true, members: next });
  }

  if (pathname === '/api/admin/notify-test' && method === 'POST') {
    const body = await readJson(req).catch(() => ({}));
    const custom = String(body.text || '').trim().slice(0, 5000);
    const requested = Array.isArray(body.groupIds) ? body.groupIds.map(String) : [];
    const groups = QQ_GROUP_IDS.filter((id) => !requested.length || requested.includes(String(id)));
    if (!groups.length) throw new HttpError(400, '请至少选择一个群');
    const items = todayActivities();

    if (!custom && !items.length) throw new HttpError(400, '今天没有活动，未发送');
    // 文件锁：多实例部署时也只有一个进程能真正发送
    if (!(await acquireSendLock(5000))) {
      throw new HttpError(429, '刚刚已经发过了，请 5 秒后再试');
    }

    const text = custom ? appendActivityLinks(custom, items) : await buildTodayText(items);
    const results = await sendQQToAll(text, groups);
    // 记录发送时间：10 分钟内定时任务不会再发
    await markManualSend();
    await logNotify({
      trigger: 'manual',
      by: currentUser.username,
      text: text.slice(0, 500),
      groups: results.map((item) => item.groupId),
      sent: results.filter((item) => item.ok).length,
      failed: results.filter((item) => !item.ok).map((item) => item.groupId),
    });
    console.log('[QQ通知] 手动发送成功');
    return sendJson(res, 200, {
      ok: true,
      count: items.length,
      groups: results.length,
      sent: results.filter((item) => item.ok).length,
      failed: results.filter((item) => !item.ok),
    });
  }

  if (pathname === '/api/activities' && method === 'POST') {
    const body = await readJson(req);
    const activity = await withLock(async () => {
      await ensureFreshStore();
      const fields = normalize(body);
      const record = {
        id: crypto.randomUUID(),
        ...fields,
        parkingMaps: await resolveImages(body.parkingMaps, []),
        routeMaps: await resolveImages(body.routeMaps, []),
        parkingThumbs: await resolveImages(body.parkingThumbs, []),
        routeThumbs: await resolveImages(body.routeThumbs, []),
        deletedAt: '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      store.activities.unshift(record);
      await saveStore();
      return record;
    });
    await audit(currentUser, '新增活动', `${activity.date} ${activity.name}`);
    console.log(`[新增] ${activity.date} ${activity.name}`);
    return sendJson(res, 201, { activity });
  }

  const match = /^\/api\/activities\/([\w-]+)$/.exec(pathname);
  if (match) {
    const id = match[1];

    if (method === 'GET') {
      const existing = store.activities.find((item) => item.id === id);
      if (!existing) throw new HttpError(404, '活动不存在');
      return sendJson(res, 200, { activity: existing });
    }

    if (method === 'PUT' || method === 'PATCH') {
      const body = await readJson(req);
      const updated = await withLock(async () => {
        await ensureFreshStore();
        const current = store.activities.find((item) => item.id === id);
        if (!current) throw new HttpError(404, '活动不存在或已被删除');

        const fields = normalize({ ...current, ...body }, current, {
          manualEventDone: Object.prototype.hasOwnProperty.call(body, 'eventDone'),
          manualReset: body.eventDoneManual === false,
        });
        current.parkingMaps = await resolveImages(body.parkingMaps, current.parkingMaps);
        current.routeMaps = await resolveImages(body.routeMaps, current.routeMaps);
        current.parkingThumbs = await resolveImages(body.parkingThumbs, current.parkingThumbs);
        current.routeThumbs = await resolveImages(body.routeThumbs, current.routeThumbs);
        Object.assign(current, fields);
        current.updatedAt = new Date().toISOString();
        await saveStore();
        return current;
      });
      await audit(currentUser, '修改活动', `${updated.date} ${updated.name}`);
      console.log(`[更新] ${updated.date} ${updated.name}`);
      return sendJson(res, 200, { activity: updated });
    }

    if (method === 'DELETE') {
      const removed = await withLock(async () => {
        await ensureFreshStore();
        const current = store.activities.find((item) => item.id === id);
        if (!current) throw new HttpError(404, '活动不存在或已被删除');

        current.deletedAt = new Date().toISOString();
        current.updatedAt = current.deletedAt;
        await saveStore();
        return current;
      });
      await audit(currentUser, '移入回收站', `${removed.date} ${removed.name}`);
      console.log(`[移入回收站] ${removed.date} ${removed.name}`);
      return sendJson(res, 200, { ok: true });
    }

    throw new HttpError(405, '不支持的请求方法');
  }

  throw new HttpError(404, '接口不存在');
}

/* ------------------------------------------------------------------ */
/* 服务启动                                                            */
/* ------------------------------------------------------------------ */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return sendJson(res, 400, { error: '请求地址不正确' });
  }

  try {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');

    // QQ 机器人事件上报（NapCat / Lagrange HTTP POST）
    if (pathname === '/api/qq/event' && req.method === 'POST') {
      return await handleQQEvent(req, res);
    }

    // 登录接口（无需登录）
    if (pathname === '/api/login' && req.method === 'POST') {
      return await handleLogin(req, res);
    }

    // 注册申请（无需登录，仅创建待审核账号）
    if (pathname === '/api/register' && req.method === 'POST') {
      return await handleRegister(req, res);
    }

    // 忘记密码：提交重置申请（无需登录）
    if (pathname === '/api/forgot' && req.method === 'POST') {
      return await handleForgot(req, res);
    }

    // 图床删除链接（无需登录，用每张图片独立的随机 token 验证）
    const galleryDeleteApiMatch = /^\/api\/gallery\/delete\/([a-f0-9]{32})$/.exec(pathname);
    if (galleryDeleteApiMatch && req.method === 'POST') {
      const removed = await deleteGalleryItem((row) => row.deleteToken === galleryDeleteApiMatch[1]);
      if (!removed) return sendJson(res, 404, { error: '删除链接已失效或图片已删除' });
      await audit({ username: '图床删除链接', role: 'public' }, '删除图床图片', removed.fileName || removed.id);
      return sendJson(res, 200, { ok: true });
    }

    // 注册页实时校验 QQ 号是否存在
    if (pathname === '/api/check-qq' && req.method === 'GET') {
      const ip = clientIp(req);
      const record = qqCheckAttempts.get(ip) || { count: 0, first: Date.now() };
      if (Date.now() - record.first > 60 * 60 * 1000) {
        record.count = 0;
        record.first = Date.now();
      }
      if (record.count >= 60) {
        return sendJson(res, 429, { exists: false, verified: false, message: '查询过于频繁，请稍后再试' });
      }
      record.count += 1;
      qqCheckAttempts.set(ip, record);

      const qq = String(url.searchParams.get('qq') || '').trim();
      if (!/^[1-9]\d{4,11}$/.test(qq)) {
        return sendJson(res, 200, { exists: false, verified: false, message: 'QQ 号格式不正确' });
      }
      if (!QQ_API_READY) {
        return sendJson(res, 200, { exists: false, verified: false, message: '未配置 QQ 校验机器人，暂时无法验证' });
      }

      try {
        const result = await checkQQExists(qq);
        return sendJson(res, 200, {
          exists: result.exists,
          verified: result.verified,
          message: result.exists ? 'QQ 号有效' : '该 QQ 号不存在',
          qq: result.exists ? result.qq : '',
          nickname: result.exists ? result.nickname : '',
        });
      } catch {
        return sendJson(res, 200, { exists: false, verified: false, message: 'QQ 校验服务暂时不可用，请稍后再试' });
      }
    }

    // 登录页：查询账号是否已注册并通过审核
    if (pathname === '/api/account-info' && req.method === 'GET') {
      const ip = clientIp(req);
      const record = accountLookupAttempts.get(ip) || { count: 0, first: Date.now() };
      if (Date.now() - record.first > 60 * 60 * 1000) {
        record.count = 0;
        record.first = Date.now();
      }
      if (record.count >= 60) {
        return sendJson(res, 429, { registered: false, approved: false, message: '查询过于频繁，请稍后再试' });
      }
      record.count += 1;
      accountLookupAttempts.set(ip, record);

      const username = String(url.searchParams.get('username') || '').trim();
      if (!/^[1-9]\d{4,11}$/.test(username)) {
        return sendJson(res, 200, { registered: false, approved: false, message: '请输入正确的 QQ 号' });
      }

      const account = findAccount(username);
      if (!account) {
        return sendJson(res, 200, { registered: false, approved: false, message: '此账号未注册' });
      }
      if (account.status === 'pending') {
        return sendJson(res, 200, { registered: true, approved: false, status: 'pending', message: '此账号正在等待管理员审核' });
      }
      if (account.status !== 'approved') {
        return sendJson(res, 200, {
          registered: true,
          approved: false,
          status: account.status,
          message: account.status === 'disabled' ? '此账号已被停用' : '此账号未通过审核',
        });
      }

      let nickname = '';
      let qqVerified = false;
      if (QQ_API_READY) {
        try {
          const result = await checkQQExists(username);
          if (result.exists) {
            nickname = result.nickname;
            qqVerified = true;
          }
        } catch {
          /* 机器人不可用时只显示已注册，不影响登录 */
        }
      }

      return sendJson(res, 200, {
        registered: true,
        approved: true,
        status: 'approved',
        qq: username,
        nickname,
        displayName: account.displayName || '',
        qqVerified,
      });
    }

    // 登录页用来判断系统是否已经配置账号
    if (pathname === '/api/auth-info' && req.method === 'GET') {
      return sendJson(res, 200, {
        configured: USERS.length > 0,
        platforms: {
          lvye: { name: '绿叶物流活动管理平台', configured: USERS.length > 0 },
          chuxin: { name: '初恋车队接档器管理平台', configured: Boolean(CHUXIN_OWNER_USERNAME) },
        },
      });
    }

    // 网站底部信息（公开，不需要登录）
    if (pathname === '/api/site' && req.method === 'GET') {
      return sendJson(res, 200, await readSite());
    }

    // 图床公开直链：链接本身就是访问凭证，不要求登录
    const galleryAssetMatch = /^\/gallery\/(thumb\/)?([A-Za-z0-9._-]+)$/.exec(pathname);
    if (galleryAssetMatch && req.method === 'GET') {
      const thumb = Boolean(galleryAssetMatch[1]);
      const name = galleryAssetMatch[2];
      const item = galleryData.items.find((row) => (thumb ? row.thumbName : row.storedName) === name);
      if (!item) throw new HttpError(404, '图片不存在或已删除');
      const file = path.join(thumb ? GALLERY_THUMB_DIR : GALLERY_DIR, name);
      return await serveFile(res, file, 'public, max-age=31536000, immutable');
    }

    // 图床删除确认页：先确认再删除，避免链接预览抓取时误删
    const galleryDeletePageMatch = /^\/gallery\/delete\/([a-f0-9]{32})$/.exec(pathname);
    if (galleryDeletePageMatch && req.method === 'GET') {
      const item = galleryData.items.find((row) => row.deleteToken === galleryDeletePageMatch[1]);
      if (!item) return sendHtmlPage(res, 404, galleryDeleteExpiredHtml());
      return sendHtmlPage(res, 200, galleryDeletePageHtml(galleryDeletePageMatch[1], item));
    }

    const publicActivityMatch = /^\/api\/public\/activity\/([\w-]+)$/.exec(pathname);
    if (publicActivityMatch && req.method === 'GET') {
      const item = store.activities.find((row) => row.id === publicActivityMatch[1]);
      if (!item || item.deletedAt || item.status !== 'published') {
        return sendJson(res, 404, { error: '活动不存在或未公开' });
      }
      const imageUrl = (url) => `/api/public/image?id=${encodeURIComponent(item.id)}&name=${encodeURIComponent(path.basename(url))}`;
      return sendJson(res, 200, {
        activity: {
          id: item.id,
          name: item.name,
          date: item.date,
          server: item.server,
          departTime: item.departTime,
          yy: item.yy,
          distanceKm: item.distanceKm,
          parkingSlot: item.parkingSlot,
          startPoint: item.startPoint,
          endPoint: item.endPoint,
          registrar: item.registrar,
          notes: item.notes,
          eventDone: Boolean(item.eventDone),
          parkingMaps: (item.parkingMaps || []).map(imageUrl),
          routeMaps: (item.routeMaps || []).map(imageUrl),
          createdAt: item.createdAt,
        },
        site: { brand: SITE_DEFAULT.brand, slogan: SITE_DEFAULT.slogan },
      });
    }

    if (pathname === '/api/public/image' && req.method === 'GET') {
      const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const id = requestUrl.searchParams.get('id') || '';
      const name = path.basename(requestUrl.searchParams.get('name') || '');
      if (!/^[\w.-]+$/.test(name)) throw new HttpError(404, '图片不存在');
      const item = store.activities.find((row) => row.id === id);
      if (!item || item.deletedAt || item.status !== 'published') throw new HttpError(404, '图片不存在');
      const allowed = [
        ...(item.parkingMaps || []),
        ...(item.routeMaps || []),
        ...(item.parkingThumbs || []),
        ...(item.routeThumbs || []),
      ].some((url) => path.basename(url) === name);
      if (!allowed) throw new HttpError(404, '图片不存在');
      return await serveFile(res, path.join(UPLOAD_DIR, name), 'public, max-age=3600');
    }

    // 版本号与更新日志（公开）
    if (pathname === '/api/version' && req.method === 'GET') {
      return sendJson(res, 200, await readChangelog());
    }

    if (pathname === '/api/backgrounds' && req.method === 'GET') {
      return sendJson(res, 200, { urls: await allBackgroundUrls(), uploads: await listUploadedBackgrounds() });
    }

    if (pathname === '/api/backgrounds/file' && req.method === 'GET') {
      const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const file = backgroundFile(requestUrl.searchParams.get('name'));
      if (!file) throw new HttpError(404, '背景图不存在');
      try {
        await fsp.access(file);
      } catch {
        throw new HttpError(404, '背景图不存在');
      }
      return await serveFile(res, file, 'public, max-age=3600');
    }

    const suppliedSaveKey = String(req.headers['x-lvye-key'] || '');
    if (pathname === '/api/save-loader/saves' && (req.method || 'GET') === 'GET') {
      if (suppliedSaveKey !== SAVE_LOADER_KEY) throw new HttpError(401, '接档器密钥不正确');
      await ensureFreshStore();
      const saves = savesData.saves
        .slice()
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        .map((item) => ({
          id: item.id,
          name: item.name,
          version: item.version || '',
          note: item.note || '',
          size: item.size || 0,
          createdAt: item.createdAt,
          uploadedBy: item.uploadedBy || '',
        }));
      return sendJson(res, 200, { saves });
    }

    const saveLoaderMatch = /^\/api\/save-loader\/([\w-]+)\/download$/.exec(pathname);
    if (saveLoaderMatch && (req.method || 'GET') === 'GET') {
      if (suppliedSaveKey !== SAVE_LOADER_KEY) throw new HttpError(401, '接档器密钥不正确');
      await ensureFreshStore();
      const item = savesData.saves.find((row) => row.id === saveLoaderMatch[1]);
      if (!item) throw new HttpError(404, '存档不存在');
      const file = path.join(SAVES_DIR, item.file);
      let stat;
      try {
        stat = await fsp.stat(file);
      } catch {
        throw new HttpError(404, '存档文件不存在');
      }
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': stat.size,
        'Content-Disposition': `attachment; filename="${encodeURIComponent(item.name || 'save')}.zip"`,
        'Cache-Control': 'no-store',
      });
      const stream = createReadStream(file);
      stream.on('error', () => res.end());
      stream.pipe(res);
      return;
    }

    const user = getSessionUser(req);
    req.user = user;

    if (user?.platform === 'chuxin') {
      const chuxinPages = ['/chuxin.html', '/chuxin.js', '/chuxin.css', '/favicon.png'];
      if (pathname === '/' || pathname === '/index.html') {
        res.writeHead(302, { Location: '/chuxin.html' });
        return res.end();
      }
      if (!pathname.startsWith('/api/') && !chuxinPages.includes(pathname)) {
        res.writeHead(302, { Location: '/chuxin.html' });
        return res.end();
      }
    } else if (user && pathname === '/chuxin.html') {
      res.writeHead(302, { Location: '/' });
      return res.end();
    }

    // 接口请求时顺带刷新 Cookie 有效期，保持“5 分钟内有操作就不用重新登录”
    if (user?.token && pathname.startsWith('/api/') && pathname !== '/api/logout') {
      setSessionCookie(req, res, user.token);
    }

    if (!user) {
      if (pathname === '/api/chuxin/client/register' && req.method === 'POST') {
        return await handleApi(req, res, pathname);
      }
      // 登录页资源允许匿名访问
      if (PUBLIC_FILES.has(pathname)) {
        return await serveFile(res, path.join(PUBLIC_DIR, pathname.slice(1)), 'no-cache');
      }
      if (pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, count: store.activities.length });
      }
      if (pathname.startsWith('/api/')) {
        return sendJson(res, 401, { error: '请先登录', needLogin: true });
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        res.writeHead(302, { Location: '/login.html' });
        return res.end();
      }
      return sendJson(res, 401, { error: '请先登录', needLogin: true });
    }

    // 已登录再访问登录/注册页，直接回首页
    if (pathname === '/login.html' || pathname === '/register.html' || pathname === '/forgot.html') {
      res.writeHead(302, { Location: '/' });
      return res.end();
    }

    // 只读账号禁止写操作（退出登录、改自己的密码除外）
    const selfService = pathname === '/api/password' || pathname === '/api/logout';
    if (MUTATING_METHODS.has(req.method || '') && pathname.startsWith('/api/')
        && user.role === 'viewer' && !selfService) {
      return sendJson(res, 403, { error: '只读账号没有修改权限' });
    }

    if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);

    if (pathname.startsWith('/uploads/')) {
      // 活动图片只给已登录用户看，未登录直接 401，避免图片地址被外站直接引用
      if (!getSessionUser(req)) {
        return sendJson(res, 401, { error: '请先登录' });
      }
      const name = path.basename(pathname);
      if (!/^[\w.-]+$/.test(name)) throw new HttpError(404, '文件不存在');
      return await serveFile(res, path.join(UPLOAD_DIR, name), 'private, max-age=3600');
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      throw new HttpError(405, '不支持的请求方法');
    }

    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.join(PUBLIC_DIR, relative);
    if (!filePath.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(403, '禁止访问');
    return await serveFile(res, filePath, 'no-cache');
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status >= 500) console.error('[error]', err);
    if (res.headersSent) return res.end();
    return sendJson(res, status, { error: err.message || '服务器内部错误' });
  }
});

function openBrowser(target) {
  if (!AUTO_OPEN || process.platform !== 'win32') return;
  try {
    const child = spawn('cmd', ['/c', 'start', '', target], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', () => {});
    child.unref();
  } catch {
    /* 打不开浏览器不影响服务 */
  }
}

await initStorage();

if (db) {
  await backupDatabase(db, DB_BACKUP_DIR);
  setInterval(() => { backupDatabase(db, DB_BACKUP_DIR); }, 24 * 60 * 60 * 1000).unref();
}

server.listen(PORT, HOST, () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log('');
  console.log('  绿叶物流 · 活动管理平台');
  console.log('  ------------------------------------');
  console.log(`  本机访问：${url}`);
  console.log('  局域网访问：http://<本机 IP>:' + PORT);
  console.log(`  数据文件：${DATA_FILE}`);
  console.log(`  数据库：${db ? 'SQLite data/greenleaf.db（已启用，自动备份到 data/backups）' : '未启用（需要 Node 22.5+，当前仍使用 JSON 双备份）'}`);
  console.log(`  登录方式：${AUTH_ENABLED ? '必须登录' : '未启用登录（开发模式）'}`);
  console.log(`  登录账号：${USERS.length
    ? USERS.map((u) => `${u.username}（${u.role === 'owner' ? '主管理' : u.role === 'manager' ? '管理' : '只读'}）`).join('、')
    : '尚未配置！请编辑 config.json 的 users 并重启，否则无法登录'}`);
  console.log('  关闭窗口或按 Ctrl+C 即可停止服务');
  console.log('');
  startQqScheduler();
  openBrowser(url);
});

/**
 * 判断端口上运行的、是不是本网站（避免重复启动两份导致数据互相覆盖）
 */
function isOurServer(port) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: '/api/health', timeout: 1500 },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          try {
            resolve(res.statusCode === 200 && JSON.parse(body).ok === true);
          } catch {
            resolve(false);
          }
        });
      },
    );
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

server.on('error', async (err) => {
  if (err.code === 'EADDRINUSE') {
    if (await isOurServer(PORT)) {
      const url = `http://127.0.0.1:${PORT}`;
      console.log('');
      console.log('  网站已经在运行了，不需要重复启动。');
      console.log(`  地址：${url}`);
      console.log('  已为你打开浏览器，可以直接使用了。');
      console.log('');
      openBrowser(url);
      setTimeout(() => process.exit(2), 400);
      return;
    }
    console.error(`\n  端口 ${PORT} 被其他程序占用了。`);
    console.error('  可以换一个端口启动，例如：');
    console.error('    set PORT=8788 && node server.mjs\n');
    process.exit(1);
  }
  console.error(err);
  process.exit(1);
});
