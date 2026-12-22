'use strict';

const form = document.getElementById('forgotForm');
const usernameInput = document.getElementById('username');
const errorBox = document.getElementById('error');
const submitBtn = document.getElementById('submitBtn');

const isChuxin = new URLSearchParams(location.search).get('platform') === 'chuxin';
if (isChuxin) {
  document.body.dataset.platform = 'chuxin';
  document.title = '忘记密码 · FIRST LOVE 初恋车队接档器';
  const icon = document.querySelector('link[rel="icon"]');
  if (icon) icon.href = '/chuxin-logo.jpg?v=2';
  document.getElementById('brandLogo').src = '/chuxin-logo.jpg?v=2';
  document.getElementById('brandName').textContent = '初恋车队';
  document.getElementById('brandSub').textContent = 'FIRST LOVE';
  document.getElementById('pageTitle').textContent = '忘记密码';
  document.getElementById('pageSub').textContent = '初恋车队接档器账号请联系主管理重置密码。';
  form.hidden = true;
  document.getElementById('successTitle').textContent = '请联系主管理';
  document.getElementById('successSub').textContent = '请联系初恋车队主管理重置密码，重置后再返回登录。';
  document.getElementById('backLogin').href = '/login.html?platform=chuxin';
  document.querySelector('p.hint a').href = '/login.html?platform=chuxin';
  document.getElementById('successCard').hidden = false;
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.hidden = true;

  const username = usernameInput.value.trim();
  if (!username) {
    showError('请输入账号');
    usernameInput.focus();
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = '提交中…';

  try {
    const res = await fetch('/api/forgot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username }),
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      showError(data.error || '提交失败，请稍后重试');
      return;
    }

    form.hidden = true;
    document.getElementById('successCard').hidden = false;
  } catch (err) {
    showError('无法连接服务器，请检查网络后重试');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = '提交申请';
  }
});
