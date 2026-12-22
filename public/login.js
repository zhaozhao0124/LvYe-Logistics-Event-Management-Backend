'use strict';

const form = document.getElementById('loginForm');
const usernameInput = document.getElementById('username');
const passwordInput = document.getElementById('password');
const errorBox = document.getElementById('error');
const submitBtn = document.getElementById('submitBtn');
const qqInfo = document.getElementById('qqInfo');
const qqAvatar = document.getElementById('qqAvatar');
const qqNickname = document.getElementById('qqNickname');
const qqNumber = document.getElementById('qqNumber');
const qqBadge = document.getElementById('qqBadge');
const accountHint = document.getElementById('accountHint');
const platformSelect = document.getElementById('platformSelect');
const brandLogo = document.getElementById('brandLogo');
const brandChuxinLogo = document.getElementById('brandChuxinLogo');
const brandName = document.getElementById('brandName');
const brandSub = document.getElementById('brandSub');
const loginSub = document.getElementById('loginSub');
const loginHint = document.getElementById('loginHint');

const QQ_PATTERN = /^[1-9]\d{4,11}$/;
let qqTimer = null;
let platform = new URLSearchParams(location.search).get('platform') === 'chuxin' ? 'chuxin' : 'lvye';

function applyPlatform(value) {
  platform = value === 'chuxin' ? 'chuxin' : 'lvye';
  document.body.dataset.platform = platform;
  platformSelect.dataset.active = platform;
  platformSelect.querySelectorAll('[data-platform]').forEach((button) => {
    const active = button.dataset.platform === platform;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  const chuxin = platform === 'chuxin';
  brandLogo.hidden = chuxin;
  brandChuxinLogo.hidden = !chuxin;
  const icon = document.querySelector('link[rel="icon"]');
  if (icon) icon.href = chuxin ? '/chuxin-logo.jpg?v=2' : '/favicon.png';
  brandName.textContent = chuxin ? '初恋车队' : '绿叶物流';
  brandSub.textContent = chuxin ? 'FIRST LOVE' : '活动管理平台';
  document.title = chuxin ? 'FIRST LOVE · 初恋车队接档器管理平台' : '登录 · 绿叶物流活动管理平台';
  loginSub.textContent = chuxin ? '请使用初恋车队主管理 / 管理账号登录' : '请使用主管理 / 管理 / 只读账号登录';
  loginHint.hidden = false;
  const registerLink = document.getElementById('registerLink');
  const forgotLink = document.getElementById('forgotLink');
  if (registerLink) registerLink.href = chuxin ? '/register.html?platform=chuxin' : '/register.html';
  if (forgotLink) forgotLink.href = chuxin ? '/forgot.html?platform=chuxin' : '/forgot.html';
  hideQQCard();
  showAccountHint('');
  hideError();
  const url = new URL(location.href);
  if (chuxin) url.searchParams.set('platform', 'chuxin');
  else url.searchParams.delete('platform');
  history.replaceState(null, '', url);
}

platformSelect.addEventListener('click', (event) => {
  const button = event.target.closest('[data-platform]');
  if (button) applyPlatform(button.dataset.platform);
});

function cleanNickname(value) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function hideQQCard() {
  qqInfo.hidden = true;
  qqAvatar.removeAttribute('src');
}

function showAccountHint(message) {
  accountHint.textContent = message;
  accountHint.hidden = !message;
}

function showQQCard(qq, nickname, verified) {
  const name = cleanNickname(nickname);
  qqInfo.hidden = false;
  qqNickname.textContent = name || '已注册账号';
  qqNickname.title = name;
  qqNickname.classList.toggle('empty', !name);
  qqNumber.textContent = `QQ：${qq}`;
  qqBadge.textContent = verified ? '已验证' : '已注册';
  qqAvatar.style.display = '';
  qqAvatar.src = `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(qq)}&s=100`;
  qqAvatar.onerror = () => { qqAvatar.style.display = 'none'; };
}

async function lookupAccount(qq) {
  try {
    const res = await fetch(`/api/account-info?username=${encodeURIComponent(qq)}`, { headers: { Accept: 'application/json' } });
    const data = await res.json().catch(() => ({}));
    if (usernameInput.value.trim() !== qq) return;

    if (data.approved) {
      showQQCard(data.qq || qq, data.nickname || data.displayName, Boolean(data.qqVerified));
      showAccountHint('');
      return;
    }

    hideQQCard();
    showAccountHint(data.message || '此账号未注册');
  } catch {
    hideQQCard();
    showAccountHint('');
  }
}

usernameInput.addEventListener('input', () => {
  clearTimeout(qqTimer);
  const qq = usernameInput.value.trim();
  if (!QQ_PATTERN.test(qq)) {
    hideQQCard();
    showAccountHint('');
    return;
  }
  qqTimer = setTimeout(() => lookupAccount(qq), 500);
});

usernameInput.addEventListener('blur', () => {
  clearTimeout(qqTimer);
  const qq = usernameInput.value.trim();
  if (QQ_PATTERN.test(qq)) lookupAccount(qq);
});

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

function hideError() {
  errorBox.hidden = true;
}

// 已经登录过就直接进首页
applyPlatform(platform);
fetch('/api/me', { headers: { Accept: 'application/json' } })
  .then((res) => (res.ok ? res.json() : null))
  .then((data) => {
    if (data && data.username) location.replace(data.platform === 'chuxin' ? '/chuxin.html' : '/');
  })
  .catch(() => {});

// 系统还没配置任何账号时，直接提示，避免用户反复试密码
fetch('/api/auth-info', { headers: { Accept: 'application/json' } })
  .then((res) => (res.ok ? res.json() : null))
  .then((data) => {
    if (data && data.platforms && data.platforms[platform] && data.platforms[platform].configured === false) {
      showError('系统尚未配置管理员账号，请联系部署人员在 config.json 的 users 中添加账号后重启服务。');
      submitBtn.disabled = true;
    }
  })
  .catch(() => {});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  hideError();

  const username = usernameInput.value.trim();
  const password = passwordInput.value;

  if (!username) {
    showError('请输入账号');
    usernameInput.focus();
    return;
  }
  if (!password) {
    showError('请输入密码');
    passwordInput.focus();
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = '登录中…';

  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, platform }),
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      showError(data.error || '登录失败，请稍后重试');
      passwordInput.select();
      return;
    }

    location.replace('/');
  } catch (err) {
    showError('无法连接服务器，请检查网络后重试');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = '登 录';
  }
});
