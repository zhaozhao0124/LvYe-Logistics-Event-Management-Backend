'use strict';

(() => {
  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));
  const DB_NAME = 'lvye-save-loader';
  const DB_STORE = 'handles';

  // 动态判断：地图扩展 + 挂车/货物包会影响存档兼容性，需要卸载；
  // 涂装、内饰、调校、旗帜、音乐、轮胎等只影响外观，保留。
  // 不同电脑装的数量不一样，所以扫描后按名称分类，不再固定 20 个。
  const MAP_DLC = new Set([
    'dlc_east', 'dlc_north', 'dlc_fr', 'dlc_it', 'dlc_balt',
    'dlc_balkan_e', 'dlc_balkan_w', 'dlc_iberia', 'dlc_greece',
    'dlc_iceland', 'dlc_polar', 'dlc_anatolia', 'dlc_africa',
    'dlc_black_sea', 'dlc_uk',
  ]);
  const CARGO_DLC = new Set([
    'dlc_heavy_cargo', 'dlc_oversize', 'dlc_volvo_construction', 'dlc_jcb',
    'dlc_krone', 'dlc_krone_agriculture', 'dlc_schwarzmuller',
    'dlc_feldbinder', 'dlc_kassbohrer', 'dlc_kogel', 'dlc_schmitz',
    'dlc_tirsan', 'dlc_wielton', 'dlc_trailer_pack',
  ]);
  // 做档号自带的卡车/外观 DLC，必须保留，不然存档里的车会缺内容。
  const KEEP_DLC = new Set([
    'dlc_daf_xd', 'dlc_daf_xf_electric', 'dlc_daf_xg', 'dlc_iveco_sway',
    'dlc_man_tgx', 'dlc_renault_t', 'dlc_scania_s_bev', 'dlc_volvo_fh5',
    'dlc_volvo_fh6', 'dlc_rocket_league', 'dlc_valentine',
  ]);
  const MAP_HINTS = ['balkan', 'iberia', 'greece', 'iceland', 'polar', 'anatolia', 'africa', 'black_sea'];
  const CARGO_HINTS = ['cargo', 'trailer', 'krone', 'schmitz', 'wielton', 'kogel', 'tirsan', 'kassbohrer', 'feldbinder', 'schwarzmuller', 'oversize', 'construction'];
  const VEHICLE_HINTS = ['daf_', 'iveco_', 'man_', 'renault_', 'scania_s_bev', 'volvo_fh', 'truck', '_bev', 'xf_electric'];
  const COSMETIC_HINTS = ['paint', 'tuning', 'cabin', 'flag', 'window', 'music', 'wheel', 'tyre', 'tire', 'bobble', 'plush', 'goodyear', 'michelin', 'christmas', 'halloween', 'valentine', 'easter', 'mighty', 'griffin', 'nature', 'dragon', 'sticker', 'accessor', 'rocket_league'];

  function dlcBase(name) {
    return String(name || '').replace(/\.(scs|origin)$/i, '').toLowerCase();
  }

  /** 返回 unload（地图/货物）或 keep（卡车/外观/未识别） */
  function classifyDlc(name) {
    const base = dlcBase(name);
    if (MAP_DLC.has(base) || CARGO_DLC.has(base)) return 'unload';
    if (MAP_HINTS.some((word) => base.includes(word))) return 'unload';
    if (CARGO_HINTS.some((word) => base.includes(word))) return 'unload';
    if (KEEP_DLC.has(base)) return 'keep';
    if (VEHICLE_HINTS.some((word) => base.includes(word))) return 'keep';
    if (COSMETIC_HINTS.some((word) => base.includes(word))) return 'keep';
    return 'unknown';
  }

  const state = {
    me: null,
    saves: [],
    selectedId: '',
    gameDir: null,
    saveDir: null,
    dlcEnabled: [],
    dlcDisabled: [],
    dlcKept: [],
    dlcUnknown: [],
    busy: false,
    lastNewest: '',
    pollTimer: 0,
  };

  const els = {
    user: $('#slUser'),
    saveSub: $('#slSaveSub'),
    saveList: $('#slSaveList'),
    refresh: $('#slRefresh'),
    admin: $('#slAdmin'),
    name: $('#slName'),
    version: $('#slVersion'),
    note: $('#slNote'),
    file: $('#slFile'),
    upload: $('#slUpload'),
    progress: $('#slProgress'),
    progressBar: $('#slProgressBar'),
    uploadHint: $('#slUploadHint'),
    gamePath: $('#slGamePath'),
    savePath: $('#slSavePath'),
    pickGame: $('#slPickGame'),
    pickSave: $('#slPickSave'),
    deploy: $('#slDeploy'),
    uninstall: $('#slUninstall'),
    dlcSub: $('#slDlcSub'),
    dlcList: $('#slDlcList'),
    dlcUnload: $('#slDlcUnload'),
    dlcRestore: $('#slDlcRestore'),
    dlcScan: $('#slDlcScan'),
    log: $('#slLog'),
    dot: $('#slStateDot'),
    toast: $('#slToast'),
    unsupported: $('#slUnsupported'),
  };

  function toast(message, error = false) {
    els.toast.textContent = message;
    els.toast.classList.toggle('error', error);
    els.toast.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { els.toast.hidden = true; }, 3200);
  }

  function log(message, error = false) {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    els.log.textContent += `${time}  ${message}\n`;
    els.log.scrollTop = els.log.scrollHeight;
    if (error) console.error(message);
  }

  function fmtSize(bytes) {
    const n = Number(bytes) || 0;
    if (n > 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
    if (n > 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
    if (n > 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${n} B`;
  }

  function fmtDate(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function setBusy(value, text = '') {
    state.busy = value;
    [els.deploy, els.uninstall, els.dlcUnload, els.dlcRestore, els.dlcScan].forEach((btn) => { btn.disabled = value; });
    if (text) els.deploy.textContent = text;
    if (!value) els.deploy.textContent = '部署选中存档';
  }

  /* ---------------- IndexedDB 记住文件夹 ---------------- */
  function openDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(DB_STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function rememberHandle(key, handle) {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put(handle, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch { /* 记住失败不影响使用 */ }
  }

  async function restoreHandle(key) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const request = tx.objectStore(DB_STORE).get(key);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
      });
    } catch {
      return null;
    }
  }

  async function ensurePermission(handle) {
    if (!handle) return false;
    const options = { mode: 'readwrite' };
    if ((await handle.queryPermission(options)) === 'granted') return true;
    return (await handle.requestPermission(options)) === 'granted';
  }

  /* ---------------- 登录与存档列表 ---------------- */
  async function loadMe() {
    const res = await fetch('/api/me', { headers: { Accept: 'application/json' } });
    if (res.status === 401) {
      location.replace(`/login.html?next=${encodeURIComponent('/save-loader.html')}`);
      return false;
    }
    const data = await res.json().catch(() => ({}));
    state.me = data;
    els.user.textContent = `${data.username || ''}${data.role === 'owner' ? ' · 主管理' : data.role === 'manager' ? ' · 管理' : ' · 只读'}`;
    if (data.role === 'owner' || data.role === 'manager') els.admin.hidden = false;
    return true;
  }

  async function loadSaves(silent = false) {
    try {
      const res = await fetch('/api/saves', { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '读取存档失败');
      const data = await res.json();
      state.saves = Array.isArray(data.saves) ? data.saves : [];
      if (state.saves.length) {
        const newest = state.saves[0].id;
        if (state.lastNewest && state.lastNewest !== newest) toast('有新存档上传，列表已刷新');
        state.lastNewest = newest;
        if (!state.selectedId || !state.saves.some((item) => item.id === state.selectedId)) {
          state.selectedId = newest;
        }
      }
      els.saveSub.textContent = state.saves.length ? `共 ${state.saves.length} 个存档 · 每 5 秒自动刷新` : '还没有上传存档';
      renderSaves();
      if (!silent) log(`存档列表已刷新，共 ${state.saves.length} 个`);
    } catch (err) {
      els.saveSub.textContent = err.message;
      if (!silent) log(err.message, true);
    }
  }

  function renderSaves() {
    if (!state.saves.length) {
      els.saveList.innerHTML = '<div class="sl-empty">还没有存档，等管理员上传后会自动出现。</div>';
      return;
    }
    els.saveList.innerHTML = state.saves.map((item) => `
      <article class="sl-save${item.id === state.selectedId ? ' is-active' : ''}" data-save="${item.id}">
        <span class="sl-save-icon">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7a2 2 0 0 1 2-2h5l2 2h5a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M9 13h6"/></svg>
        </span>
        <div class="sl-save-main">
          <strong>${escapeHtml(item.name)}</strong>
          <small>${escapeHtml(item.version || '默认版本')} · ${escapeHtml(item.note || '无说明')}</small>
        </div>
        <div class="sl-save-meta">
          <b>${fmtSize(item.size)}</b>
          ${fmtDate(item.createdAt)}
        </div>
        ${state.me && (state.me.role === 'owner' || state.me.role === 'manager')
          ? `<button type="button" class="sl-del" data-del="${item.id}" title="删除存档" aria-label="删除存档">×</button>`
          : ''}
      </article>`).join('');
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  /* ---------------- 文件夹选择 ---------------- */
  function gameLabel() {
    return state.gameDir ? state.gameDir.name : '未选择 · 选包含 eurotrucks2.exe 的文件夹';
  }
  function saveLabel() {
    return state.saveDir ? state.saveDir.name : '未选择 · 选 profiles\\<档案>\\save 文件夹';
  }
  function refreshPathLabels() {
    els.gamePath.textContent = gameLabel();
    els.savePath.textContent = saveLabel();
    els.dot.classList.toggle('is-on', Boolean(state.gameDir && state.saveDir));
  }

  async function pickGame() {
    if (!window.showDirectoryPicker) return toast('浏览器不支持文件夹选择', true);
    try {
      const handle = await window.showDirectoryPicker({ id: 'ets2-game', mode: 'readwrite' });
      if (!(await ensurePermission(handle))) return toast('没有获得文件夹写入权限', true);
      state.gameDir = handle;
      await rememberHandle('game', handle);
      refreshPathLabels();
      log(`已选择游戏目录：${handle.name}`);
      await scanDlc();
    } catch (err) {
      if (err.name !== 'AbortError') log(`选择游戏目录失败：${err.message}`, true);
    }
  }

  async function pickSave() {
    if (!window.showDirectoryPicker) return toast('浏览器不支持文件夹选择', true);
    try {
      const handle = await window.showDirectoryPicker({ id: 'ets2-save', mode: 'readwrite' });
      if (!(await ensurePermission(handle))) return toast('没有获得文件夹写入权限', true);
      state.saveDir = handle;
      await rememberHandle('save', handle);
      refreshPathLabels();
      log(`已选择存档目录：${handle.name}`);
    } catch (err) {
      if (err.name !== 'AbortError') log(`选择存档目录失败：${err.message}`, true);
    }
  }

  /* ---------------- DLC ---------------- */
  async function scanDlc() {
    if (!state.gameDir) return;
    state.dlcEnabled = [];
    state.dlcDisabled = [];
    state.dlcKept = [];
    state.dlcUnknown = [];
    try {
      for await (const [name, handle] of state.gameDir.entries()) {
        if (handle.kind !== 'file' || !/^dlc_.*\.(scs|origin)$/i.test(name)) continue;
        const kind = classifyDlc(name);
        if (kind === 'keep' || kind === 'unknown') {
          state.dlcKept.push(name);
          if (kind === 'unknown') state.dlcUnknown.push(name);
        } else {
          state.dlcEnabled.push(name);
        }
      }
      try {
        const dlcDir = await state.gameDir.getDirectoryHandle('dlc');
        for await (const [name, handle] of dlcDir.entries()) {
          if (handle.kind !== 'file' || !/^dlc_.*\.(scs|origin)$/i.test(name)) continue;
          if (classifyDlc(name) === 'unload') state.dlcDisabled.push(name);
        }
      } catch { /* 没有 dlc 文件夹就是全启用 */ }
      state.dlcEnabled.sort();
      state.dlcDisabled.sort();
      state.dlcKept.sort();
      state.dlcUnknown.sort();
      renderDlc();
      log(`DLC 扫描完成：检测到 ${state.dlcEnabled.length + state.dlcDisabled.length + state.dlcKept.length} 个，建议卸载 ${state.dlcEnabled.length + state.dlcDisabled.length} 个，保留 ${state.dlcKept.length} 个`);
    } catch (err) {
      log(`DLC 扫描失败：${err.message}`, true);
    }
  }

  function renderDlc() {
    const managed = state.dlcEnabled.length + state.dlcDisabled.length;
    const total = managed + state.dlcKept.length;
    const unknown = state.dlcUnknown.length;
    els.dlcSub.textContent = total
      ? `检测到 ${total} 个 · 建议卸载 ${managed} 个 · 保留 ${state.dlcKept.length} 个${unknown ? `（含未识别 ${unknown} 个）` : ''}`
      : '没有扫描到 DLC 文件';
    const items = [
      ...state.dlcEnabled.map((name) => ({ name, on: true })),
      ...state.dlcDisabled.map((name) => ({ name, on: false })),
    ];
    els.dlcList.innerHTML = items.length
      ? items.map((item) => {
        return `<div class="sl-dlc-item"><span title="${escapeHtml(item.name)}">${escapeHtml(item.name)}<em>地图/货物</em></span><span class="sl-dlc-state${item.on ? '' : ' off'}">${item.on ? '已启用' : '已卸载'}</span></div>`;
      }).join('')
      : `<div class="sl-empty">没有需要卸载的 DLC，保留 ${state.dlcKept.length} 个卡车/外观类 DLC</div>`;
  }

  async function moveFile(handle, name, destination, sourceDir) {
    if (typeof handle.move === 'function') {
      await handle.move(destination, name);
      return;
    }
    const file = await handle.getFile();
    const target = await destination.getFileHandle(name, { create: true });
    const writable = await target.createWritable();
    await writable.write(file);
    await writable.close();
    await sourceDir.removeEntry(name);
  }

  async function unloadDlc(silent = false) {
    if (!state.gameDir) return false;
    if (!silent && !confirm(`把 ${state.dlcEnabled.length} 个会影响存档的地图/挂车 DLC 移到游戏目录的 dlc 文件夹？\n涂装、内饰、调校等 DLC 会保留。\n请先关闭欧卡 2。`)) return false;
    try {
      const dlcDir = await state.gameDir.getDirectoryHandle('dlc', { create: true });
      let moved = 0;
      for (const name of state.dlcEnabled.slice()) {
        const handle = await state.gameDir.getFileHandle(name);
        const exists = await dlcDir.getFileHandle(name).then(() => true).catch(() => false);
        if (exists) {
          log(`跳过 ${name}：dlc 文件夹里已有同名文件`);
          continue;
        }
        await moveFile(handle, name, dlcDir, state.gameDir);
        moved += 1;
      }
      log(`DLC 卸载完成，移动了 ${moved} 个文件`);
      await scanDlc();
      if (!silent) toast(`已卸载 ${moved} 个 DLC`);
      return true;
    } catch (err) {
      log(`DLC 卸载失败：${err.message}（请确认欧卡 2 已关闭）`, true);
      if (!silent) toast('DLC 卸载失败，请看日志', true);
      return false;
    }
  }

  async function restoreDlc(silent = false) {
    if (!state.gameDir) return toast('请先选择游戏目录', true);
    if (!silent && !confirm('把 dlc 文件夹里的 DLC 移回游戏根目录？')) return;
    try {
      const dlcDir = await state.gameDir.getDirectoryHandle('dlc');
      const names = [];
      for await (const [name, handle] of dlcDir.entries()) {
        if (handle.kind === 'file' && /^dlc_.*\.(scs|origin)$/i.test(name) && classifyDlc(name) === 'unload') names.push(name);
      }
      let moved = 0;
      for (const name of names) {
        const handle = await dlcDir.getFileHandle(name);
        const exists = await state.gameDir.getFileHandle(name).then(() => true).catch(() => false);
        if (exists) {
          log(`跳过 ${name}：游戏根目录已有同名文件`);
          continue;
        }
        await moveFile(handle, name, state.gameDir, dlcDir);
        moved += 1;
      }
      log(`DLC 恢复完成，移动了 ${moved} 个文件`);
      await scanDlc();
      toast(`已恢复 ${moved} 个 DLC`);
    } catch (err) {
      log(`DLC 恢复失败：${err.message}`, true);
      toast('DLC 恢复失败，请看日志', true);
    }
  }

  /* ---------------- 部署 / 卸载 ---------------- */
  async function getWritableDir(root, parts) {
    let dir = root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
    return dir;
  }

  function readInstallState() {
    try {
      return JSON.parse(localStorage.getItem('lvye-save-state') || 'null');
    } catch {
      return null;
    }
  }

  async function findFreeSlot() {
    const used = [];
    for await (const [name, handle] of state.saveDir.entries()) {
      if (handle.kind === 'directory' && /^\d+$/.test(name)) used.push(Number(name));
    }
    if (!used.length) return '1';
    return String(Math.max(...used) + 1);
  }

  async function installZip(blob, slot) {
    const zip = await JSZip.loadAsync(blob);
    const files = Object.values(zip.files);
    const gameEntry = files.find((entry) => !entry.dir && /(^|\/)game\.sii$/i.test(entry.name));
    if (!gameEntry) throw new Error('ZIP 里没有找到 game.sii，请检查存档包结构');
    const prefix = gameEntry.name.includes('/') ? gameEntry.name.slice(0, gameEntry.name.lastIndexOf('/') + 1) : '';
    const target = await getWritableDir(state.saveDir, [slot]);
    let count = 0;
    for (const entry of files) {
      if (entry.dir || entry.name.startsWith('__MACOSX')) continue;
      if (prefix && !entry.name.startsWith(prefix)) continue;
      const relative = prefix ? entry.name.slice(prefix.length) : entry.name;
      if (!relative) continue;
      const parts = relative.split('/').filter(Boolean);
      const fileName = parts.pop();
      const folder = await getWritableDir(target, parts);
      const handle = await folder.getFileHandle(fileName, { create: true });
      const writable = await handle.createWritable();
      await writable.write(await entry.async('uint8array'));
      await writable.close();
      count += 1;
    }
    if (!count) throw new Error('存档包是空的');
    return count;
  }

  async function deploy() {
    if (state.busy) return;
    if (!window.showDirectoryPicker) return toast('浏览器不支持本地部署', true);
    if (!state.gameDir || !state.saveDir) return toast('请先选择游戏目录和存档目录', true);
    const save = state.saves.find((item) => item.id === state.selectedId);
    if (!save) return toast('请先选择一个存档', true);
    if (!(await ensurePermission(state.gameDir)) || !(await ensurePermission(state.saveDir))) {
      return toast('文件夹权限已失效，请重新选择', true);
    }
    if (!confirm(`部署「${save.name}」？\n\n会先把 DLC 移到 dlc 文件夹，然后安装到存档目录的下一个空位。\n请确认欧卡 2 已关闭。`)) return;

    setBusy(true, '部署中…');
    log(`开始部署：${save.name}`);
    try {
      const res = await fetch(`/api/saves/${encodeURIComponent(save.id)}/download`);
      if (!res.ok) throw new Error('下载存档失败');
      const blob = await res.blob();
      log(`存档已下载：${fmtSize(blob.size)}`);
      const probe = await JSZip.loadAsync(blob);
      if (!Object.values(probe.files).some((entry) => !entry.dir && /(^|\/)game\.sii$/i.test(entry.name))) {
        throw new Error('存档包里没有 game.sii');
      }
      await unloadDlc(true);
      const previous = readInstallState();
      const slot = previous?.slot && /^\d+$/.test(previous.slot) ? previous.slot : await findFreeSlot();
      const exists = await state.saveDir.getDirectoryHandle(slot).then(() => true).catch(() => false);
      if (exists) {
        await state.saveDir.removeEntry(slot, { recursive: true });
        log(`已删除旧的 save\\${slot} 存档`);
      }
      const count = await installZip(blob, slot);
      localStorage.setItem('lvye-save-state', JSON.stringify({ id: save.id, name: save.name, slot, installedAt: Date.now() }));
      log(`部署完成，写入 ${count} 个文件到 save\\${slot}`);
      toast(`存档部署完成，进游戏读取第 ${slot} 个存档`);
    } catch (err) {
      log(`部署失败：${err.message}`, true);
      toast(`部署失败：${err.message}`, true);
    } finally {
      setBusy(false);
    }
  }

  async function uninstall() {
    if (state.busy) return;
    if (!state.saveDir) return toast('请先选择存档目录', true);
    const previous = readInstallState();
    const slot = previous?.slot && /^\d+$/.test(previous.slot) ? previous.slot : 'lvye_auto';
    if (!confirm(`卸载 save\\${slot} 并恢复 DLC？`)) return;
    setBusy(true, '处理中…');
    try {
      const exists = await state.saveDir.getDirectoryHandle(slot).then(() => true).catch(() => false);
      if (exists) {
        await state.saveDir.removeEntry(slot, { recursive: true });
        log(`已删除 save\\${slot}`);
      } else {
        log('没有找到已安装的存档，跳过删除');
      }
      localStorage.removeItem('lvye-save-state');
      if (state.gameDir) await restoreDlc(true);
      toast('存档已卸载');
    } catch (err) {
      log(`卸载失败：${err.message}`, true);
      toast(`卸载失败：${err.message}`, true);
    } finally {
      setBusy(false);
    }
  }

  /* ---------------- 管理员上传 ---------------- */
  function uploadSave() {
    const file = els.file.files?.[0];
    const name = els.name.value.trim();
    if (!name) return toast('请填写存档名称', true);
    if (!file) return toast('请选择 ZIP 文件', true);
    const params = new URLSearchParams({
      name,
      version: els.version.value.trim(),
      note: els.note.value.trim(),
    });
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/saves?${params.toString()}`);
    xhr.setRequestHeader('Content-Type', 'application/zip');
    els.progress.hidden = false;
    els.progressBar.style.width = '0%';
    els.upload.disabled = true;
    els.uploadHint.textContent = '正在上传…';
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) els.progressBar.style.width = `${Math.round((event.loaded / event.total) * 100)}%`;
    };
    xhr.onload = async () => {
      els.upload.disabled = false;
      if (xhr.status >= 200 && xhr.status < 300) {
        els.uploadHint.textContent = '上传成功';
        els.file.value = '';
        els.name.value = '';
        els.version.value = '';
        els.note.value = '';
        await loadSaves();
        toast('存档上传成功');
      } else {
        let message = '上传失败';
        try { message = JSON.parse(xhr.responseText).error || message; } catch { /* ignore */ }
        els.uploadHint.textContent = message;
        toast(message, true);
      }
      setTimeout(() => { els.progress.hidden = true; }, 800);
    };
    xhr.onerror = () => {
      els.upload.disabled = false;
      els.uploadHint.textContent = '网络错误，上传失败';
      toast('网络错误，上传失败', true);
    };
    xhr.send(file);
  }

  /* ---------------- 初始化 ---------------- */
  async function init() {
    if (!window.showDirectoryPicker || typeof JSZip === 'undefined') {
      els.unsupported.hidden = false;
    }
    if (!(await loadMe())) return;
    await loadSaves();
    state.pollTimer = setInterval(() => {
      if (!document.hidden) loadSaves(true);
    }, 5000);

    const savedGame = await restoreHandle('game');
    const savedSave = await restoreHandle('save');
    if (savedGame) {
      state.gameDir = savedGame;
      try { if ((await savedGame.queryPermission({ mode: 'readwrite' })) === 'granted') await scanDlc(); } catch { /* ignore */ }
    }
    if (savedSave) state.saveDir = savedSave;
    refreshPathLabels();
  }

  els.saveList.addEventListener('click', async (event) => {
    const del = event.target.closest('[data-del]');
    if (del) {
      event.stopPropagation();
      if (!confirm('删除这个存档？删除后队员将无法下载。')) return;
      try {
        const res = await fetch(`/api/saves/${encodeURIComponent(del.dataset.del)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '删除失败');
        toast('存档已删除');
        await loadSaves();
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }
    const card = event.target.closest('[data-save]');
    if (!card) return;
    state.selectedId = card.dataset.save;
    renderSaves();
  });
  els.refresh.addEventListener('click', () => loadSaves());
  els.pickGame.addEventListener('click', pickGame);
  els.pickSave.addEventListener('click', pickSave);
  els.deploy.addEventListener('click', deploy);
  els.uninstall.addEventListener('click', uninstall);
  els.dlcScan.addEventListener('click', scanDlc);
  els.dlcUnload.addEventListener('click', () => unloadDlc(false));
  els.dlcRestore.addEventListener('click', restoreDlc);
  els.upload.addEventListener('click', uploadSave);

  init().catch((err) => {
    log(`初始化失败：${err.message}`, true);
  });
})();
