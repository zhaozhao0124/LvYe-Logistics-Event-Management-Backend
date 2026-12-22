/**
 * 生成密码哈希，用于手动写进 config.json。
 * 用法：node hash.mjs 你的密码
 */
import { hashPassword } from './password.mjs';

const password = process.argv.slice(2).join(' ');

if (!password) {
  console.log('');
  console.log('  用法：node hash.mjs 你的密码');
  console.log('  例：  node hash.mjs "请换成你自己的强密码"');
  console.log('');
  process.exit(1);
}

const hash = await hashPassword(password);
console.log('');
console.log('  把下面这串填到 config.json 对应用户的 passwordHash 字段；password 字段可以删掉：');
console.log('');
console.log(`  ${hash}`);
console.log('');
