/**
 * 密码哈希工具（scrypt + 随机盐，不可逆）
 * 存储格式：scrypt$<salt base64>$<hash base64>
 */
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const KEYLEN = 64;
const FORMAT = /^scrypt\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/;

export function isHashed(value) {
  return typeof value === 'string' && FORMAT.test(value);
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(String(password), salt, KEYLEN);
  return `scrypt$${salt.toString('base64')}$${Buffer.from(hash).toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  if (!isHashed(stored)) return false;
  const [, saltPart, hashPart] = stored.split('$');
  const salt = Buffer.from(saltPart, 'base64');
  const expected = Buffer.from(hashPart, 'base64');
  if (!salt.length || !expected.length) return false;

  const actual = Buffer.from(await scrypt(String(password), salt, expected.length));
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
