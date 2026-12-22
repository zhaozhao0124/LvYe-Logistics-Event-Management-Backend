'use strict';

function ensureChangelogLayer() {
  let layer = document.getElementById('changelogLayer');
  if (layer) return layer;

  layer = document.createElement('div');
  layer.id = 'changelogLayer';
  layer.className = 'changelog-layer';
  layer.hidden = true;
  layer.innerHTML = `
    <div class="changelog-backdrop" data-changelog-close></div>
    <div class="changelog-modal" role="dialog" aria-modal="true" aria-labelledby="changelogTitle">
      <header class="changelog-head">
        <div>
          <h2 id="changelogTitle">更新日志</h2>
          <p id="changelogSub"></p>
        </div>
        <button type="button" class="changelog-close" data-changelog-close aria-label="关闭">×</button>
      </header>
      <div class="changelog-body" id="changelogBody"></div>
    </div>`;

  layer.addEventListener('click', (event) => {
    if (event.target.closest('[data-changelog-close]')) {
      closeChangelog();
      return;
    }

    const toggle = event.target.closest('[data-log-toggle]');
    if (!toggle) return;

    const content = toggle.parentElement?.querySelector('.changelog-content');
    if (!content) return;

    const willOpen = content.hidden;
    layer.querySelectorAll('.changelog-content').forEach((node) => { node.hidden = true; });
    layer.querySelectorAll('[data-log-toggle]').forEach((node) => node.setAttribute('aria-expanded', 'false'));
    content.hidden = !willOpen;
    toggle.setAttribute('aria-expanded', String(willOpen));
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !layer.hidden) closeChangelog();
  });
  document.body.appendChild(layer);
  return layer;
}

function closeChangelog() {
  const layer = document.getElementById('changelogLayer');
  if (!layer || layer.hidden) return;
  layer.hidden = true;
  document.body.style.overflow = '';
}

function openChangelog(data) {
  const layer = ensureChangelogLayer();
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));

  const entries = Array.isArray(data?.entries) ? data.entries : [];
  const sub = document.getElementById('changelogSub');
  if (sub) {
    sub.textContent = data?.version
      ? `当前版本 v${data.version}${data.updatedAt ? ` · 更新于 ${data.updatedAt}` : ''}`
      : '还没有更新记录';
  }

  const body = document.getElementById('changelogBody');
  if (body) {
    body.innerHTML = entries.length
      ? entries.map((entry) => `
          <section class="changelog-entry">
            <button type="button" class="changelog-toggle" data-log-toggle aria-expanded="false">
              <strong>v${esc(entry.version)}</strong>
              <span class="log-date">${esc(entry.date || '')}</span>
              ${entry.title ? `<span class="log-title">${esc(entry.title)}</span>` : ''}
              <span class="log-arrow" aria-hidden="true">▾</span>
            </button>
            <div class="changelog-content" hidden>
              ${Array.isArray(entry.items) && entry.items.length
                ? `<ul>${entry.items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>`
                : '<p class="changelog-empty">这个版本没有详细说明。</p>'}
            </div>
          </section>`).join('')
      : '<p class="changelog-empty">还没有更新记录。</p>';
  }

  layer.hidden = false;
  document.body.style.overflow = 'hidden';
}

(async function renderFooter() {
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));

  let site = null;
  let versionData = null;
  try {
    const [siteRes, versionRes] = await Promise.all([
      fetch('/api/site', { headers: { Accept: 'application/json' } }),
      fetch('/api/version', { headers: { Accept: 'application/json' } }),
    ]);
    if (siteRes.ok) site = await siteRes.json();
    if (versionRes.ok) versionData = await versionRes.json();
  } catch {
    return;
  }
  if (!site) return;

  const copyright = String(site.copyright || '© {year}').replace(/\{year\}/g, String(new Date().getFullYear()));
  const icp = String(site.icp || '').trim();
  const icpUrl = site.icpUrl || 'https://beian.miit.gov.cn/';
  const contact = site.contact || {};
  const version = versionData?.version ? String(versionData.version) : '';
  const versionHtml = version
    ? `<button type="button" class="footer-version" data-changelog title="查看更新日志">v${esc(version)}</button>`
    : '';

  const mini = document.getElementById('miniFooter');
  if (mini) {
    mini.innerHTML = `<span>${esc(copyright)}</span><a href="/terms.html">服务条款</a><a href="/privacy.html">隐私政策</a>${icp ? `<a href="${esc(icpUrl)}" target="_blank" rel="noopener">${esc(icp)}</a>` : ''}`;
  }

  const root = document.getElementById('siteFooter');
  if (root) {
    const links = Array.isArray(site.links) ? site.links.slice(0, 8) : [];
    const contactLines = [];
    const qq = String(contact.qq || contact.qqGroup || '').trim();
    if (qq) {
      // 先进入站内中转页，再由中转页尝试唤起 QQ，避免浏览器直接拦截协议
      const qqUrl = contact.qqUrl || `/qq.html?uin=${encodeURIComponent(qq)}`;
      contactLines.push(`QQ：<a href="${esc(qqUrl)}" title="点击加好友">${esc(qq)}</a>`);
    }
    if (contact.email) contactLines.push(`邮箱：<a href="mailto:${esc(contact.email)}">${esc(contact.email)}</a>`);
    if (contact.note) contactLines.push(esc(contact.note));

    root.innerHTML = `
      <div class="footer-inner">
        <div class="footer-brand">
          <div class="footer-logo">
            <img src="/logo.png" alt="">
            <div><strong>${esc(site.brand)}</strong><small>${esc(site.slogan)}</small></div>
          </div>
          <p>${esc(site.about)}</p>
        </div>

        <div class="footer-col">
          <h3>最近活动</h3>
          <ul id="footerNews"><li class="footer-empty">加载中…</li></ul>
        </div>

        <div class="footer-col">
          <h3>快速链接</h3>
          <ul>${links.map((link) => `<li><a href="${esc(link.url || '#')}">${esc(link.label)}</a></li>`).join('')}</ul>
        </div>

        <div class="footer-col">
          <h3>联系我们</h3>
          <ul>${contactLines.length ? contactLines.map((line) => `<li>${line}</li>`).join('') : '<li class="footer-empty">暂无联系方式</li>'}</ul>
        </div>
      </div>

      <div class="footer-bottom">
        <span>${esc(copyright)}</span>
        ${versionHtml}
        <button type="button" class="footer-bg" data-bg-open hidden>背景图</button>
        <a href="/terms.html">服务条款</a>
        <a href="/privacy.html">隐私政策</a>
        ${icp ? `<span class="footer-icp"><a href="${esc(icpUrl)}" target="_blank" rel="noopener">${esc(icp)}</a></span>` : ''}
        <a class="footer-top" href="#">回到顶部 ↑</a>
      </div>`;
  }

  document.querySelectorAll('[data-changelog]').forEach((button) => {
    button.addEventListener('click', () => openChangelog(versionData));
  });
  window.dispatchEvent(new Event('gl:footer-ready'));

  async function renderNews() {
    const list = document.getElementById('footerNews');
    if (!list) return;
    try {
      const res = await fetch('/api/activities', { headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const data = await res.json();
      const stamp = (item) => {
        const match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(item.date || ''));
        if (match) return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
        const created = Date.parse(item.createdAt || '');
        return Number.isNaN(created) ? 0 : created;
      };
      const now = new Date();
      const todayStart = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      const items = (data.activities || [])
        .filter((item) => !item.deletedAt
          && item.status !== 'draft'
          && item.status !== 'cancelled')
        .map((item) => ({ item, ts: stamp(item) }))
        .sort((a, b) => {
          const da = a.ts - todayStart;
          const db = b.ts - todayStart;
          // 未来的按由近到远；没有未来活动时，再按刚过去的由近到远
          const ka = da >= 0 ? da : 1e15 + (-da);
          const kb = db >= 0 ? db : 1e15 + (-db);
          return ka - kb;
        })
        .slice(0, 2)
        .map((entry) => entry.item);

      list.innerHTML = items.length
        ? items.map((item) => `<li class="footer-news-item"><small>${esc(item.date || '未定日期')}</small><strong>${esc(item.name)}</strong></li>`).join('')
        : '<li class="footer-empty">暂无活动</li>';
    } catch {
      /* 底部活动加载失败不影响页面 */
    }
  }

  await renderNews();
  window.addEventListener('gl:activities-changed', renderNews);
})();
