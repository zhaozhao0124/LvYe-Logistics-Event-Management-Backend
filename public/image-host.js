'use strict';

(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const MAX_BYTES = 16 * 1024 * 1024;
  const PAGE_SIZE = 24;
  const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  const ROLE_LABELS = { owner: '主管理', manager: '管理', viewer: '只读' };
  const LINK_FIELDS = [
    { key: 'url', label: 'URL', note: '图片直链' },
    { key: 'html', label: 'HTML', note: '网页中嵌入图片' },
    { key: 'bbcode', label: 'BBCode', note: '论坛 / 群聊使用' },
    { key: 'markdown', label: 'Markdown', note: 'Markdown 图片' },
    { key: 'markdownLink', label: 'Markdown with link', note: '缩略图链接到原图' },
    { key: 'thumbnailUrl', label: 'Thumbnail url', note: '缩略图直链' },
    { key: 'deleteUrl', label: 'Delete url', note: '打开删除确认页' },
  ];
  const state = {
    user: null,
    canManage: false,
    images: [],
    stats: { count: 0, totalBytes: 0 },
    query: '',
    sort: 'new',
    mineOnly: false,
    visibleLimit: PAGE_SIZE,
    selectMode: false,
    selected: new Set(),
    lightboxItem: null,
    uploading: false,
    exportItem: null,
  };

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(value < 10 * 1024 ? 1 : 0)} KB`;
    if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
    return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }

  function formatDate(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    });
  }

  function toast(message, kind = '') {
    const wrap = $('#toastWrap');
    if (!wrap) return;
    const node = document.createElement('div');
    node.className = `gh-toast${kind === 'error' ? ' is-error' : ''}`;
    node.textContent = message;
    wrap.appendChild(node);
    setTimeout(() => {
      node.classList.add('is-leaving');
      setTimeout(() => node.remove(), 220);
    }, 2800);
  }

  async function api(url, options = {}) {
    const headers = { Accept: 'application/json', ...(options.headers || {}) };
    const response = await fetch(url, { ...options, headers });
    let data = null;
    try { data = await response.json(); } catch { data = null; }
    if (response.status === 401) {
      window.location.href = '/login.html';
      throw new Error('登录已过期，请重新登录');
    }
    if (!response.ok) throw new Error(data?.error || `请求失败（${response.status}）`);
    return data;
  }

  /* -------------------------------------------------------------- 主题 */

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

  /* -------------------------------------------------------------- 用户 */

  async function loadUser() {
    try {
      const me = await api('/api/me');
      state.user = me;
      state.canManage = me.role === 'owner' || me.role === 'manager';
      const displayName = me.displayName || me.username || '用户';
      $('#ghUserName').textContent = displayName;
      $('#ghUserRole').textContent = ROLE_LABELS[me.role] || me.role || '成员';
      $('#ghUserAvatar').textContent = Array.from(displayName.trim())[0]?.toUpperCase() || '·';
      $('#ghUserChip').hidden = false;

      $('#chooseBtn').disabled = !state.canManage;
      $('#fileInput').disabled = !state.canManage;
      $('#uploadPanel').classList.toggle('is-disabled', !state.canManage);
      $('#readonlyHint').hidden = state.canManage;
      $('#selectModeBtn').hidden = !state.canManage;
      $('#mineFilterBtn').hidden = !state.canManage;
    } catch (error) {
      toast(error.message || '读取账号信息失败', 'error');
    }
  }

  /* -------------------------------------------------------------- 图片库 */

  function emptyState(title, description) {
    return `<div class="gh-empty">
      <div class="gh-empty-art" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="m21 15-5-5L5 20"/></svg>
      </div>
      <h3>${esc(title)}</h3>
      <p>${esc(description)}</p>
    </div>`;
  }

  function findImage(id) {
    return state.images.find((item) => item.id === id) || null;
  }

  function cardHtml(item) {
    const extension = String(item.links?.url || '').split('.').pop().toUpperCase() || 'IMG';
    const dimensions = item.width && item.height ? `<span>${Number(item.width)}×${Number(item.height)}</span>` : '';
    const uploader = item.uploaderName ? `<span>· ${esc(item.uploaderName)}</span>` : '';
    const selected = state.selected.has(item.id);
    const selecting = state.selectMode && state.canManage;
    return `<article class="gh-card${selected ? ' is-selected' : ''}${selecting ? ' is-selecting' : ''}" data-id="${esc(item.id)}">
      <a class="gh-thumb-link" href="${esc(item.links.url)}" target="_blank" rel="noopener" title="查看大图" data-preview="${esc(item.id)}">
        <img src="${esc(item.links.thumbnailUrl)}" alt="${esc(item.fileName)}" loading="lazy">
        <span class="gh-type-badge">${esc(extension.slice(0, 5))}</span>
      </a>
      ${selecting ? `<button type="button" class="gh-select-box${selected ? ' is-checked' : ''}" data-select="${esc(item.id)}" role="checkbox" aria-checked="${selected}" title="${selected ? '取消选择' : '选择图片'}" aria-label="${selected ? '取消选择' : '选择图片'}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4 4L19 6"/></svg>
      </button>` : ''}
      ${state.canManage && !selecting ? `<button type="button" class="gh-thumb-delete" data-delete="${esc(item.id)}" title="删除图片" aria-label="删除图片">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/></svg>
      </button>` : ''}
      <div class="gh-card-body">
        <div class="gh-card-name" title="${esc(item.fileName)}">${esc(item.fileName)}</div>
        <div class="gh-card-meta">
          <span>${formatBytes(item.size)}</span>${dimensions}<span>${esc(formatDate(item.createdAt))}</span>${uploader}
        </div>
        <div class="gh-card-actions">
          <button type="button" class="btn primary gh-small-btn" data-export="${esc(item.id)}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.07 0l1.4-1.4a5 5 0 0 0-7.07-7.07L10 6"/><path d="M14 11a5 5 0 0 0-7.07 0l-1.4 1.4a5 5 0 0 0 7.07 7.07L14 18"/></svg>
            导出链接
          </button>
          <button type="button" class="btn ghost gh-small-btn" data-copy-url="${esc(item.id)}">复制直链</button>
        </div>
      </div>
    </article>`;
  }

  function filteredSortedImages() {
    const query = state.query.trim().toLowerCase();
    let items = state.images.filter((item) => {
      if (!query) return true;
      return `${item.fileName || ''} ${item.uploaderName || ''} ${item.uploader || ''}`.toLowerCase().includes(query);
    });
    if (state.mineOnly && state.user) {
      items = items.filter((item) => item.uploader === state.user.username);
    }
    if (state.sort === 'old') {
      items.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    } else if (state.sort === 'name') {
      items.sort((a, b) => String(a.fileName || '').localeCompare(String(b.fileName || ''), 'zh-CN', { numeric: true }));
    } else if (state.sort === 'size') {
      items.sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0));
    } else {
      items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    }
    return items;
  }

  function selectedImages() {
    return state.images.filter((item) => state.selected.has(item.id));
  }

  function updateSelectionUi() {
    const canManage = state.canManage && state.images.length > 0;
    const toggle = $('#selectModeBtn');
    if (!state.canManage || !state.images.length) {
      state.selectMode = false;
      state.selected.clear();
    }
    if (toggle) {
      toggle.hidden = !state.canManage;
      toggle.classList.toggle('is-active', state.selectMode);
      toggle.setAttribute('aria-pressed', String(state.selectMode));
      toggle.textContent = state.selectMode ? '退出多选' : '批量选择';
      toggle.disabled = !canManage;
    }
    const bar = $('#selectionBar');
    if (!bar) return;
    const active = state.selectMode && state.canManage;
    bar.hidden = !active;
    if (!active) return;
    const count = state.selected.size;
    $('#selectedCount').textContent = String(count);
    $('#copySelectedBtn').disabled = count === 0;
    $('#deleteSelectedBtn').disabled = count === 0;
    const items = filteredSortedImages();
    const allSelected = items.length > 0 && items.every((item) => state.selected.has(item.id));
    const selectAll = $('#selectAllVisibleBtn');
    selectAll.disabled = items.length === 0 || allSelected;
    selectAll.textContent = allSelected ? '已全选当前结果' : '全选当前结果';
    $('#clearSelectionBtn').textContent = count ? '取消选择' : '退出多选';
  }

  function renderStats() {
    $('#ghCount').textContent = String(state.stats.count ?? state.images.length ?? 0);
    $('#ghStorage').textContent = formatBytes(state.stats.totalBytes || 0);
  }

  function renderGallery() {
    const items = filteredSortedImages();
    const sub = $('#ghLibrarySub');
    if (!state.images.length) {
      sub.textContent = '还没有上传图片';
      $('#galleryGrid').innerHTML = emptyState('图床还是空的', '上传第一张图片后，这里会出现图片和可复制的链接。');
      $('#loadMoreWrap').hidden = true;
      updateSelectionUi();
      return;
    }
    const filtering = Boolean(state.query.trim()) || state.mineOnly;
    sub.textContent = filtering
      ? `筛选到 ${items.length} / ${state.images.length} 张图片`
      : `共 ${state.images.length} 张图片 · 点击图片可预览，点击“导出链接”获取格式`;
    const visible = items.slice(0, state.visibleLimit);
    $('#galleryGrid').innerHTML = visible.length
      ? visible.map(cardHtml).join('')
      : emptyState('没有找到匹配图片', '换个关键词试试，或清空搜索框查看全部图片。');
    const remaining = items.length - visible.length;
    $('#loadMoreWrap').hidden = remaining <= 0;
    if (remaining > 0) $('#loadMoreHint').textContent = `还有 ${remaining} 张未显示（已显示 ${visible.length} / ${items.length}）`;
    updateSelectionUi();
  }

  async function loadGallery() {
    try {
      const data = await api('/api/gallery/images');
      state.images = Array.isArray(data.images) ? data.images : [];
      state.stats = data.stats || {
        count: state.images.length,
        totalBytes: state.images.reduce((sum, item) => sum + (Number(item.size) || 0), 0),
      };
      const validIds = new Set(state.images.map((item) => item.id));
      for (const id of [...state.selected]) {
        if (!validIds.has(id)) state.selected.delete(id);
      }
      if (state.lightboxItem && !validIds.has(state.lightboxItem.id)) closeLightbox();
      renderStats();
      renderGallery();
    } catch (error) {
      $('#galleryGrid').innerHTML = emptyState('图片库加载失败', error.message || '请稍后点击“刷新”重试。');
      $('#ghLibrarySub').textContent = '读取失败';
      toast(error.message || '图片库加载失败', 'error');
    }
  }

  /* -------------------------------------------------------------- 批量选择 */

  function toggleSelectionMode() {
    if (!state.canManage || !state.images.length) return;
    state.selectMode = !state.selectMode;
    if (!state.selectMode) state.selected.clear();
    renderGallery();
  }

  function toggleSelected(id) {
    if (!state.selectMode) return;
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
    renderGallery();
  }

  function selectAllFiltered() {
    if (!state.selectMode) return;
    for (const item of filteredSortedImages()) state.selected.add(item.id);
    renderGallery();
  }

  function clearSelectionOrExit() {
    if (state.selected.size) {
      state.selected.clear();
    } else {
      state.selectMode = false;
    }
    renderGallery();
  }

  async function copySelectedLinks() {
    const items = selectedImages();
    if (!items.length) return;
    try {
      await copyText(items.map((item) => item.links.url).join('\n'));
      toast(`已复制 ${items.length} 张图片的直链`, 'success');
    } catch (error) {
      toast(error.message || '复制失败', 'error');
    }
  }

  async function deleteSelectedImages() {
    const items = selectedImages();
    if (!items.length) return;
    const yes = window.confirm(`确定删除选中的 ${items.length} 张图片吗？\n删除后图片直链和缩略图链接都会失效，且无法恢复。`);
    if (!yes) return;
    let removed = 0;
    let failed = 0;
    for (const item of items) {
      try {
        await api(`/api/gallery/images/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        removed += 1;
        state.selected.delete(item.id);
        if (state.lightboxItem?.id === item.id) closeLightbox();
      } catch {
        failed += 1;
      }
    }
    state.selectMode = false;
    state.selected.clear();
    await loadGallery();
    if (removed) toast(`已删除 ${removed} 张图片`, 'success');
    if (failed) toast(`有 ${failed} 张图片删除失败，请刷新后重试`, 'error');
  }

  /* -------------------------------------------------------------- 大图预览 */

  function openLightbox(item) {
    if (!item?.links?.url) return;
    state.lightboxItem = item;
    const image = $('#lightboxImg');
    image.src = item.links.url;
    image.alt = item.fileName || '';
    $('#lightboxName').textContent = item.fileName || '图片';
    const metaParts = [formatBytes(item.size)];
    if (item.width && item.height) metaParts.push(`${Number(item.width)}×${Number(item.height)}`);
    metaParts.push(formatDate(item.createdAt));
    if (item.uploaderName) metaParts.push(item.uploaderName);
    $('#lightboxMeta').textContent = metaParts.filter(Boolean).join(' · ');
    $('#lightboxOpenBtn').href = item.links.url;
    const download = $('#lightboxDownloadBtn');
    download.href = item.links.url;
    download.setAttribute('download', item.fileName || 'image');
    $('#lightboxLayer').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    $('#lightboxLayer').hidden = true;
    state.lightboxItem = null;
    if ($('#linkLayer').hidden) document.body.style.overflow = '';
  }

  /* -------------------------------------------------------------- 上传 */

  function readAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('浏览器无法读取这个文件'));
      reader.readAsDataURL(file);
    });
  }

  function loadImageFile(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('浏览器无法解码这张图片'));
      image.src = url;
    });
  }

  async function prepareImage(file) {
    const dataUrl = await readAsDataURL(file);
    if (!dataUrl.startsWith(`data:${file.type};base64,`)) {
      throw new Error('读取到的图片格式不正确');
    }
    const objectUrl = URL.createObjectURL(file);
    try {
      const image = await loadImageFile(objectUrl);
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      if (!width || !height) throw new Error('读取图片尺寸失败');
      const scale = Math.min(1, 480 / Math.max(width, height));
      const thumbWidth = Math.max(1, Math.round(width * scale));
      const thumbHeight = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = thumbWidth;
      canvas.height = thumbHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('无法生成缩略图');
      context.fillStyle = '#111a22';
      context.fillRect(0, 0, thumbWidth, thumbHeight);
      context.drawImage(image, 0, 0, thumbWidth, thumbHeight);
      const thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.84);
      return { dataUrl, thumbnailDataUrl, width, height };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  function setProgress(index, total, name) {
    $('#uploadProgress').hidden = false;
    $('#uploadProgressText').textContent = `正在上传 ${index + 1} / ${total} · ${name}`;
    $('#uploadProgressBar').style.width = `${Math.round((index / total) * 100)}%`;
  }

  async function uploadFiles(fileInput) {
    if (!state.canManage) {
      toast('当前账号是只读角色，不能上传图片', 'error');
      return;
    }
    if (state.uploading) {
      toast('正在上传，请稍候…', 'error');
      return;
    }
    const files = Array.from(fileInput || []).filter((file) => file && file.size > 0);
    if (!files.length) return;

    state.uploading = true;
    let succeeded = 0;
    let lastImage = null;
    try {
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        if (!ALLOWED_TYPES.has(file.type)) {
          toast(`${file.name}：只支持 JPG / PNG / WebP / GIF`, 'error');
          continue;
        }
        if (file.size > MAX_BYTES) {
          toast(`${file.name}：超过 16 MB 上限`, 'error');
          continue;
        }
        setProgress(index, files.length, file.name);
        try {
          const prepared = await prepareImage(file);
          const data = await api('/api/gallery/images', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fileName: file.name,
              dataUrl: prepared.dataUrl,
              thumbnailDataUrl: prepared.thumbnailDataUrl,
              width: prepared.width,
              height: prepared.height,
            }),
          });
          if (data?.image) {
            succeeded += 1;
            lastImage = data.image;
          }
        } catch (error) {
          toast(`${file.name}：${error.message || '上传失败'}`, 'error');
        }
      }
      $('#uploadProgressBar').style.width = '100%';
      if (succeeded) {
        await loadGallery();
        toast(`已上传 ${succeeded} 张图片`, 'success');
        if (lastImage) openExport(lastImage);
      }
    } finally {
      state.uploading = false;
      $('#uploadProgress').hidden = true;
      $('#fileInput').value = '';
    }
  }

  /* -------------------------------------------------------------- 导出 / 删除 */

  function visibleLinks(item) {
    return LINK_FIELDS.filter((field) => item?.links && item.links[field.key]);
  }

  async function copyText(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch { /* 使用下面的兼容方式 */ }
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    document.body.appendChild(area);
    area.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch { copied = false; }
    area.remove();
    if (!copied) throw new Error('复制失败，请手动选中复制');
  }

  function openExport(item) {
    if (!item || !item.links) return;
    state.exportItem = item;
    $('#exportThumb').src = item.links.thumbnailUrl;
    $('#exportThumb').alt = item.fileName || '';
    $('#exportName').textContent = item.fileName || '图片';
    const metaParts = [formatBytes(item.size)];
    if (item.width && item.height) metaParts.push(`${Number(item.width)}×${Number(item.height)}`);
    metaParts.push(formatDate(item.createdAt));
    if (item.uploaderName) metaParts.push(item.uploaderName);
    $('#exportMeta').textContent = metaParts.filter(Boolean).join(' · ');
    $('#linkSub').textContent = item.fileName || '';
    $('#linkRows').innerHTML = visibleLinks(item).map((field) => `<div class="gh-link-row">
      <div class="gh-link-label"><strong>${esc(field.label)}</strong><small>${esc(field.note)}</small></div>
      <input class="gh-link-value" type="text" readonly value="${esc(item.links[field.key])}" aria-label="${esc(field.label)}" data-link-input="${esc(field.key)}">
      <button type="button" class="btn ghost gh-link-copy" data-copy-field="${esc(field.key)}">复制</button>
    </div>`).join('');
    $('#linkLayer').hidden = false;
    document.body.style.overflow = 'hidden';
    $('#linkLayer .gh-modal')?.scrollTo(0, 0);
  }

  function closeExport() {
    $('#linkLayer').hidden = true;
    document.body.style.overflow = $('#lightboxLayer').hidden ? '' : 'hidden';
    state.exportItem = null;
  }

  async function copyOneField(key) {
    const item = state.exportItem;
    if (!item?.links?.[key]) return;
    try {
      await copyText(item.links[key]);
      const label = LINK_FIELDS.find((field) => field.key === key)?.label || key;
      toast(`已复制 ${label}`, 'success');
    } catch (error) {
      toast(error.message || '复制失败', 'error');
    }
  }

  async function copyAllLinks() {
    const item = state.exportItem;
    if (!item) return;
    const text = visibleLinks(item)
      .map((field) => `${field.label}: ${item.links[field.key]}`)
      .join('\n');
    try {
      await copyText(text);
      toast('已复制全部链接', 'success');
    } catch (error) {
      toast(error.message || '复制失败', 'error');
    }
  }

  async function deleteImage(item) {
    if (!item || !state.canManage) return;
    const yes = window.confirm(`确定删除「${item.fileName || '这张图片'}」吗？\n删除后图片直链和缩略图链接都会失效，且无法恢复。`);
    if (!yes) return;
    try {
      await api(`/api/gallery/images/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      state.selected.delete(item.id);
      if (state.exportItem?.id === item.id) closeExport();
      if (state.lightboxItem?.id === item.id) closeLightbox();
      await loadGallery();
      toast('图片已删除', 'success');
    } catch (error) {
      toast(error.message || '删除失败', 'error');
    }
  }

  /* -------------------------------------------------------------- 事件 */

  function bindEvents() {
    $('#themeBtn')?.addEventListener('click', () => {
      applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    });

    const panel = $('#uploadPanel');
    const fileInput = $('#fileInput');
    $('#chooseBtn')?.addEventListener('click', () => fileInput.click());
    fileInput?.addEventListener('change', () => uploadFiles(fileInput.files));

    panel.addEventListener('click', (event) => {
      if (event.target.closest('button') || event.target.closest('input')) return;
      if (!state.canManage) {
        toast('当前账号是只读角色，不能上传图片', 'error');
        return;
      }
      fileInput.click();
    });

    ['dragenter', 'dragover'].forEach((eventName) => {
      panel.addEventListener(eventName, (event) => {
        if (!state.canManage) return;
        event.preventDefault();
        event.stopPropagation();
        panel.classList.add('is-dragover');
      });
    });
    ['dragleave', 'dragend'].forEach((eventName) => {
      panel.addEventListener(eventName, (event) => {
        if (event.relatedTarget && panel.contains(event.relatedTarget)) return;
        panel.classList.remove('is-dragover');
      });
    });
    panel.addEventListener('drop', (event) => {
      event.preventDefault();
      panel.classList.remove('is-dragover');
      if (!state.canManage) {
        toast('当前账号是只读角色，不能上传图片', 'error');
        return;
      }
      if (event.dataTransfer?.files?.length) uploadFiles(event.dataTransfer.files);
    });
    ['dragover', 'drop'].forEach((eventName) => {
      document.addEventListener(eventName, (event) => {
        if (!event.target.closest?.('#uploadPanel')) event.preventDefault();
      });
    });

    document.addEventListener('paste', (event) => {
      if (!state.canManage) return;
      const target = event.target;
      if (target && typeof target.closest === 'function' && target.closest('input, textarea, [contenteditable="true"]')) return;
      const files = event.clipboardData?.files;
      if (files && files.length) {
        event.preventDefault();
        uploadFiles(files);
      }
    });

    $('#searchInput')?.addEventListener('input', (event) => {
      state.query = event.target.value || '';
      state.visibleLimit = PAGE_SIZE;
      renderGallery();
    });

    $('#sortSelect')?.addEventListener('change', (event) => {
      state.sort = event.target.value || 'new';
      state.visibleLimit = PAGE_SIZE;
      renderGallery();
    });

    $('#mineFilterBtn')?.addEventListener('click', (event) => {
      state.mineOnly = !state.mineOnly;
      event.currentTarget.classList.toggle('is-active', state.mineOnly);
      event.currentTarget.setAttribute('aria-pressed', String(state.mineOnly));
      state.visibleLimit = PAGE_SIZE;
      renderGallery();
    });

    $('#selectModeBtn')?.addEventListener('click', toggleSelectionMode);
    $('#selectAllVisibleBtn')?.addEventListener('click', selectAllFiltered);
    $('#clearSelectionBtn')?.addEventListener('click', clearSelectionOrExit);
    $('#copySelectedBtn')?.addEventListener('click', copySelectedLinks);
    $('#deleteSelectedBtn')?.addEventListener('click', deleteSelectedImages);
    $('#loadMoreBtn')?.addEventListener('click', () => {
      state.visibleLimit += PAGE_SIZE;
      renderGallery();
    });

    $('#refreshBtn')?.addEventListener('click', async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await loadGallery();
        toast('图片库已刷新', 'success');
      } finally {
        button.disabled = false;
      }
    });

    $('#galleryGrid')?.addEventListener('click', (event) => {
      const selectButton = event.target.closest('[data-select]');
      if (selectButton) {
        toggleSelected(selectButton.dataset.select);
        return;
      }
      const previewLink = event.target.closest('[data-preview]');
      if (previewLink) {
        const item = findImage(previewLink.dataset.preview);
        if (!item) return;
        if (state.selectMode) {
          event.preventDefault();
          toggleSelected(item.id);
          return;
        }
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        openLightbox(item);
        return;
      }
      const exportButton = event.target.closest('[data-export]');
      if (exportButton) {
        const item = findImage(exportButton.dataset.export);
        if (item) openExport(item);
        return;
      }
      const copyButton = event.target.closest('[data-copy-url]');
      if (copyButton) {
        const item = findImage(copyButton.dataset.copyUrl);
        if (item) copyOneFieldFor(item, 'url');
        return;
      }
      const deleteButton = event.target.closest('[data-delete]');
      if (deleteButton) {
        const item = findImage(deleteButton.dataset.delete);
        if (item) deleteImage(item);
      }
    });

    document.addEventListener('click', (event) => {
      const linkCopy = event.target.closest('[data-copy-field]');
      if (linkCopy) copyOneField(linkCopy.dataset.copyField);
    });

    $('#linkRows')?.addEventListener('click', (event) => {
      if (event.target.matches?.('.gh-link-value')) event.target.select();
    });
    $('#copyAllBtn')?.addEventListener('click', copyAllLinks);
    $('#linkLayer')?.addEventListener('click', (event) => {
      if (event.target.closest('[data-gh-close]')) closeExport();
    });
    $('#lightboxLayer')?.addEventListener('click', (event) => {
      if (event.target.closest('[data-lightbox-close]')) closeLightbox();
    });
    $('#lightboxExportBtn')?.addEventListener('click', () => {
      const item = state.lightboxItem;
      if (!item) return;
      closeLightbox();
      openExport(item);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!$('#linkLayer').hidden) closeExport();
      else if (!$('#lightboxLayer').hidden) closeLightbox();
    });
  }

  async function copyOneFieldFor(item, key) {
    if (!item?.links?.[key]) return;
    try {
      await copyText(item.links[key]);
      toast('已复制图片直链', 'success');
    } catch (error) {
      toast(error.message || '复制失败', 'error');
    }
  }

  async function init() {
    initTheme();
    bindEvents();
    await loadUser();
    await loadGallery();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
