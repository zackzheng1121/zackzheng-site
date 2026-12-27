#!/usr/bin/env node
// Zack's Blog Studio — 零依賴本機管理伺服器與可攜單檔打包器
// 用法：
//   node studio.mjs                啟動本機管理介面（僅監聽 127.0.0.1:4322）
//   node studio.mjs --port=4325    指定本機埠號
//   node studio.mjs --export       匯出單檔 blog-studio-portable.html（供遠端 GitHub API 模式使用）

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import config from './site.config.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const POSTS_DIR = path.join(ROOT, 'content', 'posts');
const IMG_DIR = path.join(ROOT, 'assets', 'img');
const STUDIO_DIR = path.join(ROOT, 'tools', 'studio');

const MAX_JSON_BYTES = 20 * 1024 * 1024; // 20 MB（含圖片 base64 上傳）
const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB

/* ----------------------------------------------------------- .env loader */

function loadDotEnv() {
  const env = {};
  const candidates = ['.env', '.env.local'];
  for (const name of candidates) {
    const p = path.join(ROOT, name);
    if (!fs.existsSync(p)) continue;
    const raw = fs.readFileSync(p, 'utf8').replace(/\r\n?/g, '\n');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const m = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      let val = m[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      env[m[1]] = val;
    }
  }
  return env;
}

function getEnv(key, fallback = '') {
  const fileEnv = loadDotEnv();
  return process.env[key] ?? fileEnv[key] ?? fallback;
}

/* -------------------------------------------------------- site metadata */

function getRepoSlug() {
  if (config.comments?.repo) return config.comments.repo;
  if (config.githubHandle) return `${config.githubHandle}/zackzheng-site`;
  return 'zackzheng1121/zackzheng-site';
}

function getSiteOrigin() {
  try {
    return config.url ? new URL(config.url).origin : '';
  } catch {
    return '';
  }
}

function getSiteMeta() {
  return {
    name: config.name || 'Blog',
    url: String(config.url || '').replace(/\/+$/, ''),
    origin: getSiteOrigin(),
    repo: getRepoSlug(),
    categories: config.categories || {},
    tags: config.tags || {},
    defaultCover: config.defaultCover || '',
  };
}

/* ----------------------------------------------------------- frontmatter */

const unquote = (s) => (/^(["']).*\1$/.test(s) ? s.slice(1, -1) : s);

function parseValue(v) {
  if (v.startsWith('[') && v.endsWith(']')) {
    return v
      .slice(1, -1)
      .split(',')
      .map((s) => unquote(s.trim()))
      .filter(Boolean);
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  return unquote(v);
}

function parseFrontmatter(src) {
  src = String(src || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const m = src.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!m) return { data: {}, body: src };
  const data = {};
  for (const raw of m[1].split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const mm = raw.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (!mm) continue;
    data[mm[1]] = parseValue(mm[2].trim());
  }
  return { data, body: src.slice(m[0].length) };
}

function formatYamlScalar(val) {
  const s = String(val ?? '').replace(/\r?\n/g, ' ').trim();
  if (!s) return '';
  if (
    /^["'\[\]{}#&*!|>%@`,?]/.test(s) ||
    /:\s/.test(s) ||
    / #/.test(s) ||
    s === 'true' ||
    s === 'false' ||
    s === 'null'
  ) {
    return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return s;
}

function serializePost(meta, body) {
  const lines = ['---'];
  const pushStr = (k, v) => {
    const clean = String(v ?? '').replace(/\r?\n/g, ' ').trim();
    if (clean) lines.push(`${k}: ${formatYamlScalar(clean)}`);
  };

  pushStr('title', meta.title);
  pushStr('titleEn', meta.titleEn);
  pushStr('date', meta.date);
  pushStr('category', meta.category);

  const tags = Array.isArray(meta.tags)
    ? meta.tags.map((s) => String(s).trim()).filter(Boolean)
    : String(meta.tags || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
  if (tags.length > 0) {
    lines.push(`tags: [${tags.map((t) => (/[,\[\]"']/.test(t) ? formatYamlScalar(t) : t)).join(', ')}]`);
  }

  pushStr('summary', meta.summary);
  pushStr('summaryEn', meta.summaryEn);
  pushStr('cover', meta.cover);
  pushStr('slug', meta.slug);
  pushStr('lang', meta.lang === 'en' ? 'en' : 'zh');
  if (meta.draft === true) lines.push('draft: true');
  if (meta.breaks === true) lines.push('breaks: true');

  lines.push('---');
  const cleanBody = String(body ?? '').replace(/\r\n?/g, '\n').replace(/^\n+/, '');
  return `${lines.join('\n')}\n${cleanBody}${cleanBody.endsWith('\n') || cleanBody === '' ? '' : '\n'}`;
}

/* ----------------------------------------------------- security helpers */

function safeResolve(baseDir, filename) {
  if (typeof filename !== 'string' || !filename || filename.includes('\0') || filename.includes('/') || filename.includes('\\')) {
    throw new HttpError(400, '無效的檔案名稱');
  }
  if (filename === '.' || filename === '..' || filename.startsWith('.')) {
    throw new HttpError(400, '不允許的檔案名稱');
  }
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new HttpError(400, '路徑超出允許範圍');
  }
  return resolved;
}

function validatePostFilename(filename) {
  if (!/^[A-Za-z0-9._\-\p{L}\p{N}]+\.md$/u.test(filename) || filename.endsWith('.en.md')) {
    throw new HttpError(400, '文章檔名必須以 .md 結尾（不可為 .en.md，且不可包含特殊路徑字元）');
  }
  return safeResolve(POSTS_DIR, filename);
}

function detectImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { ext: '.png', mime: 'image/png' };
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: '.jpg', mime: 'image/jpeg' };
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return { ext: '.gif', mime: 'image/gif' };
  // WebP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return { ext: '.webp', mime: 'image/webp' };
  }
  // AVIF (ISO BMFF ftyp box)
  if (buf.slice(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.slice(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return { ext: '.avif', mime: 'image/avif' };
    }
  }
  return null;
}

function sanitizeImageFilename(rawName, detectedExt) {
  const base = path.basename(String(rawName || 'image')).replace(/\.[^.]+$/, '');
  const clean = base
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || `img-${Date.now()}`;
  return `${clean}${detectedExt}`;
}

function uniqueImageFilename(desiredName) {
  const ext = path.extname(desiredName);
  const stem = desiredName.slice(0, -ext.length);
  let candidate = desiredName;
  let n = 2;
  while (fs.existsSync(path.join(IMG_DIR, candidate))) {
    candidate = `${stem}-${n++}${ext}`;
  }
  return candidate;
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/* ----------------------------------------------------- portable bundler */

function buildPortableHtml() {
  const htmlPath = path.join(STUDIO_DIR, 'index.html');
  const cssPath = path.join(STUDIO_DIR, 'style.css');
  const scriptOrder = ['crypto.js', 'markdown.js', 'github.js', 'ai.js', 'app.js'];

  let html = fs.readFileSync(htmlPath, 'utf8');
  const css = fs.readFileSync(cssPath, 'utf8');
  const bootstrap = `window.__STUDIO_BOOTSTRAP__ = ${JSON.stringify({
    portable: true,
    site: getSiteMeta(),
  }).replace(/</g, '\\u003c')};`;

  const jsBundle = [
    bootstrap,
    ...scriptOrder.map((name) => `/* === ${name} === */\n${fs.readFileSync(path.join(STUDIO_DIR, name), 'utf8')}`),
  ].join('\n\n');

  const safeStyle = css.replace(/<\/style>/gi, '<\\/style>');
  const safeScript = jsBundle.replace(/<\/script>/gi, '<\\/script>');
  const scriptHash = crypto.createHash('sha256').update(safeScript, 'utf8').digest('base64');

  const portableCsp = [
    "default-src 'self' data: blob:",
    `script-src 'sha256-${scriptHash}'`,
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' https: data: blob:",
    "connect-src https: http://127.0.0.1:* http://localhost:*",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');

  html = html.replace(
    /<meta http-equiv="Content-Security-Policy"[^>]*>/i,
    () => `<meta http-equiv="Content-Security-Policy" content="${portableCsp}">`
  );
  html = html.replace(
    /<link rel="stylesheet" href="\.\/style\.css"\s*\/?>/i,
    () => `<style>\n${safeStyle}\n</style>`
  );
  html = html.replace(
    /<!-- STUDIO_SCRIPTS_START -->[\s\S]*?<!-- STUDIO_SCRIPTS_END -->/,
    () => `<script>${safeScript}</script>`
  );
  return html;
}

/* ----------------------------------------------------------- AI handler */

function validateAiEndpoint(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new HttpError(400, '無效的 AI API Base URL');
  }
  const isLocal = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocal)) {
    throw new HttpError(400, 'AI Base URL 僅允許 https://，或本機 http://127.0.0.1 / http://localhost');
  }
  return u.toString().replace(/\/+$/, '');
}

function buildAiPrompts(action, payload) {
  if (action === 'translate') {
    const title = String(payload.title || '').trim();
    const body = String(payload.body || '');
    return {
      system: [
        'You are a technical translator for a Taiwanese cybersecurity / CTF personal blog (Zack Zheng).',
        'Translate the Traditional Chinese Markdown article body into natural, clear, idiomatic English Markdown.',
        'STRICT RULES:',
        '1. Output ONLY the translated English Markdown body — no YAML frontmatter, no wrapping ```markdown fences, no preamble or commentary.',
        '2. Preserve ALL Markdown syntax: headings (##, ###), lists, tables, bold/italic, links, blockquotes, GitHub alerts (> [!NOTE], > [!WARNING], etc.), and HackMD containers (:::spoiler ..., :::info, :::success, :::warning, :::danger, closing :::). Translate only the human-readable text/titles inside them.',
        '3. Keep ALL fenced code blocks, inline code, commands, file paths, URLs, image paths (/assets/img/...), raw <img> / <iframe> HTML tags, and CTF flags (e.g. PGCTF{...}, flag{...}) intact.',
        '4. Match the author\'s candid, student-hacker voice — concise, natural, not overly stiff or corporate.',
      ].join('\n'),
      user: `${title ? `Article title (for context only, do not include in body): ${title}\n\n` : ''}Markdown body to translate:\n\n${body}`,
      expectJson: false,
    };
  }

  if (action === 'summarize') {
    const categories = Object.keys(config.categories || {});
    const knownTags = Object.keys(config.tags || {});
    return {
      system: [
        'You generate metadata for a bilingual (Traditional Chinese & English) personal tech/CTF blog.',
        'Return ONLY a valid JSON object (no markdown fences) with these exact keys:',
        '{',
        '  "titleEn": "concise natural English title",',
        '  "summary": "1-2 sentence Traditional Chinese summary for post cards and RSS (under 90 chars)",',
        '  "summaryEn": "1-2 sentence natural English summary (under 150 chars)",',
        '  "slug": "short lowercase-kebab-case ASCII slug without date prefix (e.g. ais3-2026-notes)",',
        '  "category": "one category name",',
        '  "tags": ["tag1", "tag2", "tag3"]',
        '}',
        categories.length ? `Prefer choosing category from: ${categories.join(', ')}.` : '',
        knownTags.length ? `Existing tag vocabulary (reuse when relevant): ${knownTags.join(', ')}.` : '',
      ].filter(Boolean).join('\n'),
      user: `Title: ${payload.title || '(untitled)'}\n\nArticle Markdown:\n${String(payload.body || '').slice(0, 14000)}`,
      expectJson: true,
    };
  }

  if (action === 'polish') {
    const lang = payload.lang === 'en' ? 'English' : 'Traditional Chinese (Taiwan)';
    return {
      system: [
        `You proofread and lightly polish a personal tech/CTF blog post in ${lang}.`,
        'Fix typos, grammar, and awkward phrasing while preserving the author\'s natural voice and ALL Markdown syntax, code blocks, URLs, images, HackMD containers, and CTF flags.',
        'Output ONLY the polished Markdown body, with no preamble or outer code fences.',
      ].join('\n'),
      user: String(payload.body || ''),
      expectJson: false,
    };
  }

  throw new HttpError(400, `不支援的 AI 動作：${action}`);
}

function stripOuterFence(text) {
  const s = String(text || '').trim();
  const m = s.match(/^```(?:markdown|md|json)?\s*\n([\s\S]*?)\n```$/i);
  return m ? m[1].trim() : s;
}

async function runAiRequest(body) {
  const action = String(body.action || '');
  const override = body.override && typeof body.override === 'object' ? body.override : {};

  const provider = String(override.provider || getEnv('AI_PROVIDER', 'gemini')).toLowerCase();
  const apiKey = String(override.apiKey || getEnv('AI_API_KEY', '')).trim();
  const model = String(
    override.model ||
    getEnv('AI_MODEL', provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini')
  ).trim();
  const baseUrlRaw = String(
    override.baseUrl ||
    getEnv('AI_BASE_URL', provider === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta' : 'https://api.openai.com/v1')
  ).trim();

  const isOllamaLocal = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\b/i.test(baseUrlRaw);
  if (!apiKey && !isOllamaLocal) {
    throw new HttpError(400, '尚未設定 AI API Key（請在本機 .env 填入 AI_API_KEY，或在設定視窗暫時填入）');
  }
  if (!model) {
    throw new HttpError(400, '尚未設定 AI 模型名稱');
  }

  const baseUrl = validateAiEndpoint(baseUrlRaw);
  const { system, user, expectJson } = buildAiPrompts(action, body);

  if (provider === 'gemini') {
    const endpoint = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    const payload = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: {
        temperature: expectJson ? 0.3 : 0.4,
        ...(expectJson ? { responseMimeType: 'application/json' } : {}),
      },
    };
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new HttpError(res.status >= 400 && res.status < 600 ? res.status : 502, `Gemini API 錯誤：${data.error?.message || res.statusText}`);
    }
    const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    if (!text.trim()) throw new HttpError(502, 'Gemini API 回傳空白內容');
    const cleaned = stripOuterFence(text);
    if (expectJson) {
      try {
        return { provider, model, data: JSON.parse(cleaned) };
      } catch {
        throw new HttpError(502, 'AI 回傳的摘要 JSON 無法解析，請再試一次');
      }
    }
    return { provider, model, text: cleaned };
  }

  if (provider === 'openai') {
    const endpoint = `${baseUrl}/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const payload = {
      model,
      temperature: expectJson ? 0.3 : 0.4,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    };
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new HttpError(res.status >= 400 && res.status < 600 ? res.status : 502, `OpenAI 相容 API 錯誤：${data.error?.message || res.statusText}`);
    }
    const text = data.choices?.[0]?.message?.content || '';
    if (!text.trim()) throw new HttpError(502, 'AI API 回傳空白內容');
    const cleaned = stripOuterFence(text);
    if (expectJson) {
      try {
        return { provider, model, data: JSON.parse(cleaned) };
      } catch {
        const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
        if (jsonMatch) return { provider, model, data: JSON.parse(jsonMatch[0]) };
        throw new HttpError(502, 'AI 回傳的摘要 JSON 無法解析，請再試一次');
      }
    }
    return { provider, model, text: cleaned };
  }

  throw new HttpError(400, `不支援的 AI 服務商：${provider}（請使用 gemini 或 openai）`);
}

/* ----------------------------------------------------------- Git / Build */

async function runCmd(cmd, args) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd: ROOT,
      maxBuffer: 10 * 1024 * 1024,
      env: { ...process.env, PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' },
    });
    return { ok: true, code: 0, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    return {
      ok: false,
      code: typeof err.code === 'number' ? err.code : 1,
      stdout: String(err.stdout || '').trim(),
      stderr: String(err.stderr || err.message || '').trim(),
    };
  }
}

async function getGitStatus() {
  const [branchRes, statusRes, remoteRes] = await Promise.all([
    runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD']),
    runCmd('git', ['status', '--porcelain=v1', '-uall']),
    runCmd('git', ['remote', 'get-url', 'origin']),
  ]);
  const files = statusRes.stdout
    ? statusRes.stdout.split('\n').filter(Boolean).map((line) => ({
        status: line.slice(0, 2).trim(),
        path: line.slice(3).trim(),
      }))
    : [];
  return {
    ok: branchRes.ok && statusRes.ok,
    branch: branchRes.stdout || 'unknown',
    remote: remoteRes.ok ? remoteRes.stdout : '',
    files,
    clean: files.length === 0,
  };
}

async function runBuild(includeDrafts) {
  const args = ['build.mjs'];
  if (includeDrafts) args.push('--drafts');
  return runCmd(process.execPath, args);
}

async function gitPublish({ message, runProdBuild = true, push = true }) {
  const commitMsg = String(message || '').trim();
  if (!commitMsg) throw new HttpError(400, '請填寫 Git commit 訊息');
  if (commitMsg.length > 300) throw new HttpError(400, 'Commit 訊息過長（上限 300 字）');

  const steps = [];
  if (runProdBuild) {
    const b = await runBuild(false);
    steps.push({ step: 'build', ...b });
    if (!b.ok) {
      return { ok: false, stage: 'build', steps, error: b.stderr || b.stdout || 'node build.mjs 失敗' };
    }
  }

  // 先檢查檔案並明確排除 .env* 避免誤傳機密
  const addRes = await runCmd('git', ['add', '-A']);
  steps.push({ step: 'add', ...addRes });
  if (!addRes.ok) return { ok: false, stage: 'add', steps, error: addRes.stderr || 'git add 失敗' };

  // 安全網：強制把任何 .env* 或可攜檔從 staging 移除
  await runCmd('git', ['reset', 'HEAD', '--', '.env', '.env.local', 'blog-studio-portable.html']);

  const diffCheck = await runCmd('git', ['diff', '--cached', '--name-only']);
  const stagedFiles = diffCheck.stdout ? diffCheck.stdout.split('\n').filter(Boolean) : [];
  if (stagedFiles.length === 0) {
    return { ok: true, noop: true, message: '沒有任何需要提交的變更', steps };
  }

  const commitRes = await runCmd('git', ['commit', '-m', commitMsg]);
  steps.push({ step: 'commit', ...commitRes });
  if (!commitRes.ok) {
    return { ok: false, stage: 'commit', steps, error: commitRes.stderr || commitRes.stdout || 'git commit 失敗' };
  }

  if (push) {
    const pushRes = await runCmd('git', ['push']);
    steps.push({ step: 'push', ...pushRes });
    if (!pushRes.ok) {
      return {
        ok: false,
        stage: 'push',
        committed: true,
        stagedFiles,
        steps,
        error: pushRes.stderr || pushRes.stdout || 'git push 失敗（變更已 commit 在本機）',
      };
    }
  }

  return { ok: true, pushed: push, stagedFiles, steps };
}

/* ----------------------------------------------------- posts & images */

function listPosts() {
  if (!fs.existsSync(POSTS_DIR)) return [];
  const files = fs.readdirSync(POSTS_DIR).filter((f) => f.endsWith('.md') && !f.endsWith('.en.md')).sort();
  return files
    .map((f) => {
      const full = path.join(POSTS_DIR, f);
      const raw = fs.readFileSync(full, 'utf8');
      const { data, body } = parseFrontmatter(raw);
      const enFile = f.replace(/\.md$/, '.en.md');
      const hasEnFile = fs.existsSync(path.join(POSTS_DIR, enFile));
      const stat = fs.statSync(full);
      const tags = Array.isArray(data.tags)
        ? data.tags.map(String)
        : data.tags
          ? String(data.tags).split(',').map((s) => s.trim()).filter(Boolean)
          : [];
      const slug = String(data.slug || f.replace(/\.md$/, '')).trim();
      return {
        filename: f,
        enFilename: enFile,
        hasEnFile,
        slug,
        title: String(data.title || f.replace(/\.md$/, '')),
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
        mtime: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.filename.localeCompare(a.filename));
}

function getPost(filename) {
  const full = validatePostFilename(filename);
  if (!fs.existsSync(full)) throw new HttpError(404, `找不到文章 ${filename}`);
  const rawZh = fs.readFileSync(full, 'utf8');
  const { data, body: zhBody } = parseFrontmatter(rawZh);
  const enFilename = filename.replace(/\.md$/, '.en.md');
  const enFull = path.join(POSTS_DIR, enFilename);
  const hasEnFile = fs.existsSync(enFull);
  const rawEn = hasEnFile ? fs.readFileSync(enFull, 'utf8') : '';
  const enBody = hasEnFile ? parseFrontmatter(rawEn).body : '';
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

function savePost(payload) {
  const filename = String(payload.filename || '').trim();
  const full = validatePostFilename(filename);
  const meta = payload.meta || {};
  if (!String(meta.title || '').trim()) throw new HttpError(400, '請填寫文章標題 (title)');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(meta.date || ''))) {
    throw new HttpError(400, '日期格式必須為 YYYY-MM-DD');
  }

  fs.mkdirSync(POSTS_DIR, { recursive: true });
  const zhBody = String(payload.zhBody ?? '');
  const enBody = String(payload.enBody ?? '');
  const saveEn = Boolean(payload.saveEn);
  const enFilename = filename.replace(/\.md$/, '.en.md');
  const enFull = path.join(POSTS_DIR, enFilename);

  if (saveEn && enBody.trim() && /^:::\s*(zh|en)\s*$/m.test(zhBody)) {
    throw new HttpError(400, '中文檔已有 :::zh / :::en 區塊時，不可同時使用 .en.md（build.mjs 會視為衝突）');
  }

  // 若為改名，先確認目標不衝突，再刪除舊檔
  const oldFilename = payload.oldFilename ? String(payload.oldFilename).trim() : '';
  if (oldFilename && oldFilename !== filename) {
    if (fs.existsSync(full)) throw new HttpError(409, `目標檔名 ${filename} 已存在`);
    const oldFull = validatePostFilename(oldFilename);
    const oldEnFull = path.join(POSTS_DIR, oldFilename.replace(/\.md$/, '.en.md'));
    if (fs.existsSync(oldFull)) fs.unlinkSync(oldFull);
    if (fs.existsSync(oldEnFull)) fs.unlinkSync(oldEnFull);
  }

  fs.writeFileSync(full, serializePost(meta, zhBody), 'utf8');

  let hasEnFile = false;
  if (saveEn && enBody.trim()) {
    const cleanEn = enBody.replace(/\r\n?/g, '\n').replace(/^\n+/, '');
    fs.writeFileSync(enFull, cleanEn.endsWith('\n') ? cleanEn : `${cleanEn}\n`, 'utf8');
    hasEnFile = true;
  } else if (payload.deleteEnIfEmpty && fs.existsSync(enFull)) {
    fs.unlinkSync(enFull);
  } else {
    hasEnFile = fs.existsSync(enFull);
  }

  return { ok: true, filename, enFilename, hasEnFile };
}

function deletePost(filename) {
  const full = validatePostFilename(filename);
  if (!fs.existsSync(full)) throw new HttpError(404, `找不到文章 ${filename}`);
  fs.unlinkSync(full);
  const enFull = path.join(POSTS_DIR, filename.replace(/\.md$/, '.en.md'));
  let deletedEn = false;
  if (fs.existsSync(enFull)) {
    fs.unlinkSync(enFull);
    deletedEn = true;
  }
  return { ok: true, filename, deletedEn };
}

function listImages() {
  if (!fs.existsSync(IMG_DIR)) return [];
  const exts = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg']);
  return fs
    .readdirSync(IMG_DIR)
    .filter((f) => exts.has(path.extname(f).toLowerCase()) && !f.startsWith('.'))
    .map((f) => {
      const stat = fs.statSync(path.join(IMG_DIR, f));
      return {
        filename: f,
        path: `/assets/img/${f}`,
        previewUrl: `/preview/assets/img/${encodeURIComponent(f)}`,
        size: stat.size,
        mtime: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.mtime.localeCompare(a.mtime));
}

function uploadImage(payload) {
  const dataBase64 = String(payload.base64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!dataBase64) throw new HttpError(400, '缺少圖片內容');
  const buf = Buffer.from(dataBase64, 'base64');
  if (buf.length === 0) throw new HttpError(400, '圖片內容為空');
  if (buf.length > MAX_IMAGE_BYTES) throw new HttpError(413, '圖片檔案超過 15 MB 上限');

  const detected = detectImageType(buf);
  if (!detected) {
    throw new HttpError(400, '不支援的圖片格式（僅允許 PNG、JPEG、GIF、WebP、AVIF，為避免 XSS 不允許直接上傳 SVG）');
  }

  fs.mkdirSync(IMG_DIR, { recursive: true });
  const sanitized = sanitizeImageFilename(payload.filename, detected.ext);
  const finalName = uniqueImageFilename(sanitized);
  const target = safeResolve(IMG_DIR, finalName);
  fs.writeFileSync(target, buf);

  return {
    ok: true,
    filename: finalName,
    path: `/assets/img/${finalName}`,
    previewUrl: `/preview/assets/img/${encodeURIComponent(finalName)}`,
    size: buf.length,
    mime: detected.mime,
  };
}

function deleteImage(filename) {
  const full = safeResolve(IMG_DIR, filename);
  if (!fs.existsSync(full)) throw new HttpError(404, `找不到圖片 ${filename}`);
  fs.unlinkSync(full);
  return { ok: true, filename };
}

/* ----------------------------------------------------------- HTTP server */

function readBody(req, limit = MAX_JSON_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        reject(new HttpError(413, '請求內容過大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const text = await readBody(req);
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, '無效的 JSON 格式');
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

// 僅允許預覽網站公開靜態資源，絕不洩漏 .env / .git / studio.mjs
const PREVIEW_ALLOWED_ROOT_FILES = new Set([
  'index.html',
  'archive.html',
  '404.html',
  'feed.xml',
  'sitemap.xml',
  'robots.txt',
]);
const PREVIEW_ALLOWED_DIRS = ['blog', 'assets', 'experiments', 'zackzheng-site'];

function resolvePreviewFile(relPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(relPath.replace(/^\/+/, ''));
  } catch {
    return null;
  }
  if (!decoded || decoded.endsWith('/')) decoded += 'index.html';
  const normalized = path.posix.normalize(decoded).replace(/^\/+/, '');
  if (normalized.startsWith('..') || normalized.includes('\0')) return null;

  const firstSeg = normalized.split('/')[0];
  const allowed =
    PREVIEW_ALLOWED_ROOT_FILES.has(normalized) ||
    PREVIEW_ALLOWED_DIRS.includes(firstSeg);
  if (!allowed) return null;

  const full = path.resolve(ROOT, normalized);
  if (!full.startsWith(ROOT + path.sep)) return null;
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  return full;
}

function startServer(port) {
  const sessionToken = crypto.randomBytes(32).toString('hex');
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);

  const STUDIO_CSP = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' https: data: blob:",
    "frame-src 'self'",
    "connect-src 'self' https: http://127.0.0.1:* http://localhost:*",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');

  const server = http.createServer(async (req, res) => {
    try {
      // 防止 DNS Rebinding：強制檢查 Host 標頭
      const host = String(req.headers.host || '').toLowerCase();
      if (!allowedHosts.has(host)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden Host');
        return;
      }

      const url = new URL(req.url || '/', `http://${host}`);
      const pathname = url.pathname;
      const method = req.method || 'GET';

      // ---------- 實機預覽路由 (/preview/*) ----------
      if (pathname === '/preview' || pathname.startsWith('/preview/')) {
        if (method !== 'GET' && method !== 'HEAD') {
          res.writeHead(405);
          res.end();
          return;
        }
        const rel = pathname === '/preview' ? '/index.html' : pathname.slice('/preview'.length);
        const filePath = resolvePreviewFile(rel);
        if (!filePath) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Preview file not found. Try running build first.');
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        const mime = MIME_TYPES[ext] || 'application/octet-stream';
        res.writeHead(200, {
          'Content-Type': mime,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        if (method === 'HEAD') { res.end(); return; }
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      // 讓文章內寫的 /assets/img/... 在預覽 iframe 與即時預覽都能正常載入
      if (pathname.startsWith('/assets/')) {
        const filePath = resolvePreviewFile(pathname);
        if (!filePath) {
          res.writeHead(404);
          res.end();
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      // ---------- API 路由 (/api/*) ----------
      if (pathname.startsWith('/api/')) {
        const origin = req.headers.origin;
        if (origin && !allowedOrigins.has(origin)) {
          throw new HttpError(403, '跨來源請求已被拒絕');
        }
        const token = req.headers['x-studio-token'];
        if (typeof token !== 'string' || token.length !== sessionToken.length ||
            !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(sessionToken))) {
          throw new HttpError(403, '無效的 Studio Session Token');
        }

        if (pathname === '/api/info' && method === 'GET') {
          const aiProvider = getEnv('AI_PROVIDER', 'gemini').toLowerCase();
          const aiKeyPresent = Boolean(getEnv('AI_API_KEY', '').trim());
          const aiModel = getEnv('AI_MODEL', aiProvider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini');
          const aiBaseUrl = getEnv('AI_BASE_URL', aiProvider === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta' : 'https://api.openai.com/v1');
          const git = await getGitStatus();
          return sendJson(res, 200, {
            mode: 'local',
            site: getSiteMeta(),
            ai: {
              configured: aiKeyPresent,
              provider: aiProvider,
              model: aiModel,
              baseUrl: aiBaseUrl,
            },
            git,
          });
        }

        if (pathname === '/api/posts' && method === 'GET') {
          return sendJson(res, 200, { posts: listPosts() });
        }

        if (pathname === '/api/posts' && method === 'POST') {
          const body = await readJson(req);
          return sendJson(res, 200, savePost(body));
        }

        if (pathname.startsWith('/api/posts/')) {
          const filename = decodeURIComponent(pathname.slice('/api/posts/'.length));
          if (method === 'GET') return sendJson(res, 200, getPost(filename));
          if (method === 'DELETE') return sendJson(res, 200, deletePost(filename));
        }

        if (pathname === '/api/images' && method === 'GET') {
          return sendJson(res, 200, { images: listImages() });
        }

        if (pathname === '/api/images' && method === 'POST') {
          const body = await readJson(req);
          return sendJson(res, 200, uploadImage(body));
        }

        if (pathname.startsWith('/api/images/') && method === 'DELETE') {
          const filename = decodeURIComponent(pathname.slice('/api/images/'.length));
          return sendJson(res, 200, deleteImage(filename));
        }

        if (pathname === '/api/build' && method === 'POST') {
          const body = await readJson(req);
          const result = await runBuild(Boolean(body.drafts));
          return sendJson(res, result.ok ? 200 : 500, result);
        }

        if (pathname === '/api/git/status' && method === 'GET') {
          return sendJson(res, 200, await getGitStatus());
        }

        if (pathname === '/api/git/publish' && method === 'POST') {
          const body = await readJson(req);
          const result = await gitPublish(body);
          return sendJson(res, result.ok ? 200 : 500, result);
        }

        if (pathname === '/api/ai' && method === 'POST') {
          const body = await readJson(req);
          const result = await runAiRequest(body);
          return sendJson(res, 200, result);
        }

        if (pathname === '/api/export-portable' && method === 'POST') {
          const portableHtml = buildPortableHtml();
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Disposition': 'attachment; filename="blog-studio-portable.html"',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(portableHtml);
          return;
        }

        throw new HttpError(404, '找不到 API 端點');
      }

      // ---------- Studio 前端檔案 ----------
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405);
        res.end();
        return;
      }

      if (pathname === '/' || pathname === '/index.html') {
        let html = fs.readFileSync(path.join(STUDIO_DIR, 'index.html'), 'utf8');
        const metaInject = [
          `<meta name="studio-mode" content="local">`,
          `<meta name="studio-token" content="${sessionToken}">`,
        ].join('\n  ');
        html = html.replace('<!-- STUDIO_LOCAL_META -->', metaInject);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': STUDIO_CSP,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'SAMEORIGIN',
          'Referrer-Policy': 'no-referrer',
        });
        res.end(method === 'HEAD' ? undefined : html);
        return;
      }

      const staticName = pathname.replace(/^\/+/, '');
      if (/^[a-z0-9._-]+$/i.test(staticName)) {
        const filePath = safeResolve(STUDIO_DIR, staticName);
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Content-Security-Policy': STUDIO_CSP,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          if (method === 'HEAD') { res.end(); return; }
          fs.createReadStream(filePath).pipe(res);
          return;
        }
      }

      if (pathname === '/favicon.ico') {
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, status, { error: message });
    }
  });

  server.listen(port, '127.0.0.1', () => {
    const aiConfigured = Boolean(getEnv('AI_API_KEY', '').trim());
    console.log('');
    console.log(`  Zack's Blog Studio 已啟動（僅限本機 127.0.0.1）`);
    console.log(`  管理介面：http://127.0.0.1:${port}`);
    console.log(`  網站預覽：http://127.0.0.1:${port}/preview/`);
    console.log(`  本機 AI ：${aiConfigured ? `已從 .env 載入（${getEnv('AI_PROVIDER', 'gemini')} / ${getEnv('AI_MODEL', 'gemini-2.5-flash')}）` : '尚未在 .env 設定 AI_API_KEY（可於介面設定暫用，或複製 .env.example 為 .env）'}`);
    console.log('  按 Ctrl+C 關閉');
    console.log('');
  });
}

/* ------------------------------------------------------------------ CLI */

const args = process.argv.slice(2);
if (args.includes('--export')) {
  const idx = args.indexOf('--export');
  const outArg = args[idx + 1] && !args[idx + 1].startsWith('--') ? args[idx + 1] : 'blog-studio-portable.html';
  const outPath = path.resolve(ROOT, outArg);
  const html = buildPortableHtml();
  fs.writeFileSync(outPath, html, 'utf8');
  console.log(`已匯出獨立可攜版 Blog Studio：${outPath} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
  console.log('提醒：此檔案已加入 .gitignore，請存在你自己的裝置或私有空間，不要放在主站公開網域下。');
} else {
  const portArg = args.find((a) => a.startsWith('--port='));
  const port = Number(portArg ? portArg.split('=')[1] : getEnv('STUDIO_PORT', '4322')) || 4322;
  startServer(port);
}
