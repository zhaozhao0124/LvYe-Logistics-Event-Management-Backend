/* ==================================================================
   绿叶物流 · 活动管理平台 —— 前端逻辑
   （字段对应车队活动登记表：日期、活动名称、服务器、公里数、
     起点、终点、车位、车位图、路线图、登记人、两个完成勾选）
   ================================================================== */

'use strict';

const API = '/api/activities';
const APP_VERSION = '2026-12-25';
const MAX_UPLOAD_MB = 25;
const IMAGE_MAX_SIDE = 2560;
const IMAGE_QUALITY = 0.9;

const ICONS = {
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  road: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21 9 3M19 21 15 3"/><path d="M12 6v3M12 13v4"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 5.5-8 12-8 12s-8-6.5-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.6"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/></svg>',
  parking: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9.5 17V7h3.5a3 3 0 0 1 0 6H9.5"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-4.5-4.5L7 20"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5L20 7"/></svg>',
  circle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/></svg>',
  alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>',
};

const state = {
  user: null,
  activities: [],
  filter: 'all',
  query: '',
  sort: 'date-asc',
  editingId: null,
  images: { parking: [], route: [] },
  saving: false,
  trash: false,
  history: false,
  trashCount: 0,
  view: 'list',
  calendarMonth: '',
  batch: false,
  selected: new Set(),
  page: 1,
  pageSize: 20,
};

const currentRole = () => state.user?.role || 'viewer';
const isOwner = () => currentRole() === 'owner';
const canEdit = () => currentRole() === 'owner' || currentRole() === 'manager';
const isAdmin = canEdit;

const PLATFORM_SERVERS = {
  tmp: ['Simulation 1', 'Simulation 2', 'Simulation 3', 'Arcade', 'ProMods', 'Event Server'],
  haulmp: ['Europe 1', 'traffic 1', 'Events'],
};
let formPlatform = 'tmp';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

let searchTimer;

/* ------------------------------------------------------------------ */
/* 工具函数                                                            */
/* ------------------------------------------------------------------ */

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

const pad2 = (n) => String(n).padStart(2, '0');

function todayString() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function currentMonth() {
  return todayString().slice(0, 7);
}

function parseDate(value) {
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function weekdayOf(value) {
  const d = parseDate(value);
  return d ? WEEKDAYS[d.getDay()] : '';
}

function formatDateCN(value) {
  const d = parseDate(value);
  if (!d) return value || '—';
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${weekdayOf(value)}`;
}

function formatUpdated(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function isDone(item) {
  return Boolean(item.eventDone);
}

function isHistorical(item) {
  return !item.deletedAt && isDone(item) && Boolean(item.date) && item.date < todayString();
}

function historyActivities() {
  return state.activities.filter(isHistorical);
}

function statusOf(item) {
  if (item.deletedAt) return { label: '回收站', cls: 'cancelled' };
  if (item.status === 'draft') return { label: '草稿', cls: 'draft' };
  if (item.status === 'cancelled') return { label: '已取消', cls: 'cancelled' };
  if (isDone(item)) return { label: '已完成', cls: 'done' };
  return { label: '待执行', cls: 'planned' };
}

/* ------------------------------------------------------------------ */
/* 接口                                                                */
/* ------------------------------------------------------------------ */

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    ...options,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (res.status === 401) {
    location.replace('/login.html');
    throw new Error('登录已过期，请重新登录');
  }
  if (!res.ok) throw new Error((data && data.error) || `请求失败（${res.status}）`);
  return data;
}

/* ------------------------------------------------------------------ */
/* 提示                                                                */
/* ------------------------------------------------------------------ */

function toast(message, type = 'success') {
  const wrap = $('#toastWrap');
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.innerHTML = `${type === 'success' ? ICONS.check : ICONS.alert}<span>${esc(message)}</span>`;
  wrap.appendChild(node);
  setTimeout(() => {
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), 220);
  }, 2600);
}

/* ------------------------------------------------------------------ */
/* 数据加载与统计                                                      */
/* ------------------------------------------------------------------ */

async function loadActivities({ silent = false } = {}) {
  try {
    const data = await api(state.trash ? `${API}?trash=1` : API);
    state.activities = Array.isArray(data?.activities) ? data.activities : [];
    state.trashCount = Number(data?.trashCount) || 0;
    state.page = 1;
    state.selected.clear();
    updateTrashBadge();
    renderAll();
    window.dispatchEvent(new Event('gl:activities-changed'));
  } catch (err) {
    if (!silent) toast(`读取活动数据失败：${err.message}`, 'error');
  }
}

function renderAll() {
  renderStats();
  renderList();
  $('#historyBtn')?.classList.toggle('is-active', state.history);
  const filters = $('#statusFilters');
  if (filters) filters.hidden = state.history;
  if (!$('#calendarLayer')?.hidden) renderCalendar();
  updateBatchBar();
  updateTrashBadge();
}

function updateTrashBadge() {
  const badge = $('#trashBadge');
  if (!badge) return;
  badge.textContent = String(state.trashCount || 0);
  badge.hidden = !(state.trashCount > 0);
  $('#trashBtn')?.classList.toggle('is-active', state.trash);
}

function setText(selector, value) {
  const el = $(selector);
  if (el) el.textContent = String(value);
}

function renderStats() {
  const all = state.activities;
  const active = all.filter((item) => !isHistorical(item));
  const month = currentMonth();
  const thisMonth = all.filter((item) => (item.date || '').startsWith(month)).length;
  const pending = active.filter((item) => !isDone(item)).length;
  const done = all.filter((item) => isDone(item)).length;
  const activeDone = active.filter((item) => isDone(item)).length;

  setText('#statTotal', all.length);
  setText('#statMonth', thisMonth);
  setText('#statPending', pending);
  setText('#statDone', done);
  setText('#historyCount', historyActivities().length);

  setText('#countAll', active.length);
  setText('#countPending', pending);
  setText('#countDone', activeDone);
}

/* ------------------------------------------------------------------ */
/* 列表渲染                                                            */
/* ------------------------------------------------------------------ */

function visibleActivities() {
  const q = state.query.trim().toLowerCase();
  let list = state.activities.filter((item) => !isHistorical(item));

  if (state.filter === 'pending') list = list.filter((item) => !isDone(item));
  if (state.filter === 'done') list = list.filter((item) => isDone(item));

  if (q) {
    list = list.filter((item) => [
      item.name, item.server, item.startPoint, item.endPoint, item.registrar, item.parkingSlot, item.yy, item.date, item.notes,
    ].some((field) => String(field || '').toLowerCase().includes(q)));
  }

  list.sort((a, b) => {
    if (state.sort === 'created-desc') return String(b.createdAt).localeCompare(String(a.createdAt));
    const ta = parseDate(a.date)?.getTime() || 0;
    const tb = parseDate(b.date)?.getTime() || 0;
    return state.sort === 'date-desc' ? tb - ta : ta - tb;
  });

  return list;
}

function thumbTemplate(src, label, full = src) {
  if (!src) {
    return `<div class="thumb is-empty">
        <span class="thumb-empty-text">${ICONS.image}未上传${esc(label)}</span>
      </div>`;
  }
  return `<button type="button" class="thumb" data-img="${esc(full)}" data-label="${esc(label)}" aria-label="查看${esc(label)}大图">
      <img src="${esc(src)}" alt="${esc(label)}" loading="lazy">
      <span class="thumb-label">${esc(label)}</span>
    </button>`;
}

function cardTemplate(item) {
  const d = parseDate(item.date);
  const day = d ? pad2(d.getDate()) : '--';
  const monthLabel = d ? `${d.getMonth() + 1} 月` : '';
  const isToday = item.date === todayString();
  const completed = isDone(item);
  const status = statusOf(item);
  const parkingMaps = Array.isArray(item.parkingMaps) ? item.parkingMaps : [];
  const routeMaps = Array.isArray(item.routeMaps) ? item.routeMaps : [];
  const parkingThumbs = Array.isArray(item.parkingThumbs) ? item.parkingThumbs : [];
  const routeThumbs = Array.isArray(item.routeThumbs) ? item.routeThumbs : [];
  const hasImages = parkingMaps.length || routeMaps.length;
  const checked = state.selected.has(item.id) ? ' checked' : '';

  const distance = item.distanceKm ? `${item.distanceKm} km` : '公里数待定';
  const route = (item.startPoint || item.endPoint)
    ? `${item.startPoint || '起点待定'} → ${item.endPoint || '终点待定'}`
    : '起终点待定';

  return `
    <article class="card${state.batch ? ' selectable' : ''}" data-id="${esc(item.id)}">
      ${state.batch ? `<label class="card-check"><input type="checkbox" data-select="${esc(item.id)}"${checked}></label>` : ''}
      <div class="card-main">
        <div class="card-top">
          <div class="date-chip${isToday ? ' is-today' : ''}${completed ? ' is-done' : ''}">
            <span class="m">${esc(monthLabel)}</span>
            <span class="d">${esc(day)}</span>
            <span class="w">${isToday ? '今天' : esc(weekdayOf(item.date))}</span>
          </div>
          <div class="card-title">
            <h3>${esc(item.name)}</h3>
            <p>${item.server
              ? `<span class="server-tag">${esc(item.server)}</span>`
              : '<span class="muted">服务器未指定</span>'}</p>
          </div>
          <span class="pill ${status.cls}">${esc(status.label)}</span>
        </div>

        <div class="meta-list">
          <div class="meta-row">${ICONS.road}<span>${esc(distance)}</span></div>
          <div class="meta-row">${ICONS.pin}<span>${esc(route)}</span></div>
          ${(item.departTime || item.yy)
            ? `<div class="meta-row">${ICONS.clock}<span>${[
                item.departTime ? `${esc(item.departTime)} 发车` : '',
                item.yy ? `YY ${esc(item.yy)}` : '',
              ].filter(Boolean).join(' · ')}</span></div>`
            : ''}
          ${item.parkingSlot
            ? `<div class="meta-row">${ICONS.parking}<span title="${esc(item.parkingSlot)}">车位 ${esc(item.parkingSlot)}</span></div>`
            : ''}
          <div class="meta-row">${ICONS.user}<span>${item.registrar ? `登记人 ${esc(item.registrar)}` : '未填写登记人'}</span></div>
        </div>

        ${hasImages
          ? `<div class="thumbs">
               ${thumbTemplate(parkingThumbs[0] || parkingMaps[0], '车位图', parkingMaps[0])}
               ${thumbTemplate(routeThumbs[0] || routeMaps[0], '路线图', routeMaps[0])}
               ${(parkingMaps.length + routeMaps.length) > 2
                 ? `<span class="thumb-more">共 ${parkingMaps.length + routeMaps.length} 张</span>`
                 : ''}
             </div>`
          : `<div class="thumbs-empty">${ICONS.image}<span>未上传车位图 / 路线图</span></div>`}
      </div>

      ${state.trash || isAdmin()
        ? `<div class="card-foot">
             ${state.trash
               ? `<div class="card-actions">
                    <button type="button" class="btn-mini-primary" data-action="restore" data-id="${esc(item.id)}">恢复</button>
                    <button type="button" class="btn-mini-danger" data-action="purge" data-id="${esc(item.id)}">彻底删除</button>
                  </div>`
               : `<div class="card-actions">
                    <button type="button" class="icon-action" data-action="edit" data-id="${esc(item.id)}" title="编辑" aria-label="编辑">${ICONS.edit}</button>
                    <button type="button" class="icon-action del" data-action="delete" data-id="${esc(item.id)}" title="移入回收站" aria-label="删除">${ICONS.trash}</button>
                  </div>`}
           </div>`
        : ''}
    </article>`;
}

function renderList() {
  const listEl = $('#list');
  const empty = $('#emptyState');
  const historyView = $('#historyView');
  if (state.history) {
    listEl.hidden = true;
    empty.hidden = true;
    const moreBtn = $('#loadMoreBtn');
    if (moreBtn) moreBtn.hidden = true;
    if (historyView) historyView.hidden = false;
    renderHistoryView();
    return;
  }
  if (historyView) historyView.hidden = true;
  const items = visibleActivities();
  const shown = items.slice(0, state.page * state.pageSize);

  const moreBtn = $('#loadMoreBtn');
  if (moreBtn) moreBtn.hidden = items.length <= shown.length;

  if (!items.length) {
    listEl.innerHTML = '';
    listEl.hidden = true;
    empty.hidden = false;
    const filtering = state.activities.length > 0;
    setText('#emptyTitle', filtering ? '没有符合条件的活动' : (state.trash ? '回收站是空的' : '还没有活动记录'));
    setText('#emptyText', filtering
      ? '换个关键词，或清空筛选条件再看看。'
      : (state.trash ? '删除的活动会先放在这里，可以恢复。' : '点击「新增活动」，把第一场车队活动的信息登记进来。'));
    const addBtn = $('#emptyAddBtn');
    if (addBtn) {
      addBtn.hidden = state.trash;
      addBtn.textContent = filtering ? '清空筛选条件' : '新增活动';
    }
    return;
  }

  listEl.hidden = false;
  empty.hidden = true;

  const groups = new Map();
  for (const item of shown) {
    const key = (item.date || '').slice(0, 7) || '未填日期';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const keys = Array.from(groups.keys()).sort().reverse();
  listEl.innerHTML = keys.map((key) => {
    const rows = groups.get(key);
    const [year, month] = key.split('-');
    const heading = month ? `${year} 年 ${Number(month)} 月` : '日期待补充';
    return `
      <section class="month-block">
        <header class="month-head">
          <h2>${esc(heading)}</h2>
          <span>${rows.length} 场活动</span>
        </header>
        <div class="grid">${rows.map(cardTemplate).join('')}</div>
      </section>`;
  }).join('');
}

function renderHistoryView() {
  const view = $('#historyView');
  if (!view) return;
  const q = state.query.trim().toLowerCase();
  let items = historyActivities();
  if (q) {
    items = items.filter((item) => [
      item.name, item.server, item.startPoint, item.endPoint, item.registrar, item.parkingSlot, item.yy, item.date, item.notes,
    ].some((field) => String(field || '').toLowerCase().includes(q)));
  }
  items.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)));

  const rows = items.map((item) => `
    <tr class="history-row" data-history-open="${esc(item.id)}" tabindex="0" role="button" aria-label="查看 ${esc(item.name)} 详情">
      <td class="history-date">${esc(item.date || '—')}<small>${esc(formatDateCN(item.date))}</small></td>
      <td class="history-name"><strong>${esc(item.name)}</strong><small>${esc(item.server || '服务器未指定')}</small></td>
      <td>${esc(item.server || '—')}</td>
      <td>${esc(item.startPoint || '—')} → ${esc(item.endPoint || '—')}</td>
      <td>${esc(item.departTime || '—')}</td>
      <td>${esc(item.registrar || '—')}</td>
      <td><span class="pill done">已完成</span></td>
    </tr>`).join('');

  view.innerHTML = `
    <div class="history-head">
      <div>
        <h2>历史活动</h2>
        <p>已完成且过了活动当天 24 点的活动，共 ${items.length} 场</p>
      </div>
      <button type="button" class="btn ghost" data-history-back>返回活动列表</button>
    </div>
    ${items.length ? `
      <div class="history-table-wrap">
        <table class="history-table">
          <thead>
            <tr><th>日期</th><th>活动</th><th>服务器</th><th>起点 → 终点</th><th>发车</th><th>登记人</th><th>状态</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>` : `<div class="empty history-empty"><h3>还没有历史活动</h3><p>已完成的活动会在当天 24 点后自动移到这里。</p></div>`}
  `;
}

/* ------------------------------------------------------------------ */
/* 详情抽屉                                                            */
/* ------------------------------------------------------------------ */

let drawerId = null;

function infoItem(key, value) {
  return `<div class="info-item">
      <div class="k">${esc(key)}</div>
      <div class="v${value ? '' : ' empty-val'}">${esc(value || '未填写')}</div>
    </div>`;
}

function openDrawer(id) {
  const item = state.activities.find((row) => row.id === id);
  if (!item) return;
  drawerId = id;
  const status = statusOf(item);

  const mapBlock = (list, thumbs, label) => {
    const imgs = Array.isArray(list) ? list : [];
    const smalls = Array.isArray(thumbs) ? thumbs : [];
    if (!imgs.length) return `<div class="map-empty">${ICONS.image}暂未上传${esc(label)}</div>`;
    return `<div class="map-group">
        <div class="map-cap"><strong>${esc(label)}</strong><span>${imgs.length} 张</span></div>
        <div class="map-grid">
          ${imgs.map((src, index) => `<button type="button" data-img="${esc(src)}" data-label="${esc(item.name)} · ${esc(label)} ${index + 1}" aria-label="查看${esc(label)}大图">
              <img src="${esc(smalls[index] || src)}" alt="${esc(label)}" loading="lazy">
            </button>`).join('')}
        </div>
      </div>`;
  };

  const toggle = (field, title, desc) => `
    <button type="button" class="toggle-card${item[field] ? ' is-on' : ''}" data-toggle="${field}" data-id="${esc(item.id)}">
      <span class="toggle-icon">${item[field] ? ICONS.check : ICONS.circle}</span>
      <span class="toggle-text"><strong>${esc(title)}</strong><small>${esc(desc)}</small></span>
      <span class="toggle-state">${item[field] ? '已完成' : '未完成'}</span>
    </button>`;

  $('#drawerContent').innerHTML = `
    <div class="drawer-head">
      <div class="grow">
        <div class="sub">
          <span class="pill ${status.cls}">${esc(status.label)}</span>
          <span>${esc(formatDateCN(item.date))}</span>
        </div>
        <h2 id="drawerTitle">${esc(item.name)}</h2>
        <div class="sub">${item.server ? esc(item.server) : '服务器未指定'} · ${esc(item.startPoint || '起点待定')} → ${esc(item.endPoint || '终点待定')}</div>
      </div>
      ${!item.deletedAt && item.status === 'published'
        ? `<button type="button" class="icon-btn" data-share="${esc(item.id)}" title="复制分享链接" aria-label="复制分享链接">
             <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/></svg>
           </button>`
        : ''}
      <button type="button" class="icon-btn" data-drawer-close aria-label="关闭详情">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </div>

    <div class="drawer-body">
      <div class="info-grid">
        ${infoItem('活动日期', formatDateCN(item.date))}
        ${infoItem('服务器', item.server)}
        ${infoItem('发车时间', item.departTime)}
        ${infoItem('YY 号', item.yy)}
        ${infoItem('公里数', item.distanceKm ? `${item.distanceKm} km` : '')}
        ${infoItem('车位号', item.parkingSlot)}
        ${infoItem('起点', item.startPoint)}
        ${infoItem('终点', item.endPoint)}
        ${infoItem('登记人', item.registrar)}
        ${infoItem('活动状态', status.label)}
        ${infoItem('最近更新', formatUpdated(item.updatedAt))}
      </div>

      <div>
        <h4 class="section-title">完成情况</h4>
        <div class="toggle-list">
          ${isAdmin()
            ? toggle('eventDone', '活动是否完成', '活动是否已经顺利结束')
              + (item.eventDoneManual
                ? '<button type="button" class="auto-reset" data-toggle="eventDoneManual" data-id="' + esc(item.id) + '">改为自动判断</button>'
                : '')
            : `<div class="toggle-card${item.eventDone ? ' is-on' : ''}">
                 <span class="toggle-icon">${item.eventDone ? ICONS.check : ICONS.circle}</span>
                 <span class="toggle-text"><strong>活动是否完成</strong><small>${item.eventDone ? '活动已顺利结束' : '活动尚未完成'}</small></span>
                 <span class="toggle-state">${item.eventDone ? '已完成' : '未完成'}</span>
               </div>`}
        </div>
      </div>

      <div>
        <h4 class="section-title">车位图 / 路线图</h4>
        <div class="map-list">
          ${mapBlock(item.parkingMaps, item.parkingThumbs, '车位图')}
          ${mapBlock(item.routeMaps, item.routeThumbs, '路线图')}
        </div>
      </div>

      <div>
        <h4 class="section-title">备注说明</h4>
        <div class="notes-box">${item.notes ? esc(item.notes) : '<span class="faint">暂无备注</span>'}</div>
      </div>

      ${item.deletedAt
        ? `<div class="drawer-foot">
             <button type="button" class="btn primary" data-action="restore" data-id="${esc(item.id)}">恢复活动</button>
             <button type="button" class="btn danger" data-action="purge" data-id="${esc(item.id)}">彻底删除</button>
           </div>`
        : isAdmin()
          ? `<div class="drawer-foot">
               <button type="button" class="btn ghost" data-action="edit" data-id="${esc(item.id)}">${ICONS.edit}编辑活动</button>
               <button type="button" class="btn danger" data-action="delete" data-id="${esc(item.id)}">${ICONS.trash}移入回收站</button>
             </div>`
          : ''}
    </div>`;

  $('#drawerLayer').hidden = false;
  document.body.style.overflow = 'hidden';
  $('.drawer')?.scrollTo({ top: 0 });
}

function closeDrawer() {
  if ($('#drawerLayer').hidden) return;
  $('#drawerLayer').hidden = true;
  drawerId = null;
  if ($('#formLayer').hidden) document.body.style.overflow = '';
}

/* ------------------------------------------------------------------ */
/* 图片上传                                                            */
/* ------------------------------------------------------------------ */

async function prepareImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件');
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
    throw new Error(`图片不能超过 ${MAX_UPLOAD_MB}MB`);
  }

  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bitmap = await createImageBitmap(file);
  }

  const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);

  const thumbScale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = Math.max(1, Math.round(bitmap.width * thumbScale));
  thumbCanvas.height = Math.max(1, Math.round(bitmap.height * thumbScale));
  const thumbCtx = thumbCanvas.getContext('2d');
  thumbCtx.fillStyle = '#ffffff';
  thumbCtx.fillRect(0, 0, thumbCanvas.width, thumbCanvas.height);
  thumbCtx.imageSmoothingQuality = 'high';
  thumbCtx.drawImage(bitmap, 0, 0, thumbCanvas.width, thumbCanvas.height);

  if (typeof bitmap.close === 'function') bitmap.close();

  return {
    full: canvas.toDataURL('image/jpeg', IMAGE_QUALITY),
    thumb: thumbCanvas.toDataURL('image/jpeg', 0.72),
  };
}

function paintDrop(slot) {
  const node = $(`.drop[data-slot="${slot}"]`);
  if (!node) return;
  const items = state.images[slot] || [];
  const grid = $('[data-thumbs]', node);
  const empty = $('.drop-empty', node);
  const badge = $('.drop-badge', node);

  grid.innerHTML = items.map((item, index) => `
    <div class="thumb-item">
      <img src="${esc(item.thumb || item.url)}" alt="">
      <button type="button" data-remove="${index}" aria-label="移除图片">×</button>
    </div>`).join('');

  empty.hidden = items.length > 0;
  node.classList.toggle('has-image', items.length > 0);
  badge.hidden = items.length === 0;
  badge.textContent = items.length ? `已上传 ${items.length} 张` : '';
}

async function handleFiles(slot, fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const node = $(`.drop[data-slot="${slot}"]`);
  node?.classList.add('is-dragover');

  try {
    for (const file of files) {
      if (state.images[slot].length >= 6) {
        toast('每类最多 6 张图片', 'error');
        break;
      }
      const prepared = await prepareImage(file);
      state.images[slot].push({ url: prepared.full, thumb: prepared.thumb });
    }
    paintDrop(slot);
    toast('图片已就绪，保存后自动上传');
  } catch (err) {
    toast(err.message || '图片处理失败，请换一张试试', 'error');
  } finally {
    node?.classList.remove('is-dragover');
  }
}

function bindDrops() {
  $$('.drop').forEach((node) => {
    const slot = node.dataset.slot;
    const input = $('input[type="file"]', node);

    node.addEventListener('click', (event) => {
      if (event.target.closest('[data-remove]')) return;
      input.click();
    });

    node.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        input.click();
      }
    });

    input.addEventListener('change', () => {
      handleFiles(slot, input.files);
      input.value = '';
    });

    ['dragenter', 'dragover'].forEach((type) => {
      node.addEventListener(type, (event) => {
        event.preventDefault();
        node.classList.add('is-dragover');
      });
    });
    ['dragleave', 'dragend'].forEach((type) => {
      node.addEventListener(type, () => node.classList.remove('is-dragover'));
    });
    node.addEventListener('drop', (event) => {
      event.preventDefault();
      node.classList.remove('is-dragover');
      handleFiles(slot, event.dataTransfer?.files);
    });

    $('[data-thumbs]', node).addEventListener('click', (event) => {
      const button = event.target.closest('[data-remove]');
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      state.images[slot].splice(Number(button.dataset.remove), 1);
      paintDrop(slot);
    });
  });
}

/* ------------------------------------------------------------------ */
/* 表单                                                                */
/* ------------------------------------------------------------------ */

let nameSuggestTimer = null;
let nameSuggestItems = [];

function hideNameSuggest() {
  const box = $('#nameSuggest');
  if (!box) return;
  box.hidden = true;
  box.innerHTML = '';
  nameSuggestItems = [];
}

async function searchTmpName(query) {
  if (query.length < 2) {
    hideNameSuggest();
    return;
  }
  try {
    const data = await api(`/api/tmp-search?q=${encodeURIComponent(query)}`);
    if ($('#f-name').value.trim() !== query) return;
    const items = Array.isArray(data.items) ? data.items : [];
    nameSuggestItems = items;
    const box = $('#nameSuggest');
    if (!items.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.innerHTML = items.map((item, index) => `<button type="button" data-name-index="${index}">
      <strong>${esc(item.name)}</strong>${item.vtc ? `<span class="sep">·</span><span>${esc(item.vtc)}</span>` : ''}
    </button>`).join('');
    box.hidden = false;
  } catch {
    hideNameSuggest();
  }
}

async function fillRegistrarOptions(current = '') {
  const select = $('#f-registrar');
  if (!select) return;
  select.innerHTML = '<option value="">未选择</option>';
  try {
    const data = await api('/api/registrars');
    const members = Array.isArray(data.members)
      ? data.members
      : (Array.isArray(data.names) ? data.names.map((name) => ({ name, role: 'manager' })) : []);
    const owners = members.filter((item) => item.role === 'owner');
    const managers = members.filter((item) => item.role !== 'owner');
    const names = new Set(members.map((item) => item.name));
    if (current) names.add(current);

    let html = '';
    if (owners.length) {
      html += `<optgroup label="主管理">${owners
        .map((item) => `<option value="${esc(item.name)}">${esc(item.name)}</option>`)
        .join('')}</optgroup>`;
    }
    if (managers.length) {
      html += `<optgroup label="管理">${managers
        .map((item) => `<option value="${esc(item.name)}">${esc(item.name)}</option>`)
        .join('')}</optgroup>`;
    }
    if (current && !members.some((item) => item.name === current)) {
      html += `<optgroup label="其他"><option value="${esc(current)}">${esc(current)}</option></optgroup>`;
    }
    select.innerHTML += html;
    select.value = current && names.has(current) ? current : '';
  } catch {
    if (current) {
      select.innerHTML += `<option value="${esc(current)}">${esc(current)}</option>`;
      select.value = current;
    }
  }
}

function setYyValue(value, fallback = '') {
  const select = $('#f-yy');
  if (!select) return;
  const target = String(value || '').trim() || fallback;
  if (target && ![...select.options].some((option) => option.value === target)) {
    const option = document.createElement('option');
    option.value = target;
    option.textContent = target;
    select.appendChild(option);
  }
  select.value = target;
}

async function fillTmpEventDetails(id) {
  try {
    const data = await api(`/api/tmp-event/${encodeURIComponent(id)}`);
    const event = data.event || {};
    const date = event.startAt ? new Date(`${String(event.startAt).replace(' ', 'T')}Z`) : null;
    if (date && !Number.isNaN(date.getTime())) {
      $('#f-date').value = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
      $('#f-departTime').value = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
    }
    if (event.server) {
      const nextPlatform = platformServers('haulmp').includes(event.server) ? 'haulmp' : 'tmp';
      if (nextPlatform !== formPlatform) setPlatform(nextPlatform, false);
      $('#f-server').value = event.server;
    }
    if (event.startPoint) $('#f-startPoint').value = event.startPoint;
    if (event.endPoint) $('#f-endPoint').value = event.endPoint;
    toast('已自动填入活动日期、时间、服务器和路线');
  } catch (err) {
    toast(`TMP 详情没填上：${err.message}`, 'error');
  }
}

function platformServers(platform) {
  return (PLATFORM_SERVERS[platform] || PLATFORM_SERVERS.tmp).slice();
}

function setPlatform(platform, keepServer = true) {
  const previousPlatform = formPlatform;
  formPlatform = platform === 'haulmp' ? 'haulmp' : 'tmp';
  const options = platformServers(formPlatform);
  const input = $('#f-server');
  if (input) {
    const current = input.value.trim();
    if (!keepServer) {
      input.value = '';
    } else if (current && platformServers(previousPlatform).includes(current) && !options.includes(current)) {
      // Clear a preset from the previous platform, but keep manually entered servers.
      input.value = '';
    }
  }
  const list = $('#f-server-options');
  if (list) {
    list.innerHTML = options.map((name) => `<option value="${esc(name)}"></option>`).join('');
  }
  $$('#platformTabs .platform-tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.platform === formPlatform);
  });
}

function openForm(item = null) {
  const form = $('#activityForm');
  form.reset();
  state.editingId = item?.id || null;
  state.images = {
    parking: (item?.parkingMaps || []).map((url, index) => ({
      url, thumb: (item.parkingThumbs || [])[index] || url,
    })),
    route: (item?.routeMaps || []).map((url, index) => ({
      url, thumb: (item.routeThumbs || [])[index] || url,
    })),
  };

  $('#formTitle').textContent = item ? '编辑活动' : '新增活动';
  $('#submitBtn').textContent = item ? '保存修改' : '保存活动';
  $('#formHint').classList.remove('error');
  $('#formHint').innerHTML = '带 <b>*</b> 为必填项';

  const setValue = (name, value) => {
    const field = form.elements.namedItem(name);
    if (field) field.value = value ?? '';
  };

  const haulServers = platformServers('haulmp');
  const savedPlatform = item && ['tmp', 'haulmp'].includes(item.platform) ? item.platform : '';
  setPlatform(savedPlatform || (item && haulServers.includes(String(item.server || '')) ? 'haulmp' : 'tmp'), false);

  setValue('name', item?.name || '');
  setValue('date', item?.date || todayString());
  setValue('server', item?.server || '');
  setValue('departTime', item?.departTime || '');
  setYyValue(item?.yy || '', item ? '' : '246152');
  setValue('distanceKm', item?.distanceKm || '');
  const rawSlot = String(item?.parkingSlot || '');
  const slotMatch = /^([A-Da-d])\s*(\S.*)$/.exec(rawSlot);
  if (slotMatch) {
    setValue('slotPrefix', slotMatch[1].toUpperCase());
    setValue('slotNumber', slotMatch[2].trim());
  } else {
    setValue('slotPrefix', '');
    setValue('slotNumber', rawSlot);
  }
  renderSlotPreview();
  setValue('startPoint', item?.startPoint || '');
  setValue('endPoint', item?.endPoint || '');
  fillRegistrarOptions(item?.registrar || '');
  setValue('notes', item?.notes || '');
  setValue('status', item?.status || 'published');
  hideNameSuggest();

  $$('.field input, .field textarea', form).forEach((el) => el.classList.remove('invalid'));
  paintDrop('parking');
  paintDrop('route');


  $('#formLayer').hidden = false;
  document.body.style.overflow = 'hidden';
  setTimeout(() => $('#f-name').focus(), 60);
}

function closeForm(force = false) {
  if (state.saving && !force) return;
  if ($('#formLayer').hidden) return;
  $('#formLayer').hidden = true;
  state.editingId = null;
  state.images = { parking: [], route: [] };
  if ($('#drawerLayer').hidden) document.body.style.overflow = '';
  $('#activityForm').reset();
}

function renderSlotPreview() {
  const preview = $('#slotPreview');
  if (!preview) return;
  const prefix = $('#f-slotPrefix')?.value || '';
  const number = $('#f-parkingSlot')?.value.trim() || '';
  const value = `${prefix}${number}`;
  preview.innerHTML = value ? `车位号：<b>${esc(value)}</b>` : '车位号：未填写';
}

function collectPayload() {
  const form = $('#activityForm');
  const field = (name) => String(form.elements.namedItem(name)?.value ?? '').trim();

  return {
    name: field('name'),
    date: field('date'),
    platform: formPlatform,
    server: field('server'),
    departTime: field('departTime'),
    yy: field('yy'),
    distanceKm: field('distanceKm') ? Number(field('distanceKm')) : 0,
    parkingSlot: `${field('slotPrefix')}${field('slotNumber')}`.trim(),
    startPoint: field('startPoint'),
    endPoint: field('endPoint'),
    registrar: field('registrar'),
    notes: field('notes'),
    status: field('status') || 'published',
    parkingMaps: state.images.parking.map((item) => item.url),
    parkingThumbs: state.images.parking.map((item) => item.thumb || item.url),
    routeMaps: state.images.route.map((item) => item.url),
    routeThumbs: state.images.route.map((item) => item.thumb || item.url),
  };
}

function markInvalid(name, message) {
  const input = $(`#f-${name}`);
  if (input) {
    input.classList.add('invalid');
    input.focus();
  }
  const hint = $('#formHint');
  hint.textContent = message;
  hint.classList.add('error');
  setTimeout(() => input?.classList.remove('invalid'), 3000);
}

async function submitForm(event) {
  event.preventDefault();
  if (state.saving) return;

  const payload = collectPayload();
  if (!payload.name) return markInvalid('name', '请填写活动名称');
  if (!payload.date) return markInvalid('date', '请选择活动日期');

  const conflict = state.activities.find((row) => row.id !== state.editingId
    && !row.deletedAt
    && row.status !== 'cancelled'
    && row.date === payload.date
    && String(row.departTime || '') === String(payload.departTime || ''));
  if (conflict) {
    const ok = await confirmDialog({
      title: '时间冲突',
      text: `${payload.date} ${payload.departTime || '（未填时间）'} 已经有活动「${conflict.name}」，仍要保存吗？`,
      okText: '仍然保存',
    });
    if (!ok) return;
  }

  state.saving = true;
  const button = $('#submitBtn');
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = '保存中…';

  try {
    if (state.editingId) {
      await api(`${API}/${encodeURIComponent(state.editingId)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      toast('活动已更新');
    } else {
      await api(API, { method: 'POST', body: JSON.stringify(payload) });
      toast('活动已登记');
    }
    $('#formLayer').hidden = true;
    state.editingId = null;
    state.images = { parking: [], route: [] };
    $('#activityForm').reset();
    document.body.style.overflow = '';
    await loadActivities();
    if (drawerId && state.activities.some((row) => row.id === drawerId)) openDrawer(drawerId);
    if (drawerId && !state.activities.some((row) => row.id === drawerId)) closeDrawer();
  } catch (err) {
    toast(err.message, 'error');
    const hint = $('#formHint');
    hint.textContent = err.message;
    hint.classList.add('error');
  } finally {
    state.saving = false;
    button.disabled = false;
    button.textContent = originalText;
  }
}

/* ------------------------------------------------------------------ */
/* 勾选切换                                                            */
/* ------------------------------------------------------------------ */

async function toggleFlag(id, field) {
  const item = state.activities.find((row) => row.id === id);
  if (!item) return;
  const next = !item[field];

  try {
    const data = await api(`${API}/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ [field]: next }),
    });
    if (field === 'eventDoneManual') {
      await loadActivities();
      if (drawerId === id) openDrawer(id);
      toast('已改为自动判断，日期过后会自动完成');
      return;
    }
    Object.assign(item, data.activity);
    renderAll();
    if (drawerId === id) openDrawer(id);
    toast(next ? '已标记：活动完成' : '已取消：活动完成');
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* 删除                                                                */
/* ------------------------------------------------------------------ */

let confirmResolver = null;

function confirmDialog({ title, text, okText = '删除' }) {
  $('#confirmTitle').textContent = title;
  $('#confirmText').textContent = text;
  $('#confirmOk').textContent = okText;
  $('#confirmLayer').hidden = false;
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

function settleConfirm(result) {
  $('#confirmLayer').hidden = true;
  if (confirmResolver) {
    confirmResolver(result);
    confirmResolver = null;
  }
}

async function deleteActivity(id) {
  const item = state.activities.find((row) => row.id === id);
  if (!item) return;

  const ok = await confirmDialog({
    title: '移入回收站？',
    text: `「${item.name}」会先放进回收站，可以在回收站里恢复。`,
    okText: '移入回收站',
  });
  if (!ok) return;

  try {
    await api(`${API}/${encodeURIComponent(id)}`, { method: 'DELETE' });
    toast('已移入回收站');
    if (drawerId === id) closeDrawer();
    await loadActivities();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* 大图预览                                                            */
/* ------------------------------------------------------------------ */

function openLightbox(src, label) {
  if (!src) return;
  const img = $('#lightboxImg');
  img.src = src;
  img.alt = label || '图片';
  $('#lightbox').classList.remove('is-zoomed');
  $('#lightboxCap').innerHTML = `${esc(label || '')} <a href="${esc(src)}" target="_blank" rel="noopener">查看原图</a>`;
  $('#lightbox').hidden = false;
}

function closeLightbox() {
  $('#lightbox').hidden = true;
  $('#lightboxImg').removeAttribute('src');
}

/* ------------------------------------------------------------------ */
/* 账号管理（管理员）                                                  */
/* ------------------------------------------------------------------ */

let adminUsers = [];
let adminQuery = '';
let adminTab = 'approved';
let adminPage = 1;
let adminPageSize = 20;
let adminSearchTimer;
let adminRefreshTimer;

function setPendingBadge(count) {
  const badge = $('#pendingBadge');
  if (!badge) return;
  badge.textContent = String(count);
  badge.hidden = !count;
}

async function refreshPending() {
  if (!isOwner() || !state.user?.authEnabled) return;
  try {
    const data = await api('/api/admin/users');
    adminUsers = data.users || [];
    setPendingBadge((data.pending || 0) + (data.resets || 0));
  } catch {
    /* 静默失败，不打扰用户 */
  }
}

async function loadAdminUsers() {
  try {
    const data = await api('/api/admin/users');
    adminUsers = data.users || [];
    setPendingBadge((data.pending || 0) + (data.resets || 0));
    renderAdmin();
  } catch (err) {
    $('#adminBody').innerHTML = `<div class="admin-empty">${esc(err.message)}</div>`;
  }
}

function pendingRow(user) {
  return `<div class="admin-user" data-id="${esc(user.id)}">
    <div class="admin-user-main">
      <strong>${esc(user.username)}</strong>
      <small>${user.displayName ? `${esc(user.displayName)} · ` : ''}申请于 ${esc(formatUpdated(user.createdAt))}</small>
    </div>
    <select class="role-choice" aria-label="通过后的权限">
      <option value="viewer">用户</option>
      <option value="manager">管理</option>
    </select>
    <button type="button" class="btn-mini-primary" data-approve>通过</button>
    <button type="button" class="btn-mini-ghost" data-reject>拒绝</button>
  </div>`;
}

function approvedRow(user) {
  const statusText = { approved: '正常', disabled: '已停用', rejected: '已拒绝' }[user.status] || user.status;
  return `<div class="admin-user admin-table-row" data-id="${esc(user.id)}">
    <div class="admin-user-main">
      <strong>${esc(user.username)}${user.online ? '<span class="online-dot" title="在线"></span><span class="online-text">在线</span>' : ''}</strong>
      <small>ID ${esc(String(user.id || '').slice(0, 8))}</small>
    </div>
    <div class="admin-nick" title="${esc(user.displayName || '未填昵称')}">${esc(user.displayName || '未填昵称')}</div>
    <select data-role aria-label="账号权限">
      <option value="viewer"${user.role === 'viewer' ? ' selected' : ''}>用户</option>
      <option value="manager"${user.role === 'manager' ? ' selected' : ''}>管理</option>
    </select>
    <span class="status-tag ${esc(user.status)}">${esc(statusText)}</span>
    <div class="admin-actions">
      ${user.status === 'approved'
        ? '<button type="button" class="btn-mini-ghost" data-disable>停用</button>'
        : '<button type="button" class="btn-mini-primary" data-enable>启用</button>'}
      <button type="button" class="btn-mini-danger" data-remove>删除</button>
    </div>
  </div>`;
}

function resetRow(user) {
  return `<div class="admin-user" data-id="${esc(user.id)}" data-username="${esc(user.username)}">
    <div class="admin-user-main">
      <strong>${esc(user.username)}</strong>
      <small>${esc(user.displayName || '未填昵称')} · 申请于 ${esc(formatUpdated(user.resetRequestedAt))}</small>
    </div>
    <span class="status-tag">待处理</span>
    <button type="button" class="btn-mini-primary" data-reset-approve>同意重置</button>
    <button type="button" class="btn-mini-ghost" data-reset-reject>拒绝</button>
  </div>`;
}

function renderAdmin() {
  const q = adminQuery.trim().toLowerCase();
  const match = (user) => !q
    || user.username.toLowerCase().includes(q)
    || String(user.displayName || '').toLowerCase().includes(q);

  const roleRank = (user) => user.role === 'owner' ? 0 : (user.role === 'manager' ? 1 : 2);
  const byRole = (a, b) => roleRank(a) - roleRank(b) || String(a.username).localeCompare(String(b.username), 'zh-Hans-CN', { numeric: true });
  const visible = adminUsers.filter(match).sort(byRole);
  const pending = visible.filter((u) => u.status === 'pending');
  const approved = visible.filter((u) => u.status === 'approved');
  const inactive = visible.filter((u) => u.status === 'disabled' || u.status === 'rejected');
  const resets = visible.filter((u) => u.resetStatus === 'pending');

  const counts = { approved: approved.length, pending: pending.length, inactive: inactive.length };
  counts.all = visible.length;

  const tabs = [
    ['approved', '已通过'],
    ['pending', '待审核'],
    ['inactive', '已停用'],
    ['all', '全部'],
  ].map(([key, label]) => `<button type="button" class="admin-tab${adminTab === key ? ' active' : ''}" data-admin-tab="${key}">${label}<b>${counts[key]}</b></button>`).join('');

  let list = adminTab === 'pending' ? pending : (adminTab === 'inactive' ? inactive : (adminTab === 'all' ? visible : approved));
  const total = list.length;
  const pageSize = adminPageSize;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (adminPage > totalPages) adminPage = totalPages;
  if (adminPage < 1) adminPage = 1;
  const start = (adminPage - 1) * pageSize;
  const pageItems = list.slice(start, start + pageSize);

  const sections = [];
  sections.push(`<div class="admin-tabs">${tabs}</div>`);

  if (resets.length) {
    sections.push(`
      <section class="admin-section">
        <h3>密码重置申请 <span>${resets.length} 个待处理</span></h3>
        ${resets.map(resetRow).join('')}
      </section>`);
  }

  if (q && !visible.length) {
    sections.push(`<div class="admin-empty">没有找到与「${esc(q)}」匹配的账号</div>`);
  } else {
    const title = { approved: '已通过', pending: '待审核', inactive: '已停用 / 已拒绝', all: '全部账号' }[adminTab];
    const tableHead = adminTab === 'pending' ? '' : `
      <div class="admin-table-head">
        <span>账号</span><span>昵称 / 车队</span><span>权限</span><span>状态</span><span>操作</span>
      </div>`;
    const rows = pageItems.length
      ? pageItems.map((u) => u.status === 'pending' ? pendingRow(u) : approvedRow(u)).join('')
      : `<div class="admin-empty">${q ? '没有匹配的账号' : '暂无账号'}</div>`;
    sections.push(`
      <section class="admin-section">
        <h3>${title} <span>${total} 个账号</span></h3>
        <div class="admin-table">${tableHead}${rows}</div>
      </section>`);

    if (total > pageSize) {
      sections.push(`
        <div class="admin-pager">
          <span>第 ${adminPage} / ${totalPages} 页 · 共 ${total} 个</span>
          <div class="admin-pager-actions">
            <button type="button" class="btn-mini-ghost" data-admin-page="${adminPage - 1}"${adminPage <= 1 ? ' disabled' : ''}>上一页</button>
            <button type="button" class="btn-mini-ghost" data-admin-page="${adminPage + 1}"${adminPage >= totalPages ? ' disabled' : ''}>下一页</button>
            <select data-admin-page-size aria-label="每页数量">
              <option value="20"${pageSize === 20 ? ' selected' : ''}>20 / 页</option>
              <option value="50"${pageSize === 50 ? ' selected' : ''}>50 / 页</option>
              <option value="100"${pageSize === 100 ? ' selected' : ''}>100 / 页</option>
            </select>
          </div>
        </div>`);
    }
  }

  $('#adminBody').innerHTML = sections.join('');
}

function openAdmin() {
  if (!isOwner()) return;
  adminQuery = '';
  adminTab = 'approved';
  adminPage = 1;
  const search = $('#adminSearch');
  if (search) search.value = '';
  $('#adminLayer').hidden = false;
  document.body.style.overflow = 'hidden';
  loadAdminUsers();
  clearInterval(adminRefreshTimer);
  adminRefreshTimer = null;
}

function closeAdmin() {
  if ($('#adminLayer').hidden) return;
  $('#adminLayer').hidden = true;
  clearInterval(adminRefreshTimer);
  adminRefreshTimer = null;
  if ($('#drawerLayer').hidden && $('#formLayer').hidden) document.body.style.overflow = '';
}

async function onAdminClick(event) {
  const tab = event.target.closest('[data-admin-tab]');
  if (tab) {
    adminTab = tab.dataset.adminTab;
    adminPage = 1;
    renderAdmin();
    return;
  }
  const pageButton = event.target.closest('[data-admin-page]');
  if (pageButton) {
    adminPage = Number(pageButton.dataset.adminPage) || 1;
    renderAdmin();
    return;
  }
  const row = event.target.closest('.admin-user');
  if (!row) return;
  const id = encodeURIComponent(row.dataset.id);

  try {
    if (event.target.closest('[data-approve]')) {
      const role = row.querySelector('.role-choice')?.value || 'viewer';
      await api(`/api/admin/users/${id}/approve`, { method: 'POST', body: JSON.stringify({ role }) });
      toast('已通过该账号');
    } else if (event.target.closest('[data-reset-approve]')) {
      const username = row.dataset.username || '该账号';
      const ok = await confirmDialog({
        title: `确认把「${username}」的密码重置为 123456？`,
        text: '重置后对方会被强制下线，需要用 123456 重新登录，并尽快在右上角「修改密码」里改成自己的密码。',
        okText: '确认重置',
      });
      if (!ok) return;
      await api(`/api/admin/users/${id}/reset-password`, { method: 'POST', body: '{}' });
      toast('密码已重置为 123456');
    } else if (event.target.closest('[data-reset-reject]')) {
      await api(`/api/admin/users/${id}/reset-reject`, { method: 'POST', body: '{}' });
      toast('已拒绝重置申请');
    } else if (event.target.closest('[data-reject]')) {
      await api(`/api/admin/users/${id}/reject`, { method: 'POST', body: '{}' });
      toast('已拒绝该申请');
    } else if (event.target.closest('[data-disable]')) {
      await api(`/api/admin/users/${id}`, { method: 'PUT', body: JSON.stringify({ status: 'disabled' }) });
      toast('账号已停用');
    } else if (event.target.closest('[data-enable]')) {
      await api(`/api/admin/users/${id}`, { method: 'PUT', body: JSON.stringify({ status: 'approved' }) });
      toast('账号已启用');
    } else if (event.target.closest('[data-remove]')) {
      const ok = await confirmDialog({
        title: '确认删除这个账号？',
        text: '删除后该账号将无法登录，已有的活动记录不受影响。',
      });
      if (!ok) return;
      await api(`/api/admin/users/${id}`, { method: 'DELETE' });
      toast('账号已删除');
    } else {
      return;
    }

    await loadAdminUsers();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function onAdminChange(event) {
  if (event.target.matches('[data-admin-page-size]')) {
    adminPageSize = Number(event.target.value) || 20;
    adminPage = 1;
    renderAdmin();
    return;
  }
  if (!event.target.matches('select[data-role]')) return;
  const row = event.target.closest('.admin-user');
  try {
    await api(`/api/admin/users/${encodeURIComponent(row.dataset.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ role: event.target.value }),
    });
    toast('权限已更新');
    await loadAdminUsers();
  } catch (err) {
    toast(err.message, 'error');
    await loadAdminUsers();
  }
}

/* ------------------------------------------------------------------ */
/* 修改密码（所有登录用户）                                            */
/* ------------------------------------------------------------------ */

function openPasswordModal() {
  const form = $('#passwordForm');
  form.reset();
  const error = $('#passwordError');
  error.hidden = true;
  const btn = $('#passwordSubmit');
  btn.disabled = false;
  btn.textContent = '保存';
  $('#passwordLayer').hidden = false;
  document.body.style.overflow = 'hidden';
  setTimeout(() => $('#pw-old')?.focus(), 50);
}

function closePasswordModal() {
  if ($('#passwordLayer').hidden) return;
  $('#passwordLayer').hidden = true;
  if ($('#drawerLayer').hidden && $('#formLayer').hidden && $('#adminLayer').hidden) {
    document.body.style.overflow = '';
  }
}

async function submitPassword(event) {
  event.preventDefault();
  const form = $('#passwordForm');
  const oldPassword = form.elements.namedItem('oldPassword').value;
  const newPassword = form.elements.namedItem('newPassword').value;
  const confirmPassword = form.elements.namedItem('newPassword2').value;
  const error = $('#passwordError');

  const fail = (message) => {
    error.textContent = message;
    error.hidden = false;
  };

  error.hidden = true;
  if (!oldPassword) return fail('请输入原密码');
  if (newPassword.length < 6) return fail('新密码至少 6 位');
  if (newPassword !== confirmPassword) return fail('两次输入的新密码不一致');

  const btn = $('#passwordSubmit');
  btn.disabled = true;
  btn.textContent = '保存中…';

  try {
    await api('/api/password', {
      method: 'POST',
      body: JSON.stringify({ oldPassword, newPassword }),
    });
    toast('密码已修改，下次请用新密码登录');
    closePasswordModal();
  } catch (err) {
    fail(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '保存';
  }
}

/* ------------------------------------------------------------------ */
/* 今日通知（QQ 群）                                                   */
/* ------------------------------------------------------------------ */

let notifyData = null;

function releaseBodyScroll() {
  const ids = ['formLayer', 'drawerLayer', 'adminLayer', 'passwordLayer', 'notifyLayer', 'calendarLayer', 'templateLayer', 'tmpLayer', 'backupLayer', 'dbLayer'];
  const anyOpen = ids.some((id) => {
    const el = $(`#${id}`);
    return el && !el.hidden;
  });
  if (!anyOpen) document.body.style.overflow = '';
}

function fmtEventTime(value) {
  if (!value) return '';
  const date = new Date(`${String(value).replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

function fmtBytes(size) {
  if (!size) return '0 KB';
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function openTmpEvents() {
  $('#tmpLayer').hidden = false;
  document.body.style.overflow = 'hidden';
  loadTmpEvents();
}

function closeTmpEvents() {
  if ($('#tmpLayer').hidden) return;
  $('#tmpLayer').hidden = true;
  releaseBodyScroll();
}

async function loadTmpEvents(force = false) {
  const list = $('#tmpList');
  const button = $('#tmpRefresh');
  if (button) {
    button.disabled = true;
    button.textContent = force ? '刷新中…' : '加载中…';
  }
  $('#tmpUpdated').textContent = force ? '正在刷新…' : '加载中…';
  if (list && !list.dataset.loaded) list.innerHTML = '<div class="tmp-empty">正在从 TruckersMP 获取活动…</div>';
  try {
    const data = await api(`/api/tmp-events${force ? '?refresh=1' : ''}`);
    if (list) {
      list.dataset.loaded = '1';
      const events = Array.isArray(data.events) ? data.events : [];
      list.innerHTML = events.length
        ? events.map((event) => {
          const cover = event.banner
            ? `<img class="tmp-cover" src="/api/tmp-image?url=${encodeURIComponent(event.banner)}" alt="" loading="lazy" onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='${esc(event.banner)}';}else{this.classList.add('empty');this.removeAttribute('src');}">`
            : '<div class="tmp-cover empty">TruckersMP</div>';
          return `<article class="tmp-card">
            ${cover}
            <div class="tmp-card-body">
              <h3><a href="${esc(event.url)}" target="_blank" rel="noopener">${esc(event.name)}</a></h3>
              <div class="tmp-meta"><span>${esc(event.game)}</span><span>${esc(event.server)}</span><span>${esc(fmtEventTime(event.startAt))}</span></div>
              <div class="tmp-route">${esc(event.fromCity)} → ${esc(event.toCity)}</div>
              <div class="tmp-foot"><span>${Number(event.confirmed) || 0} 人报名</span><a href="${esc(event.url)}" target="_blank" rel="noopener">TMP 详情 →</a></div>
            </div>
          </article>`;
        }).join('')
        : `<div class="tmp-empty">${esc(data.error || '最近没有可显示的活动')}</div>`;
    }
    $('#tmpUpdated').textContent = data.updatedAt
      ? `更新于 ${new Date(data.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
      : '';
  } catch (err) {
    if (list) list.innerHTML = `<div class="tmp-empty">${esc(err.message)}</div>`;
    $('#tmpUpdated').textContent = '加载失败';
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = '刷新';
    }
  }
}

function openBackup() {
  $('#backupLayer').hidden = false;
  document.body.style.overflow = 'hidden';
  loadBackupList();
}

function closeBackup() {
  if ($('#backupLayer').hidden) return;
  $('#backupLayer').hidden = true;
  releaseBodyScroll();
}

async function loadBackupList() {
  const list = $('#backupList');
  const hint = $('#backupHint');
  if (!list) return;
  list.innerHTML = '<div class="backup-empty">加载中…</div>';
  try {
    const data = await api('/api/backups');
    if (hint) {
      hint.textContent = data.enabled
        ? '恢复会立刻用选中的备份覆盖当前数据；恢复前系统会自动再备份一次当前数据库。'
        : '当前服务器没有启用 SQLite 数据库（Node 版本低于 22.5），暂时不能备份/恢复。';
    }
    const backups = Array.isArray(data.backups) ? data.backups : [];
    list.innerHTML = backups.length
      ? backups.map((item) => `<div class="backup-item">
          <div class="grow">
            <strong>${esc(item.name)}</strong>
            <small>${fmtBytes(item.size)} · ${esc(new Date(item.mtime).toLocaleString('zh-CN'))}</small>
          </div>
          <div class="actions">
            <a class="btn-mini btn-mini-ghost" href="/api/backups/download?name=${encodeURIComponent(item.name)}">下载</a>
            <button type="button" class="btn-mini btn-mini-danger" data-restore="${esc(item.name)}">恢复</button>
          </div>
        </div>`).join('')
      : '<div class="backup-empty">还没有备份，点「立即备份」生成一份。</div>';
  } catch (err) {
    list.innerHTML = `<div class="backup-empty">${esc(err.message)}</div>`;
  }
}

async function createBackup() {
  const button = $('#backupCreate');
  if (button) button.disabled = true;
  try {
    const data = await api('/api/backups', { method: 'POST' });
    toast(`备份完成：${data.backup.name}`, 'success');
    await loadBackupList();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    if (button) button.disabled = false;
  }
}

async function restoreBackup(name) {
  const ok = await confirmDialog({
    title: '恢复这个备份？',
    text: `将用 ${name} 覆盖当前数据。恢复前系统会自动备份当前数据库。`,
    okText: '恢复',
  });
  if (!ok) return;

  try {
    const data = await api('/api/backups/restore', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    toast(`已恢复：${data.restored}`, 'success');
    await loadActivities();
    await loadBackupList();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function uploadBackupFile(file) {
  if (!file) return;
  try {
    const buffer = await file.arrayBuffer();
    const res = await fetch('/api/backups/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buffer,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '上传失败');
    toast('备份文件已上传', 'success');
    await loadBackupList();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function loadNoticeImages(preferred) {
  const select = $('#noticeImageSelect');
  if (!select) return;
  try {
    const data = await api('/api/notice-images');
    const images = Array.isArray(data.images) ? data.images : [];
    select.innerHTML = '<option value="">不带图片</option>'
      + images.map((image) => {
        const label = image.name === data.defaultName ? `${image.name}（默认）` : image.name;
        return `<option value="${esc(image.name)}">${esc(label)}</option>`;
      }).join('');
    const want = preferred !== undefined ? preferred : data.defaultName;
    select.value = images.some((image) => image.name === want) ? want : '';
    paintNoticeImage();
  } catch {
    select.innerHTML = '<option value="">不带图片</option>';
    paintNoticeImage();
  }
}

function paintNoticeImage() {
  const select = $('#noticeImageSelect');
  const preview = $('#noticeImagePreview');
  if (!select || !preview) return;
  const name = select.value;
  if (!name) {
    preview.hidden = true;
    preview.removeAttribute('src');
    return;
  }
  preview.hidden = false;
  preview.src = `/api/notice-images/file?name=${encodeURIComponent(name)}`;
  preview.onerror = () => { preview.hidden = true; };
}

async function uploadNoticeImage(file) {
  if (!file) return;
  try {
    const prepared = await prepareImage(file);
    const blob = await (await fetch(prepared.full)).blob();
    const res = await fetch(`/api/notice-images?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: blob,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '上传失败');
    toast('公告图片已上传', 'success');
    await loadNoticeImages(data.name);
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function setDefaultNoticeImage() {
  const select = $('#noticeImageSelect');
  const name = select ? select.value : '';
  try {
    await api('/api/notice-images/default', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    toast(name ? '已设为自动公告默认图' : '已取消自动公告默认图', 'success');
    await loadNoticeImages(name);
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function deleteNoticeImage() {
  const select = $('#noticeImageSelect');
  const name = select ? select.value : '';
  if (!name) {
    toast('请先选择要删除的图片', 'error');
    return;
  }
  const ok = await confirmDialog({ title: '删除这张公告图片？', text: name, okText: '删除' });
  if (!ok) return;
  try {
    const res = await fetch(`/api/notice-images?name=${encodeURIComponent(name)}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '删除失败');
    toast('公告图片已删除', 'success');
    await loadNoticeImages('');
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function loadNoticeData() {
  $('#noticeGroups').innerHTML = '<span class="empty">加载中…</span>';
  $('#noticeHint').textContent = '';
  $('#noticeContent').value = '';
  try {
    const data = await api('/api/group-notice');
    const groups = Array.isArray(data.groups) ? data.groups : [];
    $('#noticeGroups').innerHTML = groups.length
      ? groups.map((id) => `<label><input type="checkbox" value="${esc(String(id))}" checked> 群 ${esc(String(id))}</label>`).join('')
      : '<span class="empty">还没有配置 QQ 群（config.json 的 qqBot.groupIds）</span>';
    $('#noticeContent').value = data.defaultText || '';
    $('#noticePinned').checked = data.pinned !== false;
    $('#noticeSend').disabled = !groups.length || !data.configured;
    const deleteBtn = $('#noticeDelete');
    if (deleteBtn) {
      deleteBtn.disabled = !data.configured;
      deleteBtn.textContent = data.sentCount ? `删除今日公告 (${data.sentCount})` : '删除今日公告';
    }
    $('#noticeHint').textContent = data.configured
      ? `机器人必须是群管理员或群主，否则腾讯会拒绝发布公告。${data.sentCount ? ` 今天已记录 ${data.sentCount} 条公告，24 点后自动删除。` : ''}`
      : '尚未配置 QQ 机器人，暂时不能发送。';
    loadNoticeImages(data.defaultName);
  } catch (err) {
    $('#noticeGroups').innerHTML = `<span class="empty">${esc(err.message)}</span>`;
    $('#noticeSend').disabled = true;
  }
}

function closeGroupNotice() {
  closeNotify();
}

async function sendGroupNotice() {
  const content = $('#noticeContent').value.trim();
  if (!content) {
    toast('请输入公告内容', 'error');
    return;
  }
  const groupIds = Array.from(document.querySelectorAll('#noticeGroups input:checked')).map((input) => input.value);
  if (!groupIds.length) {
    toast('请至少选择一个群', 'error');
    return;
  }

  const button = $('#noticeSend');
  button.disabled = true;
  button.textContent = '发送中…';
  $('#noticeHint').textContent = '正在发送，请稍候…';
  try {
    const data = await api('/api/group-notice', {
      method: 'POST',
      body: JSON.stringify({ content, groupIds, pinned: $('#noticePinned')?.checked !== false, image: $('#noticeImageSelect')?.value || '' }),
    });
    const results = Array.isArray(data.results) ? data.results : [];
    const ok = results.filter((item) => item.ok).length;
    const failed = results.filter((item) => !item.ok);
    $('#noticeHint').textContent = failed.length
      ? `成功 ${ok}/${results.length} 个群；失败：${failed.map((item) => `${item.group}（${item.error}）`).join('；')}`
      : `已发送到 ${ok} 个群`;
    if (ok) toast(`群公告已发送到 ${ok} 个群`, 'success');
    else toast('发送失败，请检查机器人权限', 'error');
  } catch (err) {
    $('#noticeHint').textContent = err.message;
    toast(err.message, 'error');
  } finally {
    button.disabled = false;
    button.textContent = '发送公告';
  }
}

async function deleteTodayGroupNotice() {
  const button = $('#noticeDelete');
  if (!button) return;
  if (!window.confirm('确定删除今天发送的群公告吗？\n删除后会立即从 QQ 群公告里移除。')) return;
  button.disabled = true;
  const oldText = button.textContent;
  button.textContent = '删除中…';
  try {
    const data = await api('/api/group-notice', { method: 'DELETE' });
    toast(data.message || '群公告已删除', data.ok ? 'success' : 'error');
    if (data.message) $('#noticeHint').textContent = data.message;
  } catch (err) {
    toast(err.message, 'error');
    $('#noticeHint').textContent = err.message;
  } finally {
    button.disabled = false;
    button.textContent = oldText;
    await loadNoticeData();
  }
}

async function loadOnlineCount() {
  const value = $('#statOnline');
  const hmpValue = $('#statHmp');
  if (!value && !hmpValue) return;
  const [tmpResult, hmpResult] = await Promise.allSettled([
    api('/api/tmp-map/servers'),
    api('/api/tmp-map/hmp'),
  ]);
  if (value) {
    if (tmpResult.status === 'fulfilled') {
      const servers = Array.isArray(tmpResult.value.servers) ? tmpResult.value.servers : [];
      state.tmpMapServers = servers;
      const ets2 = servers.filter((server) => server.game === 'ets2' && server.status);
      const total = ets2.reduce((sum, server) => sum + Number(server.players || 0), 0);
      value.textContent = total ? total.toLocaleString('zh-CN') : '0';
      const label = $('#statOnlineLabel');
      if (label) label.textContent = 'TMP 在线';
    } else {
      value.textContent = '—';
    }
  }
  if (hmpValue) {
    if (hmpResult.status === 'fulfilled') {
      const players = Array.isArray(hmpResult.value.players) ? hmpResult.value.players : [];
      hmpValue.textContent = players.length ? players.length.toLocaleString('zh-CN') : '0';
    } else {
      hmpValue.textContent = '—';
    }
  }
}

function onlineMapBounds() {
  return { x1: -100000, y1: -124000, x2: 89000, y2: 92000 };
}

const MAP_TILE_XS = [-100, -73, -46, -19, 8, 35, 62];
const MAP_TILE_YS = [-124, -97, -70, -43, -16, 11, 38, 65];

async function loadOnlineMapTiles() {
  if (state.mapTilesPromise) return state.mapTilesPromise;
  const canvas = $('#onlineMapCanvasImage');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const width = canvas.width;
  const height = canvas.height;
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, '#123f52');
  gradient.addColorStop(0.55, '#155c5b');
  gradient.addColorStop(1, '#23795b');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  const cellW = width / MAP_TILE_XS.length;
  const cellH = height / MAP_TILE_YS.length;
  const images = [];
  for (let yi = 0; yi < MAP_TILE_YS.length; yi += 1) {
    for (let xi = 0; xi < MAP_TILE_XS.length; xi += 1) {
      const x = MAP_TILE_XS[xi];
      const y = MAP_TILE_YS[yi];
      images.push(new Promise((resolve) => {
        const image = new Image();
        image.onload = () => resolve({ image, xi, yi });
        image.onerror = () => resolve(null);
        image.src = `https://map-cdn.krashnz.com/ets2map/ets2/v1.62/${x}_${y}_4.png`;
      }));
    }
  }
  const tiles = await Promise.all(images);
  for (const tile of tiles) {
    if (!tile) continue;
    ctx.drawImage(tile.image, tile.xi * cellW, tile.yi * cellH, cellW, cellH);
  }
  state.mapTilesPromise = Promise.resolve();
  return state.mapTilesPromise;
}

async function loadMapLocations() {
  if (state.mapLocations) return state.mapLocations;
  try {
    const response = await fetch('/map-locations.json', { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.mapLocations = await response.json();
  } catch {
    state.mapLocations = { cities: [], pois: [] };
  }
  return state.mapLocations;
}

function renderOnlineMapLabels() {
  const labels = $('#onlineMapLabels');
  if (!labels) return;
  const data = state.mapLocations;
  if (!data) return;
  const bounds = onlineMapBounds();
  const width = bounds.x2 - bounds.x1;
  const height = bounds.y2 - bounds.y1;
  const at = (x, y) => ({
    left: ((Number(x) - bounds.x1) / width) * 100,
    top: ((Number(y) - bounds.y1) / height) * 100,
  });
  const inside = (p) => p.left >= 0 && p.left <= 100 && p.top >= 0 && p.top <= 100;
  const parts = [];

  for (const city of (data.cities || [])) {
    const p = at(city.x, city.y);
    if (!inside(p)) continue;
    parts.push(`<span class="map-city" style="left:${p.left.toFixed(3)}%;top:${p.top.toFixed(3)}%">${esc(city.name)}</span>`);
  }

  if ((state.onlineMapZoom || 1) >= 1.35) {
    const pois = (data.pois || []).slice(0, 5000);
    for (const poi of pois) {
      const p = at(poi.x, poi.y);
      if (!inside(p)) continue;
      const type = String(poi.type || '');
      const title = `${poi.name || type}`;
      parts.push(`<span class="map-poi ${esc(type)}" style="left:${p.left.toFixed(3)}%;top:${p.top.toFixed(3)}%" title="${esc(title)}"></span>`);
    }
  }
  labels.innerHTML = parts.join('');
}

async function fetchTrackerPlayers(serverMap) {
  const bounds = onlineMapBounds();
  const query = new URLSearchParams({
    x1: String(bounds.x1),
    y1: String(bounds.y1),
    x2: String(bounds.x2),
    y2: String(bounds.y2),
    server: String(serverMap),
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(`https://tracker.ets2map.com/v3/area?${query}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const rows = Array.isArray(data.Data) ? data.Data : (data.Data && typeof data.Data === 'object' ? Object.values(data.Data) : []);
    return rows.map((row) => ({
      id: String(row.PlayerId || ''),
      mpId: String(row.MpId || ''),
      name: String(row.Name || ''),
      x: Number(row.X) || 0,
      y: Number(row.Y) || 0,
      heading: Number(row.Heading) || 0,
    }));
  } finally {
    clearTimeout(timer);
  }
}

async function loadOnlineMap(serverMap, live = false) {
  const dots = $('#onlineMapDots');
  const empty = $('#onlineMapEmpty');
  const status = $('#onlineMapStatus');
  const hmp = state.onlinePlatform === 'hmp';
  if (!dots || (!hmp && !serverMap)) return;
  const requestId = (state.onlineMapRequest || 0) + 1;
  state.onlineMapRequest = requestId;
  if (!live) {
    dots.innerHTML = '';
    empty.hidden = false;
    empty.textContent = '正在读取玩家位置…';
    status.textContent = '读取中…';
  }
  try {
    let players;
    if (hmp) {
      const data = await api('/api/tmp-map/hmp');
      players = Array.isArray(data.players) ? data.players : [];
    } else {
      try {
        const data = await api(`/api/tmp-map/players?server=${encodeURIComponent(serverMap)}`);
        players = Array.isArray(data.players) ? data.players : [];
      } catch {
        // 部分服务器无法访问 tracker，浏览器能访问时直接读取
        players = await fetchTrackerPlayers(serverMap);
      }
    }
    if (requestId !== state.onlineMapRequest) return;
    state.tmpMapPlayers = players;
    renderOnlineDots();
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    status.textContent = `更新于 ${time}`;
  } catch (err) {
    if (requestId !== state.onlineMapRequest) return;
    if (live) {
      status.textContent = '实时更新失败，保留上次位置';
      return;
    }
    empty.hidden = false;
    empty.textContent = `${hmp ? 'HMP' : 'TMP'} 玩家位置读取失败：${err.message || '网络或接口不可用'}`;
    const link = document.createElement('a');
    link.href = hmp ? 'https://map.haulmp.com/' : 'https://map.truckersmp.com/';
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = hmp ? '打开 HMP 官方地图' : '打开 TMP 官方地图';
    link.className = 'online-map-fallback-link';
    empty.appendChild(document.createElement('br'));
    empty.appendChild(link);
    status.textContent = '读取失败';
  }
}

function isCompanyPlayer(player) {
  const ids = state.tmpCompanyIds || [];
  if (ids.length) {
    return ids.includes(String(player.id || '')) || ids.includes(String(player.mpId || ''));
  }
  return /绿叶|LvYe|Green\s*Leaf/i.test(String(player.name || ''));
}

function renderOnlineDots() {
  const dots = $('#onlineMapDots');
  const empty = $('#onlineMapEmpty');
  if (!dots) return;
  const players = Array.isArray(state.tmpMapPlayers) ? state.tmpMapPlayers : [];
  const filtered = state.tmpCompanyActive
    ? players.filter((player) => isCompanyPlayer(player))
    : players;
  const bounds = onlineMapBounds();
  const width = bounds.x2 - bounds.x1;
  const height = bounds.y2 - bounds.y1;
  const visible = filtered.filter((player) => {
    const x = Number(player.x) || 0;
    const y = Number(player.y) || 0;
    return x >= bounds.x1 && x <= bounds.x2 && y >= bounds.y1 && y <= bounds.y2;
  });

  const locked = state.onlineMapLocked;
  const lockedKey = locked ? (String(locked.id || '') || String(locked.name || '')) : '';
  const limited = visible.slice(0, 2500);
  const existing = new Map();
  dots.querySelectorAll('.online-dot').forEach((dot) => existing.set(dot.dataset.playerKey, dot));
  const seen = new Set();

  for (const player of limited) {
    const left = ((Number(player.x) - bounds.x1) / width) * 100;
    const top = ((Number(player.y) - bounds.y1) / height) * 100;
    const company = isCompanyPlayer(player);
    const name = player.name || '未知玩家';
    const key = String(player.id || '') || name;
    let dot = existing.get(key);
    if (!dot) {
      dot = document.createElement('span');
      dot.className = 'online-dot';
      dot.dataset.playerKey = key;
      dots.appendChild(dot);
    }
    dot.className = `online-dot${company ? ' company' : ''}${lockedKey && key === lockedKey ? ' locked' : ''}`;
    dot.style.left = `${left.toFixed(3)}%`;
    dot.style.top = `${top.toFixed(3)}%`;
    dot.title = name;
    seen.add(key);
  }

  for (const [key, dot] of existing) {
    if (!seen.has(key)) dot.remove();
  }

  dots.querySelectorAll('.online-lock-label').forEach((label) => label.remove());
  if (lockedKey) {
    const lockedPlayer = visible.find((player) => (String(player.id || '') || String(player.name || '')) === lockedKey);
    if (lockedPlayer) {
      const left = ((Number(lockedPlayer.x) - bounds.x1) / width) * 100;
      const top = ((Number(lockedPlayer.y) - bounds.y1) / height) * 100;
      dots.insertAdjacentHTML('beforeend', `<span class="online-lock-label" style="left:${left.toFixed(3)}%;top:${top.toFixed(3)}%">${esc(lockedPlayer.name || '已锁定玩家')}</span>`);
    }
  }

  empty.hidden = visible.length > 0;
  if (!visible.length) {
    empty.textContent = state.tmpCompanyActive ? '绿叶物流当前没有在线玩家' : '当前服务器暂无在线玩家';
  }
  const count = $('#onlineMapCount');
  if (count) {
    count.textContent = state.tmpCompanyActive
      ? `绿叶物流 ${visible.length} 人 / 全部 ${players.length} 人`
      : `在线 ${visible.length} 人`;
  }
}

function applyOnlineZoom(zoom) {
  const canvas = $('#onlineMapCanvas');
  if (!canvas) return;
  state.onlineMapZoom = Math.min(6, Math.max(1, Number(zoom) || 1));
  canvas.style.width = `${state.onlineMapZoom * 100}%`;
  renderOnlineMapLabels();
}

function scrollOnlineTo(player) {
  const wrap = $('#onlineMapWrap');
  const canvas = $('#onlineMapCanvas');
  if (!wrap || !canvas || !player) return;
  const bounds = onlineMapBounds();
  const x = ((Number(player.x) - bounds.x1) / (bounds.x2 - bounds.x1)) * canvas.clientWidth;
  const y = ((Number(player.y) - bounds.y1) / (bounds.y2 - bounds.y1)) * canvas.clientHeight;
  wrap.scrollTo({
    left: Math.max(0, x - wrap.clientWidth / 2),
    top: Math.max(0, y - wrap.clientHeight / 2),
    behavior: 'smooth',
  });
}

function lockOnlinePlayer(player) {
  if (!player) return;
  if (state.tmpCompanyActive) {
    state.tmpCompanyActive = false;
    $('#onlineCompanyBtn')?.classList.remove('is-active');
  }
  state.onlineMapLocked = player;
  applyOnlineZoom(Math.max(2.2, state.onlineMapZoom || 1));
  renderOnlineDots();
  const results = $('#onlineMapResults');
  if (results) results.hidden = true;
  requestAnimationFrame(() => scrollOnlineTo(player));
}

function renderOnlineSearch(query) {
  const results = $('#onlineMapResults');
  if (!results) return;
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) {
    results.hidden = true;
    results.innerHTML = '';
    return;
  }
  const players = Array.isArray(state.tmpMapPlayers) ? state.tmpMapPlayers : [];
  const matches = players
    .filter((player) => String(player.name || '').toLowerCase().includes(needle))
    .slice(0, 20);
  results.innerHTML = matches.length
    ? matches.map((player) => {
      const key = String(player.id || '') || String(player.name || '');
      return `<button type="button" class="online-map-result" data-player-key="${esc(key)}">${esc(player.name || '未知玩家')}</button>`;
    }).join('')
    : '<div class="empty">没有匹配的玩家</div>';
  results.hidden = false;
}

async function toggleOnlineCompany() {
  const button = $('#onlineCompanyBtn');
  if (!button) return;
  if (state.tmpCompanyActive) {
    state.tmpCompanyActive = false;
    button.classList.remove('is-active');
    renderOnlineDots();
    return;
  }
  if (!state.tmpCompanyIds) {
    button.disabled = true;
    try {
      const data = await api('/api/tmp-map/company');
      state.tmpCompanyIds = Array.isArray(data.memberIds) ? data.memberIds.map(String) : [];
      state.tmpCompanyName = data.vtc?.name || '绿叶物流';
    } catch {
      state.tmpCompanyIds = [];
    } finally {
      button.disabled = false;
    }
  }
  state.tmpCompanyActive = true;
  button.classList.add('is-active');
  renderOnlineDots();
}

async function loadOnlinePlatform(platform) {
  const layer = $('#onlineMapLayer');
  const select = $('#onlineMapServer');
  const title = $('#onlineMapTitle');
  state.onlinePlatform = platform === 'hmp' ? 'hmp' : 'tmp';
  const hmp = state.onlinePlatform === 'hmp';
  $$('#onlineMapTabs .online-map-tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.onlinePlatform === state.onlinePlatform);
  });
  if (title) title.textContent = hmp ? 'HMP 在线玩家地图' : 'TMP 在线玩家地图';
  const subtitle = $('#onlineMapSubtitle');
  if (subtitle) subtitle.textContent = hmp
    ? '实时读取 HaulMP 玩家位置，搜索玩家可直接锁定'
    : '实时读取 TruckersMP 玩家位置，搜索玩家可直接锁定';
  if (select) select.hidden = hmp;
  const companyButton = $('#onlineCompanyBtn');
  if (companyButton) companyButton.hidden = hmp;
  const legend = $$('.online-map-legend span');
  if (legend[1]) legend[1].hidden = hmp;
  if (hmp) {
    state.tmpCompanyActive = false;
    companyButton?.classList.remove('is-active');
  }
  const search = $('#onlineMapSearch');
  if (search) search.value = '';
  const results = $('#onlineMapResults');
  if (results) results.hidden = true;
  state.onlineMapLocked = null;
  applyOnlineZoom(1);
  clearInterval(state.onlineMapLiveTimer);
  await loadOnlineMapTiles();
  await loadMapLocations();
  renderOnlineMapLabels();

  if (hmp) {
    if (select) select.innerHTML = '';
    await loadOnlineMap(0);
    state.onlineMapLiveTimer = setInterval(() => {
      if (!layer || layer.hidden) return;
      loadOnlineMap(0, true);
    }, 5000);
    return;
  }

  if (!state.tmpMapServers) {
    try {
      const data = await api('/api/tmp-map/servers');
      state.tmpMapServers = Array.isArray(data.servers) ? data.servers : [];
    } catch (err) {
      $('#onlineMapEmpty').hidden = false;
      $('#onlineMapEmpty').textContent = err.message || '无法读取 TMP 服务器列表';
      $('#onlineMapStatus').textContent = '读取失败';
      return;
    }
  }
  const servers = state.tmpMapServers
    .filter((server) => server.game === 'ets2' && server.status)
    .sort((a, b) => Number(b.players) - Number(a.players));
  if (select) {
    select.innerHTML = servers.map((server) => `<option value="${server.map}">${esc(server.name)}（${server.players} 人）</option>`).join('');
  }
  if (!servers.length) {
    $('#onlineMapEmpty').hidden = false;
    $('#onlineMapEmpty').textContent = '当前没有可用的 ETS2 服务器';
    return;
  }
  await loadOnlineMap(Number(select.value));
  state.onlineMapLiveTimer = setInterval(() => {
    if (!layer || layer.hidden) return;
    const map = Number(select.value);
    if (map) loadOnlineMap(map, true);
  }, 8000);
}

async function openOnlineMap(platform = 'tmp') {
  const layer = $('#onlineMapLayer');
  if (!layer) return;
  layer.hidden = false;
  document.body.style.overflow = 'hidden';
  await loadOnlinePlatform(platform);
}

function closeOnlineMap() {
  const layer = $('#onlineMapLayer');
  if (!layer || layer.hidden) return;
  layer.hidden = true;
  document.body.style.overflow = '';
  clearInterval(state.tmpMapTimer);
  state.tmpMapTimer = null;
}

async function openBgModal() {
  if (!isOwner()) return;
  $('#bgLayer').hidden = false;
  document.body.style.overflow = 'hidden';
  await loadBgImages();
}

function syncBgButton() {
  const button = document.querySelector('[data-bg-open]');
  if (button) button.hidden = !isOwner();
}

window.addEventListener('gl:footer-ready', syncBgButton);

function closeBgModal() {
  const layer = $('#bgLayer');
  if (!layer || layer.hidden) return;
  layer.hidden = true;
  document.body.style.overflow = '';
}

function bgFileName(url) {
  try {
    return new URL(url, location.origin).searchParams.get('name') || '';
  } catch {
    return '';
  }
}

async function loadBgImages() {
  const grid = $('#bgGrid');
  if (!grid) return;
  grid.innerHTML = '<div class="bg-empty">正在读取…</div>';
  try {
    const data = await api('/api/backgrounds');
    const uploads = Array.isArray(data.uploads) ? data.uploads : [];
    $('#bgHint').textContent = uploads.length
      ? `已上传 ${uploads.length} 张，和默认背景一起随机轮换`
      : '还没有上传背景图，当前使用默认 3 张';
    if (!uploads.length) {
      grid.innerHTML = '<div class="bg-empty">还没有上传背景图</div>';
      return;
    }
    grid.innerHTML = uploads.map((url) => {
      const name = bgFileName(url);
      return `<div class="bg-item">
        <img src="${esc(url)}" alt="背景图" loading="lazy">
        <button type="button" class="bg-del" data-bg-del="${esc(name)}">删除</button>
      </div>`;
    }).join('');
  } catch (err) {
    grid.innerHTML = `<div class="bg-empty">${esc(err.message)}</div>`;
  }
}

async function uploadBgFiles(files) {
  const list = Array.from(files || []);
  if (!list.length) return;
  const hint = $('#bgHint');
  for (let i = 0; i < list.length; i += 1) {
    const file = list[i];
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
      toast(`${file.name} 不是 JPG/PNG/WebP`, 'error');
      continue;
    }
    if (file.size > 12 * 1024 * 1024) {
      toast(`${file.name} 超过 12MB`, 'error');
      continue;
    }
    try {
      hint.textContent = `正在上传 ${i + 1}/${list.length}：${file.name}`;
      const res = await fetch(`/api/backgrounds?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': file.type },
        body: file,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `上传失败（${res.status}）`);
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }
  try { sessionStorage.removeItem('lvye-site-bg-url'); } catch (e) { /* ignore */ }
  $('#bgFile').value = '';
  await loadBgImages();
  toast('背景图已更新', 'success');
}

async function deleteBgFile(name) {
  if (!name) return;
  if (!window.confirm('确定删除这张背景图吗？')) return;
  try {
    await api(`/api/backgrounds?name=${encodeURIComponent(name)}`, { method: 'DELETE' });
    await loadBgImages();
    toast('背景图已删除', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function openDbMaintenance() {
  $('#backupLayer').hidden = true;
  $('#dbLayer').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#dbResult').hidden = true;
  await loadDbStats();
}

function closeDbMaintenance() {
  if ($('#dbLayer').hidden) return;
  $('#dbLayer').hidden = true;
  releaseBodyScroll();
}

async function loadDbStats() {
  const box = $('#dbStats');
  box.innerHTML = '<div class="item">加载中…</div>';
  try {
    const data = await api('/api/db-maintenance');
    const rows = [
      ['数据库文件', fmtBytes(data.dbSize)],
      ['WAL 日志', fmtBytes(data.walSize)],
      ['活动记录', `${data.activities} 条`],
      ['回收站', `${data.deleted} 条`],
      ['注册账号', `${data.users} 个`],
      ['备份文件', `${data.backups} 个 · ${fmtBytes(data.backupSize)}`],
      ['最近备份', data.lastBackup || '暂无'],
    ];
    box.innerHTML = rows.map(([label, value]) => `<div class="item"><span>${esc(label)}</span><b>${esc(value)}</b></div>`).join('');
  } catch (err) {
    box.innerHTML = `<div class="item"><span>${esc(err.message)}</span></div>`;
  }
}

async function runDbAction(action, button) {
  const result = $('#dbResult');
  button.disabled = true;
  const original = button.textContent;
  button.textContent = '处理中…';
  if (result) {
    result.hidden = false;
    result.textContent = '正在处理，请稍候…';
  }
  try {
    const data = await api('/api/db-maintenance', {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
    if (result) result.textContent = data.message;
    await loadDbStats();
  } catch (err) {
    if (result) result.textContent = err.message;
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

let messageTab = 'notify';

async function loadNotifyData() {
  $('#notifyText').textContent = '加载中…';
  $('#notifyHint').textContent = '';
  $('#notifySub').textContent = '正在读取今天活动…';

  try {
    const data = await api('/api/today');
    notifyData = data;
    $('#notifyText').value = data.text;
    const groups = Array.isArray(data.groups) ? data.groups : [];
    $('#notifyGroups').innerHTML = groups.length
      ? groups.map((id) => `<label><input type="checkbox" value="${esc(String(id))}" checked> 群 ${esc(String(id))}</label>`).join('')
      : '<span class="empty">还没有配置 QQ 群（config.json 的 qqBot.groupIds）</span>';
    $('#notifySub').textContent = `${data.date} · 今天 ${data.count} 场活动`;
    $('#notifySend').hidden = !data.qqConfigured;
    $('#notifySend').disabled = !data.qqConfigured || !groups.length;
    $('#notifyHint').textContent = data.qqConfigured
      ? `已配置 ${data.qqGroups || 1} 个群；勾选要发送的群，内容可以直接改。`
      : '内容可以直接改；还没配置 QQ 机器人，可以先「复制文案」手动发到群里。';
  } catch (err) {
    $('#notifyText').value = err.message;
    $('#notifySub').textContent = '读取失败';
  }
}

function switchMessageTab(tab, reload = true) {
  messageTab = tab === 'notice' ? 'notice' : 'notify';
  $$('[data-message-tab]').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.messageTab === messageTab);
  });
  $('#notifyPanel').hidden = messageTab !== 'notify';
  $('#noticePanel').hidden = messageTab !== 'notice';
  $('#notifyFooter').hidden = messageTab !== 'notify';
  $('#notifyTitle').textContent = '消息通知';
  if (messageTab === 'notice') {
    $('#notifySub').textContent = '通过 QQ 机器人发布到群公告栏';
    if (reload) loadNoticeData();
  } else {
    $('#notifySub').textContent = '今日通知与群公告';
    if (reload) loadNotifyData();
  }
}

function openMessageCenter(tab = 'notify') {
  $('#notifyLayer').hidden = false;
  document.body.style.overflow = 'hidden';
  const log = $('#notifyLog');
  if (log) log.hidden = true;
  switchMessageTab(tab, true);
}

function openNotify() {
  openMessageCenter('notify');
}

function openGroupNotice() {
  openMessageCenter('notice');
}

function closeNotify() {
  if ($('#notifyLayer').hidden) return;
  $('#notifyLayer').hidden = true;
  const log = $('#notifyLog');
  if (log) log.hidden = true;
  if ($('#drawerLayer').hidden && $('#formLayer').hidden && $('#adminLayer').hidden && $('#passwordLayer').hidden) {
    document.body.style.overflow = '';
  }
}

async function copyNotifyText() {
  const text = $('#notifyText').value;
  try {
    await navigator.clipboard.writeText(text);
    toast('通知文案已复制');
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
    toast('通知文案已复制');
  }
}

async function sendNotify() {
  const groupIds = Array.from(document.querySelectorAll('#notifyGroups input:checked')).map((input) => input.value);
  if (!groupIds.length) {
    toast('请至少勾选一个群', 'error');
    return;
  }
  const btn = $('#notifySend');
  btn.disabled = true;
  btn.textContent = '发送中…';
  try {
    const result = await api('/api/admin/notify-test', {
      method: 'POST',
      body: JSON.stringify({ text: $('#notifyText').value, groupIds }),
    });
    const failed = Array.isArray(result.failed) ? result.failed.length : 0;
    const summary = `已发送到 ${result.sent ?? result.groups ?? 1}/${result.groups ?? 1} 个群（${result.count} 场）`;
    toast(failed ? `${summary}，${failed} 个群失败` : summary, failed ? 'error' : undefined);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '发送到 QQ 群';
  }
}

let templateKind = 'notice';
let templateDefault = '';

async function openTemplateEditor(kind = 'notice') {
  templateKind = kind === 'announcement' ? 'announcement' : 'notice';
  const isAnnouncement = templateKind === 'announcement';
  $('#templateTitle').textContent = isAnnouncement ? '编辑公告模板' : '编辑通知模板';
  $('#templateSub').textContent = isAnnouncement
    ? '只影响群公告，保存后立即生效'
    : '只影响今日通知，保存后立即生效';
  $('#templateLayer').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#templateError').hidden = true;
  $('#templateText').value = '加载中…';

  try {
    const data = await api('/api/admin/notice-template');
    $('#templateText').value = isAnnouncement
      ? (data.announcementTemplate || '')
      : (data.template || '');
    templateDefault = isAnnouncement
      ? (data.defaultAnnouncementTemplate || data.announcementTemplate || '')
      : (data.defaultTemplate || data.template || '');
  } catch (err) {
    const error = $('#templateError');
    error.textContent = err.message;
    error.hidden = false;
  }
}

function closeTemplateEditor() {
  if ($('#templateLayer').hidden) return;
  $('#templateLayer').hidden = true;
  if ($('#notifyLayer').hidden && $('#drawerLayer').hidden && $('#formLayer').hidden
      && $('#adminLayer').hidden && $('#passwordLayer').hidden) {
    document.body.style.overflow = '';
  }
}

async function saveTemplate() {
  const template = $('#templateText').value;
  const error = $('#templateError');
  const btn = $('#templateSave');
  error.hidden = true;

  if (!template.trim()) {
    error.textContent = '模板不能为空';
    error.hidden = false;
    return;
  }
  if (!/\{\{\s*[A-Za-z]+\s*\}\}/.test(template)) {
    error.textContent = '模板里至少要有一个占位符，例如 {{name}}';
    error.hidden = false;
    return;
  }

  const field = templateKind === 'announcement' ? 'announcementTemplate' : 'template';
  btn.disabled = true;
  btn.textContent = '保存中…';
  try {
    await api('/api/admin/notice-template', {
      method: 'PUT',
      body: JSON.stringify({ [field]: template }),
    });
    toast(templateKind === 'announcement' ? '公告模板已保存' : '通知模板已保存');
    closeTemplateEditor();
    if (!$('#notifyLayer').hidden) switchMessageTab(messageTab, true);
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = '保存模板';
  }
}

/* ------------------------------------------------------------------ */
/* 事件绑定                                                            */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* 日历 / 批量 / 主题 / 日志                                           */
/* ------------------------------------------------------------------ */

function renderCalendar() {
  const cal = $('#calendar');
  if (!cal) return;

  const [year, month] = state.calendarMonth.split('-').map(Number);
  const first = new Date(year, month - 1, 1);
  const start = new Date(first);
  start.setDate(1 - ((first.getDay() + 6) % 7));

  const byDate = new Map();
  for (const item of state.activities) {
    if (item.deletedAt) continue;
    if (!byDate.has(item.date)) byDate.set(item.date, []);
    byDate.get(item.date).push(item);
  }

  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    const events = byDate.get(key) || [];
    const out = d.getMonth() !== month - 1;
    cells.push(`<div class="cal-day${out ? ' is-out' : ''}${key === todayString() ? ' is-today' : ''}" data-date="${key}">
        <span class="cal-day-num">${d.getDate()}</span>
        ${events.slice(0, 2).map((e) => `<span class="cal-ev ${esc(e.status || 'published')}" data-open="${esc(e.id)}" title="${esc(e.name)}">${esc(e.name)}</span>`).join('')}
        ${events.length > 2 ? `<span class="cal-more">+${events.length - 2} 场</span>` : ''}
      </div>`);
  }

  cal.innerHTML = `
    <div class="cal-head">
      <button type="button" class="icon-btn" data-cal="-1" aria-label="上个月">‹</button>
      <span class="cal-title">${year} 年 ${month} 月</span>
      <button type="button" class="icon-btn" data-cal="1" aria-label="下个月">›</button>
    </div>
    <div class="cal-grid">
      ${['一', '二', '三', '四', '五', '六', '日'].map((d) => `<div class="cal-dow">${d}</div>`).join('')}
      ${cells.join('')}
    </div>`;
}

function changeCalendarMonth(delta) {
  const [year, month] = state.calendarMonth.split('-').map(Number);
  const d = new Date(year, month - 1 + delta, 1);
  state.calendarMonth = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  renderCalendar();
}

function openCalendar() {
  state.calendarMonth = state.calendarMonth || currentMonth();
  $('#calendarLayer').hidden = false;
  document.body.style.overflow = 'hidden';
  renderCalendar();
}

function closeCalendar() {
  if ($('#calendarLayer').hidden) return;
  $('#calendarLayer').hidden = true;
  if ($('#drawerLayer').hidden && $('#formLayer').hidden && $('#adminLayer').hidden
      && $('#passwordLayer').hidden && $('#notifyLayer').hidden) {
    document.body.style.overflow = '';
  }
}

async function setTrash(on) {
  state.trash = on;
  state.history = false;
  if (on) {
    state.batch = false;
    state.selected.clear();
  }
  const banner = $('#trashBanner');
  if (banner) banner.hidden = !on;
  const add = $('#addBtn');
  if (add) add.hidden = on;
  $('#trashBtn')?.classList.toggle('is-active', on);
  await loadActivities();
}

function updateBatchBar() {
  const bar = $('#batchBar');
  if (!bar) return;
  bar.hidden = !state.batch;
  setText('#batchCount', state.selected.size);
  const normal = ['#batchDone', '#batchUndone', '#batchDelete'];
  const trash = ['#batchRestore', '#batchPurge'];
  normal.forEach((id) => { const node = $(id); if (node) node.hidden = state.trash; });
  trash.forEach((id) => { const node = $(id); if (node) node.hidden = !state.trash; });
}

function setBatch(on) {
  state.batch = on;
  state.selected.clear();
  $('#trashBtn')?.classList.toggle('is-active', state.trash);
  $('#batchBtn')?.classList.toggle('is-active', on);
  renderAll();
  if (on) loadActivities();
}

async function runBatch(action) {
  const ids = Array.from(state.selected);
  if (!ids.length) {
    toast('请先勾选活动', 'error');
    return;
  }
  const labels = { done: '标记完成', undone: '取消完成', delete: '移入回收站', restore: '恢复', purge: '彻底删除' };
  if (action === 'delete') {
    const ok = await confirmDialog({
      title: `把选中的 ${ids.length} 条活动移入回收站？`,
      text: '回收站里的活动可以恢复，不会被立即删除。',
      okText: '移入回收站',
    });
    if (!ok) return;
  }
  if (action === 'purge') {
    const ok = await confirmDialog({
      title: `彻底删除选中的 ${ids.length} 条活动？`,
      text: '会同时删除关联图片，无法恢复。',
      okText: '彻底删除',
    });
    if (!ok) return;
  }
  try {
    await api(`${API}/batch`, { method: 'POST', body: JSON.stringify({ ids, action }) });
    toast(`已${labels[action] || '处理'} ${ids.length} 条`);
    state.selected.clear();
    await loadActivities();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function restoreActivity(id) {
  try {
    await api(`${API}/${encodeURIComponent(id)}/restore`, { method: 'POST', body: '{}' });
    toast('活动已恢复');
    closeDrawer();
    await loadActivities();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function purgeActivity(id) {
  const ok = await confirmDialog({
    title: '彻底删除这条活动？',
    text: '会同时删除关联图片，无法恢复。',
    okText: '彻底删除',
  });
  if (!ok) return;
  try {
    await api(`${API}/${encodeURIComponent(id)}/purge`, { method: 'DELETE' });
    toast('已彻底删除');
    closeDrawer();
    await loadActivities();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const label = $('#themeLabel');
  if (label) label.textContent = theme === 'dark' ? '浅色' : '深色';
  const button = $('#themeBtn');
  if (button) button.title = theme === 'dark' ? '切换到浅色模式' : '切换到深色模式';
  try { localStorage.setItem('gl-theme', theme); } catch { /* ignore */ }
}

function initTheme() {
  let saved = '';
  try { saved = localStorage.getItem('gl-theme') || ''; } catch { /* ignore */ }
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(saved || (prefersDark ? 'dark' : 'light'));
}

function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
}

async function showNotifyLog() {
  const box = $('#notifyLog');
  if (!box) return;
  if (!box.hidden) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.textContent = '加载中…';
  try {
    const data = await api('/api/notify-log');
    const entries = data.entries || [];
    box.innerHTML = entries.length ? entries.map((entry) => `
      <div class="log-row">
        <span class="log-time">${esc(formatUpdated(entry.at))}</span>
        <b>${esc(entry.trigger === 'manual' ? '手动' : entry.trigger)}</b>
        <span>${esc(entry.by || '')}</span>
        <span>成功 ${esc(entry.sent)}/${esc((entry.groups || []).length)} 个群</span>
      </div>`).join('') : '<div class="log-row">还没有发送记录</div>';
  } catch (err) {
    box.textContent = err.message;
  }
}

async function showActivityLog() {
  const box = $('#adminLog');
  if (!box) return;
  if (!box.hidden) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.textContent = '加载中…';
  try {
    const data = await api('/api/activity-log');
    const entries = data.entries || [];
    box.innerHTML = entries.length ? entries.map((entry) => `
      <div class="log-row">
        <span class="log-time">${esc(formatUpdated(entry.at))}</span>
        <b>${esc(entry.user)}</b>
        <span>${esc(entry.action)}</span>
        <span>${esc(entry.detail || '')}</span>
      </div>`).join('') : '<div class="log-row">还没有操作记录</div>';
  } catch (err) {
    box.textContent = err.message;
  }
}

async function refreshBotStatus() {
  if (!state.user?.authEnabled || !canEdit()) return;
  try {
    const status = await api('/api/qq-status');
    const chip = $('#botChip');
    if (chip) chip.hidden = !(status.configured && !status.online);
  } catch {
    /* 忽略 */
  }
}

function passwordStrength(value) {
  if (!value) return 0;
  let score = 0;
  if (value.length >= 8) score += 1;
  if (/[A-Za-z]/.test(value) && /\d/.test(value)) score += 1;
  if (/[^A-Za-z0-9]/.test(value) || value.length >= 12) score += 1;
  return Math.min(score, 3);
}

function bindPasswordMeter(input, meter) {
  if (!input || !meter) return;
  input.addEventListener('input', () => {
    const level = passwordStrength(input.value);
    meter.hidden = !input.value;
    meter.dataset.level = String(level);
    const label = level >= 3 ? '强' : level === 2 ? '中' : '弱';
    const small = $('small', meter);
    if (small) small.textContent = input.value ? `密码强度：${label}` : '';
  });
}

function bindEvents() {
  $('#addBtn')?.addEventListener('click', () => openForm());
  $('#onlineMapBtn')?.addEventListener('click', () => openOnlineMap('tmp'));
  $('#hmpMapBtn')?.addEventListener('click', () => openOnlineMap('hmp'));
  $$('[data-map-close]').forEach((node) => node.addEventListener('click', closeOnlineMap));
  $('#onlineMapTabs')?.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-online-platform]');
    if (tab) loadOnlinePlatform(tab.dataset.onlinePlatform);
  });
  $('#onlineMapServer')?.addEventListener('change', (event) => {
    if (state.onlinePlatform === 'hmp') return;
    const map = Number(event.target.value);
    if (map) loadOnlineMap(map);
  });
  $('#onlineCompanyBtn')?.addEventListener('click', toggleOnlineCompany);
  $('#onlineMapRefresh')?.addEventListener('click', () => {
    if (state.onlinePlatform === 'hmp') {
      loadOnlineMap(0);
      return;
    }
    const map = Number($('#onlineMapServer')?.value || 0);
    if (map) loadOnlineMap(map);
  });
  const mapWrap = $('#onlineMapWrap');
  if (mapWrap) {
    mapWrap.addEventListener('wheel', (event) => {
      event.preventDefault();
      const canvas = $('#onlineMapCanvas');
      if (!canvas || !canvas.clientWidth) return;
      const rect = mapWrap.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const contentX = (mapWrap.scrollLeft + x) / canvas.clientWidth;
      const contentY = (mapWrap.scrollTop + y) / canvas.clientHeight;
      const next = (state.onlineMapZoom || 1) + (event.deltaY < 0 ? 0.25 : -0.25);
      applyOnlineZoom(next);
      requestAnimationFrame(() => {
        mapWrap.scrollLeft = contentX * canvas.clientWidth - x;
        mapWrap.scrollTop = contentY * canvas.clientHeight - y;
      });
    }, { passive: false });
    mapWrap.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      if (event.target.closest('.online-dot, .online-map-zoom, button, input')) return;
      state.mapDrag = {
        startX: event.clientX,
        startY: event.clientY,
        left: mapWrap.scrollLeft,
        top: mapWrap.scrollTop,
      };
      mapWrap.classList.add('dragging');
      mapWrap.setPointerCapture?.(event.pointerId);
    });
    mapWrap.addEventListener('pointermove', (event) => {
      if (!state.mapDrag) return;
      event.preventDefault();
      mapWrap.scrollLeft = state.mapDrag.left - (event.clientX - state.mapDrag.startX);
      mapWrap.scrollTop = state.mapDrag.top - (event.clientY - state.mapDrag.startY);
    });
    const endDrag = () => {
      if (!state.mapDrag) return;
      state.mapDrag = null;
      mapWrap.classList.remove('dragging');
    };
    mapWrap.addEventListener('pointerup', endDrag);
    mapWrap.addEventListener('pointercancel', endDrag);
    mapWrap.addEventListener('pointerleave', endDrag);
  }
  $('#onlineMapSearch')?.addEventListener('input', (event) => renderOnlineSearch(event.target.value));
  $('#onlineMapResults')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-player-key]');
    if (!button) return;
    const key = button.dataset.playerKey;
    const player = (state.tmpMapPlayers || []).find((row) => (String(row.id || '') || String(row.name || '')) === key);
    if (player) lockOnlinePlayer(player);
  });
  $('#onlineMapDots')?.addEventListener('click', (event) => {
    const dot = event.target.closest('[data-player-key]');
    if (!dot) return;
    const key = dot.dataset.playerKey;
    const player = (state.tmpMapPlayers || []).find((row) => (String(row.id || '') || String(row.name || '')) === key);
    if (player) lockOnlinePlayer(player);
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.online-map-search')) {
      const results = $('#onlineMapResults');
      if (results) results.hidden = true;
    }
  });
  $('#emptyAddBtn')?.addEventListener('click', () => {
    if (state.activities.length && visibleActivities().length === 0) {
      state.query = '';
      state.filter = 'all';
      $('#searchInput').value = '';
      $$('.chip').forEach((chip) => chip.classList.toggle('is-active', chip.dataset.filter === 'all'));
      renderList();
    } else {
      openForm();
    }
  });

  $('#logoutBtn')?.addEventListener('click', async () => {
    try {
      await fetch('/api/logout', { method: 'POST' });
    } catch {
      /* 忽略网络错误，直接回登录页 */
    }
    location.replace('/login.html');
  });

  $('#adminBtn')?.addEventListener('click', openAdmin);
  $$('[data-admin-close]').forEach((node) => node.addEventListener('click', closeAdmin));
  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-bg-open]')) openBgModal();
  });
  $$('[data-bg-close]').forEach((node) => node.addEventListener('click', closeBgModal));
  $('#bgFile')?.addEventListener('change', (event) => uploadBgFiles(event.target.files));
  $('#bgGrid')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-bg-del]');
    if (button) deleteBgFile(button.dataset.bgDel);
  });
  $('#adminBody').addEventListener('click', onAdminClick);
  $('#adminBody').addEventListener('change', onAdminChange);
  $('#adminRefreshBtn')?.addEventListener('click', () => loadAdminUsers());
  $('#adminSearch')?.addEventListener('input', (event) => {
    const value = event.target.value;
    clearTimeout(adminSearchTimer);
    adminSearchTimer = setTimeout(() => {
      adminQuery = value;
      adminPage = 1;
      renderAdmin();
    }, 150);
  });

  $('#passwordBtn')?.addEventListener('click', openPasswordModal);
  $$('[data-password-close]').forEach((node) => node.addEventListener('click', closePasswordModal));
  $('#passwordForm').addEventListener('submit', submitPassword);

  $('#notifyBtn')?.addEventListener('click', () => openMessageCenter('notify'));
  $$('[data-message-tab]').forEach((button) => {
    button.addEventListener('click', () => switchMessageTab(button.dataset.messageTab, true));
  });
  $$('[data-notify-close]').forEach((node) => node.addEventListener('click', closeNotify));

  $('#noticeSend')?.addEventListener('click', sendGroupNotice);
  $('#noticeDelete')?.addEventListener('click', deleteTodayGroupNotice);
  $('#noticeImageSelect')?.addEventListener('change', paintNoticeImage);
  $('#noticeImageUpload')?.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    uploadNoticeImage(file);
  });
  $('#noticeImageDefault')?.addEventListener('click', setDefaultNoticeImage);
  $('#noticeImageDelete')?.addEventListener('click', deleteNoticeImage);

  $('#tmpBtn')?.addEventListener('click', openTmpEvents);
  $$('[data-tmp-close]').forEach((node) => node.addEventListener('click', closeTmpEvents));
  $('#tmpRefresh')?.addEventListener('click', () => loadTmpEvents(true));

  $('#backupBtn')?.addEventListener('click', openBackup);
  $$('[data-backup-close]').forEach((node) => node.addEventListener('click', closeBackup));
  $('#dbMaintainBtn')?.addEventListener('click', openDbMaintenance);
  $$('[data-db-close]').forEach((node) => node.addEventListener('click', closeDbMaintenance));
  $('#dbLayer')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-db-action]');
    if (button) runDbAction(button.dataset.dbAction, button);
  });
  $('#backupCreate')?.addEventListener('click', createBackup);
  $('#backupUpload')?.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    uploadBackupFile(file);
  });
  $('#backupList')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-restore]');
    if (button) restoreBackup(button.dataset.restore);
  });
  $('#notifyCopy').addEventListener('click', copyNotifyText);
  $('#notifySend').addEventListener('click', sendNotify);
  $('#notifyTemplateBtn')?.addEventListener('click', () => openTemplateEditor('notice'));
  $('#noticeTemplateBtn')?.addEventListener('click', () => openTemplateEditor('announcement'));
  $$('[data-template-close]').forEach((node) => node.addEventListener('click', closeTemplateEditor));
  $('#templateSave').addEventListener('click', saveTemplate);
  $('#templateReset')?.addEventListener('click', () => {
    if (!templateDefault) return;
    $('#templateText').value = templateDefault;
  });
  $('#notifyLogBtn')?.addEventListener('click', showNotifyLog);
  $('#adminLogBtn')?.addEventListener('click', showActivityLog);

  bindPasswordMeter($('#pw-new'), $('#pwMeter'));

  $('#searchInput').addEventListener('input', (event) => {
    const value = event.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.query = value;
      renderList();
    }, 160);
  });

  $('#statusFilters').addEventListener('click', (event) => {
    const chip = event.target.closest('.chip');
    if (!chip) return;
    state.filter = chip.dataset.filter;
    $$('.chip').forEach((node) => node.classList.toggle('is-active', node === chip));
    renderList();
  });

  $('#sortSelect').addEventListener('change', (event) => {
    state.sort = event.target.value;
    renderList();
  });

  $('#themeBtn')?.addEventListener('click', toggleTheme);
  $('#batchBtn')?.addEventListener('click', () => setBatch(!state.batch));
  $('#batchExit')?.addEventListener('click', () => setBatch(false));
  $('#batchSelectAll')?.addEventListener('click', () => {
    const ids = visibleActivities().slice(0, state.page * state.pageSize).map((item) => item.id);
    if (state.selected.size === ids.length) state.selected.clear();
    else ids.forEach((id) => state.selected.add(id));
    renderList();
    updateBatchBar();
  });
  $('#batchDone')?.addEventListener('click', () => runBatch('done'));
  $('#batchUndone')?.addEventListener('click', () => runBatch('undone'));
  $('#batchDelete')?.addEventListener('click', () => runBatch('delete'));
  $('#batchRestore')?.addEventListener('click', () => runBatch('restore'));
  $('#batchPurge')?.addEventListener('click', () => runBatch('purge'));

  $('#viewToggle')?.addEventListener('click', openCalendar);
  $$('[data-calendar-close]').forEach((node) => node.addEventListener('click', closeCalendar));

  $('#trashBtn')?.addEventListener('click', () => setTrash(!state.trash));
  $('#trashBack')?.addEventListener('click', () => setTrash(false));

  $('#loadMoreBtn')?.addEventListener('click', () => {
    state.page += 1;
    renderList();
  });

  $('#calendar')?.addEventListener('click', (event) => {
    const nav = event.target.closest('[data-cal]');
    if (nav) {
      changeCalendarMonth(Number(nav.dataset.cal));
      return;
    }
    const ev = event.target.closest('[data-open]');
    if (ev) {
      openDrawer(ev.dataset.open);
      return;
    }
    const day = event.target.closest('[data-date]');
    if (day) {
      state.query = day.dataset.date;
      $('#searchInput').value = day.dataset.date;
      closeCalendar();
      renderAll();
    }
  });

  $('#list').addEventListener('change', (event) => {
    const box = event.target.closest('[data-select]');
    if (!box) return;
    if (box.checked) state.selected.add(box.dataset.select);
    else state.selected.delete(box.dataset.select);
    updateBatchBar();
  });

  // 列表：大图 / 勾选切换 / 编辑 / 删除 / 详情
  $('#list').addEventListener('click', (event) => {
    const imgBtn = event.target.closest('[data-img]');
    if (imgBtn) {
      openLightbox(imgBtn.dataset.img, imgBtn.dataset.label);
      return;
    }

    const toggleBtn = event.target.closest('[data-toggle]');
    if (toggleBtn) {
      toggleFlag(toggleBtn.dataset.id, toggleBtn.dataset.toggle);
      return;
    }

    const actionBtn = event.target.closest('[data-action]');
    if (actionBtn) {
      const { action, id } = actionBtn.dataset;
      if (action === 'edit') openForm(state.activities.find((row) => row.id === id));
      if (action === 'delete') deleteActivity(id);
      if (action === 'restore') restoreActivity(id);
      if (action === 'purge') purgeActivity(id);
      return;
    }

    if (event.target.closest('.card-check')) return;

    const card = event.target.closest('.card');
    if (card) openDrawer(card.dataset.id);
  });

  $('#historyBtn')?.addEventListener('click', async () => {
    const wasTrash = state.trash;
    state.history = !state.history;
    state.page = 1;
    if (wasTrash) {
      state.trash = false;
      $('#trashBanner').hidden = true;
      await loadActivities();
    } else {
      renderAll();
    }
  });

  $('#historyView')?.addEventListener('click', (event) => {
    if (event.target.closest('[data-history-back]')) {
      state.history = false;
      renderAll();
      return;
    }
    const row = event.target.closest('[data-history-open]');
    if (row) openDrawer(row.dataset.historyOpen);
  });

  $('#historyView')?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const row = event.target.closest('[data-history-open]');
    if (!row) return;
    event.preventDefault();
    openDrawer(row.dataset.historyOpen);
  });

  // 抽屉内事件
  $('#drawerLayer').addEventListener('click', (event) => {
    if (event.target.closest('[data-drawer-close]')) return closeDrawer();

    const shareBtn = event.target.closest('[data-share]');
    if (shareBtn) {
      const link = `${location.origin}/share.html?id=${encodeURIComponent(shareBtn.dataset.share)}`;
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(link).then(
          () => toast('分享链接已复制'),
          () => toast(link, 'error'),
        );
      } else {
        toast(link);
      }
      return;
    }

    const imgBtn = event.target.closest('[data-img]');
    if (imgBtn) return openLightbox(imgBtn.dataset.img, imgBtn.dataset.label);

    const toggleBtn = event.target.closest('[data-toggle]');
    if (toggleBtn) return toggleFlag(toggleBtn.dataset.id, toggleBtn.dataset.toggle);

    const actionBtn = event.target.closest('[data-action]');
    if (actionBtn) {
      const { action, id } = actionBtn.dataset;
      if (action === 'edit') {
        const item = state.activities.find((row) => row.id === id);
        if (item) {
          closeDrawer();
          openForm(item);
        }
      }
      if (action === 'delete') deleteActivity(id);
      if (action === 'restore') restoreActivity(id);
      if (action === 'purge') purgeActivity(id);
    }
  });

  // 表单
  $('#activityForm').addEventListener('submit', submitForm);
  $('#platformTabs')?.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-platform]');
    if (tab) setPlatform(tab.dataset.platform, true);
  });
  $('#f-slotPrefix')?.addEventListener('change', renderSlotPreview);
  $('#f-parkingSlot')?.addEventListener('input', renderSlotPreview);
  $('#f-name')?.addEventListener('input', () => {
    clearTimeout(nameSuggestTimer);
    const query = $('#f-name').value.trim();
    if (query.length < 2) {
      hideNameSuggest();
      return;
    }
    nameSuggestTimer = setTimeout(() => searchTmpName(query), 450);
  });
  $('#f-name')?.addEventListener('blur', () => {
    setTimeout(hideNameSuggest, 160);
  });
  $('#f-name')?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideNameSuggest();
  });
  $('#nameSuggest')?.addEventListener('pointerdown', (event) => event.preventDefault());
  $('#nameSuggest')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-name-index]');
    if (!button) return;
    const item = nameSuggestItems[Number(button.dataset.nameIndex)];
    if (!item) return;
    $('#f-name').value = item.vtc ? `${item.name} · ${item.vtc}` : item.name;
    hideNameSuggest();
    fillTmpEventDetails(item.id);
  });
  $$('[data-form-close]').forEach((node) => node.addEventListener('click', () => closeForm()));
  $('#confirmOk').addEventListener('click', () => settleConfirm(true));
  $$('[data-confirm-cancel]').forEach((node) => node.addEventListener('click', () => settleConfirm(false)));
  $('#lightbox').addEventListener('click', closeLightbox);
  $('#lightboxImg').addEventListener('click', (event) => {
    event.stopPropagation();
    $('#lightbox').classList.toggle('is-zoomed');
  });
  $('.lightbox-close').addEventListener('click', (event) => {
    event.stopPropagation();
    closeLightbox();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if ($('#lightbox').hidden && $('#confirmLayer').hidden && !$('#adminLayer').hidden) {
      return closeAdmin();
    }
    if (!$('#calendarLayer').hidden) return closeCalendar();
    if (!$('#tmpLayer').hidden) return closeTmpEvents();
    if (!$('#backupLayer').hidden) return closeBackup();
    if (!$('#dbLayer').hidden) return closeDbMaintenance();
    if (!$('#passwordLayer').hidden) return closePasswordModal();
    if (!$('#templateLayer').hidden) return closeTemplateEditor();
    if (!$('#notifyLayer').hidden) return closeNotify();
    if (!$('#lightbox').hidden) return closeLightbox();
    if (!$('#confirmLayer').hidden) return settleConfirm(false);
    if (!$('#formLayer').hidden) return closeForm();
    if (!$('#drawerLayer').hidden) closeDrawer();
  });

  // 多端同时登记：每 30 秒静默同步一次
  setInterval(async () => {
    if (document.hidden) return;
    if (!$('#formLayer').hidden || !$('#drawerLayer').hidden) return;
    try {
      const data = await api(state.trash ? `${API}?trash=1` : API);
      const next = Array.isArray(data?.activities) ? data.activities : [];
      state.trashCount = Number(data?.trashCount) || 0;
      const signature = (list) => list.map((item) => `${item.id}:${item.updatedAt}`).join('|');
      if (signature(next) !== signature(state.activities)) {
        state.activities = next;
        renderAll();
      }
      updateTrashBadge();
      refreshPending();
    } catch {
      /* 静默失败，下一轮再试 */
    }
  }, 30000);

  // 心跳：页面开着就每分钟续一次会话（关掉页面后不再续期，超时就要重新登录）
  setInterval(() => {
    fetch('/api/me', { headers: { Accept: 'application/json' } }).catch(() => {});
  }, 60000);
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

function applyUser() {
  document.body.dataset.role = state.user.role;
  const chip = $('#userChip');
  if (chip) chip.hidden = false;

  const localMode = state.user.authEnabled === false;
  const nameEl = $('#userName');
  if (nameEl) nameEl.textContent = localMode ? '本地' : state.user.username;
  const roleEl = $('#userRole');
  if (roleEl) {
    roleEl.textContent = localMode
      ? '未启用登录'
      : currentRole() === 'owner' ? '主管理' : currentRole() === 'manager' ? '管理' : '用户';
  }
  const avatarEl = $('#userAvatar');
  if (avatarEl) avatarEl.textContent = localMode ? '本' : (state.user.username || '?').slice(0, 1).toUpperCase();

  const tmpBtn = $('#tmpBtn');
  if (tmpBtn) tmpBtn.hidden = false;
  const backupBtn = $('#backupBtn');
  if (backupBtn) backupBtn.hidden = !isOwner();

  if (localMode) $('#logoutBtn')?.remove();

  if (state.user.authEnabled) {
    if (isOwner()) {
      const adminBtn = $('#adminBtn');
      if (adminBtn) adminBtn.hidden = false;
      syncBgButton();
      refreshPending();
    }
    if (canEdit()) {
      const notifyBtn = $('#notifyBtn');
      if (notifyBtn) notifyBtn.hidden = false;
      const saveLoaderLink = $('#saveLoaderLink');
      if (saveLoaderLink) saveLoaderLink.hidden = false;
    }
  }

  if (!canEdit()) {
    $('#addBtn')?.remove();
    $('#emptyAddBtn')?.remove();
  } else {
    const batchBtn = $('#batchBtn');
    if (batchBtn) batchBtn.hidden = false;
    const trashBtn = $('#trashBtn');
    if (trashBtn) trashBtn.hidden = false;
  }
}

async function boot() {
  try {
    const res = await fetch('/api/me', { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      location.replace('/login.html');
      return;
    }
    state.user = await res.json();
  } catch {
    location.replace('/login.html');
    return;
  }

  // 页面文件和脚本不是同一版本时，先提示刷新，避免出现莫名其妙的空指针错误
  if (document.body.dataset.version !== APP_VERSION) {
    toast('页面文件版本不一致，请按 Ctrl + F5 强制刷新', 'error');
  }

  applyUser();
  state.calendarMonth = currentMonth();
  initTheme();
  bindDrops();
  bindEvents();
  loadOnlineCount();
  refreshBotStatus();
  setInterval(refreshBotStatus, 60000);
  await loadActivities();

  let historyDay = todayString();
  setInterval(() => {
    const day = todayString();
    if (day === historyDay) return;
    historyDay = day;
    renderAll();
  }, 30000);
}

boot();
