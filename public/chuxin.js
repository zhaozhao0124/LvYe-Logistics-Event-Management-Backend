'use strict';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

let user = null;
let admins = { owner: null, admins: [] };
let adminQuery = '';
let adminFilter = 'all';
let activities = [];
let users = [];
let requests = [];
let requestQuery = '';
let userQuery = '';
let editingUserId = null;
let activityScope = 'current';
let activityQuery = '';
let editingActivityId = null;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function showError(id, message) {
  const box = document.getElementById(id);
  box.textContent = message;
  box.hidden = !message;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { Accept: 'application/json', ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    location.replace('/login.html?platform=chuxin');
    throw new Error('登录已过期');
  }
  if (!response.ok) throw new Error(data.error || '请求失败');
  return data;
}

function openLayer(id) {
  document.getElementById(id).hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeLayer(id) {
  document.getElementById(id).hidden = true;
  document.body.style.overflow = '';
  const error = id === 'addLayer' ? $('#addError') : $('#passwordError');
  if (error) error.hidden = true;
}

function roleText(role) {
  return role === 'owner' ? '主管理' : '管理';
}

function todayString() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function applySavedPreset() {
  try {
    const saved = JSON.parse(localStorage.getItem('chuxin-activity-preset') || 'null');
    if (Array.isArray(saved) && saved.length === 2) {
      $('#presetBtn').textContent = `${saved[0]} - ${saved[1]}`;
    }
  } catch { /* ignore */ }
}

function formatSize(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

async function loadActivities() {
  try {
    const data = await api('/api/chuxin/activities');
    activities = Array.isArray(data.activities) ? data.activities : [];
    renderActivities();
  } catch (err) {
    $('#activityTable').innerHTML = `<div class="cx-table-empty">${escapeHtml(err.message)}</div>`;
  }
}

function renderActivities() {
  const today = todayString();
  const current = activities.filter((item) => item.date >= today);
  const history = activities.filter((item) => item.date < today);
  $('#historyCount').textContent = String(history.length);

  const base = activityScope === 'history' ? history : current;
  const needle = activityQuery.trim().toLowerCase();
  const rows = base
    .filter((item) => !needle || String(item.name || '').toLowerCase().includes(needle))
    .sort((a, b) => activityScope === 'history'
      ? String(b.date).localeCompare(String(a.date))
      : String(a.date).localeCompare(String(b.date)));

  const head = `<div class="cx-grid-head">
    <span>ID</span><span>名称</span><span>日期</span><span>时间</span><span>服务器</span><span>存档</span><span>操作</span>
  </div>`;

  if (!rows.length) {
    $('#activityTable').innerHTML = head + `<div class="cx-table-empty">暂无活动信息</div>`;
    return;
  }

  const body = rows.map((item) => {
    const time = item.startTime && item.endTime ? `${item.startTime} - ${item.endTime}` : (item.startTime || item.endTime || '—');
    const save = item.save ? `已上传 · ${formatSize(item.save.size)}` : '无';
    return `<div class="cx-grid-row" data-id="${item.id}">
      <span class="cx-grid-muted">${item.id}</span>
      <span class="cx-grid-name">${escapeHtml(item.name)}</span>
      <span class="cx-grid-muted">${escapeHtml(item.date)}</span>
      <span class="cx-grid-muted">${escapeHtml(time)}</span>
      <span class="cx-grid-muted">${escapeHtml(item.server || '—')}</span>
      <span class="cx-save-state" title="${escapeHtml(item.save ? item.save.name : '没有存档')}">${save}</span>
      <span class="cx-row-actions">
        ${item.save ? `<button type="button" class="cx-row-btn" data-remove-save="${item.id}">移除存档</button>` : ''}
        <button type="button" class="cx-row-btn" data-edit="${item.id}">编辑</button>
        <button type="button" class="cx-row-btn danger" data-delete="${item.id}">删除</button>
      </span>
    </div>`;
  }).join('');

  $('#activityTable').innerHTML = head + body;
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).replace(/\//g, '-');
}

async function loadUsers() {
  try {
    const data = await api('/api/chuxin/accounts');
    users = Array.isArray(data.accounts) ? data.accounts : [];
    renderUsers();
  } catch (err) {
    $('#userTable').innerHTML = `<div class="cx-table-empty">${escapeHtml(err.message)}</div>`;
  }
}

function renderUsers() {
  const needle = userQuery.trim().toLowerCase();
  const rows = users.filter((item) => {
    if (!needle) return true;
    return [item.account, item.displayName, item.qq, item.teamCode, item.position, item.hmpId]
      .some((value) => String(value || '').toLowerCase().includes(needle));
  });
  const head = `<div class="cx-user-head">
    <span>账号名称</span><span>QQ号</span><span>昵称</span><span>车队编号</span><span>车队职位</span><span>HMP ID</span><span>注册时间</span><span>状态</span><span>操作</span>
  </div>`;
  if (!rows.length) {
    $('#userTable').innerHTML = head + '<div class="cx-table-empty">暂无注册用户</div>';
    return;
  }
  const body = rows.map((item) => {
    const disabled = item.status === 'disabled';
    return `<div class="cx-user-row" data-user-id="${item.id}">
      <span class="cx-user-name" title="${escapeHtml(item.account)}">${escapeHtml(item.account)}</span>
      <span title="${escapeHtml(item.qq || '')}">${escapeHtml(item.qq || '—')}</span>
      <span>${escapeHtml(item.displayName || '')}</span>
      <span>${escapeHtml(item.teamCode || '—')}</span>
      <span>${escapeHtml(item.position || '—')}</span>
      <span>${escapeHtml(item.hmpId || '—')}</span>
      <span>${escapeHtml(formatDate(item.createdAt))}</span>
      <span class="cx-user-status ${disabled ? 'disabled' : ''}">${disabled ? '已禁用' : '正常'}</span>
      <span class="cx-user-actions">
        <button type="button" class="cx-row-btn" data-user-edit="${item.id}">编辑</button>
        <button type="button" class="cx-row-btn ${disabled ? 'success' : ''}" data-user-status="${item.id}">${disabled ? '启用' : '禁用'}</button>
        <button type="button" class="cx-row-btn" data-user-reset="${item.id}">重置密码</button>
        <button type="button" class="cx-row-btn danger" data-user-delete="${item.id}">删除</button>
      </span>
    </div>`;
  }).join('');
  $('#userTable').innerHTML = head + body;
}

async function loadRequests() {
  try {
    const data = await api('/api/chuxin/requests');
    requests = Array.isArray(data.requests) ? data.requests : [];
    $('#requestCount').textContent = String(requests.length);
    renderRequests();
  } catch (err) {
    $('#requestTable').innerHTML = `<div class="cx-table-empty">${escapeHtml(err.message)}</div>`;
  }
}

function renderRequests() {
  const needle = requestQuery.trim().toLowerCase();
  const rows = requests.filter((item) => {
    if (!needle) return true;
    return [item.account, item.displayName, item.qq, item.teamCode, item.position, item.hmpId]
      .some((value) => String(value || '').toLowerCase().includes(needle));
  });
  const head = `<div class="cx-user-head">
    <span>账号名称</span><span>QQ号</span><span>昵称</span><span>车队编号</span><span>车队职位</span><span>HMP ID</span><span>注册时间</span><span>状态</span><span>操作</span>
  </div>`;
  if (!rows.length) {
    $('#requestTable').innerHTML = head + '<div class="cx-table-empty">暂无注册申请</div>';
    return;
  }
  const body = rows.map((item) => `<div class="cx-user-row" data-request-id="${item.id}">
    <span class="cx-user-name" title="${escapeHtml(item.account)}">${escapeHtml(item.account)}</span>
    <span>${escapeHtml(item.qq || '—')}</span>
    <span>${escapeHtml(item.displayName || '')}</span>
    <span>${escapeHtml(item.teamCode || '—')}</span>
    <span>${escapeHtml(item.position || '—')}</span>
    <span>${escapeHtml(item.hmpId || '—')}</span>
    <span>${escapeHtml(formatDate(item.createdAt))}</span>
    <span class="cx-user-status">待审核</span>
    <span class="cx-user-actions">
      <button type="button" class="cx-row-btn" data-request-approve="${item.id}">通过</button>
      <button type="button" class="cx-row-btn danger" data-request-reject="${item.id}">拒绝</button>
    </span>
  </div>`).join('');
  $('#requestTable').innerHTML = head + body;
}

function openUserEdit(item) {
  editingUserId = Number(item.id);
  $('#userEditSub').textContent = `账号：${item.account} · QQ：${item.qq || '未填写'}`;
  $('#editDisplayName').value = item.displayName || '';
  $('#editTeamCode').value = item.teamCode || '';
  $('#editPosition').value = item.position || '';
  $('#editEmail').value = item.email || '';
  $('#editHmpId').value = item.hmpId || '';
  $('#userEditError').hidden = true;
  openLayer('userEditLayer');
}

function switchView(view) {
  const isUsers = view === 'users';
  const isRequests = view === 'requests';
  $('#activityView').hidden = isUsers || isRequests;
  $('#usersView').hidden = !isUsers;
  $('#requestsView').hidden = !isRequests;
  $('#navActivities').classList.toggle('is-active', !isUsers && !isRequests);
  $('#navUsers').classList.toggle('is-active', isUsers);
  $('#navRequests').classList.toggle('is-active', isRequests);
  if (isUsers) loadUsers();
  if (isRequests) loadRequests();
}

function openActivity(item) {
  editingActivityId = item ? Number(item.id) : null;
  $('#activityTitle').textContent = item ? '编辑活动' : '新建活动';
  $('#activitySubmit').textContent = item ? '保存修改' : '保存';
  $('#activityForm').reset();
  $('#activityError').hidden = true;
  $('#uploadProgress').hidden = true;
  $('#uploadBar').style.width = '0%';
  $('#uploadText').textContent = '准备上传…';
  $('#actZipName').textContent = '未选择文件';
  $('#actName').value = item?.name || '';
  $('#actDate').value = item?.date || todayString();
  $('#actServer').value = item?.server || '';
  $('#actStart').value = item?.startTime || '';
  $('#actEnd').value = item?.endTime || '';
  openLayer('activityLayer');
  setTimeout(() => $('#actName').focus(), 50);
}

function setActivityScope(scope) {
  activityScope = scope === 'history' ? 'history' : 'current';
  $('#currentBtn').classList.toggle('is-active', activityScope === 'current');
  $('#historyBtn').classList.toggle('is-active', activityScope === 'history');
  renderActivities();
}

function uploadActivitySave(id, file, onProgress) {
  return new Promise((resolve, reject) => {
    if (!file) { resolve(); return; }
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/chuxin/activities/${id}/save?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('Content-Type', 'application/zip');
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || typeof onProgress !== 'function') return;
      onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
    };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* ignore */ }
      if (xhr.status === 401) {
        location.replace('/login.html?platform=chuxin');
        reject(new Error('登录已过期'));
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(data.error || '存档上传失败'));
        return;
      }
      if (typeof onProgress === 'function') onProgress(100);
      resolve(data);
    };
    xhr.onerror = () => reject(new Error('存档上传失败，请检查网络'));
    xhr.send(file);
  });
}

function allRows() {
  const owners = Array.isArray(admins.owners) ? admins.owners : (admins.owner ? [admins.owner] : []);
  return [...owners, ...(admins.admins || [])].filter(Boolean);
}

function renderAdminTable() {
  const body = $('#adminBody');
  if (!body) return;
  const rows = allRows();
  const needle = adminQuery.trim().toLowerCase();
  const filtered = rows.filter((item) => {
    if (adminFilter !== 'all' && item.role !== adminFilter) return false;
    if (!needle) return true;
    return String(item.username || '').toLowerCase().includes(needle)
      || String(item.displayName || '').toLowerCase().includes(needle)
      || String(item.team || '').toLowerCase().includes(needle);
  });

  $('#countAll').textContent = String(rows.length);
  $('#countOwner').textContent = String(rows.filter((item) => item.role === 'owner').length);
  $('#countManager').textContent = String(rows.filter((item) => item.role === 'manager').length);

  if (!filtered.length) {
    body.innerHTML = '<div class="cx-table-empty">没有匹配的账号</div>';
    return;
  }

  const head = `<div class="cx-table-head"><span>账号</span><span>昵称</span><span>权限</span><span>状态</span><span>操作</span></div>`;
  const html = filtered.map((item) => {
    const isOwner = item.role === 'owner';
    const isSelf = item.username === user.username;
    return `
      <div class="cx-table-row">
        <div class="cx-table-main">
          <strong>${escapeHtml(item.username)}${isSelf ? '<span class="cx-table-status"> · 当前</span>' : ''}</strong>
          <small>ID ${escapeHtml(String(item.username).slice(0, 10))}</small>
        </div>
        <div class="cx-table-main">${escapeHtml(item.displayName || '')}</div>
        <div><span class="cx-table-role ${isOwner ? 'owner' : 'manager'}">${roleText(item.role)}</span></div>
        <div class="cx-table-status ${item.status === 'disabled' ? 'disabled' : ''}">${item.status === 'disabled' ? '已停用' : '正常'}</div>
        <div class="cx-table-actions">
          ${isSelf ? `<button type="button" class="cx-table-btn" data-change-password="1">修改密码</button>` : ''}
          ${!isOwner && user.role === 'owner' ? `
            <button type="button" class="cx-table-btn" data-edit-admin="${escapeHtml(item.username)}">编辑</button>
            <button type="button" class="cx-table-btn ${item.status === 'disabled' ? 'success' : ''}" data-toggle-admin="${escapeHtml(item.username)}" data-status="${item.status === 'disabled' ? 'disabled' : 'approved'}">${item.status === 'disabled' ? '启用' : '停用'}</button>
            <button type="button" class="cx-table-btn danger" data-delete-admin="${escapeHtml(item.username)}">删除</button>` : ''}
        </div>
      </div>`;
  }).join('');
  body.innerHTML = head + html;
}

async function loadAdmins() {
  try {
    admins = await api('/api/chuxin/admins');
    const add = $('#addAdminBtn');
    if (add) add.hidden = user.role !== 'owner';
    renderAdminTable();
  } catch (err) {
    $('#adminBody').innerHTML = `<div class="cx-table-empty">${escapeHtml(err.message)}</div>`;
  }
}

async function openAdmin() {
  openLayer('adminLayer');
  await loadAdmins();
}

window.__newActivityBound = true;
$('#newActivityBtn')?.addEventListener('click', () => openActivity(null));
$('#currentBtn')?.addEventListener('click', () => setActivityScope('current'));
$('#historyBtn')?.addEventListener('click', () => setActivityScope('history'));
$('#activitySearch')?.addEventListener('input', (event) => {
  activityQuery = event.target.value;
  renderActivities();
});
$('#searchBtn')?.addEventListener('click', () => {
  activityQuery = $('#activitySearch').value;
  renderActivities();
});
$('#actZip')?.addEventListener('change', () => {
  const file = $('#actZip').files[0];
  $('#actZipName').textContent = file ? file.name : '未选择文件';
});
$('#presetBtn')?.addEventListener('click', () => {
  const preset = $('#presetBtn').textContent.trim().split(/\s*-\s*/);
  if (preset.length === 2) {
    $('#actStart').value = preset[0];
    $('#actEnd').value = preset[1];
  }
});
$('#managePresetBtn')?.addEventListener('click', () => {
  const current = $('#presetBtn').textContent.trim();
  const value = prompt('输入常用时段，例如 20:00-23:00', current.replace(/\s*-\s*/, '-'));
  if (!value) return;
  const match = /^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(value.trim());
  if (!match) { alert('格式不正确，请用 20:00-23:00'); return; }
  const start = match[1].padStart(5, '0');
  const end = match[2].padStart(5, '0');
  $('#presetBtn').textContent = `${start} - ${end}`;
  localStorage.setItem('chuxin-activity-preset', JSON.stringify([start, end]));
});
$$('[data-activity-close]').forEach((button) => button.addEventListener('click', () => closeLayer('activityLayer')));

$('#activityTable')?.addEventListener('click', async (event) => {
  const edit = event.target.closest('[data-edit]');
  if (edit) {
    const item = activities.find((row) => Number(row.id) === Number(edit.dataset.edit));
    if (item) openActivity(item);
    return;
  }
  const removeSave = event.target.closest('[data-remove-save]');
  if (removeSave) {
    if (!confirm('确定移除这个活动的存档吗？')) return;
    try {
      await api(`/api/chuxin/activities/${removeSave.dataset.removeSave}/save`, { method: 'DELETE' });
      await loadActivities();
    } catch (err) { alert(err.message); }
    return;
  }
  const remove = event.target.closest('[data-delete]');
  if (remove) {
    if (!confirm('确定删除这个活动吗？')) return;
    try {
      await api(`/api/chuxin/activities/${remove.dataset.delete}`, { method: 'DELETE' });
      await loadActivities();
    } catch (err) { alert(err.message); }
  }
});

$('#activityForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('activityError', '');
  const name = $('#actName').value.trim();
  const date = $('#actDate').value;
  if (!name || !date) { showError('activityError', '请填写活动名称和日期'); return; }
  const payload = {
    name,
    date,
    server: $('#actServer').value.trim(),
    startTime: $('#actStart').value,
    endTime: $('#actEnd').value,
  };
  const button = $('#activitySubmit');
  button.disabled = true;
  button.textContent = '保存中…';
  try {
    let id = editingActivityId;
    if (id) {
      await api(`/api/chuxin/activities/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } else {
      const result = await api('/api/chuxin/activities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      id = result.activity.id;
    }
    const file = $('#actZip').files[0];
    if (file) {
      $('#uploadProgress').hidden = false;
      $('#uploadBar').style.width = '0%';
      $('#uploadText').textContent = `上传存档 0% · ${file.name}`;
      await uploadActivitySave(id, file, (percent) => {
        $('#uploadBar').style.width = `${percent}%`;
        $('#uploadText').textContent = `上传存档 ${percent}% · ${file.name}`;
      });
    }
    closeLayer('activityLayer');
    await loadActivities();
  } catch (err) {
    showError('activityError', err.message);
    $('#uploadProgress').hidden = true;
  } finally {
    button.disabled = false;
    button.textContent = editingActivityId ? '保存修改' : '保存';
  }
});

$('#navActivities')?.addEventListener('click', () => switchView('activities'));
$('#navUsers')?.addEventListener('click', () => switchView('users'));
$('#navRequests')?.addEventListener('click', () => switchView('requests'));

$('#requestSearch')?.addEventListener('input', (event) => {
  requestQuery = event.target.value;
  renderRequests();
});
$('#requestSearchBtn')?.addEventListener('click', () => {
  requestQuery = $('#requestSearch').value;
  renderRequests();
});

$('#requestTable')?.addEventListener('click', async (event) => {
  const approve = event.target.closest('[data-request-approve]');
  if (approve) {
    const item = requests.find((row) => Number(row.id) === Number(approve.dataset.requestApprove));
    if (!item) return;
    if (!confirm(`确定通过「${item.account}」的注册申请吗？`)) return;
    try {
      await api(`/api/chuxin/requests/${item.id}/approve`, { method: 'POST' });
      await loadRequests();
    } catch (err) { alert(err.message); }
    return;
  }
  const reject = event.target.closest('[data-request-reject]');
  if (reject) {
    const item = requests.find((row) => Number(row.id) === Number(reject.dataset.requestReject));
    if (!item) return;
    if (!confirm(`确定拒绝「${item.account}」的注册申请吗？拒绝后信息不会保存。`)) return;
    try {
      await api(`/api/chuxin/requests/${item.id}/reject`, { method: 'POST' });
      await loadRequests();
    } catch (err) { alert(err.message); }
  }
});

$('#userSearch')?.addEventListener('input', (event) => {
  userQuery = event.target.value;
  renderUsers();
});
$('#userSearchBtn')?.addEventListener('click', () => {
  userQuery = $('#userSearch').value;
  renderUsers();
});
$$('[data-user-edit-close]').forEach((button) => button.addEventListener('click', () => closeLayer('userEditLayer')));

$('#userTable')?.addEventListener('click', async (event) => {
  const edit = event.target.closest('[data-user-edit]');
  if (edit) {
    const item = users.find((row) => Number(row.id) === Number(edit.dataset.userEdit));
    if (item) openUserEdit(item);
    return;
  }
  const status = event.target.closest('[data-user-status]');
  if (status) {
    const item = users.find((row) => Number(row.id) === Number(status.dataset.userStatus));
    if (!item) return;
    const next = item.status === 'disabled' ? 'active' : 'disabled';
    if (!confirm(next === 'disabled' ? `确定禁用「${item.account}」吗？` : `确定启用「${item.account}」吗？`)) return;
    try {
      await api(`/api/chuxin/accounts/${item.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next }),
      });
      await loadUsers();
    } catch (err) { alert(err.message); }
    return;
  }
  const reset = event.target.closest('[data-user-reset]');
  if (reset) {
    const item = users.find((row) => Number(row.id) === Number(reset.dataset.userReset));
    if (!item) return;
    const input = prompt(`为「${item.account}」设置新密码（留空自动生成）`);
    if (input === null) return;
    try {
      const result = await api(`/api/chuxin/accounts/${item.id}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: input.trim() }),
      });
      alert(`密码已重置：${result.password}`);
    } catch (err) { alert(err.message); }
    return;
  }
  const remove = event.target.closest('[data-user-delete]');
  if (remove) {
    const item = users.find((row) => Number(row.id) === Number(remove.dataset.userDelete));
    if (!item) return;
    if (!confirm(`确定删除用户「${item.account}」吗？`)) return;
    try {
      await api(`/api/chuxin/accounts/${item.id}`, { method: 'DELETE' });
      await loadUsers();
    } catch (err) { alert(err.message); }
  }
});

$('#userEditForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('userEditError', '');
  if (!editingUserId) return;
  const button = $('#userEditSubmit');
  button.disabled = true;
  button.textContent = '保存中…';
  try {
    await api(`/api/chuxin/accounts/${editingUserId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: $('#editDisplayName').value.trim(),
        teamCode: $('#editTeamCode').value.trim(),
        position: $('#editPosition').value.trim(),
        email: $('#editEmail').value.trim(),
        hmpId: $('#editHmpId').value.trim(),
      }),
    });
    closeLayer('userEditLayer');
    await loadUsers();
  } catch (err) {
    showError('userEditError', err.message);
  } finally {
    button.disabled = false;
    button.textContent = '保存';
  }
});

$('#accountBtn')?.addEventListener('click', openAdmin);
$$('[data-admin-close]').forEach((button) => button.addEventListener('click', () => closeLayer('adminLayer')));
$('#adminRefreshBtn')?.addEventListener('click', loadAdmins);

$('#adminSearch')?.addEventListener('input', (event) => {
  adminQuery = event.target.value;
  renderAdminTable();
});

$('#adminTabs')?.addEventListener('click', (event) => {
  const tab = event.target.closest('[data-role]');
  if (!tab) return;
  adminFilter = tab.dataset.role;
  $$('.cx-admin-tab').forEach((item) => item.classList.toggle('is-active', item === tab));
  renderAdminTable();
});

$('#adminBody')?.addEventListener('click', async (event) => {
  const change = event.target.closest('[data-change-password]');
  if (change) {
    closeLayer('adminLayer');
    openLayer('passwordLayer');
    return;
  }
  const edit = event.target.closest('[data-edit-admin]');
  if (edit) {
    const username = edit.dataset.editAdmin;
    const item = allRows().find((row) => row.username === username);
    if (!item) return;
    const displayName = prompt('修改显示名称', item.displayName || '');
    if (displayName === null) return;
    const password = prompt('设置新密码（留空不修改）', '');
    if (password === null) return;
    try {
      await api(`/api/chuxin/admins/${encodeURIComponent(username)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: displayName.trim(), password: password.trim() }),
      });
      await loadAdmins();
    } catch (err) { alert(err.message); }
    return;
  }
  const toggle = event.target.closest('[data-toggle-admin]');
  if (toggle) {
    const username = toggle.dataset.toggleAdmin;
    const next = toggle.dataset.status === 'disabled' ? 'approved' : 'disabled';
    const label = next === 'disabled' ? '停用' : '启用';
    if (!confirm(`确定${label}管理账号「${username}」吗？`)) return;
    try {
      await api(`/api/chuxin/admins/${encodeURIComponent(username)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next }),
      });
      await loadAdmins();
    } catch (err) { alert(err.message); }
    return;
  }
  const button = event.target.closest('[data-delete-admin]');
  if (!button) return;
  const username = button.dataset.deleteAdmin;
  if (!confirm(`确定删除管理账号「${username}」吗？`)) return;
  try {
    await api(`/api/chuxin/admins?username=${encodeURIComponent(username)}`, { method: 'DELETE' });
    await loadAdmins();
  } catch (err) {
    alert(err.message);
  }
});

async function openAddAdmin() {
  showError('addError', '');
  if (!users.length) {
    try { await loadUsers(); } catch { /* ignore */ }
  }
  const known = new Set(allRows().map((row) => row.username));
  const candidates = users.filter((item) => item.status !== 'disabled' && !known.has(item.account));
  const select = $('#newAdminAccount');
  select.innerHTML = candidates.length
    ? '<option value="">请选择用户</option>' + candidates.map((item) => `<option value="${escapeHtml(item.account)}">${escapeHtml(item.account)} · ${escapeHtml(item.displayName || item.account)} · QQ ${escapeHtml(item.qq || '—')}</option>`).join('')
    : '<option value="">暂无可添加的用户</option>';
  $('#addSubmit').disabled = candidates.length === 0;
  openLayer('addLayer');
}
$('#addAdminBtn')?.addEventListener('click', () => { openAddAdmin(); });
$$('[data-add-close]').forEach((button) => button.addEventListener('click', () => closeLayer('addLayer')));
$('#passwordBtn')?.addEventListener('click', () => openLayer('passwordLayer'));
$$('[data-password-close]').forEach((button) => button.addEventListener('click', () => closeLayer('passwordLayer')));

$('#logoutBtn')?.addEventListener('click', async () => {
  try { await api('/api/logout', { method: 'POST' }); } catch { /* ignore */ }
  location.replace('/login.html?platform=chuxin');
});

$('#addForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('addError', '');
  const username = $('#newAdminAccount').value.trim();
  if (!username) {
    showError('addError', '请选择要添加为管理的用户');
    return;
  }
  const button = $('#addSubmit');
  button.disabled = true;
  button.textContent = '添加中…';
  try {
    await api('/api/chuxin/admins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username }),
    });
    $('#addForm').reset();
    closeLayer('addLayer');
    await loadAdmins();
  } catch (err) {
    showError('addError', err.message);
  } finally {
    button.disabled = false;
    button.textContent = '添加为管理';
  }
});

$('#passwordForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('passwordError', '');
  const oldPassword = $('#oldPassword').value;
  const newPassword = $('#newPassword2').value;
  if (!oldPassword || !newPassword) {
    showError('passwordError', '请填写当前密码和新密码');
    return;
  }
  const button = $('#passwordSubmit');
  button.disabled = true;
  button.textContent = '保存中…';
  try {
    await api('/api/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPassword, newPassword }),
    });
    closeLayer('passwordLayer');
    $('#passwordForm').reset();
    alert('密码已修改');
  } catch (err) {
    showError('passwordError', err.message);
  } finally {
    button.disabled = false;
    button.textContent = '保存';
  }
});

(async () => {
  try {
    const response = await fetch('/api/me', { headers: { Accept: 'application/json' } });
    if (response.status === 401) { location.replace('/login.html?platform=chuxin'); return; }
    const data = await response.json().catch(() => ({}));
    if (!data.username) { location.replace('/login.html?platform=chuxin'); return; }
    if (data.platform !== 'chuxin') { location.replace('/'); return; }
    user = data;
    const name = data.displayName || data.username;
    $('#userName').textContent = name;
    $('#userRole').textContent = roleText(data.role);
    $('#userAvatar').textContent = name.slice(0, 1).toUpperCase();
    await loadAdmins();
    await loadActivities();
    await loadRequests();
  } catch {
    location.replace('/login.html?platform=chuxin');
  }
})();

// 跨过 24 点后自动把当天活动移入历史
let __lastActivityDay = todayString();
function __syncActivityDay() {
  const current = todayString();
  if (current === __lastActivityDay) return;
  __lastActivityDay = current;
  loadActivities();
}
setInterval(__syncActivityDay, 30000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) __syncActivityDay();
});