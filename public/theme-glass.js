(function () {
  var sessionKey = 'lvye-site-bg-url';
  var lastKey = 'lvye-site-bg-last-url';
  var fallback = ['/bg/bg-1.jpg', '/bg/bg-2.jpg', '/bg/bg-3.jpg'];

  function apply(url) {
    document.documentElement.style.setProperty('--site-bg', "url('" + String(url).replace(/'/g, "\\'") + "')");
    document.documentElement.setAttribute('data-bg', url);
  }

  function pick(pool, previous) {
    var choices = pool.filter(function (url) { return url !== previous; });
    if (!choices.length) choices = pool;
    return choices[Math.floor(Math.random() * choices.length)];
  }

  var saved = '';
  try { saved = sessionStorage.getItem(sessionKey) || ''; } catch (e) { saved = ''; }

  if (saved) apply(saved);

  fetch('/api/backgrounds', { headers: { Accept: 'application/json' } })
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) {
      var pool = data && Array.isArray(data.urls) && data.urls.length ? data.urls : fallback;
      pool = pool.filter(function (url, index) { return pool.indexOf(url) === index; });

      var chosen = '';
      if (saved && pool.indexOf(saved) !== -1) {
        chosen = saved;
      } else {
        var last = '';
        try { last = localStorage.getItem(lastKey) || ''; } catch (e) { last = ''; }
        chosen = pick(pool, last);
      }

      try {
        sessionStorage.setItem(sessionKey, chosen);
        localStorage.setItem(lastKey, chosen);
      } catch (e) { /* ignore */ }
      apply(chosen);
    })
    .catch(function () {
      if (!saved) apply(pick(fallback, ''));
    });
})();
