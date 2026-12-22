'use strict';

const platform = new URLSearchParams(location.search).get('platform') === 'chuxin' ? 'chuxin' : 'lvye';
const isChuxin = platform === 'chuxin';

const form = document.getElementById('registerForm');
const usernameInput = document.getElementById('username');
const displayNameInput = document.getElementById('displayName');
const displayNameField = document.getElementById('displayNameField');
const passwordInput = document.getElementById('password');
const password2Input = document.getElementById('password2');
const errorBox = document.getElementById('error');
const qqStatus = document.getElementById('qqStatus');
const qqInfo = document.getElementById('qqInfo');
const qqAvatar = document.getElementById('qqAvatar');
const qqNickname = document.getElementById('qqNickname');
const qqNumber = document.getElementById('qqNumber');
const submitBtn = document.getElementById('submitBtn');
const chuxinQqInput = document.getElementById('qq');
const chuxinFields = document.getElementById('chuxinFields');

const QQ_PATTERN = /^[1-9]\d{4,11}$/;
const NAME_PATTERN = /^[\u4e00-\u9fa5A-Za-z0-9·\-_ ]{2,20}$/;

let qqCheck = { qq: '', state: 'unknown', timer: null };

if (isChuxin) {
  document.body.dataset.platform = 'chuxin';
  document.title = '申请账号 · FIRST LOVE 初恋车队接档器';
  const icon = document.querySelector('link[rel="icon"]');
  if (icon) icon.href = '/chuxin-logo.jpg?v=2';
  document.getElementById('brandLogo').src = '/chuxin-logo.jpg?v=2';
  document.getElementById('brandName').textContent = '初恋车队';
  document.getElementById('brandSub').textContent = 'FIRST LOVE';
  document.getElementById('pageTitle').textContent = '申请账号';
  document.getElementById('pageSub').textContent = '填写账号和接档器信息，提交后需管理员审核';
  document.getElementById('usernameLabel').textContent = '账号';
  usernameInput.removeAttribute('inputmode');
  usernameInput.maxLength = 24;
  usernameInput.placeholder = '请输入账号';
  chuxinFields.hidden = false;
  chuxinFields.style.display = 'grid';
  chuxinFields.style.gridTemplateColumns = '1fr 1fr';
  chuxinFields.style.gap = '12px 14px';
  chuxinFields.style.marginBottom = '14px';
  chuxinFields.querySelectorAll('.field').forEach((field) => { field.style.marginBottom = '0'; });
  form.style.width = 'min(640px, 94vw)';
  form.style.maxWidth = '640px';
  const wrap = document.querySelector('.login-wrap');
  if (wrap) wrap.style.width = 'min(680px, 94vw)';
  chuxinFields.insertBefore(displayNameField, chuxinFields.firstChild);
  displayNameInput.placeholder = '初恋车队-半仙';
  displayNameField.querySelector('label').textContent = '昵称';
  const qqField = chuxinQqInput.closest('.field');
  qqField.appendChild(qqStatus);
  qqField.appendChild(qqInfo);
  qqStatus.hidden = true;
  qqInfo.hidden = true;
  document.getElementById('successTitle').textContent = '申请已提交';
  document.getElementById('successSub').textContent = '注册申请已提交，请等待管理员在后台通过。';
  const back = document.getElementById('backLogin');
  back.href = '/login.html?platform=chuxin';
  document.querySelector('p.hint a').href = '/login.html?platform=chuxin';
}

function normalizeName(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function setNameError(message) {
  const box = document.getElementById('nameError');
  box.textContent = message || '';
  box.hidden = !message;
}

function validateDisplayName(value) {
  const name = normalizeName(value);
  if (!name) { setNameError(''); return ''; }
  if (!NAME_PATTERN.test(name)) {
    setNameError('昵称需 2–20 位：中文、字母、数字、空格和 · - _');
    return null;
  }
  setNameError('');
  return name;
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

function setQQStatus(text, kind) {
  qqStatus.textContent = text;
  qqStatus.className = `qq-status${kind ? ` ${kind}` : ''}`;
  qqStatus.hidden = false;
}

function cleanNickname(value) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function showQQInfo(qq, nickname) {
  const name = cleanNickname(nickname);
  qqInfo.hidden = false;
  qqNickname.textContent = name || '未设置昵称';
  qqNickname.title = name;
  qqNumber.textContent = `QQ：${qq}`;
  qqAvatar.style.display = '';
  qqAvatar.src = `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(qq)}&s=100`;
  qqAvatar.onerror = () => { qqAvatar.style.display = 'none'; };
}

function hideQQInfo() {
  qqInfo.hidden = true;
  qqAvatar.removeAttribute('src');
}

async function verifyQQ(qq) {
  if (!QQ_PATTERN.test(qq)) {
    qqCheck = { qq, state: 'bad', timer: null };
    hideQQInfo();
    setQQStatus('请输入 5–12 位真实 QQ 号', 'bad');
    return false;
  }
  qqCheck = { qq, state: 'checking', timer: null };
  hideQQInfo();
  setQQStatus('正在验证 QQ 号…', '');
  try {
    const res = await fetch(`/api/check-qq?qq=${encodeURIComponent(qq)}`, { headers: { Accept: 'application/json' } });
    const data = await res.json().catch(() => ({}));
    if (data.verified && data.exists) {
      qqCheck = { qq, state: 'ok', timer: null };
      setQQStatus('QQ 号有效', 'ok');
      showQQInfo(data.qq || qq, data.nickname);
      return true;
    }
    if (data.verified && !data.exists) {
      qqCheck = { qq, state: 'bad', timer: null };
      setQQStatus('该 QQ 号不存在，请检查后重新输入', 'bad');
      return false;
    }
    qqCheck = { qq, state: 'unknown', timer: null };
    setQQStatus(data.message || '暂时无法验证 QQ 号，提交后由管理员审核', '');
    return null;
  } catch {
    qqCheck = { qq, state: 'unknown', timer: null };
    setQQStatus('校验服务暂时不可用，提交后由管理员审核', '');
    return null;
  }
}

function scheduleCheck() {
  clearTimeout(qqCheck.timer);
  const qq = usernameInput.value.trim();
  if (!QQ_PATTERN.test(qq)) {
    if (qq) setQQStatus('请输入 5–12 位真实 QQ 号', 'bad');
    else qqStatus.hidden = true;
    hideQQInfo();
    qqCheck = { qq, state: 'unknown', timer: null };
    return;
  }
  qqCheck.timer = setTimeout(() => verifyQQ(qq), 600);
}

function scheduleChuxinCheck() {
  clearTimeout(qqCheck.timer);
  const qq = chuxinQqInput.value.trim();
  if (!QQ_PATTERN.test(qq)) {
    if (qq) setQQStatus('请输入 5–12 位真实 QQ 号', 'bad');
    else qqStatus.hidden = true;
    hideQQInfo();
    qqCheck = { qq, state: 'unknown', timer: null };
    return;
  }
  qqCheck.timer = setTimeout(() => verifyQQ(qq), 600);
}

if (isChuxin) {
  chuxinQqInput.addEventListener('input', scheduleChuxinCheck);
  chuxinQqInput.addEventListener('blur', () => {
    clearTimeout(qqCheck.timer);
    const qq = chuxinQqInput.value.trim();
    if (QQ_PATTERN.test(qq) && qqCheck.qq !== qq) verifyQQ(qq);
  });
}

if (!isChuxin) {
  usernameInput.addEventListener('input', scheduleCheck);
  usernameInput.addEventListener('blur', () => {
    clearTimeout(qqCheck.timer);
    const qq = usernameInput.value.trim();
    if (QQ_PATTERN.test(qq) && qqCheck.qq !== qq) verifyQQ(qq);
  });
  displayNameInput.addEventListener('input', () => setNameError(''));
  displayNameInput.addEventListener('blur', () => {
    const name = validateDisplayName(displayNameInput.value);
    if (name !== null) displayNameInput.value = name;
  });
}

const pwMeter = document.getElementById('pwMeter');
passwordInput.addEventListener('input', () => {
  const value = passwordInput.value;
  let level = 0;
  if (value.length >= 8) level += 1;
  if (/[A-Za-z]/.test(value) && /\d/.test(value)) level += 1;
  if (/[^A-Za-z0-9]/.test(value) || value.length >= 12) level += 1;
  level = Math.min(level, 3);
  pwMeter.hidden = !value;
  pwMeter.dataset.level = String(level);
  const small = pwMeter.querySelector('small');
  if (small) small.textContent = value ? `密码强度：${level >= 3 ? '强' : level === 2 ? '中' : '弱'}` : '';
});

if (!isChuxin) {
  fetch('/api/auth-info', { headers: { Accept: 'application/json' } })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (data && data.configured === false) {
        showError('系统尚未配置主管理账号，暂时无法申请，请联系管理员。');
        submitBtn.disabled = true;
      }
    })
    .catch(() => {});
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.hidden = true;

  const account = usernameInput.value.trim();
  const password = passwordInput.value;
  const password2 = password2Input.value;
  const agreeInput = document.getElementById('agree');

  if (isChuxin) {
    const qq = document.getElementById('qq').value.trim();
    const teamCode = document.getElementById('teamCode').value.trim();
    const position = document.getElementById('position').value.trim();
    const hmpId = document.getElementById('hmpId').value.trim();
    const displayName = validateDisplayName(displayNameInput.value);
    if (displayName === null) {
      displayNameInput.focus();
      return;
    }

    if (!/^[A-Za-z0-9_\-\u4e00-\u9fa5]{2,24}$/.test(account)) {
      showError('账号需为 2–24 位字母、数字、下划线或中文');
      usernameInput.focus();
      return;
    }
    if (!QQ_PATTERN.test(qq)) {
      showError('请填写正确的 QQ 号');
      document.getElementById('qq').focus();
      return;
    }
    if (!hmpId) {
      showError('请填写 HMP ID');
      document.getElementById('hmpId').focus();
      return;
    }
    if (qqCheck.qq !== qq || qqCheck.state !== 'ok') {
      const result = await verifyQQ(qq);
      if (result === false) {
        showError('该 QQ 号不存在，请检查后重新输入');
        document.getElementById('qq').focus();
        return;
      }
    }
    if (password.length < 6) {
      showError('密码至少 6 位');
      passwordInput.focus();
      return;
    }
    if (password !== password2) {
      showError('两次输入的密码不一致');
      password2Input.focus();
      return;
    }
    if (agreeInput && !agreeInput.checked) {
      showError('请先阅读并同意服务条款和隐私政策');
      agreeInput.focus();
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = '提交中…';
    try {
      const res = await fetch('/api/chuxin/client/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-LvYe-Key': 'lvye-desktop-2026',
        },
        body: JSON.stringify({ account, password, displayName, qq, teamCode, position, hmpId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError(data.error || '申请失败，请稍后重试');
        return;
      }
      form.hidden = true;
      document.getElementById('successCard').hidden = false;
    } catch {
      showError('无法连接服务器，请检查网络后重试');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '提交申请';
    }
    return;
  }

  const displayName = validateDisplayName(displayNameInput.value);
  if (displayName === null) {
    displayNameInput.focus();
    return;
  }
  displayNameInput.value = displayName;

  if (!QQ_PATTERN.test(account)) {
    showError('账号必须是 5–12 位的真实 QQ 号');
    usernameInput.focus();
    return;
  }
  if (password.length < 6) {
    showError('密码至少 6 位');
    passwordInput.focus();
    return;
  }
  if (password !== password2) {
    showError('两次输入的密码不一致');
    password2Input.focus();
    return;
  }
  if (agreeInput && !agreeInput.checked) {
    showError('请先阅读并同意服务条款和隐私政策');
    agreeInput.focus();
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = '提交中…';
  try {
    if (qqCheck.qq !== account || qqCheck.state !== 'ok') {
      const result = await verifyQQ(account);
      if (result === false) {
        showError('该 QQ 号不存在，请检查后重新输入');
        usernameInput.focus();
        return;
      }
    }
    const res = await fetch('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: account, displayName, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showError(data.error || '申请失败，请稍后重试');
      return;
    }
    form.hidden = true;
    document.getElementById('successCard').hidden = false;
  } catch {
    showError('无法连接服务器，请检查网络后重试');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = '提交申请';
  }
});
