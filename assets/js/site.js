/* Zack Zheng — site.js
   語言切換、主題切換、分類／標籤篩選、程式碼複製、目錄高亮。無相依。 */
(() => {
  const d = document.documentElement;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) {
      try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* 私密模式 */ }
    },
  };

  /* ---------- language ---------- */
  function setLang(lang, persist) {
    lang = lang === 'en' ? 'en' : 'zh';
    d.dataset.lang = lang;
    d.lang = lang === 'zh' ? 'zh-Hant-TW' : 'en';
    const title = lang === 'zh' ? d.dataset.titleZh : d.dataset.titleEn;
    if (title) document.title = title;
    document.querySelectorAll('[data-lang-toggle]').forEach((b) => {
      b.setAttribute('aria-label', lang === 'zh' ? 'Switch to English' : '切換為中文');
    });
    document.querySelectorAll('[data-placeholder-zh]').forEach((el) => {
      el.placeholder = lang === 'zh' ? el.dataset.placeholderZh : (el.dataset.placeholderEn || el.dataset.placeholderZh);
    });
    if (persist) store.set('lang', lang);
  }
  setLang(d.dataset.lang, false);
  document.querySelectorAll('[data-lang-toggle]').forEach((b) =>
    b.addEventListener('click', () => setLang(d.dataset.lang === 'zh' ? 'en' : 'zh', true)));

  /* ---------- theme: system → light → dark ---------- */
  const ORDER = ['system', 'light', 'dark'];
  const LABEL = {
    system: ['主題：跟隨系統', 'Theme: system'],
    light: ['主題：淺色', 'Theme: light'],
    dark: ['主題：深色', 'Theme: dark'],
  };
  function setTheme(pref, persist) {
    if (pref !== 'light' && pref !== 'dark') pref = 'system';
    if (pref === 'system') delete d.dataset.theme;
    else d.dataset.theme = pref;
    d.dataset.themePref = pref;
    document.querySelectorAll('[data-theme-set]').forEach((b) =>
      b.setAttribute('aria-checked', String(b.dataset.themeSet === pref)));
    document.querySelectorAll('[data-theme-cycle]').forEach((b) => {
      const l = LABEL[pref];
      b.setAttribute('aria-label', `${l[0]} / ${l[1]}`);
      b.title = d.dataset.lang === 'zh' ? l[0] : l[1];
    });
    if (persist) store.set('theme', pref === 'system' ? null : pref);
  }
  setTheme(d.dataset.themePref, false);
  document.querySelectorAll('[data-theme-cycle]').forEach((b) =>
    b.addEventListener('click', () => {
      const cur = ORDER.indexOf(d.dataset.themePref || 'system');
      setTheme(ORDER[(cur + 1) % ORDER.length], true);
    }));
  document.querySelectorAll('[data-theme-set]').forEach((b) =>
    b.addEventListener('click', () => setTheme(b.dataset.themeSet, true)));

  // 其他分頁改了設定時同步
  window.addEventListener('storage', (e) => {
    if (e.key === 'lang' && e.newValue) setLang(e.newValue, false);
    if (e.key === 'theme') setTheme(e.newValue, false);
  });

  /* ---------- filters (category / tag / search) ---------- */
  document.querySelectorAll('[data-filter]').forEach((root) => {
    const items = [...root.querySelectorAll('[data-item]')];
    const groups = [...root.querySelectorAll('[data-group]')];
    const buttons = [...root.querySelectorAll('[data-filter-key]')];
    const search = root.querySelector('[data-search]');
    const empty = root.querySelector('[data-empty]');
    let curKey = null, curVal = null;

    function apply(key, val, push) {
      // 頁面上不存在這個篩選值時，退回「全部」
      if (key && !buttons.some((b) => b.dataset.filterKey === key && b.dataset.filterValue === val)) {
        const hasItem = items.some((it) => match(it, key, val));
        if (!hasItem) { key = null; val = null; }
      }
      curKey = key;
      curVal = val;
      const query = (search?.value || '').trim().toLowerCase();
      let shown = 0;
      items.forEach((it) => {
        const okFilter = !key || match(it, key, val);
        const okQuery = !query || (it.textContent || '').toLowerCase().includes(query);
        const ok = okFilter && okQuery;
        it.hidden = !ok;
        if (ok) shown++;
      });
      groups.forEach((g) => { g.hidden = !g.querySelector('[data-item]:not([hidden])'); });
      buttons.forEach((b) => {
        const on = key ? b.dataset.filterKey === key && b.dataset.filterValue === val : b.dataset.filterKey === 'all';
        b.setAttribute('aria-pressed', String(on));
      });
      if (empty) empty.hidden = shown > 0 || items.length === 0;
      if (push) {
        const u = new URL(location.href);
        u.searchParams.delete('category');
        u.searchParams.delete('tag');
        if (key) u.searchParams.set(key, val);
        history.replaceState(null, '', u);
      }
    }
    function match(it, key, val) {
      if (key === 'category') return it.dataset.category === val;
      if (key === 'tag') return (it.dataset.tags || '').split('|').includes(val);
      return true;
    }
    buttons.forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.filterKey;
      if (k === 'all' || b.getAttribute('aria-pressed') === 'true') apply(null, null, true);
      else apply(k, b.dataset.filterValue, true);
    }));
    if (search) search.addEventListener('input', () => apply(curKey, curVal, false));
    const q = new URLSearchParams(location.search);
    if (q.get('category')) apply('category', q.get('category'));
    else if (q.get('tag')) apply('tag', q.get('tag'));
    else apply(null);
  });

  /* ---------- copy code ---------- */
  const COPY = {
    idle: '<span class="i18n-zh">複製</span><span class="i18n-en">Copy</span>',
    done: '<span class="i18n-zh">已複製</span><span class="i18n-en">Copied</span>',
    fail: '<span class="i18n-zh">無法複製</span><span class="i18n-en">Failed</span>',
  };
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.closest('.code-block')?.querySelector('code');
      if (!code) return;
      let ok = false;
      try {
        await navigator.clipboard.writeText(code.textContent);
        ok = true;
      } catch (e) {
        const r = document.createRange();
        r.selectNodeContents(code);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
        try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
        s.removeAllRanges();
      }
      btn.innerHTML = ok ? COPY.done : COPY.fail;
      btn.dataset.state = ok ? 'done' : 'fail';
      clearTimeout(btn._t);
      btn._t = setTimeout(() => { btn.innerHTML = COPY.idle; delete btn.dataset.state; }, 1600);
    });
  });

  /* ---------- typewriter (hero title) ---------- */
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.querySelectorAll('.tw[data-words]').forEach((el) => {
      let words;
      try { words = JSON.parse(el.dataset.words); } catch (e) { return; }
      const out = el.querySelector('.tw-text');
      if (!out || !Array.isArray(words) || words.length < 2) return;
      el.classList.add('tw-on');
      const chars = (s) => [...s];
      let i = 0;
      let shown = chars(words[0]);
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      (async function loop() {
        for (;;) {
          await wait(2200);
          while (shown.length) { shown.pop(); out.textContent = shown.join(''); await wait(45); }
          i = (i + 1) % words.length;
          await wait(320);
          const next = chars(words[i]);
          while (shown.length < next.length) {
            shown.push(next[shown.length]);
            out.textContent = shown.join('');
            await wait(85 + Math.random() * 70);
          }
        }
      })();
    });
  }

  /* ---------- comments (giscus) ---------- */
  const mount = document.querySelector('.giscus-mount');
  if (mount) {
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const gTheme = () => {
      const t = d.dataset.theme || (dark.matches ? 'dark' : 'light');
      return t === 'dark' ? 'noborder_dark' : 'noborder_light';
    };
    const gLang = () => (d.dataset.lang === 'en' ? 'en' : 'zh-TW');
    let cfg = null;
    try { cfg = JSON.parse(mount.dataset.giscus); } catch (e) { /* 設定壞掉就不載入 */ }
    if (cfg) {
      const s = document.createElement('script');
      const attrs = {
        src: 'https://giscus.app/client.js',
        'data-repo': cfg.repo, 'data-repo-id': cfg.repoId,
        'data-category': cfg.category, 'data-category-id': cfg.categoryId,
        'data-mapping': 'specific', 'data-term': cfg.term, 'data-strict': '1',
        'data-reactions-enabled': '1', 'data-emit-metadata': '0', 'data-input-position': 'top',
        'data-theme': gTheme(), 'data-lang': gLang(), 'data-loading': 'lazy',
        crossorigin: 'anonymous',
      };
      Object.entries(attrs).forEach(([k, v]) => s.setAttribute(k, v));
      s.async = true;
      mount.appendChild(s);
      // 切換主題或語言時同步給 giscus
      const sync = () => {
        const f = document.querySelector('iframe.giscus-frame');
        if (f) f.contentWindow.postMessage({ giscus: { setConfig: { theme: gTheme(), lang: gLang() } } }, 'https://giscus.app');
      };
      new MutationObserver(sync).observe(d, { attributes: true, attributeFilter: ['data-theme', 'data-lang'] });
      dark.addEventListener?.('change', sync);
      // iframe 載入完成時會先送訊息過來，這時再同步一次（載入前切換的設定才不會漏掉）
      let synced = false;
      window.addEventListener('message', (e) => {
        if (e.origin !== 'https://giscus.app' || synced) return;
        synced = true;
        sync();
      });
    }
  }

  /* ---------- copy text (contact rows without a link) ---------- */
  document.querySelectorAll('[data-copy-text]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copyText;
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
        ta.remove();
      }
      if (!ok) return;
      const zh = document.documentElement.getAttribute('data-lang') === 'zh';
      btn.dataset.state = 'done';
      const status = btn.querySelector('.ll-status');
      if (status) status.textContent = zh ? '已複製' : 'Copied';
      clearTimeout(btn._t);
      btn._t = setTimeout(() => { delete btn.dataset.state; if (status) status.textContent = ''; }, 1600);
    });
  });

  /* ---------- toc active section ---------- */
  const tocEl = document.querySelector('.toc');
  const tocLinks = [...document.querySelectorAll('.toc a')];
  if (tocLinks.length && 'IntersectionObserver' in window) {
    const byId = new Map(tocLinks.map((a) => [decodeURIComponent(a.hash.slice(1)), a]));
    const heads = [...byId.keys()].map((id) => document.getElementById(id)).filter(Boolean);
    const visible = new Set();
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => (e.isIntersecting ? visible.add(e.target) : visible.delete(e.target)));
      const first = heads.find((h) => visible.has(h) && h.offsetParent !== null);
      if (!first) return;
      tocLinks.forEach((a) => a.classList.remove('is-active'));
      const active = byId.get(first.id);
      if (active) {
        active.classList.add('is-active');
        if (tocEl && tocEl.scrollHeight > tocEl.clientHeight) {
          const top = active.offsetTop - tocEl.clientHeight * 0.4;
          tocEl.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
        }
      }
    }, { rootMargin: '-80px 0px -65% 0px' });
    heads.forEach((h) => io.observe(h));
  }

  document.querySelectorAll('.toc-mobile a').forEach((a) => {
    a.addEventListener('click', () => {
      const det = a.closest('details');
      if (det) det.open = false;
    });
  });

  /* ---------- broken image fallback (replaces inline onerror for strict CSP) ---------- */
  document.querySelectorAll('.post-hero img').forEach((img) => {
    const drop = () => img.closest('.post-hero')?.remove();
    if (img.complete && img.naturalWidth === 0) drop();
    else img.addEventListener('error', drop, { once: true });
  });

  /* ---------- image lightbox ---------- */
  const proseImgs = [...document.querySelectorAll('.prose img')];
  if (proseImgs.length) {
    const lb = document.createElement('div');
    lb.className = 'lightbox';
    lb.hidden = true;
    lb.setAttribute('role', 'dialog');
    lb.setAttribute('aria-modal', 'true');
    lb.innerHTML = '<button class="lightbox-close" type="button" aria-label="關閉 Close">×</button><img alt="">';
    const lbImg = lb.querySelector('img');
    const closeLb = () => { lb.hidden = true; lbImg.removeAttribute('src'); };
    lb.addEventListener('click', (e) => { if (e.target === lb || e.target.classList.contains('lightbox-close')) closeLb(); });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !lb.hidden) closeLb(); });
    document.body.appendChild(lb);
    proseImgs.forEach((img) => {
      const markBroken = () => img.classList.add('is-broken');
      if (img.complete && img.naturalWidth === 0) markBroken();
      else img.addEventListener('error', markBroken, { once: true });
      img.addEventListener('click', () => {
        if (img.classList.contains('is-broken')) return;
        lbImg.src = img.currentSrc || img.src;
        lbImg.alt = img.alt || '';
        lb.hidden = false;
      });
    });
  }

  /* ---------- back to top ---------- */
  const toTop = document.createElement('button');
  toTop.type = 'button';
  toTop.className = 'to-top';
  toTop.setAttribute('aria-label', '回到頂部 / Back to top');
  toTop.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
  toTop.addEventListener('click', () => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  });
  document.body.appendChild(toTop);
  let ticking = false;
  const syncTop = () => {
    toTop.classList.toggle('is-shown', window.scrollY > 560);
    ticking = false;
  };
  window.addEventListener('scroll', () => {
    if (!ticking) { ticking = true; requestAnimationFrame(syncTop); }
  }, { passive: true });
  syncTop();
})();
