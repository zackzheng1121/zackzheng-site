// tools/studio/app.js
// Zack's Blog Studio 主控制邏輯：整合本機模式、遠端 GitHub API 模式、圖片管理、Markdown 預覽與 AI 助手。

(function () {
  'use strict';

  const DEFAULT_SITE = {
    name: 'Zack Zheng',
    url: 'https://zack.siiway.org',
    origin: 'https://zack.siiway.org',
    repo: 'zackzheng1121/zackzheng-site',
    categories: { '網路安全': 'Security', '開發': 'Development', '筆記': 'Notes' },
    tags: { '筆記': 'Notes', '遊戲': 'Games', '逆向': 'Reversing', '資安': 'Infosec', '營隊': 'Camp' },
  };

  const localModeMeta = document.querySelector('meta[name="studio-mode"]')?.getAttribute('content') || '';
  const localToken = document.querySelector('meta[name="studio-token"]')?.getAttribute('content') || '';
  const bootstrap = window.__STUDIO_BOOTSTRAP__ || {};

  const state = {
    localAvailable: localModeMeta === 'local' && Boolean(localToken),
    mode: localModeMeta === 'local' && Boolean(localToken) ? 'local' : 'github',
    originLocked: false,
    site: { ...DEFAULT_SITE, ...(bootstrap.site || {}) },
    posts: [],
    images: [],
    pendingImages: new Map(), // path ('/assets/img/foo.png') -> { filename, path, base64, blobUrl, size }
    filter: 'all',
    search: '',
    current: null, // { isNew, origFilename, filename, hasEnFile, meta, zhBody, enBody }
    langTab: 'zh', // 'zh' | 'en' | 'both'
    viewMode: 'split', // 'split' | 'write' | 'preview'
    dirty: false,
    filenameManual: false,
    // GitHub 遠端連線（Token 預設僅存記憶體）
    gh: {
      repo: bootstrap.site?.repo || DEFAULT_SITE.repo,
      branch: 'main',
      token: '',
      connected: false,
    },
    // AI 設定（本機 .env 優先，瀏覽器端僅暫存記憶體）
    aiEnv: { configured: false, provider: 'gemini', model: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
    ai: {
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: '',
      overrideLocal: false,
    },
    aiPendingResult: null,
  };

  const $ = (id) => document.getElementById(id);
  const esc = window.StudioMarkdown.esc;

  /* -------------------------------------------------------------- helpers */

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function slugifyTitle(title) {
    return String(title || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 48);
  }

  function formatBytes(n) {
    if (!n) return '0 B';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function toast(msg, type = 'info', ms = 3600) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.dataset.type = type;
    el.textContent = msg;
    $('toastStack').appendChild(el);
    setTimeout(() => el.remove(), ms);
  }

  function setStatus(text) {
    $('statusLine').textContent = text;
  }

  function markDirty(val = true) {
    state.dirty = val;
    $('dirtyBadge').hidden = !val;
  }

  function updatePendingImgBadge() {
    const count = state.pendingImages.size;
    const badge = $('pendingImgBadge');
    badge.hidden = count === 0;
    badge.textContent = `${count} 張待提交圖片`;
  }

  async function localApi(endpoint, options = {}) {
    const res = await fetch(endpoint, {
      method: options.method || 'GET',
      headers: {
        'X-Studio-Token': localToken,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    if (options.raw) {
      if (!res.ok) throw new Error(`伺服器錯誤 (${res.status})`);
      return res;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `本機 API 錯誤 (${res.status})`);
    return data;
  }

  /* --------------------------------------------------------------- theme */

  const THEME_LABELS = { system: '主題：系統', light: '主題：淺色', dark: '主題：深色' };

  function applyTheme(pref) {
    const root = document.documentElement;
    if (pref === 'light' || pref === 'dark') {
      root.setAttribute('data-theme', pref);
    } else {
      root.removeAttribute('data-theme');
      pref = 'system';
    }
    root.setAttribute('data-theme-pref', pref);
    $('btnTheme').title = THEME_LABELS[pref];
    try {
      if (pref === 'system') localStorage.removeItem('studio_theme');
      else localStorage.setItem('studio_theme', pref);
    } catch {
      // ignore
    }
  }

  function initTheme() {
    let saved = 'system';
    try { saved = localStorage.getItem('studio_theme') || 'system'; } catch { /* ignore */ }
    applyTheme(saved);
    $('btnTheme').addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme-pref') || 'system';
      const next = cur === 'system' ? 'light' : cur === 'light' ? 'dark' : 'system';
      applyTheme(next);
    });
  }

  /* --------------------------------------------------- mode & origin guard */

  function checkOriginGuard() {
    if (state.localAvailable) {
      state.originLocked = false;
      $('originBanner').hidden = true;
      return;
    }
    const siteOrigin = state.site.origin;
    if (siteOrigin && location.origin && location.origin !== 'null' && location.origin === siteOrigin) {
      state.originLocked = true;
      $('originBanner').hidden = false;
      $('ghToken').disabled = true;
      $('aiApiKey').disabled = true;
      $('vaultPass').disabled = true;
      $('btnVaultSave').disabled = true;
      $('btnVaultUnlock').disabled = true;
      $('btnTestGithub').disabled = true;
    }
  }

  function updateModeUi() {
    const pill = $('modePill');
    const text = $('modePillText');
    if (state.originLocked) {
      pill.dataset.status = 'locked';
      text.textContent = '同源鎖定';
    } else if (state.mode === 'local') {
      pill.dataset.status = 'local';
      text.textContent = '127.0.0.1';
    } else if (state.gh.connected) {
      pill.dataset.status = 'github';
      text.textContent = state.gh.repo;
    } else {
      pill.dataset.status = 'warn';
      text.textContent = '未連線';
    }

    const isLocal = state.mode === 'local';
    $('btnSave').textContent = isLocal ? '儲存' : '變更';
    $('btnBuildPreview').hidden = !isLocal;
    $('btnPublish').textContent = isLocal ? '發布' : '推送';
    $('localExportRow').hidden = !state.localAvailable;
    $('radioModeLocal').disabled = !state.localAvailable;
    $('radioModeLocal').checked = isLocal;
    $('radioModeGithub').checked = !isLocal;
  }

  function populateSiteOptions() {
    const dl = $('categoryOptions');
    dl.innerHTML = '';
    for (const cat of Object.keys(state.site.categories || {})) {
      const opt = document.createElement('option');
      opt.value = cat;
      dl.appendChild(opt);
    }

    const qt = $('quickTags');
    qt.innerHTML = '';
    for (const tag of Object.keys(state.site.tags || {})) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quick-tag-btn';
      btn.textContent = `+ ${tag}`;
      btn.addEventListener('click', () => addTag(tag));
      qt.appendChild(btn);
    }
  }

  /* ------------------------------------------------------ posts & images */

  async function refreshAll() {
    if (state.mode === 'local') {
      setStatus('正在讀取本機文章與圖片…');
      const [info, postRes, imgRes] = await Promise.all([
        localApi('/api/info'),
        localApi('/api/posts'),
        localApi('/api/images'),
      ]);
      state.site = { ...state.site, ...(info.site || {}) };
      state.aiEnv = info.ai || state.aiEnv;
      if (!state.ai.overrideLocal) {
        state.ai.provider = state.aiEnv.provider || 'gemini';
        state.ai.model = state.aiEnv.model || 'gemini-2.5-flash';
        state.ai.baseUrl = state.aiEnv.baseUrl || 'https://generativelanguage.googleapis.com/v1beta';
      }
      state.posts = postRes.posts || [];
      state.images = imgRes.images || [];
      populateSiteOptions();
      renderPostList();
      renderImageList();
      updateModeUi();
      setStatus(`本機就緒 · 分支 ${info.git?.branch || 'main'} · ${state.posts.length} 篇文章`);
      return;
    }

    // GitHub API 模式
    if (!state.gh.token) {
      state.posts = [];
      state.images = [];
      renderPostList();
      renderImageList();
      updateModeUi();
      setStatus('請點擊右上角「設定 / 連線」輸入 Fine-Grained PAT 以連接 GitHub');
      return;
    }

    setStatus(`正在從 GitHub (${state.gh.repo}) 載入文章與圖片…`);
    const conn = await window.StudioGitHub.testConnection(state.gh);
    state.gh.connected = true;
    if (!conn.canPush) {
      toast('提醒：此 Token 沒有 push 權限，僅能瀏覽文章，無法提交變更', 'warn', 6000);
    }
    const [posts, images] = await Promise.all([
      window.StudioGitHub.listPosts(state.gh),
      window.StudioGitHub.listImages(state.gh),
    ]);
    state.posts = posts;
    state.images = images;
    renderPostList();
    renderImageList();
    updateModeUi();
    setStatus(`已連線 ${state.gh.repo}@${state.gh.branch} · ${state.posts.length} 篇文章`);
  }

  function renderPostList() {
    const list = $('postList');
    const q = state.search.trim().toLowerCase();
    const filtered = state.posts.filter((p) => {
      if (state.filter === 'draft' && !p.draft) return false;
      if (state.filter === 'published' && p.draft) return false;
      if (state.filter === 'bilingual' && !p.hasEnFile) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.titleEn.toLowerCase().includes(q) ||
        p.filename.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });

    $('postCount').textContent = String(state.posts.length);
    list.innerHTML = '';

    if (filtered.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'side-note';
      empty.style.padding = '14px';
      empty.textContent = state.mode === 'github' && !state.gh.connected
        ? '尚未連線 GitHub，請先開啟設定。'
        : '找不到符合條件的文章。';
      list.appendChild(empty);
      return;
    }

    for (const p of filtered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'post-item' + (state.current && !state.current.isNew && state.current.origFilename === p.filename ? ' active' : '');
      const titleEl = document.createElement('div');
      titleEl.className = 'post-item-title';
      titleEl.textContent = p.title || p.filename;

      const metaEl = document.createElement('div');
      metaEl.className = 'post-item-meta';
      const dateSpan = document.createElement('span');
      dateSpan.textContent = p.date || '無日期';
      metaEl.appendChild(dateSpan);

      if (p.draft) {
        const b = document.createElement('span');
        b.className = 'tag-accent';
        b.textContent = '草稿';
        metaEl.appendChild(b);
      }
      if (p.hasEnFile) {
        const b = document.createElement('span');
        b.textContent = 'EN';
        metaEl.appendChild(b);
      }
      if (p.category) {
        const b = document.createElement('span');
        b.textContent = p.category;
        metaEl.appendChild(b);
      }

      btn.appendChild(titleEl);
      btn.appendChild(metaEl);
      btn.addEventListener('click', () => openPost(p.filename));
      list.appendChild(btn);
    }
  }

  function renderImageList() {
    const list = $('imgList');
    const combined = [
      ...Array.from(state.pendingImages.values()).map((im) => ({
        filename: im.filename,
        path: im.path,
        previewUrl: im.blobUrl,
        size: im.size,
        pending: true,
      })),
      ...state.images.filter((im) => !state.pendingImages.has(im.path)),
    ];

    $('imgCount').textContent = String(combined.length);
    list.innerHTML = '';

    if (combined.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'side-note';
      empty.textContent = 'assets/img/ 目前沒有圖片。';
      list.appendChild(empty);
      return;
    }

    for (const im of combined) {
      const card = document.createElement('div');
      card.className = 'img-card';

      const img = document.createElement('img');
      img.src = im.previewUrl;
      img.alt = im.filename;
      img.loading = 'lazy';

      const nameRow = document.createElement('div');
      nameRow.className = 'img-name';
      nameRow.title = `${im.path} (${formatBytes(im.size)})`;
      nameRow.textContent = `${im.pending ? '待提交 · ' : ''}${im.filename}`;

      const actions = document.createElement('div');
      actions.className = 'img-actions';

      const btnInsert = document.createElement('button');
      btnInsert.type = 'button';
      btnInsert.className = 'text-act';
      btnInsert.textContent = '插入內文';
      btnInsert.addEventListener('click', () => {
        insertAtCursor(getActiveTextarea(), `\n![${im.filename.replace(/\.[^.]+$/, '')}](${im.path})\n`);
        toast(`已插入 ${im.filename}`, 'ok');
      });

      const btnCover = document.createElement('button');
      btnCover.type = 'button';
      btnCover.className = 'text-act';
      btnCover.textContent = '設為封面';
      btnCover.addEventListener('click', () => {
        $('fmCover').value = im.path;
        syncCurrentFromForm();
        markDirty(true);
        renderPreview();
        toast(`封面：${im.filename}`, 'ok');
      });

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'text-act danger';
      btnDel.textContent = '刪除';
      btnDel.addEventListener('click', () => deleteImageItem(im));

      actions.appendChild(btnInsert);
      actions.appendChild(btnCover);
      actions.appendChild(btnDel);

      card.appendChild(img);
      card.appendChild(nameRow);
      card.appendChild(actions);
      list.appendChild(card);
    }
  }

  async function deleteImageItem(im) {
    if (!confirm(`確定要刪除圖片 ${im.filename}？`)) return;
    if (im.pending) {
      URL.revokeObjectURL(im.previewUrl);
      state.pendingImages.delete(im.path);
      updatePendingImgBadge();
      renderImageList();
      toast('已移除待提交圖片', 'ok');
      return;
    }
    try {
      if (state.mode === 'local') {
        await localApi(`/api/images/${encodeURIComponent(im.filename)}`, { method: 'DELETE' });
        state.images = state.images.filter((x) => x.filename !== im.filename);
        renderImageList();
        toast(`已刪除 ${im.filename}`, 'ok');
      } else {
        await window.StudioGitHub.atomicCommit({
          ...state.gh,
          message: `Remove image: ${im.filename}`,
          deletes: [`assets/img/${im.filename}`],
        });
        state.images = state.images.filter((x) => x.filename !== im.filename);
        renderImageList();
        toast(`已從 GitHub 刪除 ${im.filename}`, 'ok');
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /* --------------------------------------------------- editor state sync */

  function confirmDiscardIfDirty() {
    if (!state.dirty) return true;
    return confirm('目前文章有尚未儲存的修改，確定要放棄嗎？');
  }

  function createNewPost(prefill = {}) {
    if (!confirmDiscardIfDirty()) return;
    const date = prefill.date || todayIso();
    const title = prefill.title || '';
    const autoSlug = prefill.slug || slugifyTitle(title) || 'new-post';
    state.filenameManual = Boolean(prefill.filename);
    state.current = {
      isNew: true,
      origFilename: '',
      filename: prefill.filename || `${date}-${autoSlug}.md`,
      hasEnFile: Boolean(prefill.enBody),
      meta: {
        title,
        titleEn: prefill.titleEn || '',
        date,
        category: prefill.category || '',
        tags: Array.isArray(prefill.tags) ? [...prefill.tags] : [],
        summary: prefill.summary || '',
        summaryEn: prefill.summaryEn || '',
        cover: prefill.cover || '',
        slug: prefill.slug || '',
        lang: prefill.lang === 'en' ? 'en' : 'zh',
        draft: prefill.draft ?? false,
        breaks: prefill.breaks ?? false,
      },
      zhBody: prefill.zhBody || '## 前言\n\n',
      enBody: prefill.enBody || '',
    };
    loadCurrentIntoForm();
    markDirty(Boolean(prefill.title || prefill.zhBody));
    renderPostList();
    setStatus('正在撰寫新文章');
  }

  async function openPost(filename) {
    if (!confirmDiscardIfDirty()) return;
    try {
      setStatus(`正在載入 ${filename}…`);
      const data = state.mode === 'local'
        ? await localApi(`/api/posts/${encodeURIComponent(filename)}`)
        : await window.StudioGitHub.getPost({ ...state.gh, filename });
      state.filenameManual = true;
      state.current = {
        isNew: false,
        origFilename: data.filename,
        filename: data.filename,
        hasEnFile: Boolean(data.hasEnFile),
        meta: data.meta,
        zhBody: data.zhBody || '',
        enBody: data.enBody || '',
      };
      loadCurrentIntoForm();
      markDirty(false);
      renderPostList();
      setStatus(`已開啟 content/posts/${filename}${data.hasEnFile ? '（含 .en.md）' : ''}`);
      if (window.innerWidth <= 720) {
        $('workspace').classList.add('sidebar-collapsed');
      }
    } catch (err) {
      toast(err.message, 'error');
      setStatus('載入文章失敗');
    }
  }

  function renderTags() {
    const box = $('tagBox');
    const input = $('tagInput');
    box.querySelectorAll('.tag-chip').forEach((n) => n.remove());
    const tags = state.current?.meta?.tags || [];
    for (const tag of tags) {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      chip.textContent = tag;
      const x = document.createElement('button');
      x.type = 'button';
      x.textContent = '×';
      x.setAttribute('aria-label', `移除標籤 ${tag}`);
      x.addEventListener('click', () => {
        state.current.meta.tags = state.current.meta.tags.filter((t) => t !== tag);
        renderTags();
        markDirty(true);
        renderPreview();
      });
      chip.appendChild(x);
      box.insertBefore(chip, input);
    }
  }

  function addTag(raw) {
    if (!state.current) return;
    const parts = String(raw || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    let added = false;
    for (const t of parts) {
      if (!state.current.meta.tags.includes(t)) {
        state.current.meta.tags.push(t);
        added = true;
      }
    }
    if (added) {
      renderTags();
      markDirty(true);
      renderPreview();
    }
  }

  function loadCurrentIntoForm() {
    const c = state.current;
    if (!c) return;
    $('fmTitle').value = c.meta.title;
    $('fmTitleEn').value = c.meta.titleEn;
    $('fmDate').value = c.meta.date;
    $('fmFilename').value = c.filename;
    $('fmCategory').value = c.meta.category;
    $('fmSlug').value = c.meta.slug;
    $('fmSummary').value = c.meta.summary;
    $('fmSummaryEn').value = c.meta.summaryEn;
    $('fmCover').value = c.meta.cover;
    $('fmLang').value = c.meta.lang;
    $('fmDraft').checked = Boolean(c.meta.draft);
    $('fmBreaks').checked = Boolean(c.meta.breaks);
    $('btnDeletePost').hidden = c.isNew;

    renderTags();
    syncEditorsToTab();
    updateCoverThumb();
    renderPreview();
  }

  function syncCurrentFromForm() {
    const c = state.current;
    if (!c) return;
    c.meta.title = $('fmTitle').value;
    c.meta.titleEn = $('fmTitleEn').value;
    c.meta.date = $('fmDate').value;
    c.meta.category = $('fmCategory').value.trim();
    c.meta.slug = $('fmSlug').value.trim();
    c.meta.summary = $('fmSummary').value;
    c.meta.summaryEn = $('fmSummaryEn').value;
    c.meta.cover = $('fmCover').value.trim();
    c.meta.lang = $('fmLang').value === 'en' ? 'en' : 'zh';
    c.meta.draft = $('fmDraft').checked;
    c.meta.breaks = $('fmBreaks').checked;

    if (c.isNew && !state.filenameManual) {
      const s = slugifyTitle(c.meta.slug || c.meta.titleEn || c.meta.title) || 'new-post';
      const d = c.meta.date || todayIso();
      c.filename = `${d}-${s}.md`;
      $('fmFilename').value = c.filename;
    } else {
      c.filename = $('fmFilename').value.trim();
    }
    updateCoverThumb();
  }

  function resolveImageUrlForPreview(rawPath) {
    if (!rawPath) return '';
    if (/^(?:https?:|data:|blob:)/i.test(rawPath)) return rawPath;
    if (state.pendingImages.has(rawPath)) {
      return state.pendingImages.get(rawPath).blobUrl;
    }
    if (state.mode === 'local') {
      if (rawPath.startsWith('/assets/')) return `/preview${rawPath}`;
      return rawPath;
    }
    if (rawPath.startsWith('/assets/img/') && state.gh.repo) {
      const found = state.images.find((i) => i.path === rawPath);
      if (found) return found.previewUrl;
      try {
        const { owner, name } = window.StudioGitHub.parseRepo(state.gh.repo);
        return `https://raw.githubusercontent.com/${owner}/${name}/${encodeURIComponent(state.gh.branch)}${rawPath}`;
      } catch {
        return rawPath;
      }
    }
    return rawPath;
  }

  function updateCoverThumb() {
    const raw = $('fmCover').value.trim();
    const thumb = $('coverThumb');
    if (!raw) {
      thumb.hidden = true;
      thumb.removeAttribute('src');
      return;
    }
    thumb.src = resolveImageUrlForPreview(raw);
    thumb.hidden = false;
  }

  function getActiveTextarea() {
    if (state.langTab === 'both' && document.activeElement === $('editorSecondary')) {
      return $('editorSecondary');
    }
    return $('editorPrimary');
  }

  function renderDocMetaSummary() {
    const c = state.current;
    if (!c) return;
    const parts = [];
    if (c.meta.date) parts.push(`<span>${esc(c.meta.date)}</span>`);
    if (c.meta.category) parts.push(`<span>${esc(c.meta.category)}</span>`);
    if (c.meta.draft) parts.push('<span class="tag-accent">草稿</span>');
    if (c.meta.tags.length) parts.push(`<span>${c.meta.tags.map((t) => `#${esc(t)}`).join(' ')}</span>`);
    if (c.filename) parts.push(`<span>${esc(c.filename)}</span>`);
    $('docMetaSummary').innerHTML = parts.join('<span>·</span>') || '<span>點擊設定文章屬性</span>';
  }

  function syncEditorsToTab() {
    const c = state.current;
    if (!c) return;
    const bodyEl = $('editorBody');
    const primary = $('editorPrimary');
    const secondary = $('editorSecondary');
    const previewScroll = $('previewScroll');

    document.querySelectorAll('[data-langtab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.langtab === state.langTab);
    });

    if (state.langTab === 'both') {
      bodyEl.dataset.view = 'bilingual';
      $('viewModeCtrl').hidden = true;
      $('viewModeSep').hidden = true;
      primary.value = c.zhBody;
      secondary.value = c.enBody;
      secondary.hidden = false;
      previewScroll.hidden = true;
    } else {
      bodyEl.dataset.view = state.viewMode;
      $('viewModeCtrl').hidden = false;
      $('viewModeSep').hidden = false;
      secondary.hidden = true;
      previewScroll.hidden = false;
      primary.value = state.langTab === 'en' ? c.enBody : c.zhBody;
    }
    renderDocMetaSummary();
    updateStats();
  }

  function updateStats() {
    if (!state.current) return;
    const src = state.langTab === 'en' ? state.current.enBody : state.current.zhBody;
    const st = window.StudioMarkdown.countStats(src);
    if (state.langTab === 'both') {
      const enSt = window.StudioMarkdown.countStats(state.current.enBody);
      $('writeStats').textContent = `中 ${st.chars} 字 / EN ${enSt.chars} words`;
    } else {
      $('writeStats').textContent = `${st.chars} 字 · 約 ${st.minutes} 分鐘${state.current.meta.breaks ? ' · breaks' : ''}`;
    }
  }

  function renderPreview() {
    if (!state.current) return;
    renderDocMetaSummary();
    if (state.langTab === 'both') { updateStats(); return; }
    const c = state.current;
    const isEn = state.langTab === 'en';
    const title = isEn ? (c.meta.titleEn || c.meta.title || 'Untitled') : (c.meta.title || '未命名文章');
    $('previewTitle').textContent = title;

    const coverEl = $('previewCover');
    if (c.meta.cover) {
      coverEl.src = resolveImageUrlForPreview(c.meta.cover);
      coverEl.hidden = false;
    } else {
      coverEl.hidden = true;
    }

    const metaParts = [];
    if (c.meta.date) metaParts.push(`<span>${esc(c.meta.date)}</span>`);
    if (c.meta.category) metaParts.push(`<span>${esc(c.meta.category)}</span>`);
    if (c.meta.draft) metaParts.push('<span class="tag-accent">草稿</span>');
    for (const tag of c.meta.tags) metaParts.push(`<span>#${esc(tag)}</span>`);
    $('previewMeta').innerHTML = metaParts.join('<span>·</span>');

    const src = isEn ? c.enBody : c.zhBody;
    $('previewContent').innerHTML = src.trim()
      ? window.StudioMarkdown.renderMarkdown(src, {
          breaks: c.meta.breaks,
          resolveImage: resolveImageUrlForPreview,
        })
      : '<p style="color:var(--fg-3)">尚未輸入內文。</p>';
    updateStats();
  }

  /* ------------------------------------------- markdown toolbar helpers */

  function insertAtCursor(textarea, text, selectOffset = 0) {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const before = textarea.value.slice(0, start);
    const after = textarea.value.slice(end);
    textarea.value = before + text + after;
    const pos = start + text.length - selectOffset;
    textarea.focus();
    textarea.setSelectionRange(pos, pos);
    textarea.dispatchEvent(new Event('input'));
  }

  function wrapSelection(textarea, prefix, suffix, placeholder) {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const sel = textarea.value.slice(start, end) || placeholder;
    const replacement = prefix + sel + suffix;
    textarea.value = textarea.value.slice(0, start) + replacement + textarea.value.slice(end);
    textarea.focus();
    textarea.setSelectionRange(start + prefix.length, start + prefix.length + sel.length);
    textarea.dispatchEvent(new Event('input'));
  }

  function applyToolbarAction(cmd) {
    const ta = getActiveTextarea();
    switch (cmd) {
      case 'h2': insertAtCursor(ta, '\n## 標題\n'); break;
      case 'h3': insertAtCursor(ta, '\n### 小節\n'); break;
      case 'bold': wrapSelection(ta, '**', '**', '粗體文字'); break;
      case 'italic': wrapSelection(ta, '*', '*', '斜體文字'); break;
      case 'code': wrapSelection(ta, '`', '`', 'code'); break;
      case 'fence': insertAtCursor(ta, '\n```python\n# code here\n```\n'); break;
      case 'link': wrapSelection(ta, '[', '](https://)', '連結文字'); break;
      case 'callout': insertAtCursor(ta, '\n> [!NOTE]\n> 這裡填寫提示內容。\n'); break;
      case 'spoiler': insertAtCursor(ta, '\n:::spoiler 點開看詳情\n摺疊內容\n:::\n'); break;
      case 'success': insertAtCursor(ta, '\n:::success\nFLAG{...}\n:::\n'); break;
    }
  }

  /* ------------------------------------------- file upload & md import */

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const idx = result.indexOf(',');
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(new Error('讀取檔案失敗'));
      reader.readAsDataURL(file);
    });
  }

  function sanitizeImgNameClient(name, mime) {
    const extMap = {
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/gif': '.gif',
      'image/webp': '.webp',
      'image/avif': '.avif',
    };
    const ext = extMap[mime] || '.png';
    const stem = String(name || 'image')
      .replace(/\.[^.]+$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 52) || `img-${Date.now()}`;
    return `${stem}${ext}`;
  }

  async function handleImageFiles(files, target = 'editor') {
    const allowed = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);
    for (const file of files) {
      if (!allowed.has(file.type)) {
        toast(`不支援的圖片格式：${file.name || file.type}（僅支援 PNG/JPEG/GIF/WebP/AVIF）`, 'error');
        continue;
      }
      if (file.size > 15 * 1024 * 1024) {
        toast(`圖片過大（超過 15 MB）：${file.name}`, 'error');
        continue;
      }
      try {
        const base64 = await fileToBase64(file);
        const origName = file.name && file.name !== 'image.png'
          ? file.name
          : `${slugifyTitle(state.current?.meta?.slug || state.current?.meta?.title || 'post') || 'img'}-${Date.now().toString(36)}.png`;

        let imgPath = '';
        let finalFilename = '';

        if (state.mode === 'local') {
          setStatus(`正在上傳圖片 ${origName}…`);
          const res = await localApi('/api/images', {
            method: 'POST',
            body: { filename: origName, base64 },
          });
          imgPath = res.path;
          finalFilename = res.filename;
          state.images.unshift({
            filename: res.filename,
            path: res.path,
            previewUrl: res.previewUrl,
            size: res.size,
          });
        } else {
          // GitHub 模式：先暫存於記憶體待原子提交，即時以 blob URL 預覽
          finalFilename = sanitizeImgNameClient(origName, file.type);
          const existingNames = new Set([
            ...state.images.map((x) => x.filename),
            ...Array.from(state.pendingImages.values()).map((x) => x.filename),
          ]);
          if (existingNames.has(finalFilename)) {
            const dot = finalFilename.lastIndexOf('.');
            finalFilename = `${finalFilename.slice(0, dot)}-${Date.now().toString(36).slice(-4)}${finalFilename.slice(dot)}`;
          }
          imgPath = `/assets/img/${finalFilename}`;
          const blobUrl = URL.createObjectURL(file);
          state.pendingImages.set(imgPath, {
            filename: finalFilename,
            path: imgPath,
            base64,
            blobUrl,
            size: file.size,
          });
          updatePendingImgBadge();
        }

        renderImageList();
        if (target === 'cover') {
          $('fmCover').value = imgPath;
          syncCurrentFromForm();
          markDirty(true);
          renderPreview();
          toast(`已設定封面圖：${finalFilename}`, 'ok');
        } else if (target === 'editor') {
          const alt = finalFilename.replace(/\.[^.]+$/, '');
          insertAtCursor(getActiveTextarea(), `\n![${alt}](${imgPath})\n`);
          toast(
            state.mode === 'local'
              ? `圖片已存到 assets/img/${finalFilename}`
              : `圖片已暫存（提交文章時會一併推送到 assets/img/${finalFilename}）`,
            'ok'
          );
        } else {
          toast(`圖片已就緒：${finalFilename}`, 'ok');
        }
        setStatus(`圖片就緒：${imgPath}`);
      } catch (err) {
        toast(err.message, 'error');
      }
    }
  }

  async function handleMarkdownImport(file) {
    try {
      const raw = await file.text();
      const { data, body } = window.StudioMarkdown.parseFrontmatter(raw);
      const isEnImport = file.name.endsWith('.en.md') || state.langTab === 'en';

      if (isEnImport && state.current) {
        state.current.enBody = body;
        state.current.hasEnFile = true;
        syncEditorsToTab();
        markDirty(true);
        renderPreview();
        toast(`已將 ${file.name} 匯入至英文翻譯分頁 (.en.md)`, 'ok');
        return;
      }

      // 支援從標題或 H1 推斷標題（HackMD 匯出常見）
      let inferredTitle = String(data.title || '').trim();
      let cleanBody = body;
      if (!inferredTitle) {
        const h1 = body.match(/^\s*#\s+(.+)\n+/);
        if (h1) {
          inferredTitle = h1[1].trim();
          cleanBody = body.slice(h1[0].length);
        } else {
          inferredTitle = file.name.replace(/\.md$/i, '');
        }
      }

      const dateRaw = String(data.date || data.published || '').slice(0, 10);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : todayIso();
      const tags = Array.isArray(data.tags)
        ? data.tags.map(String)
        : data.tags
          ? String(data.tags).split(',').map((s) => s.trim()).filter(Boolean)
          : [];

      const safeName = /^\d{4}-\d{2}-\d{2}-/.test(file.name)
        ? file.name
        : `${date}-${slugifyTitle(data.slug || inferredTitle) || 'imported-post'}.md`;

      createNewPost({
        filename: safeName,
        title: inferredTitle,
        titleEn: data.titleEn ? String(data.titleEn) : '',
        date,
        category: data.category ? String(data.category) : '',
        tags,
        summary: String(data.summary || data.description || ''),
        summaryEn: data.summaryEn ? String(data.summaryEn) : '',
        cover: String(data.cover || data.image || ''),
        slug: data.slug ? String(data.slug) : '',
        lang: data.lang === 'en' ? 'en' : 'zh',
        draft: data.draft === true,
        breaks: data.breaks === true,
        zhBody: cleanBody,
      });
      toast(`已匯入 ${file.name}（確認屬性後即可儲存或發布）`, 'ok');
    } catch (err) {
      toast(`匯入失敗：${err.message}`, 'error');
    }
  }

  /* ----------------------------------------------- save / build / publish */

  function validateBeforeSave() {
    syncCurrentFromForm();
    const c = state.current;
    if (!c) throw new Error('沒有開啟中的文章');
    if (!c.meta.title.trim()) throw new Error('請填寫文章標題 (title)');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.meta.date)) throw new Error('請填寫正確日期（YYYY-MM-DD）');
    if (!c.filename.endsWith('.md') || c.filename.endsWith('.en.md')) {
      throw new Error('檔名必須以 .md 結尾，且不能是 .en.md');
    }
    if (c.enBody.trim() && /^:::\s*(zh|en)\s*$/m.test(c.zhBody)) {
      throw new Error('中文內文已有 :::zh / :::en 區塊時，不能同時填寫 .en.md');
    }
    return c;
  }

  async function saveLocalPost() {
    const c = validateBeforeSave();
    setStatus(`正在儲存 ${c.filename}…`);
    const res = await localApi('/api/posts', {
      method: 'POST',
      body: {
        filename: c.filename,
        oldFilename: c.isNew ? '' : c.origFilename,
        meta: c.meta,
        zhBody: c.zhBody,
        enBody: c.enBody,
        saveEn: Boolean(c.enBody.trim()),
        deleteEnIfEmpty: !c.enBody.trim() && c.hasEnFile,
      },
    });
    c.isNew = false;
    c.origFilename = res.filename;
    c.hasEnFile = Boolean(res.hasEnFile);
    $('btnDeletePost').hidden = false;
    markDirty(false);
    await refreshAll();
    toast(`已儲存 content/posts/${res.filename}${res.hasEnFile ? ' + .en.md' : ''}`, 'ok');
    return res;
  }

  async function deleteCurrentPost() {
    const c = state.current;
    if (!c || c.isNew) return;
    if (!confirm(`確定要刪除文章「${c.meta.title || c.origFilename}」${c.hasEnFile ? '（含對應 .en.md）' : ''}？此操作無法復原。`)) return;
    try {
      if (state.mode === 'local') {
        await localApi(`/api/posts/${encodeURIComponent(c.origFilename)}`, { method: 'DELETE' });
        toast(`已刪除 ${c.origFilename}`, 'ok');
      } else {
        const deletes = [`content/posts/${c.origFilename}`];
        if (c.hasEnFile) deletes.push(`content/posts/${c.origFilename.replace(/\.md$/, '.en.md')}`);
        await window.StudioGitHub.atomicCommit({
          ...state.gh,
          message: `Delete post: ${c.meta.title || c.origFilename}`,
          deletes,
        });
        toast(`已從 GitHub 刪除 ${c.origFilename}`, 'ok');
      }
      markDirty(false);
      await refreshAll();
      if (state.posts.length > 0) await openPost(state.posts[0].filename);
      else createNewPost();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function runBuildAndPreview() {
    try {
      if (state.dirty || state.current?.isNew) {
        await saveLocalPost();
      }
      openModal('modalBuildPreview');
      $('buildLogBox').textContent = '正在執行 node build.mjs --drafts …';
      const res = await localApi('/api/build', {
        method: 'POST',
        body: { drafts: true },
      });
      const log = [res.stdout, res.stderr].filter(Boolean).join('\n') || '建置完成。';
      $('buildLogBox').textContent = log;

      const c = state.current;
      const slug = (c?.meta?.slug || c?.filename?.replace(/\.md$/, '') || '').trim();
      const previewHref = slug ? `/preview/blog/${encodeURIComponent(slug)}.html?t=${Date.now()}` : `/preview/?t=${Date.now()}`;
      $('buildPreviewFrame').src = previewHref;
      $('linkOpenPreviewTab').href = previewHref;
      toast('建置成功，已載入實機預覽', 'ok');
    } catch (err) {
      $('buildLogBox').textContent = `建置失敗：\n${err.message}`;
      toast(err.message, 'error');
    }
  }

  async function openPublishModal() {
    try {
      const c = validateBeforeSave();
      $('publishResultWrap').hidden = true;
      $('publishResultBox').textContent = '';

      const verb = c.isNew ? 'Add' : 'Update';
      $('commitMsg').value = `${verb} post: ${c.meta.title}`;

      if (state.mode === 'local') {
        if (state.dirty || c.isNew) await saveLocalPost();
        $('publishTitle').textContent = '本機建置並推送到 GitHub';
        $('localPublishOpts').hidden = false;
        $('btnConfirmPublish').textContent = '執行建置並推送';
        $('publishDiffBox').textContent = '正在檢查 git status…';
        openModal('modalPublish');
        const git = await localApi('/api/git/status');
        const lines = git.files.length
          ? git.files.map((f) => `${f.status.padEnd(3)} ${f.path}`)
          : ['（目前工作目錄乾淨，若勾選「正式建置」將更新產出檔）'];
        $('publishDiffBox').textContent = `分支：${git.branch}\n遠端：${git.remote || '(無)'}\n\n${lines.join('\n')}`;
      } else {
        if (!state.gh.token) {
          toast('請先於設定填入 GitHub Fine-Grained PAT', 'warn');
          openSettingsModal();
          return;
        }
        $('publishTitle').textContent = `原子提交到 GitHub (${state.gh.repo}@${state.gh.branch})`;
        $('localPublishOpts').hidden = true;
        $('btnConfirmPublish').textContent = '確認提交並觸發 Actions 建置';

        const summary = [];
        summary.push(`UPSERT content/posts/${c.filename}`);
        if (c.enBody.trim()) {
          summary.push(`UPSERT content/posts/${c.filename.replace(/\.md$/, '.en.md')}`);
        } else if (c.hasEnFile) {
          summary.push(`DELETE content/posts/${c.filename.replace(/\.md$/, '.en.md')}`);
        }
        if (!c.isNew && c.origFilename && c.origFilename !== c.filename) {
          summary.push(`DELETE content/posts/${c.origFilename}`);
          if (c.hasEnFile) summary.push(`DELETE content/posts/${c.origFilename.replace(/\.md$/, '.en.md')}`);
        }
        for (const im of state.pendingImages.values()) {
          summary.push(`UPLOAD assets/img/${im.filename} (${formatBytes(im.size)})`);
        }
        summary.push('');
        summary.push('※ 推送後 GitHub Actions (.github/workflows/build.yml) 會自動執行 node build.mjs 更新靜態網站。');
        $('publishDiffBox').textContent = summary.join('\n');
        openModal('modalPublish');
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function confirmPublish() {
    const btn = $('btnConfirmPublish');
    const msg = $('commitMsg').value.trim();
    if (!msg) { toast('請填寫 Commit 訊息', 'warn'); return; }
    btn.disabled = true;
    $('publishResultWrap').hidden = false;
    $('publishResultBox').textContent = '執行中，請稍候…';

    try {
      if (state.mode === 'local') {
        const res = await localApi('/api/git/publish', {
          method: 'POST',
          body: {
            message: msg,
            runProdBuild: $('optProdBuild').checked,
            push: $('optGitPush').checked,
          },
        });
        const detail = (res.steps || [])
          .map((s) => `[${s.step}] ${s.ok ? 'OK' : 'FAIL'}\n${[s.stdout, s.stderr].filter(Boolean).join('\n')}`)
          .join('\n\n');
        $('publishResultBox').textContent = res.noop ? res.message : detail;
        toast(res.noop ? res.message : (res.pushed ? '已建置並成功推送到 GitHub！' : '已於本機完成 Commit！'), 'ok', 5000);
      } else {
        const c = validateBeforeSave();
        const upserts = [
          {
            path: `content/posts/${c.filename}`,
            content: window.StudioMarkdown.serializePost(c.meta, c.zhBody),
            encoding: 'utf-8',
          },
        ];
        const deletes = [];
        const enFile = c.filename.replace(/\.md$/, '.en.md');
        if (c.enBody.trim()) {
          const cleanEn = c.enBody.replace(/\r\n?/g, '\n').replace(/^\n+/, '');
          upserts.push({
            path: `content/posts/${enFile}`,
            content: cleanEn.endsWith('\n') ? cleanEn : `${cleanEn}\n`,
            encoding: 'utf-8',
          });
        } else if (c.hasEnFile) {
          deletes.push(`content/posts/${enFile}`);
        }
        if (!c.isNew && c.origFilename && c.origFilename !== c.filename) {
          deletes.push(`content/posts/${c.origFilename}`);
          if (c.hasEnFile) deletes.push(`content/posts/${c.origFilename.replace(/\.md$/, '.en.md')}`);
        }
        for (const im of state.pendingImages.values()) {
          upserts.push({
            path: `assets/img/${im.filename}`,
            content: im.base64,
            encoding: 'base64',
          });
        }

        const res = await window.StudioGitHub.atomicCommit({
          ...state.gh,
          message: msg,
          upserts,
          deletes,
        });

        // 清空待提交圖片
        for (const im of state.pendingImages.values()) URL.revokeObjectURL(im.blobUrl);
        state.pendingImages.clear();
        updatePendingImgBadge();

        c.isNew = false;
        c.origFilename = c.filename;
        c.hasEnFile = Boolean(c.enBody.trim());
        $('btnDeletePost').hidden = false;
        markDirty(false);

        $('publishResultBox').textContent = [
          `已建立單一原子提交：${res.shortSha}`,
          `Commit：${res.commitUrl}`,
          `GitHub Actions 建置進度：${res.actionsUrl}`,
        ].join('\n');
        toast(`已推送到 GitHub (${res.shortSha})，Actions 正在自動建置！`, 'ok', 6000);
        await refreshAll();
      }
    } catch (err) {
      $('publishResultBox').textContent = `失敗：\n${err.message}`;
      toast(err.message, 'error', 5000);
    } finally {
      btn.disabled = false;
    }
  }

  /* --------------------------------------------------------- AI assistant */

  function openAiModal(autoAction = null) {
    state.aiPendingResult = null;
    $('aiResultArea').hidden = true;
    $('aiMetaResult').hidden = true;
    $('btnAiApply').hidden = true;
    $('aiStatusMsg').textContent = state.mode === 'local' && state.aiEnv.configured
      ? `本機 AI 已就緒（${state.aiEnv.provider} / ${state.aiEnv.model}，金鑰安全保留在 .env）`
      : `目前 AI 設定：${state.ai.provider} / ${state.ai.model}${state.ai.apiKey ? '（已輸入暫用 Key）' : '（請確認已設定 API Key）'}`;
    openModal('modalAi');
    if (autoAction) runAiAction(autoAction);
  }

  async function runAiAction(action, lang = 'zh') {
    syncCurrentFromForm();
    const c = state.current;
    if (!c) return;
    const bodyText = action === 'polish' && lang === 'en' ? c.enBody : c.zhBody;
    if (!bodyText.trim()) {
      toast('請先輸入文章內文再執行 AI 功能', 'warn');
      return;
    }

    const buttons = ['btnAiTranslate', 'btnAiSummarize', 'btnAiPolishZh', 'btnAiPolishEn'].map($);
    buttons.forEach((b) => { b.disabled = true; });
    $('aiResultArea').hidden = true;
    $('aiMetaResult').hidden = true;
    $('btnAiApply').hidden = true;
    $('aiStatusMsg').textContent = 'AI 思考與產生中，請稍候…';

    try {
      const res = await window.StudioAI.run({
        action,
        payload: { title: c.meta.title, body: bodyText, lang },
        mode: state.mode,
        localToken,
        aiConfig: state.ai,
        siteMeta: state.site,
      });

      if (action === 'summarize') {
        const d = res.data || {};
        state.aiPendingResult = { action, data: d };
        const wrap = $('aiMetaFields');
        wrap.innerHTML = '';
        const fields = [
          ['titleEn', '英文標題 (titleEn)', d.titleEn],
          ['summary', '中文摘要 (summary)', d.summary],
          ['summaryEn', '英文摘要 (summaryEn)', d.summaryEn],
          ['category', '建議分類 (category)', d.category],
          ['tags', '建議標籤 (tags)', Array.isArray(d.tags) ? d.tags.join(', ') : ''],
          ['slug', '建議 slug（僅新建時可選）', d.slug],
        ];
        for (const [key, label, val] of fields) {
          if (!val) continue;
          const row = document.createElement('label');
          row.className = 'check-row';
          row.style.alignItems = 'flex-start';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.dataset.aikey = key;
          cb.checked = key !== 'slug' || c.isNew;
          const txt = document.createElement('div');
          txt.innerHTML = `<strong>${esc(label)}：</strong><span>${esc(val)}</span>`;
          row.appendChild(cb);
          row.appendChild(txt);
          wrap.appendChild(row);
        }
        $('aiMetaResult').hidden = false;
        $('btnAiApply').hidden = false;
        $('aiStatusMsg').textContent = `完成（${res.provider} / ${res.model}）。請勾選要套用的欄位。`;
      } else {
        state.aiPendingResult = { action, lang, text: res.text };
        $('aiResultLabel').textContent = action === 'translate'
          ? '英文翻譯結果（將套用到 .en.md，可直接微調後套用）'
          : `潤飾結果（${lang === 'en' ? '英文' : '中文'}）`;
        $('aiResultPreview').value = res.text;
        $('aiResultArea').hidden = false;
        $('btnAiApply').hidden = false;
        $('aiStatusMsg').textContent = `完成（${res.provider} / ${res.model}）。檢視無誤後點擊「套用到編輯器」。`;
      }
    } catch (err) {
      $('aiStatusMsg').textContent = `錯誤：${err.message}`;
      toast(err.message, 'error', 5000);
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
  }

  function applyAiResult() {
    const r = state.aiPendingResult;
    if (!r || !state.current) return;
    if (r.action === 'translate') {
      state.current.enBody = $('aiResultPreview').value;
      state.current.hasEnFile = true;
      state.langTab = 'en';
      syncEditorsToTab();
      renderPreview();
      markDirty(true);
      toast('已套用英文翻譯至 .en.md 分頁', 'ok');
    } else if (r.action === 'polish') {
      if (r.lang === 'en') state.current.enBody = $('aiResultPreview').value;
      else state.current.zhBody = $('aiResultPreview').value;
      syncEditorsToTab();
      renderPreview();
      markDirty(true);
      toast('已套用潤飾後的內文', 'ok');
    } else if (r.action === 'summarize') {
      const d = r.data || {};
      const checked = new Set(
        Array.from(document.querySelectorAll('#aiMetaFields input[type="checkbox"]:checked')).map((el) => el.dataset.aikey)
      );
      if (checked.has('titleEn') && d.titleEn) $('fmTitleEn').value = d.titleEn;
      if (checked.has('summary') && d.summary) $('fmSummary').value = d.summary;
      if (checked.has('summaryEn') && d.summaryEn) $('fmSummaryEn').value = d.summaryEn;
      if (checked.has('category') && d.category) $('fmCategory').value = d.category;
      if (checked.has('tags') && Array.isArray(d.tags)) {
        state.current.meta.tags = Array.from(new Set([...state.current.meta.tags, ...d.tags.map(String)]));
        renderTags();
      }
      if (checked.has('slug') && d.slug && state.current.isNew) {
        const cleanSlug = slugifyTitle(d.slug);
        if (cleanSlug) {
          state.filenameManual = false;
          $('fmSlug').value = '';
          state.current.filename = `${$('fmDate').value || todayIso()}-${cleanSlug}.md`;
          $('fmFilename').value = state.current.filename;
          state.filenameManual = true;
        }
      }
      syncCurrentFromForm();
      renderPreview();
      markDirty(true);
      toast('已套用 AI 產生的中繼資料', 'ok');
    }
    closeModal('modalAi');
  }

  /* ------------------------------------------------------- settings modal */

  function openSettingsModal() {
    $('ghRepo').value = state.gh.repo;
    $('ghBranch').value = state.gh.branch;
    $('ghToken').value = state.gh.token;
    $('aiProvider').value = state.ai.provider;
    $('aiModel').value = state.ai.model;
    $('aiBaseUrl').value = state.ai.baseUrl;
    $('aiApiKey').value = state.ai.apiKey;

    $('aiEnvStatus').textContent = state.mode === 'local'
      ? (state.aiEnv.configured ? `✓ 已偵測 .env (${state.aiEnv.provider} / ${state.aiEnv.model})` : '本機 .env 尚未設定 Key')
      : '';
    $('aiLocalHint').hidden = state.mode !== 'local';

    const hasVault = window.StudioCrypto.hasVault();
    $('vaultStatus').textContent = hasVault
      ? '已偵測到加密保險庫：輸入主密碼後按「解鎖載入」即可取回憑證。'
      : '尚未建立加密保險庫（目前所有憑證僅存於記憶體）。';

    updateModeUi();
    openModal('modalSettings');
  }

  function applySettingsFromModal() {
    const selectedMode = document.querySelector('input[name="workMode"]:checked')?.value || 'github';
    if (selectedMode === 'local' && state.localAvailable) state.mode = 'local';
    else state.mode = 'github';

    state.gh.repo = $('ghRepo').value.trim() || state.site.repo;
    state.gh.branch = $('ghBranch').value.trim() || 'main';
    state.gh.token = $('ghToken').value.trim();

    state.ai.provider = $('aiProvider').value;
    state.ai.model = $('aiModel').value.trim() || (state.ai.provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini');
    state.ai.baseUrl = $('aiBaseUrl').value.trim() || (state.ai.provider === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta' : 'https://api.openai.com/v1');
    state.ai.apiKey = $('aiApiKey').value.trim();
    state.ai.overrideLocal = Boolean(state.ai.apiKey) || state.ai.provider !== state.aiEnv.provider || state.ai.model !== state.aiEnv.model;

    updateModeUi();
    closeModal('modalSettings');
    refreshAll().catch((err) => toast(err.message, 'error'));
  }

  async function exportPortableFile() {
    try {
      const res = await localApi('/api/export-portable', { method: 'POST', raw: true });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'blog-studio-portable.html';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('已匯出 blog-studio-portable.html（請勿放上主站公開網域）', 'ok', 5000);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /* -------------------------------------------------------- modal helpers */

  function openModal(id) { $(id).hidden = false; }
  function closeModal(id) { $(id).hidden = true; }

  /* ---------------------------------------------------------- wire events */

  function bindEvents() {
    // Sidebar collapse & tabs
    $('btnToggleSidebar').addEventListener('click', () => {
      $('workspace').classList.toggle('sidebar-collapsed');
    });
    $('tabPosts').addEventListener('click', () => {
      $('tabPosts').classList.add('active');
      $('tabImages').classList.remove('active');
      $('panelPosts').hidden = false;
      $('panelImages').hidden = true;
    });
    $('tabImages').addEventListener('click', () => {
      $('tabImages').classList.add('active');
      $('tabPosts').classList.remove('active');
      $('panelImages').hidden = false;
      $('panelPosts').hidden = true;
    });

    // Post list actions
    $('btnNewPost').addEventListener('click', () => createNewPost());
    $('btnImportMd').addEventListener('click', () => $('fileInputMd').click());
    $('btnRefresh').addEventListener('click', () => refreshAll().catch((e) => toast(e.message, 'error')));
    $('btnRefreshImg').addEventListener('click', () => refreshAll().catch((e) => toast(e.message, 'error')));
    $('btnUploadImgSide').addEventListener('click', () => {
      $('fileInputImg').dataset.target = 'gallery';
      $('fileInputImg').click();
    });

    $('searchPosts').addEventListener('input', (e) => {
      state.search = e.target.value;
      renderPostList();
    });
    document.querySelectorAll('.filter-link').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.filter = chip.dataset.filter;
        document.querySelectorAll('.filter-link').forEach((c) => c.classList.toggle('active', c === chip));
        renderPostList();
      });
    });

    // Right-hand metadata inspector drawer
    const setInspector = (open) => {
      $('inspector').hidden = !open;
      $('btnToggleInspector').setAttribute('aria-expanded', String(open));
    };
    $('btnToggleInspector').addEventListener('click', () => setInspector($('inspector').hidden));
    $('btnCloseInspector').addEventListener('click', () => setInspector(false));
    $('docMetaSummary').addEventListener('click', () => setInspector(true));
    $('btnDeletePost').addEventListener('click', deleteCurrentPost);

    const fmInputs = ['fmTitle', 'fmTitleEn', 'fmDate', 'fmCategory', 'fmSlug', 'fmSummary', 'fmSummaryEn', 'fmCover', 'fmLang', 'fmDraft', 'fmBreaks'];
    for (const id of fmInputs) {
      $(id).addEventListener('input', () => {
        syncCurrentFromForm();
        markDirty(true);
        renderPreview();
      });
      $(id).addEventListener('change', () => {
        syncCurrentFromForm();
        markDirty(true);
        renderPreview();
      });
    }
    $('fmFilename').addEventListener('input', () => {
      state.filenameManual = true;
      if (state.current) state.current.filename = $('fmFilename').value.trim();
      markDirty(true);
    });

    // Tags input
    $('tagInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        addTag(e.target.value);
        e.target.value = '';
      } else if (e.key === 'Backspace' && !e.target.value && state.current?.meta?.tags?.length) {
        state.current.meta.tags.pop();
        renderTags();
        markDirty(true);
        renderPreview();
      }
    });
    $('tagInput').addEventListener('blur', (e) => {
      if (e.target.value.trim()) {
        addTag(e.target.value);
        e.target.value = '';
      }
    });

    // Cover upload & image insert
    $('btnUploadCover').addEventListener('click', () => $('fileInputCover').click());
    $('btnInsertImage').addEventListener('click', () => {
      $('fileInputImg').dataset.target = 'editor';
      $('fileInputImg').click();
    });
    $('fileInputMd').addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) handleMarkdownImport(f);
      e.target.value = '';
    });
    $('fileInputImg').addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []);
      const target = e.target.dataset.target || 'editor';
      if (files.length) handleImageFiles(files, target);
      e.target.value = '';
    });
    $('fileInputCover').addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length) handleImageFiles(files, 'cover');
      e.target.value = '';
    });

    // Language & view mode tabs
    document.querySelectorAll('[data-langtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.langTab = btn.dataset.langtab;
        syncEditorsToTab();
        renderPreview();
      });
    });
    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.viewMode = btn.dataset.view;
        document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b === btn));
        if (state.langTab !== 'both') $('editorBody').dataset.view = state.viewMode;
      });
    });

    // Markdown toolbar
    document.querySelectorAll('[data-md]').forEach((btn) => {
      btn.addEventListener('click', () => applyToolbarAction(btn.dataset.md));
    });

    // Editors input + Tab indent + clipboard image paste + drag-and-drop
    $('editorPrimary').addEventListener('input', (e) => {
      if (!state.current) return;
      if (state.langTab === 'en') state.current.enBody = e.target.value;
      else state.current.zhBody = e.target.value;
      markDirty(true);
      renderPreview();
      updateStats();
    });
    $('editorSecondary').addEventListener('input', (e) => {
      if (!state.current) return;
      state.current.enBody = e.target.value;
      markDirty(true);
      updateStats();
    });

    for (const ta of [$('editorPrimary'), $('editorSecondary')]) {
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
          e.preventDefault();
          insertAtCursor(ta, '  ');
        }
      });
      ta.addEventListener('paste', (e) => {
        const items = Array.from(e.clipboardData?.items || []);
        const imgs = items.filter((it) => it.kind === 'file' && it.type.startsWith('image/')).map((it) => it.getAsFile()).filter(Boolean);
        if (imgs.length > 0) {
          e.preventDefault();
          handleImageFiles(imgs, 'editor');
        }
      });
    }

    // Drag & drop onto writePane
    const wp = $('writePane');
    let dragDepth = 0;
    wp.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragDepth++;
      $('dropOverlay').hidden = false;
    });
    wp.addEventListener('dragover', (e) => e.preventDefault());
    wp.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) $('dropOverlay').hidden = true;
    });
    wp.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      $('dropOverlay').hidden = true;
      const files = Array.from(e.dataTransfer?.files || []);
      const mdFiles = files.filter((f) => /\.(md|markdown)$/i.test(f.name));
      const imgFiles = files.filter((f) => f.type.startsWith('image/'));
      if (mdFiles.length > 0) handleMarkdownImport(mdFiles[0]);
      if (imgFiles.length > 0) handleImageFiles(imgFiles, 'editor');
    });

    // Bottom actions
    $('btnSave').addEventListener('click', () => {
      if (state.mode === 'local') {
        saveLocalPost().catch((e) => toast(e.message, 'error'));
      } else {
        openPublishModal();
      }
    });
    $('btnBuildPreview').addEventListener('click', runBuildAndPreview);
    $('btnPublish').addEventListener('click', openPublishModal);
    $('btnConfirmPublish').addEventListener('click', confirmPublish);

    // AI actions
    $('btnAiMenu').addEventListener('click', () => openAiModal());
    $('btnQuickTranslate').addEventListener('click', () => openAiModal('translate'));
    $('btnQuickSummarize').addEventListener('click', () => openAiModal('summarize'));
    $('btnAiTranslate').addEventListener('click', () => runAiAction('translate'));
    $('btnAiSummarize').addEventListener('click', () => runAiAction('summarize'));
    $('btnAiPolishZh').addEventListener('click', () => runAiAction('polish', 'zh'));
    $('btnAiPolishEn').addEventListener('click', () => runAiAction('polish', 'en'));
    $('btnAiApply').addEventListener('click', applyAiResult);

    // Settings & Vault
    $('btnSettings').addEventListener('click', openSettingsModal);
    $('btnSaveSettings').addEventListener('click', applySettingsFromModal);
    $('btnExportPortable').addEventListener('click', exportPortableFile);

    $('aiProvider').addEventListener('change', (e) => {
      if (e.target.value === 'gemini') {
        if (!$('aiModel').value || $('aiModel').value === 'gpt-4o-mini') $('aiModel').value = 'gemini-2.5-flash';
        if (!$('aiBaseUrl').value || $('aiBaseUrl').value.includes('openai.com')) $('aiBaseUrl').value = 'https://generativelanguage.googleapis.com/v1beta';
      } else {
        if (!$('aiModel').value || $('aiModel').value.startsWith('gemini')) $('aiModel').value = 'gpt-4o-mini';
        if (!$('aiBaseUrl').value || $('aiBaseUrl').value.includes('googleapis.com')) $('aiBaseUrl').value = 'https://api.openai.com/v1';
      }
    });

    $('btnTestGithub').addEventListener('click', async () => {
      try {
        const cfg = {
          repo: $('ghRepo').value.trim(),
          branch: $('ghBranch').value.trim() || 'main',
          token: $('ghToken').value.trim(),
        };
        const info = await window.StudioGitHub.testConnection(cfg);
        state.gh = { ...cfg, connected: true };
        state.mode = 'github';
        updateModeUi();
        toast(`連線成功：${info.repo}@${info.branch}${info.canPush ? '（可寫入）' : '（唯讀）'}`, info.canPush ? 'ok' : 'warn', 4500);
        await refreshAll();
      } catch (err) {
        toast(err.message, 'error', 5000);
      }
    });

    $('btnVaultSave').addEventListener('click', async () => {
      try {
        if (state.originLocked) throw new Error('同源安全鎖定狀態下不可儲存憑證');
        await window.StudioCrypto.encryptVault({
          gh: { repo: $('ghRepo').value.trim(), branch: $('ghBranch').value.trim() || 'main', token: $('ghToken').value.trim() },
          ai: {
            provider: $('aiProvider').value,
            model: $('aiModel').value.trim(),
            baseUrl: $('aiBaseUrl').value.trim(),
            apiKey: $('aiApiKey').value.trim(),
          },
        }, $('vaultPass').value);
        $('vaultPass').value = '';
        $('vaultStatus').textContent = '✓ 已使用 AES-GCM-256 加密儲存到本機瀏覽器。';
        toast('已加密儲存憑證保險庫', 'ok');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnVaultUnlock').addEventListener('click', async () => {
      try {
        if (state.originLocked) throw new Error('同源安全鎖定狀態下不可解鎖憑證');
        const data = await window.StudioCrypto.decryptVault($('vaultPass').value);
        $('vaultPass').value = '';
        if (data.gh) {
          $('ghRepo').value = data.gh.repo || state.site.repo;
          $('ghBranch').value = data.gh.branch || 'main';
          $('ghToken').value = data.gh.token || '';
        }
        if (data.ai) {
          $('aiProvider').value = data.ai.provider || 'gemini';
          $('aiModel').value = data.ai.model || 'gemini-2.5-flash';
          $('aiBaseUrl').value = data.ai.baseUrl || '';
          $('aiApiKey').value = data.ai.apiKey || '';
        }
        $('vaultStatus').textContent = '✓ 保險庫已解鎖，請點擊「套用設定」或「測試連線」。';
        toast('保險庫解鎖成功', 'ok');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnVaultClear').addEventListener('click', () => {
      window.StudioCrypto.clearVault();
      $('vaultStatus').textContent = '已清除加密保險庫。';
      toast('已清除保險庫', 'ok');
    });

    // Modal close buttons & backdrop click
    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach((bg) => {
      bg.addEventListener('click', (e) => {
        if (e.target === bg) bg.hidden = true;
      });
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (state.mode === 'local') saveLocalPost().catch((err) => toast(err.message, 'error'));
        else openPublishModal();
      }
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-backdrop').forEach((m) => { m.hidden = true; });
      }
    });

    window.addEventListener('beforeunload', (e) => {
      if (state.dirty || state.pendingImages.size > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  /* --------------------------------------------------------------- boot */

  async function init() {
    initTheme();
    checkOriginGuard();
    populateSiteOptions();
    bindEvents();
    updateModeUi();

    try {
      await refreshAll();
      if (state.posts.length > 0) {
        await openPost(state.posts[0].filename);
      } else {
        createNewPost();
      }
      if (state.mode === 'github' && !state.gh.connected && !state.originLocked) {
        openSettingsModal();
      }
    } catch (err) {
      toast(err.message, 'error', 5000);
      createNewPost();
    }
  }

  init();
})();
