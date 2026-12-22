'use strict';

(function () {
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));

  const main = document.getElementById('shareMain');
  const params = new URLSearchParams(location.search);
  const id = (params.get('id') || '').trim();

  const fail = (message) => {
    main.innerHTML = `<div class="share-error"><strong>活动打开失败</strong>${esc(message)}</div>`;
  };

  const dateText = (value) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
    if (!match) return value || '日期待定';
    return `${match[1]} 年 ${Number(match[2])} 月 ${Number(match[3])} 日`;
  };

  const info = (label, value) => `<div class="item"><div class="k">${esc(label)}</div><div class="v">${esc(value || '—')}</div></div>`;

  if (!id) {
    fail('链接里没有活动编号。');
    return;
  }

  fetch(`/api/public/activity/${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' } })
    .then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '活动不存在或未公开');
      return data.activity;
    })
    .then((item) => {
      document.title = `${item.name} · 绿叶物流活动管理平台`;
      const done = Boolean(item.eventDone);
      const images = [
        ...(item.parkingMaps || []).map((url) => ({ url, label: '车位图' })),
        ...(item.routeMaps || []).map((url) => ({ url, label: '路线图' })),
      ];

      main.innerHTML = `
        <article class="share-card">
          <header class="share-head">
            <span class="share-status ${done ? 'done' : 'pending'}">${done ? '已完成' : '待执行'}</span>
            <h1>${esc(item.name)}</h1>
            <div class="sub">${esc(item.server || '服务器未指定')} · ${esc(item.startPoint || '起点待定')} → ${esc(item.endPoint || '终点待定')}</div>
          </header>
          <div class="share-body-inner">
            <div class="share-info">
              ${info('活动日期', dateText(item.date))}
              ${info('发车时间', item.departTime)}
              ${info('YY 号', item.yy)}
              ${info('公里数', item.distanceKm ? `${item.distanceKm} km` : '')}
              ${info('车位号', item.parkingSlot)}
              ${info('登记人', item.registrar)}
            </div>

            ${item.notes ? `<section class="share-notes"><h2>活动说明</h2><p>${esc(item.notes)}</p></section>` : ''}

            ${images.length ? `<section class="share-images">
              <h2>车位图 / 路线图</h2>
              <div class="share-grid">
                ${images.map((image) => `<a href="${esc(image.url)}" target="_blank" rel="noopener"><img src="${esc(image.url)}" alt="${esc(image.label)}" loading="lazy"></a>`).join('')}
              </div>
            </section>` : ''}

            <p class="share-tip">这是绿叶物流活动管理平台的公开活动页，仅展示活动信息，不需要登录。如需报名或查看完整信息，请进入网站或联系管理员。</p>
          </div>
        </article>`;
    })
    .catch((err) => fail(err.message));
})();
