// tools/studio/github.js
// 遠端 GitHub API 模式：使用 Fine-Grained PAT 透過 Git Data API 進行原子化多檔提交。

(function (global) {
  'use strict';

  const API_BASE = 'https://api.github.com';

  function parseRepo(repo) {
    const clean = String(repo || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
    const m = clean.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
    if (!m) throw new Error('Repository 格式必須為 owner/repo（例如 zackzheng1121/zackzheng-site）');
    return { owner: m[1], name: m[2], full: `${m[1]}/${m[2]}` };
  }

  function decodeBase64Utf8(b64) {
    const bin = atob(String(b64 || '').replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  async function ghFetch(endpoint, token, options = {}) {
    if (!token) throw new Error('尚未填入 GitHub Fine-Grained PAT');
    const res = await fetch(`${API_BASE}${endpoint}`, {
      method: options.method || 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data.message || res.statusText;
      if (res.status === 401) throw new Error(`GitHub 驗證失敗（401）：請檢查 PAT 是否正確或已過期`);
      if (res.status === 403) throw new Error(`GitHub 權限不足（403）：${msg}（請確認 Fine-Grained PAT 已開啟此 repo 的 Contents: Read and write）`);
      if (res.status === 404) throw new Error(`找不到資源（404）：${msg}`);
      throw new Error(`GitHub API 錯誤 (${res.status})：${msg}`);
    }
    return data;
  }

  async function testConnection({ repo, branch = 'main', token }) {
    const { owner, name, full } = parseRepo(repo);
    const repoInfo = await ghFetch(`/repos/${owner}/${name}`, token);
    const refInfo = await ghFetch(`/repos/${owner}/${name}/git/ref/heads/${encodeURIComponent(branch)}`, token);
    return {
      repo: full,
      branch,
      defaultBranch: repoInfo.default_branch,
      private: Boolean(repoInfo.private),
      canPush: Boolean(repoInfo.permissions?.push),
      headSha: refInfo.object?.sha || '',
    };
  }

  async function getTree({ repo, branch = 'main', token }) {
    const { owner, name } = parseRepo(repo);
    const ref = await ghFetch(`/repos/${owner}/${name}/git/ref/heads/${encodeURIComponent(branch)}`, token);
    const commit = await ghFetch(`/repos/${owner}/${name}/git/commits/${ref.object.sha}`, token);
    const tree = await ghFetch(`/repos/${owner}/${name}/git/trees/${commit.tree.sha}?recursive=1`, token);
    return {
      headSha: ref.object.sha,
      treeSha: commit.tree.sha,
      entries: Array.isArray(tree.tree) ? tree.tree : [],
    };
  }

  async function listPosts({ repo, branch = 'main', token }) {
    const { owner, name } = parseRepo(repo);
    const { entries } = await getTree({ repo, branch, token });
    const postEntries = entries.filter(
      (e) => e.type === 'blob' && e.path.startsWith('content/posts/') && e.path.endsWith('.md') && !e.path.slice('content/posts/'.length).includes('/')
    );
    const enSet = new Set(
      postEntries.filter((e) => e.path.endsWith('.en.md')).map((e) => e.path.slice('content/posts/'.length))
    );
    const primary = postEntries.filter((e) => !e.path.endsWith('.en.md'));

    const posts = await Promise.all(
      primary.map(async (entry) => {
        const filename = entry.path.slice('content/posts/'.length);
        const enFilename = filename.replace(/\.md$/, '.en.md');
        const blob = await ghFetch(`/repos/${owner}/${name}/git/blobs/${entry.sha}`, token);
        const raw = decodeBase64Utf8(blob.content);
        const { data, body } = global.StudioMarkdown.parseFrontmatter(raw);
        const tags = Array.isArray(data.tags)
          ? data.tags.map(String)
          : data.tags
            ? String(data.tags).split(',').map((s) => s.trim()).filter(Boolean)
            : [];
        return {
          filename,
          enFilename,
          hasEnFile: enSet.has(enFilename),
          slug: String(data.slug || filename.replace(/\.md$/, '')).trim(),
          title: String(data.title || filename.replace(/\.md$/, '')),
          titleEn: data.titleEn ? String(data.titleEn) : '',
          date: String(data.date || data.published || ''),
          category: data.category ? String(data.category) : '',
          tags,
          summary: String(data.summary || data.description || ''),
          summaryEn: data.summaryEn ? String(data.summaryEn) : '',
          cover: String(data.cover || data.image || ''),
          lang: data.lang === 'en' ? 'en' : 'zh',
          draft: data.draft === true,
          breaks: data.breaks === true,
          chars: body.length,
        };
      })
    );

    posts.sort((a, b) => b.date.localeCompare(a.date) || b.filename.localeCompare(a.filename));
    return posts;
  }

  async function getFileText({ repo, branch = 'main', token, filePath }) {
    const { owner, name } = parseRepo(repo);
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
    const data = await ghFetch(`/repos/${owner}/${name}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`, token);
    if (!data || typeof data.content !== 'string') throw new Error(`無法讀取檔案 ${filePath}`);
    return decodeBase64Utf8(data.content);
  }

  async function getPost({ repo, branch = 'main', token, filename }) {
    const rawZh = await getFileText({ repo, branch, token, filePath: `content/posts/${filename}` });
    const { data, body: zhBody } = global.StudioMarkdown.parseFrontmatter(rawZh);
    const enFilename = filename.replace(/\.md$/, '.en.md');
    let enBody = '';
    let hasEnFile = false;
    try {
      const rawEn = await getFileText({ repo, branch, token, filePath: `content/posts/${enFilename}` });
      enBody = global.StudioMarkdown.parseFrontmatter(rawEn).body;
      hasEnFile = true;
    } catch {
      hasEnFile = false;
    }
    const tags = Array.isArray(data.tags)
      ? data.tags.map(String)
      : data.tags
        ? String(data.tags).split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    return {
      filename,
      enFilename,
      hasEnFile,
      meta: {
        title: String(data.title || ''),
        titleEn: String(data.titleEn || ''),
        date: String(data.date || data.published || ''),
        category: String(data.category || ''),
        tags,
        summary: String(data.summary || data.description || ''),
        summaryEn: String(data.summaryEn || ''),
        cover: String(data.cover || data.image || ''),
        slug: String(data.slug || ''),
        lang: data.lang === 'en' ? 'en' : 'zh',
        draft: data.draft === true,
        breaks: data.breaks === true,
      },
      zhBody,
      enBody,
    };
  }

  async function listImages({ repo, branch = 'main', token }) {
    const { owner, name } = parseRepo(repo);
    const { entries } = await getTree({ repo, branch, token });
    const exts = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg'];
    return entries
      .filter((e) => {
        if (e.type !== 'blob' || !e.path.startsWith('assets/img/')) return false;
        const f = e.path.slice('assets/img/'.length);
        if (f.includes('/') || f.startsWith('.')) return false;
        return exts.some((ext) => f.toLowerCase().endsWith(ext));
      })
      .map((e) => {
        const filename = e.path.slice('assets/img/'.length);
        return {
          filename,
          path: `/assets/img/${filename}`,
          previewUrl: `https://raw.githubusercontent.com/${owner}/${name}/${encodeURIComponent(branch)}/assets/img/${encodeURIComponent(filename)}`,
          size: e.size || 0,
        };
      });
  }

  /**
   * 原子化提交多個檔案的新增/修改/刪除（只產生一個 commit，只觸發一次 GitHub Actions）
   * upserts: [{ path: 'content/posts/x.md', content: '...', encoding: 'utf-8' | 'base64' }]
   * deletes: ['content/posts/old.md']
   */
  async function atomicCommit({ repo, branch = 'main', token, message, upserts = [], deletes = [] }) {
    const { owner, name, full } = parseRepo(repo);
    const ref = await ghFetch(`/repos/${owner}/${name}/git/ref/heads/${encodeURIComponent(branch)}`, token);
    const baseCommitSha = ref.object.sha;
    const baseCommit = await ghFetch(`/repos/${owner}/${name}/git/commits/${baseCommitSha}`, token);
    const baseTreeSha = baseCommit.tree.sha;

    const treeItems = [];

    for (const item of upserts) {
      const blob = await ghFetch(`/repos/${owner}/${name}/git/blobs`, token, {
        method: 'POST',
        body: {
          content: item.content,
          encoding: item.encoding || 'utf-8',
        },
      });
      treeItems.push({
        path: item.path,
        mode: '100644',
        type: 'blob',
        sha: blob.sha,
      });
    }

    for (const delPath of deletes) {
      treeItems.push({
        path: delPath,
        mode: '100644',
        type: 'blob',
        sha: null,
      });
    }

    if (treeItems.length === 0) {
      return { noop: true };
    }

    const newTree = await ghFetch(`/repos/${owner}/${name}/git/trees`, token, {
      method: 'POST',
      body: {
        base_tree: baseTreeSha,
        tree: treeItems,
      },
    });

    const newCommit = await ghFetch(`/repos/${owner}/${name}/git/commits`, token, {
      method: 'POST',
      body: {
        message,
        tree: newTree.sha,
        parents: [baseCommitSha],
      },
    });

    await ghFetch(`/repos/${owner}/${name}/git/refs/heads/${encodeURIComponent(branch)}`, token, {
      method: 'PATCH',
      body: {
        sha: newCommit.sha,
        force: false,
      },
    });

    return {
      ok: true,
      sha: newCommit.sha,
      shortSha: newCommit.sha.slice(0, 7),
      commitUrl: `https://github.com/${full}/commit/${newCommit.sha}`,
      actionsUrl: `https://github.com/${full}/actions/workflows/build.yml`,
    };
  }

  global.StudioGitHub = {
    parseRepo,
    testConnection,
    listPosts,
    getPost,
    listImages,
    atomicCommit,
  };
})(window);
