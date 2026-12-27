#!/usr/bin/env node
// 靜態產生器：content/posts/*.md → blog/*.html、index.html、archive.html、feed.xml
// 用法：node build.mjs            （略過 draft）
//       node build.mjs --drafts   （包含 draft，方便本機預覽）
// 沒有任何外部相依。

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from './site.config.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const POSTS_DIR = path.join(ROOT, 'content', 'posts');
const BLOG_DIR = path.join(ROOT, 'blog');
const SHOW_DRAFTS = process.argv.includes('--drafts');
const SITE_URL = String(config.url || '').replace(/\/+$/, '');
const SITE_ORIGIN = (() => { try { return SITE_URL ? new URL(SITE_URL).origin : ''; } catch { return ''; } })();
const sha256Csp = (s) => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const safeJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
const warnings = [];

class BuildError extends Error {}

/* ---------------------------------------------------------------- utils */

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const unesc = (s) =>
  String(s).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const stripTags = (s) => String(s).replace(/<[^>]+>/g, '');

// 雙語輸出：兩段 HTML（呼叫端負責跳脫）。相同或缺英文時只輸出一份。
function t(zh, en) {
  if (en == null || en === '' || en === zh) return zh;
  return `<span class="i18n-zh" lang="zh-Hant">${zh}</span><span class="i18n-en" lang="en">${en}</span>`;
}
// 從 {zh, en} 物件輸出（純文字，會跳脫）
const tt = (o) => (typeof o === 'string' ? esc(o) : t(esc(o.zh), esc(o.en)));

// 「lead + 淡色 rest」雙段標題。rest 用襯線體；中文字收集起來，只向 Google Fonts 要這些字。
const serifGlyphs = new Set();
function hl(zh, en) {
  for (const ch of [zh.rest, ...(zh.words || [])].join('')) serifGlyphs.add(ch);
  const one = (o, lang) =>
    `<span class="i18n-${lang}" lang="${lang === 'zh' ? 'zh-Hant' : 'en'}"><span class="hl-lead">${esc(o.lead)}</span>${lang === 'en' ? ' ' : ''}${restHtml(o)}</span>`;
  return one(zh, 'zh') + one(en, 'en');
}
// rest 有 words 時輸出打字效果的結構：
// sizer 放最長的詞（隱形）撐住寬度，打字時標題不會跳動；螢幕閱讀器只念固定的第一個詞。
function restHtml(o) {
  const words = Array.isArray(o.words) ? o.words.map(String).filter(Boolean) : [];
  if (words.length < 2) return `<span class="hl-rest">${esc(o.rest)}</span>`;
  const first = o.rest || words[0];
  const longest = words.reduce((a, b) => ([...b].length > [...a].length ? b : a), first);
  return `<span class="hl-rest tw" data-words="${esc(JSON.stringify(words))}">` +
    `<span class="tw-sizer" aria-hidden="true">${esc(longest)}</span>` +
    `<span class="tw-text" aria-hidden="true">${esc(first)}</span>` +
    `<span class="tw-sr">${esc(first)}</span></span>`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return t(`${y} 年 ${m} 月 ${d} 日`, `${MONTHS[m - 1]} ${d}, ${y}`);
}
const catLabel = (c) => t(esc(c), esc(config.categories?.[c] || c));
const tagLabel = (c) => t(esc(c), esc(config.tags?.[c] || c));
const postHref = (p, root) => `${root}blog/${encodeURIComponent(p.slug)}.html`;

function slugify(s) {
  return (
    stripTags(s)
      .toLowerCase()
      .replace(/&[a-z]+;|&#\d+;/g, '')
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s+/g, '-') || 'section'
  );
}

/* ---------------------------------------------------------- frontmatter */

const unquote = (s) => (/^(["']).*\1$/.test(s) ? s.slice(1, -1) : s);
function parseValue(v) {
  if (v.startsWith('[') && v.endsWith(']'))
    return v
      .slice(1, -1)
      .split(',')
      .map((s) => unquote(s.trim()))
      .filter(Boolean);
  if (v === 'true') return true;
  if (v === 'false') return false;
  return unquote(v);
}
function parseFrontmatter(src, file) {
  src = src.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const m = src.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!m) return { data: {}, body: src };
  const data = {};
  for (const raw of m[1].split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const mm = raw.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (!mm) {
      warnings.push(`${file}：無法解析 frontmatter 這一行「${raw}」`);
      continue;
    }
    data[mm[1]] = parseValue(mm[2].trim());
  }
  return { data, body: src.slice(m[0].length) };
}

/* ------------------------------------------------------------- markdown */

const RE = {
  fence: /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)\s*$/,
  heading: /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/,
  hr: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  quote: /^ {0,3}>/,
  list: /^( *)([-*+]|\d{1,9}[.)])(?:[ \t]+|$)/,
  container: /^:::\s*([A-Za-z]+)\s*(.*)$/,
  langEnd: /^:::\s*$/,
  tableSep: /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/,
};
const CJK = /[　-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/;
const indentOf = (l) => l.match(/^ */)[0].length;
const closesFence = (l, fence) => new RegExp(`^ {0,3}\\${fence[0]}{${fence.length},}\\s*$`).test(l);

function isTableStart(lines, i) {
  const a = lines[i], b = lines[i + 1];
  return a.includes('|') && b != null && RE.tableSep.test(b) && b.includes('-') && (b.includes('|') || splitRow(a).length > 1);
}
function isBlockStart(lines, i) {
  const l = lines[i];
  return RE.fence.test(l) || RE.heading.test(l) || RE.hr.test(l) || RE.quote.test(l) ||
    RE.list.test(l) || RE.container.test(l) || isTableStart(lines, i);
}

function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '', inCode = false;
  for (let k = 0; k < s.length; k++) {
    const c = s[k];
    if (c === '\\' && s[k + 1] === '|') { cur += '|'; k++; continue; }
    if (c === '`') inCode = !inCode;
    if (c === '|' && !inCode) { cells.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

// 段落換行：中文與中文之間不插空白；行尾兩個空白或反斜線 = 強制換行
function joinLines(lines, ctx = {}) {
  let out = '';
  lines.forEach((raw, k) => {
    const s = raw.trim();
    if (k === 0) { out = s; return; }
    const prev = lines[k - 1];
    if (ctx.breaks || / {2,}$/.test(prev) || /\\$/.test(prev.trimEnd())) {
      out = out.replace(/\\$/, '') + '\u0001' + s;
      return;
    }
    const a = out.slice(-1), b = s[0] || '';
    out += CJK.test(a) && CJK.test(b) ? s : '\n' + s;
  });
  return out;
}

const EMBED_HOSTS = new Set(['www.youtube.com', 'www.youtube-nocookie.com', 'player.vimeo.com']);
function resolveSrc(src, ctx) {
  if (/^https?:\/\//i.test(src) || /^data:image\/(?:png|jpe?g|gif|webp|avif);/i.test(src)) return { href: src, ok: true };
  let decoded;
  try { decoded = decodeURI(src.split(/[?#]/)[0]); } catch { return { href: src, ok: false }; }
  if (src.startsWith('/') && !src.startsWith('//')) {
    const resolved = path.resolve(ROOT, decoded.slice(1));
    const ok = (resolved === ROOT || resolved.startsWith(ROOT + path.sep)) && fs.existsSync(resolved);
    return { href: ctx.root + src.slice(1), ok };
  }
  const resolved = path.resolve(BLOG_DIR, decoded);
  const ok = (resolved === ROOT || resolved.startsWith(ROOT + path.sep)) && fs.existsSync(resolved);
  return { href: ctx.feed ? `${ctx.root}blog/${src}` : src, ok };
}
function imageHtml(alt, src, title, ctx) {
  const r = resolveSrc(unesc(src), ctx);
  if (!r.ok) {
    warnings.push(`${ctx.file}：找不到圖片 ${unesc(src)}，已用佔位取代`);
    return `<span class="img-missing" role="img" aria-label="${alt}"><span>${t('圖片暫缺', 'Image unavailable')}</span>${alt ? `<small>${alt}</small>` : ''}</span>`;
  }
  return `<img src="${esc(r.href)}" alt="${alt}"${title ? ` title="${title}"` : ''} loading="lazy" decoding="async">`;
}
function linkHref(href, ctx) {
  href = unesc(href).replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/^<|>$/g, '');
  if (!href || href.startsWith('//')) return { href: '#', ext: false };
  if (href.startsWith('/')) return { href: ctx.root + href.slice(1), ext: false };
  if (/^mailto:/i.test(href)) return { href, ext: false };
  if (/^https?:\/\//i.test(href)) {
    try {
      const u = new URL(href);
      return { href, ext: !SITE_ORIGIN || u.origin !== SITE_ORIGIN };
    } catch { return { href: '#', ext: false }; }
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) return { href: '#', ext: false };
  return { href, ext: false };
}

// 文章裡允許的少量原始 HTML：<img>、<iframe>（嵌入影片）與幾個行內標籤。其餘一律跳脫。
const RAW_HTML = /<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>|<\/?(?:img|br|kbd|sub|sup|mark|u)\b[^>]*>/gi;
function attrs(tag) {
  const o = {};
  for (const m of tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) o[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4];
  return o;
}
function rawHtml(h, ctx) {
  const name = h.match(/^<\/?([a-z]+)/i)[1].toLowerCase();
  if (name === 'img') {
    const a = attrs(h);
    if (!a.src) return '';
    const size = ['width', 'height'].filter((k) => /^\d+$/.test(a[k] || '')).map((k) => ` ${k}="${a[k]}"`).join('');
    return imageHtml(esc(a.alt || ''), esc(a.src), '', ctx).replace('<img ', `<img${size} `);
  }
  if (name === 'iframe') {
    const a = attrs(h);
    let u;
    try { u = new URL(a.src || ''); } catch { return ''; }
    if (u.protocol !== 'https:' || !EMBED_HOSTS.has(u.hostname)) return '';
    if (ctx.feed) return `<p><a href="${esc(a.src)}">${esc(a.title || a.src)}</a></p>`;
    return `<span class="embed"><iframe src="${esc(a.src)}" title="${esc(a.title || 'Embedded content')}" loading="lazy" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></span>`;
  }
  return h.startsWith('</') ? `</${name}>` : `<${name}>`;
}

function emph(s) {
  return s
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, '$1<strong>$2</strong>')
    .replace(/\*(?=[^\s*])([\s\S]*?[^\s*])\*/g, '<em>$1</em>')
    .replace(/(^|[^\w])_(?=[^\s_])([\s\S]*?[^\s_])_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
}

function inline(src, ctx) {
  const stash = [];
  const put = (h) => `\u0000${stash.push(h) - 1}\u0000`;
  let s = src;
  s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _t, c) =>
    put(`<code>${esc(/^ .* $/.test(c) ? c.slice(1, -1) : c)}</code>`));
  s = s.replace(RAW_HTML, (h) => put(rawHtml(h, ctx)));
  s = s.replace(/\\([\\`*_{}\[\]()#+\-.!~|>])/g, (_, c) => put(esc(c)));
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+&quot;(.*?)&quot;)?\s*\)/g, (_, alt, href, title) =>
    put(imageHtml(alt, href, title, ctx)));
  s = s.replace(/\[([^\]]+)\]\(\s*(&lt;.*?&gt;|[^\s)]+)(?:\s+&quot;(.*?)&quot;)?\s*\)/g, (_, text, href, title) => {
    const l = linkHref(href, ctx);
    return put(`<a href="${esc(l.href)}"${title ? ` title="${title}"` : ''}${l.ext ? ' rel="noopener"' : ''}>${emph(text)}</a>`);
  });
  s = s.replace(/&lt;(https?:\/\/[^\s&]+(?:&amp;[^\s&]+)*)&gt;/g, (_, u) => put(`<a href="${u}" rel="noopener">${u}</a>`));
  s = s.replace(/(^|[\s(（])(https?:\/\/[^\s<\u0000]*[^\s<\u0000.,;:!?)）」。，、])/g, (_, pre, u) =>
    pre + put(`<a href="${u}" rel="noopener">${u}</a>`));
  s = emph(s);
  for (let k = 0; k < 5 && s.includes('\u0000'); k++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => stash[n]);
  return s.replace(/\u0001/g, '<br>');
}

// 輕量建置期語法高亮（零外部相依，單次掃描避免重複取代）
const HL_LANGS = {
  py: {
    com: /#[^\n]*/,
    str: /(?:\b[rRbBfFuU]{0,2})(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/,
    kw: /\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield)\b/,
    type: /\b(?:int|str|bytes|bytearray|list|dict|set|tuple|bool|float|object|Exception|print|len|range|open|hex|chr|ord|bytes\.fromhex)\b/,
  },
  sh: {
    com: /#[^\n]*/,
    str: /"(?:\\.|[^"\\])*"|'[^']*'/,
    kw: /\b(?:if|then|else|elif|fi|for|in|do|done|while|case|esac|function|return|export|local|echo|sudo|cat|grep|awk|sed|curl|python3?|nc|ssh|chmod|cd|ls|find|strings|file|objdump|gdb|sha256sum|base64|xxd)\b/,
    type: /\$[A-Za-z_][A-Za-z0-9_]*|\$\{[^}]+\}/,
  },
  c: {
    com: /\/\/[^\n]*|\/\*[\s\S]*?\*\//,
    str: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/,
    kw: /\b(?:auto|async|await|break|case|catch|class|const|continue|default|delete|do|else|enum|export|extends|false|finally|for|from|function|goto|if|import|in|let|namespace|new|null|nullptr|of|private|protected|public|return|sizeof|static|struct|switch|this|throw|true|try|typedef|typeof|undefined|using|var|virtual|void|while|yield)\b/,
    type: /\b(?:bool|byte|char|double|float|int|int8_t|int16_t|int32_t|int64_t|long|short|size_t|string|uint8_t|uint16_t|uint32_t|uint64_t|unsigned|void|var|Promise|Array|Object|String|Number|Map|Set)\b/,
  },
  json: {
    str: /"(?:\\.|[^"\\\n])*"/,
    kw: /\b(?:true|false|null)\b/,
  },
  sql: {
    com: /--[^\n]*|\/\*[\s\S]*?\*\//,
    str: /'(?:''|[^'])*'|"(?:\\.|[^"\\])*"/,
    kw: /\b(?:SELECT|FROM|WHERE|AND|OR|NOT|UNION|ALL|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|DROP|JOIN|LEFT|RIGHT|INNER|ON|GROUP|BY|ORDER|LIMIT|OFFSET|AS|HAVING|DISTINCT|NULL|IS|LIKE|IN|EXISTS)\b/i,
  },
  html: {
    com: /<!--[\s\S]*?-->/,
    str: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/,
    kw: /<\/?[A-Za-z][A-Za-z0-9-]*|\/?>/,
    type: /\b[A-Za-z-]+(?==)/,
  },
};
const HL_ALIAS = {
  python: 'py', py: 'py', python3: 'py',
  bash: 'sh', sh: 'sh', shell: 'sh', zsh: 'sh', console: 'sh',
  c: 'c', cpp: 'c', 'c++': 'c', cc: 'c', h: 'c', cs: 'c', csharp: 'c', 'c#': 'c',
  js: 'c', javascript: 'c', ts: 'c', typescript: 'c', java: 'c', go: 'c', rust: 'c', php: 'c',
  json: 'json', sql: 'sql', html: 'html', xml: 'html', svg: 'html',
};

function highlightCode(code, lang) {
  const key = HL_ALIAS[String(lang || '').trim().toLowerCase()];
  if (!key) return esc(code);
  const spec = HL_LANGS[key];
  const parts = [];
  const names = [];
  if (spec.com) { parts.push(`(${spec.com.source})`); names.push('com'); }
  if (spec.str) { parts.push(`(${spec.str.source})`); names.push('str'); }
  if (spec.kw) { parts.push(`(${spec.kw.source})`); names.push('kw'); }
  if (spec.type) { parts.push(`(${spec.type.source})`); names.push('type'); }
  parts.push('(\\b0x[0-9a-fA-F]+\\b|\\b\\d+(?:\\.\\d+)?\\b)'); names.push('num');
  if (key === 'py' || key === 'c') { parts.push('(\\b[A-Za-z_][A-Za-z0-9_]*(?=\\s*\\())'); names.push('fn'); }
  const re = new RegExp(parts.join('|'), key === 'sql' ? 'gi' : 'g');
  let out = '', last = 0, m;
  while ((m = re.exec(code))) {
    if (m.index > last) out += esc(code.slice(last, m.index));
    let cls = '';
    for (let k = 0; k < names.length; k++) {
      if (m[k + 1] !== undefined) { cls = names[k]; break; }
    }
    out += cls ? `<span class="tok-${cls}">${esc(m[0])}</span>` : esc(m[0]);
    last = re.lastIndex;
  }
  if (last < code.length) out += esc(code.slice(last));
  return out;
}

function codeBlock(code, lang, ctx) {
  const cls = lang ? ` class="language-${esc(lang)}"` : '';
  if (ctx.feed) return `<pre><code${cls}>${esc(code)}</code></pre>`;
  return `<figure class="code-block"><figcaption class="code-head"><span class="code-lang">${esc(lang || 'text')}</span><button class="code-copy" type="button" data-copy>${t('複製', 'Copy')}</button></figcaption><pre><code${cls}>${highlightCode(code, lang)}</code></pre></figure>`;
}

const CALLOUTS = {
  note: ['註記', 'Note'], tip: ['提示', 'Tip'], important: ['重要', 'Important'],
  warning: ['注意', 'Warning'], caution: ['小心', 'Caution'],
};

function parseList(lines, i, ctx) {
  const first = lines[i].match(RE.list);
  const base = first[1].length;
  const ordered = /\d/.test(first[2]);
  const start = ordered ? parseInt(first[2], 10) : 1;
  const items = [];
  let cur = null, loose = false;
  while (i < lines.length) {
    const l = lines[i];
    const m = l.match(RE.list);
    if (m && m[1].length < base + 2 && !RE.hr.test(l)) {
      if (/\d/.test(m[2]) !== ordered) break;
      cur = { lines: [l.slice(m[0].length)], pad: m[0].length };
      items.push(cur);
      i++;
      continue;
    }
    if (!l.trim()) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const nm = j < lines.length && lines[j].match(RE.list);
      const cont = j < lines.length && (indentOf(lines[j]) >= Math.min(cur.pad, base + 2) ||
        (nm && nm[1].length < base + 2 && /\d/.test(nm[2]) === ordered));
      if (!cont) break;
      cur.lines.push('');
      loose = true;
      i++;
      continue;
    }
    if (indentOf(l) >= Math.min(cur.pad, base + 2)) {
      cur.lines.push(l.slice(Math.min(cur.pad, indentOf(l))));
      i++;
      continue;
    }
    if (!isBlockStart(lines, i)) { cur.lines.push(l.trim()); i++; continue; }
    break;
  }
  const lis = items.map((it) => {
    let task = null;
    it.lines[0] = it.lines[0].replace(/^\[([ xX])\]\s+/, (_, c) => { task = c !== ' '; return ''; });
    while (it.lines.length && !it.lines[it.lines.length - 1].trim()) it.lines.pop();
    let html = renderBlocks(it.lines, ctx);
    if (!loose) html = html.replace(/^<p>([\s\S]*?)<\/p>/, '$1');
    return task === null
      ? `<li>${html}</li>`
      : `<li class="task"><input type="checkbox" disabled${task ? ' checked' : ''}> ${html}</li>`;
  });
  const tag = ordered ? 'ol' : 'ul';
  const attr = ordered && start !== 1 ? ` start="${start}"` : '';
  return { html: `<${tag}${attr}${lis.some((x) => x.startsWith('<li class="task"')) ? ' class="tasks"' : ''}>\n${lis.join('\n')}\n</${tag}>`, i };
}

function renderBlocks(lines, ctx) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;

    if ((m = line.match(RE.fence))) {
      const fence = m[1], lang = m[2] || '', ind = indentOf(line), buf = [];
      i++;
      while (i < lines.length && !closesFence(lines[i], fence)) {
        buf.push(lines[i].slice(Math.min(ind, indentOf(lines[i]))));
        i++;
      }
      i++;
      out.push(codeBlock(buf.join('\n'), lang, ctx));
      continue;
    }

    // ::: 容器：zh / en（雙語）、spoiler（摺疊）、success / info / warning / danger（HackMD 提示框）
    if ((m = line.match(RE.container))) {
      const kind = m[1].toLowerCase(), arg = m[2].trim();
      const buf = [];
      let inF = null, depth = 0;
      i++;
      while (i < lines.length) {
        const l = lines[i], f = l.match(RE.fence);
        if (inF) { if (closesFence(l, inF)) inF = null; }
        else if (f) inF = f[1];
        else if (RE.container.test(l)) depth++;
        else if (RE.langEnd.test(l)) { if (depth === 0) break; depth--; }
        buf.push(l);
        i++;
      }
      i++;
      if (kind === 'zh' || kind === 'en') {
        const prev = ctx.lang;
        ctx.lang = kind;
        out.push(`<div class="i18n-${kind} lang-block" lang="${kind === 'zh' ? 'zh-Hant' : 'en'}">\n${renderBlocks(buf, ctx)}\n</div>`);
        ctx.lang = prev;
      } else if (kind === 'spoiler') {
        out.push(`<details class="spoiler"><summary>${arg ? inline(arg, ctx) : t('展開', 'Show')}</summary>\n${renderBlocks(buf, ctx)}\n</details>`);
      } else {
        const k = { success: 'success', info: 'note', note: 'note', tip: 'tip', warning: 'warning', danger: 'caution' }[kind] || 'note';
        out.push(`<div class="callout callout-${k}">\n${renderBlocks(buf, ctx)}\n</div>`);
      }
      continue;
    }

    if ((m = line.match(RE.heading))) {
      const level = m[1].length;
      const html = inline(m[2], ctx);
      let id = slugify(html), n = 2;
      const baseId = id;
      while (ctx.ids.has(id)) id = `${baseId}-${n++}`;
      ctx.ids.add(id);
      if (level === 2 || level === 3) ctx.toc.push({ level, id, html: html.replace(/<\/?a\b[^>]*>/g, ''), lang: ctx.lang });
      const anchor = ctx.feed ? '' : `<a class="anchor" href="#${id}" aria-label="${t('連結到此段', 'Link to this section').replace(/<[^>]+>/g, ' ').trim()}">#</a>`;
      out.push(`<h${level} id="${id}">${html}${anchor}</h${level}>`);
      i++;
      continue;
    }

    if (RE.hr.test(line)) { out.push('<hr>'); i++; continue; }

    if (RE.quote.test(line)) {
      const buf = [];
      while (i < lines.length && lines[i].trim() && (RE.quote.test(lines[i]) || !isBlockStart(lines, i))) {
        buf.push(lines[i].replace(/^ {0,3}> ?/, ''));
        i++;
      }
      const cm = buf[0].match(/^\[!(note|tip|important|warning|caution)\]\s*$/i);
      if (cm) {
        const k = cm[1].toLowerCase();
        out.push(`<blockquote class="callout callout-${k}"><p class="callout-title">${t(...CALLOUTS[k])}</p>\n${renderBlocks(buf.slice(1), ctx)}\n</blockquote>`);
      } else out.push(`<blockquote>\n${renderBlocks(buf, ctx)}\n</blockquote>`);
      continue;
    }

    if (isTableStart(lines, i)) {
      const head = splitRow(line);
      const aligns = splitRow(lines[i + 1]).map((c) =>
        /^:-+:$/.test(c) ? 'center' : /-+:$/.test(c) ? 'right' : /^:-+/.test(c) ? 'left' : '');
      const al = (k) => (aligns[k] ? ` style="text-align:${aligns[k]}"` : '');
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { rows.push(splitRow(lines[i])); i++; }
      const th = head.map((c, k) => `<th${al(k)}>${inline(c, ctx)}</th>`).join('');
      const trs = rows
        .map((r) => `<tr>${head.map((_, k) => `<td${al(k)}>${inline(r[k] ?? '', ctx)}</td>`).join('')}</tr>`)
        .join('\n');
      out.push(`<div class="table-wrap"><table>\n<thead><tr>${th}</tr></thead>\n<tbody>\n${trs}\n</tbody>\n</table></div>`);
      continue;
    }

    if (RE.list.test(line)) {
      const r = parseList(lines, i, ctx);
      out.push(r.html);
      i = r.i;
      continue;
    }

    const buf = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) { buf.push(lines[i]); i++; }
    const text = joinLines(buf, ctx);
    const im = text.match(/^!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"(.*?)")?\s*\)$/);
    if (im) {
      const cap = im[3] || (/^(image|img|圖片)?\s*(\(\d+\))?$/i.test(im[1].trim()) ? '' : im[1]);
      const img = inline(text, ctx);
      out.push(`<figure class="figure">${img}${cap && !img.includes('img-missing') ? `<figcaption>${inline(cap, ctx)}</figcaption>` : ''}</figure>`);
    } else out.push(`<p>${inline(text, ctx)}</p>`);
  }
  return out.join('\n');
}

function markdown(src, ctx) {
  const lines = src.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  return renderBlocks(lines, ctx);
}

/* ---------------------------------------------------------------- posts */

function countText(md) {
  const plain = md.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`~\[\]()!|-]/g, ' ');
  const cjk = (plain.match(new RegExp(CJK.source, 'g')) || []).length;
  const words = (plain.replace(new RegExp(CJK.source, 'g'), ' ').match(/[A-Za-z0-9][\w'.-]*/g) || []).length;
  return { chars: cjk + words, minutes: Math.max(1, Math.round(cjk / 300 + words / 220)) };
}

function loadPosts() {
  if (!fs.existsSync(POSTS_DIR)) return { posts: [], drafts: 0 };
  // xxx.en.md 是 xxx.md 的英文版內文，不是獨立文章
  const files = fs.readdirSync(POSTS_DIR).filter((f) => f.endsWith('.md') && !f.endsWith('.en.md')).sort();
  const posts = [], seen = new Map();
  let drafts = 0;
  for (const f of files) {
    const { data, body: zhBody } = parseFrontmatter(fs.readFileSync(path.join(POSTS_DIR, f), 'utf8'), f);
    // 有同名的 .en.md 時，原文包進 :::zh、譯文包進 :::en，原檔不用動
    const enFile = f.replace(/\.md$/, '.en.md');
    const enPath = path.join(POSTS_DIR, enFile);
    let body = zhBody, zhSrc, enSrc;
    if (fs.existsSync(enPath)) {
      if (/^:::\s*(zh|en)\s*$/m.test(zhBody)) throw new BuildError(`${f}：已經有 :::zh / :::en 區塊，不能再搭配 ${enFile}`);
      const enBody = parseFrontmatter(fs.readFileSync(enPath, 'utf8'), enFile).body;
      body = `:::zh\n${zhBody.trimEnd()}\n:::\n\n:::en\n${enBody.trimEnd()}\n:::\n`;
      zhSrc = zhBody;
      enSrc = enBody;
    }
    if (!data.title) throw new BuildError(`${f}：缺少必填欄位 title`);
    const date = String(data.date || data.published || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date)))
      throw new BuildError(`${f}：date 必填，格式為 YYYY-MM-DD（目前是「${date}」）`);
    if (data.draft === true && !SHOW_DRAFTS) { drafts++; continue; }
    const slug = String(data.slug || f.replace(/\.md$/, ''))
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[^\p{L}\p{N}._-]/gu, '');
    if (!slug) throw new BuildError(`${f}：slug 無效`);
    if (seen.has(slug)) throw new BuildError(`${f}：網址 ${slug} 與 ${seen.get(slug)} 重複`);
    seen.set(slug, f);
    const tags = Array.isArray(data.tags)
      ? data.tags.map(String)
      : data.tags ? String(data.tags).split(',').map((s) => s.trim()).filter(Boolean) : [];
    zhSrc ??= body.replace(/^:::\s*en\s*$[\s\S]*?^:::\s*$/gm, '');
    enSrc ??= body.replace(/^:::\s*zh\s*$[\s\S]*?^:::\s*$/gm, '');
    posts.push({
      file: f,
      slug,
      title: String(data.title),
      titleEn: data.titleEn ? String(data.titleEn) : '',
      date,
      category: data.category ? String(data.category) : '',
      tags,
      summary: String(data.summary || data.description || ''),
      cover: data.cover || data.image ? String(data.cover || data.image) : '',
      summaryEn: data.summaryEn ? String(data.summaryEn) : '',
      lang: data.lang === 'en' ? 'en' : 'zh',
      draft: data.draft === true,
      breaks: data.breaks === true,
      bilingual: /^:::\s*(zh|en)\s*$/m.test(body),
      body,
      statsZh: countText(zhSrc),
      statsEn: countText(enSrc),
    });
  }
  posts.sort((a, b) => b.date.localeCompare(a.date) || b.file.localeCompare(a.file));
  return { posts, drafts };
}

/* ------------------------------------------------------------ templates */

const HEAD_SCRIPT = `(function(){var d=document.documentElement,l,t;try{l=localStorage.getItem('lang');t=localStorage.getItem('theme')}catch(e){}if(l!=='zh'&&l!=='en'){var n=((navigator.languages&&navigator.languages[0])||navigator.language||'').toLowerCase();l=n.indexOf('zh')===0?'zh':'en'}d.setAttribute('data-lang',l);d.lang=l==='zh'?'zh-Hant-TW':'en';if(t==='light'||t==='dark')d.setAttribute('data-theme',t);d.setAttribute('data-theme-pref',t==='light'||t==='dark'?t:'system')})();`;

const ICONS = {
  system: '<svg class="i-system" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
  light: '<svg class="i-light" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  dark: '<svg class="i-dark" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
  arrow: '<svg class="i-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  copy: '<svg class="i-copy" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
  check: '<svg class="i-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
};

function page({ root, active, title, titleEn, description, canonical, ogType = 'website', ogImage = '', body, extraScriptHashes = [] }) {
  const zhTitle = title ? `${title} · ${config.name}` : config.name;
  const enTitle = titleEn || title ? `${titleEn || title} · ${config.name}` : config.name;
  const desc = description || config.description.zh;
  const nav = [
    ['home', 'index.html', '首頁', 'Home'],
    ['blog', 'blog/index.html', '文章', 'Blog'],
    ['archive', 'archive.html', '彙整', 'Archive'],
    ['about', 'index.html#about', '關於', 'About'],
    ['achievements', 'index.html#achievements', '成就', 'Record'],
  ]
    .map(([k, href, zh, en]) =>
      `<a href="${root}${href}"${k === active ? ' aria-current="page"' : ''}>${t(zh, en)}</a>`)
    .join('');
  const extra = config.links
    .map((l) => `<li><a href="${esc(l.href)}" rel="noopener">${tt(l.label)}</a></li>`)
    .join('');
  const ogImg = ogImage
    ? (/^https?:\/\//i.test(ogImage) ? ogImage : (SITE_URL ? `${SITE_URL}/${ogImage.replace(/^\/+/, '')}` : ''))
    : '';
  const scriptSrc = [`'self'`, 'https://giscus.app', sha256Csp(HEAD_SCRIPT), ...extraScriptHashes].join(' ');
  const csp = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' https: data:",
    "frame-src https://giscus.app https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com",
    "connect-src 'self' https://giscus.app",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
  return `<!doctype html>
<html lang="zh-Hant-TW" data-lang="zh" data-title-zh="${esc(zhTitle)}" data-title-en="${esc(enTitle)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${esc(csp)}">
<meta name="referrer" content="strict-origin-when-cross-origin">
<title>${esc(zhTitle)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="author" content="${esc(config.author)}">
<meta name="color-scheme" content="light dark">
<meta property="og:site_name" content="${esc(config.name)}">
<meta property="og:type" content="${esc(ogType)}">
<meta property="og:title" content="${esc(zhTitle)}">
<meta property="og:description" content="${esc(desc)}">
${canonical ? `<meta property="og:url" content="${esc(canonical)}">\n` : ''}${ogImg ? `<meta property="og:image" content="${esc(ogImg)}">\n` : ''}<meta name="twitter:card" content="${ogImg ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${esc(zhTitle)}">
<meta name="twitter:description" content="${esc(desc)}">
${ogImg ? `<meta name="twitter:image" content="${esc(ogImg)}">\n` : ''}${canonical ? `<link rel="canonical" href="${esc(canonical)}">\n` : ''}<link rel="alternate" type="application/rss+xml" title="${esc(config.name)}" href="${root}feed.xml">
<link rel="icon" href="${root}assets/favicon.svg" type="image/svg+xml">
<script>${HEAD_SCRIPT}</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Lora:ital,wght@0,400;0,500;1,400&display=swap">
<link rel="stylesheet" href="@@SERIF_TC@@">
<link rel="stylesheet" href="${root}assets/css/site.css">
</head>
<body>
<a class="skip" href="#main">${t('跳到內容', 'Skip to content')}</a>
<header class="site-header">
  <div class="wrap nav">
    <a class="wordmark" href="${root}index.html" aria-label="${esc(config.name)}">Zack<span>Zheng</span></a>
    <nav class="nav-links" aria-label="Main">${nav}</nav>
    <div class="nav-tools">
      <button class="lang-toggle" type="button" data-lang-toggle aria-label="切換語言 / Switch language"><span data-v="zh">中</span><span data-v="en">EN</span></button>
      <button class="icon-btn" type="button" data-theme-cycle aria-label="切換主題 / Switch theme">${ICONS.system}${ICONS.light}${ICONS.dark}</button>
    </div>
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="site-footer">
  <div class="wrap footer-grid">
    <div class="footer-brand">
      <a class="wordmark" href="${root}index.html">Zack<span>Zheng</span></a>
      <p>${t('寫下來。才算真的懂了。', 'Written down. Then understood.')}</p>
    </div>
    <div>
      <p class="footer-h">${t('網站', 'Site')}</p>
      <ul>
        <li><a href="${root}index.html">${t('首頁', 'Home')}</a></li>
        <li><a href="${root}blog/index.html">${t('文章', 'Blog')}</a></li>
        <li><a href="${root}archive.html">${t('彙整', 'Archive')}</a></li>
        <li><a href="${root}feed.xml">RSS</a></li>
      </ul>
    </div>
    <div>
      <p class="footer-h">${t('其他地方', 'Elsewhere')}</p>
      <ul>
        <li><a href="${esc(config.github)}" rel="noopener">GitHub</a></li>
        ${config.discord ? `<li><button class="foot-copy" type="button" data-copy-text="${esc(config.discord)}" title="${esc(config.discord)}" aria-label="${esc(`Discord: ${config.discord}`)}"><span class="fc-idle">Discord</span><span class="fc-done">${t('已複製帳號', 'Username copied')}</span><span class="ll-status" aria-live="polite"></span></button></li>` : ''}
        ${config.email ? `<li><a href="mailto:${esc(config.email)}">Email</a></li>` : ''}
        ${extra}
      </ul>
    </div>
    <div>
      <p class="footer-h">${t('主題', 'Theme')}</p>
      <div class="theme-switch" role="radiogroup" aria-label="Theme">
        <button type="button" role="radio" data-theme-set="system" aria-checked="true" aria-label="系統 / System">${ICONS.system}<span>${t('系統', 'System')}</span></button>
        <button type="button" role="radio" data-theme-set="light" aria-checked="false" aria-label="淺色 / Light">${ICONS.light}<span>${t('淺色', 'Light')}</span></button>
        <button type="button" role="radio" data-theme-set="dark" aria-checked="false" aria-label="深色 / Dark">${ICONS.dark}<span>${t('深色', 'Dark')}</span></button>
      </div>
    </div>
  </div>
  <div class="wrap footer-base">
    <span>© ${new Date().getFullYear()} ${esc(config.name)}</span>
    <span>${t('以純 HTML、CSS 與一點 JavaScript 建成。', 'Built with plain HTML, CSS, and a little JavaScript.')}</span>
  </div>
</footer>
<script src="${root}assets/js/site.js" defer></script>
</body>
</html>
`;
}

function section({ id, num, en, zh, heading, body }) {
  return `<section class="section" id="${id}" aria-labelledby="${id}-title">
  <div class="wrap section-grid">
    <div class="section-label">
      <p class="annot"><span class="annot-num">${num}</span> / ${esc(en)}</p>
      <p class="annot-sub">${esc(zh)}</p>
    </div>
    <div class="section-body">
      <h2 class="h2" id="${id}-title">${heading}</h2>
      ${body}
    </div>
  </div>
</section>`;
}

function postMeta(p, root, { readTime = true } = {}) {
  const parts = [];
  if (p.category) parts.push(`<a class="meta-cat" href="${root}blog/index.html?category=${encodeURIComponent(p.category)}">${catLabel(p.category)}</a>`);
  parts.push(`<time datetime="${p.date}">${fmtDate(p.date)}</time>`);
  if (readTime) parts.push(`<span>${t(`${p.statsZh.chars.toLocaleString('en-US')} 字 · ${p.statsZh.minutes} 分鐘`, `${p.statsEn.minutes} min read`)}</span>`);
  return parts.join('<span class="dot" aria-hidden="true">·</span>');
}

function tagList(p, root) {
  if (!p.tags.length) return '';
  return `<ul class="tags" aria-label="Tags">${p.tags
    .map((tg) => `<li><a href="${root}archive.html?tag=${encodeURIComponent(tg)}">#${tagLabel(tg)}</a></li>`)
    .join('')}</ul>`;
}

// Anthropic 新聞列表式的文章列
function postRow(p, root, { showSummary = true } = {}) {
  return `<li class="post-row" data-item data-category="${esc(p.category)}" data-tags="${esc(p.tags.join('|'))}">
  <div class="row-date"><time datetime="${p.date}">${fmtDate(p.date)}</time></div>
  <div class="row-main">
    <h3 class="row-title"><a class="row-link" href="${postHref(p, root)}">${t(esc(p.title), esc(p.titleEn))}</a>${p.draft ? ` <span class="pill-draft">${t('草稿', 'Draft')}</span>` : ''}</h3>
    ${showSummary && (p.summary || p.summaryEn) ? `<p class="row-summary">${t(esc(p.summary || p.summaryEn), esc(p.summaryEn || p.summary))}</p>` : ''}
    ${tagList(p, root)}
  </div>
  <div class="row-cat">${p.category ? catLabel(p.category) : ''}</div>
</li>`;
}

function filterBar(items, key, labelFn, counts) {
  const all = `<button type="button" class="chip" data-filter-key="all" aria-pressed="true">${t('全部', 'All')}<span class="chip-n">${counts.__all}</span></button>`;
  return all + items
    .map((c) => `<button type="button" class="chip" data-filter-key="${key}" data-filter-value="${esc(c)}" aria-pressed="false"><span>${key === 'tag' ? '#' : ''}${labelFn(c)}</span><span class="chip-n">${counts[c]}</span></button>`)
    .join('');
}

const countBy = (posts, fn) => {
  const m = { __all: posts.length };
  for (const p of posts) for (const v of [].concat(fn(p)).filter(Boolean)) m[v] = (m[v] || 0) + 1;
  return m;
};
const sortedKeys = (m) => Object.keys(m).filter((k) => k !== '__all').sort((a, b) => m[b] - m[a] || a.localeCompare(b));

const emptyState = `<p class="empty" data-empty hidden>${t('這裡還沒有文章。', 'Nothing here yet.')}</p>`;

/* ---------------------------------------------------------------- pages */

function buildHome(posts) {
  const root = '';
  const h = config.home;
  const cats = new Set(posts.map((p) => p.category).filter(Boolean));
  const latest = posts.slice(0, config.homePostCount);

  const hero = `<section class="hero">
  <div class="wrap">
    <p class="eyebrow">${tt(h.eyebrow)}</p>
    <h1 class="display">${hl(h.title.zh, h.title.en)}</h1>
    <p class="lede">${tt(h.lede)}</p>
    <div class="actions">
      <a class="pill pill-dark" href="blog/index.html">${t('閱讀文章', 'Read the blog')}${ICONS.arrow}</a>
      <a class="pill pill-light" href="#about">${t('關於我', 'About me')}</a>
    </div>
    <dl class="hero-meta">
      <div><dt>${t('文章', 'Posts')}</dt><dd>${posts.length}</dd></div>
      <div><dt>${t('分類', 'Categories')}</dt><dd>${cats.size}</dd></div>
      <div><dt>${t('起始', 'Since')}</dt><dd>${config.since}</dd></div>
      ${latest[0] ? `<div class="hero-latest"><dt>${t('最新', 'Latest')}</dt><dd><a href="${postHref(latest[0], root)}">${t(esc(latest[0].title), esc(latest[0].titleEn))}</a></dd></div>` : ''}
    </dl>
  </div>
</section>`;

  const about = section({
    id: 'about', num: '01', en: 'About', zh: '關於我',
    heading: hl({ lead: '關於我。', rest: '簡短就好。' }, { lead: 'About me.', rest: 'Briefly.' }),
    body: `<div class="about">
      <div class="about-text">${h.about.map((p) => `<p>${tt(p)}</p>`).join('')}</div>
      <dl class="facts">
        ${h.facts.map((f) => `<div><dt>${tt(f.k)}</dt><dd>${tt(f.v)}</dd></div>`).join('\n        ')}
        <div><dt>GitHub</dt><dd><a href="${esc(config.github)}" rel="noopener">${esc(config.githubHandle)}</a></dd></div>
      </dl>
    </div>`,
  });

  const work = section({
    id: 'work', num: '02', en: 'Interests', zh: '我在做的事',
    heading: hl({ lead: '我在做的事。', rest: '多半是拆東西。' }, { lead: 'What I do.', rest: 'Mostly taking things apart.' }),
    body: `<ul class="cards">${h.interests
      .map((it, k) => `<li class="card"><span class="card-num">${String(k + 1).padStart(2, '0')}</span><h3>${tt(it.title)}</h3><p>${tt(it.body)}</p></li>`)
      .join('')}</ul>`,
  });

  const A = h.achievements;
  const has = (o) => o && (typeof o === 'string' ? o : o.zh || o.en);
  const row = ({ href, main, sub, side }) => {
    const inner = `<span class="rl-main">${main}</span>${sub ? `<span class="rl-sub">${sub}</span>` : ''}<span class="rl-side">${side || ''}</span>${href ? ICONS.arrow : '<span></span>'}`;
    return `<li>${href ? `<a href="${esc(href)}" rel="noopener">${inner}</a>` : `<div>${inner}</div>`}</li>`;
  };
  const group = (zh, en, n, note, rows, foot = '') => rows.length
    ? `<div class="ach-group">
        <h3 class="ach-h">${t(zh, en)}<span class="ach-n">${n}</span></h3>
        ${has(note) ? `<p class="ach-note">${tt(note)}</p>` : ''}
        <ul class="record-list">${rows.join('')}</ul>${foot}
      </div>`
    : '';
  const gh = (repo) => `https://github.com/${repo}/pulls?q=is%3Apr+author%3A${encodeURIComponent(config.githubHandle)}`;
  const prTotal = (A?.opensource?.projects || []).reduce((n, p) => n + (p.merged || 0), 0);
  const achievements = A ? section({
    id: 'achievements', num: '03', en: 'Track record', zh: '成就',
    heading: hl({ lead: '做過的事。', rest: '不多，但都是真的。' }, { lead: 'Track record.', rest: 'Not much. All real.' }),
    body: `<div class="ach">
      ${group('比賽', 'Competitions', A.competitions.length, null, A.competitions.map((c) => row({
        main: tt(c.title), sub: has(c.detail) ? tt(c.detail) : '',
        side: `<strong>${tt(c.result)}</strong>${c.year ? `<span class="rl-year">${esc(c.year)}</span>` : ''}`,
      })))}
      ${group('營隊與活動', 'Camps & events', (A.camps || []).length, null, (A.camps || []).map((c) => row({
        href: c.url ? (/^https?:/.test(c.url) ? c.url : `${root}${c.url}`) : '',
        main: tt(c.title), sub: has(c.detail) ? tt(c.detail) : '',
        side: `<strong>${tt(c.result)}</strong>${c.year ? `<span class="rl-year">${esc(c.year)}</span>` : ''}`,
      })))}
      ${group('證照', 'Certifications', A.certifications.length, null, A.certifications.map((c) => row({
        main: tt(c.title), side: tt(c.issuer),
      })))}
      ${group('CTF', 'CTF', A.ctf.events.length, A.ctf.note, [
        ...A.ctf.events.map((e) => row({
          href: e.url, main: esc(e.title),
          sub: `${esc(e.team)}${has(e.teamNote) ? `<em>${tt(e.teamNote)}</em>` : ''}`,
          side: `<strong>${tt(e.result)}</strong>`,
        })),
        ...A.ctf.teams.map((tm) => row({ href: tm.url, main: esc(tm.name), sub: tt(tm.note), side: t('隊伍', 'Team') })),
      ], `<p class="more"><a class="text-link" href="${esc(A.ctf.profile)}" rel="noopener">${t('CTFtime 個人頁', 'CTFtime profile')}${ICONS.arrow}</a></p>`)}
      ${group('開源貢獻', 'Open source', prTotal, A.opensource.note, A.opensource.projects.map((p) => row({
        href: gh(p.repo), main: `<span class="mono">${esc(p.repo)}</span>`, sub: tt(p.what),
        side: t(`${p.merged} 個 PR 已合併`, `${p.merged} merged PR${p.merged > 1 ? 's' : ''}`),
      })), `<p class="more"><a class="text-link" href="https://github.com/pulls?q=is%3Apr+author%3A${encodeURIComponent(config.githubHandle)}+is%3Amerged" rel="noopener">${t('在 GitHub 上看全部', 'See all on GitHub')}${ICONS.arrow}</a></p>`)}
    </div>`,
  }) : '';

  const writing = section({
    id: 'writing', num: '04', en: 'Writing', zh: '最新文章',
    heading: hl({ lead: '最新文章。', rest: '失敗的也算。' }, { lead: 'Latest writing.', rest: 'Failures included.' }),
    body: latest.length
      ? `<ol class="post-list">${latest.map((p) => postRow(p, root)).join('\n')}</ol>
      <p class="more"><a class="text-link" href="blog/index.html">${t('所有文章', 'All posts')}${ICONS.arrow}</a></p>`
      : `<p class="empty">${t('第一篇文章還在寫。', 'The first post is still being written.')}</p>`,
  });

  const contactRows = [
    ['GitHub', config.github, config.githubHandle],
    config.discord ? ['Discord', null, config.discord] : null,
    config.email ? ['Email', `mailto:${config.email}`, config.email] : null,
    ['RSS', 'feed.xml', 'feed.xml'],
    ...config.links.map((l) => [l.label, l.href, l.href.replace(/^https?:\/\//, '')]),
  ].filter(Boolean);
  const contact = section({
    id: 'contact', num: '05', en: 'Contact', zh: '聯絡',
    heading: hl({ lead: '聯絡。', rest: '慢慢回，但會回。' }, { lead: 'Contact.', rest: 'Slow to reply. But I do.' }),
    body: `<p class="section-lede">${tt(h.contact)}</p>
      <ul class="link-list">${contactRows
        .map(([label, href, shown]) => href
          ? `<li><a href="${esc(href)}"${/^https?:/.test(href) ? ' rel="noopener"' : ''}><span class="ll-label">${tt(label)}</span><span class="ll-value">${esc(shown)}</span>${ICONS.arrow}</a></li>`
          // 沒有網址的（例如 Discord）：點一下複製
          : `<li><button class="ll-copy" type="button" data-copy-text="${esc(shown)}" aria-label="${esc(`${label}: ${shown}`)}"><span class="ll-label">${tt(label)}</span><span class="ll-value">${esc(shown)}</span><span class="ll-icon">${ICONS.copy}${ICONS.check}</span><span class="ll-status" aria-live="polite"></span></button></li>`)
        .join('')}</ul>`,
  });

  return page({
    root, active: 'home', title: '', description: config.description.zh,
    canonical: SITE_URL ? `${SITE_URL}/` : '',
    body: [hero, about, work, achievements, writing, contact].join('\n'),
  });
}

function pageHead({ num, en, zh, heading, lede }) {
  return `<section class="page-head">
  <div class="wrap">
    <p class="annot"><span class="annot-num">${num}</span> / ${esc(en)} <span class="annot-sub-inline">${esc(zh)}</span></p>
    <h1 class="display display-sm">${heading}</h1>
    ${lede ? `<p class="lede">${lede}</p>` : ''}
  </div>
</section>`;
}

function buildBlogIndex(posts) {
  const root = '../';
  const counts = countBy(posts, (p) => p.category);
  const cats = sortedKeys(counts);
  const body = `${pageHead({
    num: 'B', en: 'Blog', zh: '文章',
    heading: hl({ lead: '文章。', rest: '解題、拆解與製作。' }, { lead: 'Writing.', rest: 'Solving, taking apart, building.' }),
    lede: t(`共 ${posts.length} 篇。依分類篩選，或到<a href="../archive.html">彙整</a>依年份與標籤查看。`,
      `${posts.length} ${posts.length === 1 ? 'post' : 'posts'}. Filter by category, or browse by year and tag in the <a href="../archive.html">archive</a>.`),
  })}
<section class="list-section" data-filter>
  <div class="wrap">
    <div class="search-wrap">
      <svg class="search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
      <input class="search-input" type="search" data-search data-placeholder-zh="搜尋文章標題、摘要或標籤…" data-placeholder-en="Search title, summary, or tag…" placeholder="搜尋文章標題、摘要或標籤…" aria-label="搜尋文章 / Search posts">
    </div>
    ${cats.length ? `<div class="filters" role="group" aria-label="${esc('分類 Category')}"><span class="filters-label">${t('分類', 'Category')}</span>${filterBar(cats, 'category', catLabel, counts)}</div>` : ''}
    <ol class="post-list">${posts.map((p) => postRow(p, root)).join('\n')}</ol>
    ${posts.length ? emptyState : `<p class="empty">${t('這裡還沒有文章。', 'Nothing here yet.')}</p>`}
  </div>
</section>`;
  return page({
    root, active: 'blog', title: '文章', titleEn: 'Blog',
    description: config.description.zh, canonical: SITE_URL ? `${SITE_URL}/blog/` : '', body,
  });
}

function buildArchive(posts) {
  const root = '';
  const catCounts = countBy(posts, (p) => p.category);
  const tagCounts = countBy(posts, (p) => p.tags);
  const catN = sortedKeys(catCounts).length;
  const tagN = sortedKeys(tagCounts).length;
  const years = [...new Set(posts.map((p) => p.date.slice(0, 4)))];
  const body = `${pageHead({
    num: 'A', en: 'Archive', zh: '彙整',
    heading: hl({ lead: '彙整。', rest: '依時間排好。' }, { lead: 'Archive.', rest: 'In order.' }),
    lede: t(`${posts.length} 篇文章 · ${catN} 個分類 · ${tagN} 個標籤。`,
      `${posts.length} ${posts.length === 1 ? 'post' : 'posts'} · ${catN} ${catN === 1 ? 'category' : 'categories'} · ${tagN} ${tagN === 1 ? 'tag' : 'tags'}.`),
  })}
<section class="list-section" data-filter>
  <div class="wrap">
    <div class="filters" role="group" aria-label="Category"><span class="filters-label">${t('分類', 'Category')}</span>${filterBar(sortedKeys(catCounts), 'category', catLabel, catCounts)}</div>
    ${sortedKeys(tagCounts).length ? `<div class="filters filters-tags" role="group" aria-label="Tag"><span class="filters-label">${t('標籤', 'Tag')}</span>${sortedKeys(tagCounts)
      .map((c) => `<button type="button" class="chip" data-filter-key="tag" data-filter-value="${esc(c)}" aria-pressed="false"><span>#${tagLabel(c)}</span><span class="chip-n">${tagCounts[c]}</span></button>`)
      .join('')}</div>` : ''}
    ${years
      .map((y) => {
        const ps = posts.filter((p) => p.date.startsWith(y));
        return `<section class="year-group" data-group>
      <h2 class="year"><span>${y}</span><span class="year-n">${t(`${ps.length} 篇`, `${ps.length} ${ps.length === 1 ? 'post' : 'posts'}`)}</span></h2>
      <ol class="post-list post-list-compact">${ps.map((p) => postRow(p, root, { showSummary: false })).join('\n')}</ol>
    </section>`;
      })
      .join('\n')}
    ${posts.length ? emptyState : `<p class="empty">${t('這裡還沒有文章。', 'Nothing here yet.')}</p>`}
  </div>
</section>`;
  return page({
    root, active: 'archive', title: '彙整', titleEn: 'Archive',
    description: config.description.zh, canonical: SITE_URL ? `${SITE_URL}/archive.html` : '', body,
  });
}

// giscus 留言區。用文章 slug 對應討論串，換網域或網址參數也不會跑掉。
function commentsHtml(p, toc) {
  const c = config.comments;
  if (!c || !c.repo || !c.repoId || !c.categoryId) return '';
  const cfg = { repo: c.repo, repoId: c.repoId, category: c.category, categoryId: c.categoryId, term: p.slug };
  return `<div class="wrap post-grid${toc ? '' : ' no-toc'}">
    <section class="comments" id="comments" aria-labelledby="comments-h">
      <h2 class="comments-h" id="comments-h">${t('留言', 'Comments')}</h2>
      <p class="comments-note">${t('用 GitHub 帳號登入就能留言，留言會存在本站 repo 的 Discussions。', 'Sign in with GitHub to comment. Comments are stored in this site\'s GitHub Discussions.')}</p>
      <div class="giscus-mount" data-giscus="${esc(JSON.stringify(cfg))}"></div>
      <noscript><p class="comments-note">${t('留言區需要 JavaScript。', 'Comments need JavaScript.')}</p></noscript>
    </section>
  </div>`;
}

// 依字串產生穩定的偽亂數（FNV-1a + Mulberry32），同一篇文章每次建置結果一致
function seededRng(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let a = h || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 沒有封面圖時，依文章 slug 產生離線可用的幾何 SVG 背景（自動跟隨深淺色主題）
function postHeroGeo(seedStr) {
  const rand = seededRng(seedStr);
  const f = (v) => Number(v.toFixed(1));
  const range = (min, max) => min + rand() * (max - min);
  const W = 1200;
  const H = 500;
  const variant = Math.floor(rand() * 5);
  const shapes = [];

  if (variant === 0) {
    // 同心圓與軌道線
    const cx1 = range(720, 1020);
    const cy1 = range(90, 260);
    const cx2 = range(160, 440);
    const cy2 = range(280, 440);
    shapes.push(`<circle cx="${f(cx1)}" cy="${f(cy1)}" r="${f(range(54, 96))}" fill="var(--accent)" fill-opacity=".16" stroke="none"/>`);
    for (let i = 1; i <= 7; i++) {
      const r = i * 48 + range(-6, 6);
      const dash = i % 3 === 0 ? ' stroke-dasharray="5 8"' : '';
      shapes.push(`<circle cx="${f(cx1)}" cy="${f(cy1)}" r="${f(r)}" stroke="currentColor" stroke-opacity="${f(0.32 - i * 0.025)}" stroke-width="1.6"${dash}/>`);
    }
    for (let i = 1; i <= 4; i++) {
      shapes.push(`<circle cx="${f(cx2)}" cy="${f(cy2)}" r="${f(i * 62)}" stroke="currentColor" stroke-opacity="${f(0.24 - i * 0.025)}" stroke-width="1.5"/>`);
    }
    shapes.push(`<line x1="0" y1="${f(cy1)}" x2="${W}" y2="${f(cy1)}" stroke="currentColor" stroke-opacity=".18" stroke-width="1.4"/>`);
    shapes.push(`<line x1="${f(cx1)}" y1="0" x2="${f(cx1)}" y2="${H}" stroke="currentColor" stroke-opacity=".18" stroke-width="1.4"/>`);
    for (let i = 0; i < 6; i++) {
      const ang = range(0, Math.PI * 2);
      const dist = (i + 1) * 48;
      const px = cx1 + Math.cos(ang) * dist;
      const py = cy1 + Math.sin(ang) * dist;
      const accent = i % 2 === 0;
      shapes.push(`<circle cx="${f(px)}" cy="${f(py)}" r="${accent ? 4.5 : 3}" fill="${accent ? 'var(--accent)' : 'currentColor'}" fill-opacity="${accent ? '.65' : '.42'}" stroke="none"/>`);
    }
  } else if (variant === 1) {
    // 等距菱形格網與局部色塊
    const dx = 92;
    const dy = 54;
    const cols = Math.ceil(W / dx) + 2;
    const rows = Math.ceil(H / dy) + 2;
    for (let r = -1; r < rows; r++) {
      for (let c = -1; c < cols; c++) {
        const cx = c * dx + (r % 2 ? dx / 2 : 0);
        const cy = r * dy;
        const pts = `${f(cx)},${f(cy - dy)} ${f(cx + dx / 2)},${f(cy)} ${f(cx)},${f(cy + dy)} ${f(cx - dx / 2)},${f(cy)}`;
        const pick = rand();
        if (pick < 0.14) {
          shapes.push(`<polygon points="${pts}" fill="var(--accent)" fill-opacity="${f(range(0.09, 0.20))}" stroke="var(--accent)" stroke-opacity=".42" stroke-width="1.6"/>`);
        } else if (pick < 0.28) {
          shapes.push(`<polygon points="${pts}" fill="currentColor" fill-opacity="${f(range(0.05, 0.10))}" stroke="currentColor" stroke-opacity=".24" stroke-width="1.5"/>`);
        } else {
          shapes.push(`<polygon points="${pts}" fill="none" stroke="currentColor" stroke-opacity=".18" stroke-width="1.4"/>`);
        }
      }
    }
  } else if (variant === 2) {
    // 瑞士／包浩斯幾何構圖
    const gx = 80;
    for (let x = gx; x < W; x += gx) {
      shapes.push(`<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="currentColor" stroke-opacity=".12" stroke-width="1.2"/>`);
    }
    for (let y = gx; y < H; y += gx) {
      shapes.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="currentColor" stroke-opacity=".12" stroke-width="1.2"/>`);
    }
    const bx = range(680, 960);
    const by = range(110, 260);
    const br = range(110, 170);
    shapes.push(`<circle cx="${f(bx)}" cy="${f(by)}" r="${f(br)}" fill="var(--accent)" fill-opacity=".14" stroke="var(--accent)" stroke-opacity=".46" stroke-width="2"/>`);
    shapes.push(`<circle cx="${f(bx - br * 0.7)}" cy="${f(by + br * 0.45)}" r="${f(br * 0.72)}" fill="none" stroke="currentColor" stroke-opacity=".30" stroke-width="1.8"/>`);
    const rx = range(140, 420);
    const ry = range(60, 200);
    const rw = range(120, 220);
    const rot = f(range(-22, 22));
    shapes.push(`<rect x="${f(rx)}" y="${f(ry)}" width="${f(rw)}" height="${f(rw)}" transform="rotate(${rot} ${f(rx + rw / 2)} ${f(ry + rw / 2)})" fill="currentColor" fill-opacity=".06" stroke="currentColor" stroke-opacity=".26" stroke-width="1.7"/>`);
    const tx = range(500, 760);
    const ty = range(60, 150);
    const ts = range(90, 150);
    shapes.push(`<polygon points="${f(tx)},${f(ty)} ${f(tx + ts)},${f(ty + ts * 0.85)} ${f(tx - ts * 0.4)},${f(ty + ts * 1.1)}" fill="none" stroke="var(--accent)" stroke-opacity=".44" stroke-width="1.8"/>`);
    shapes.push(`<line x1="${f(range(0, 260))}" y1="${H}" x2="${f(range(760, W))}" y2="0" stroke="currentColor" stroke-opacity=".22" stroke-width="1.5"/>`);
  } else if (variant === 3) {
    // 流動等高線波紋
    const lines = 11;
    const phase = range(0, Math.PI * 2);
    const freq = range(0.8, 1.35);
    const amp = range(38, 72);
    const accentIdx = Math.floor(range(2, lines - 2));
    for (let i = 0; i < lines; i++) {
      const baseY = 36 + i * 42;
      const p = phase + i * 0.28;
      const y0 = baseY + Math.sin(p) * amp;
      const y1 = baseY + Math.sin(p + freq * 1.2) * amp;
      const y2 = baseY + Math.sin(p + freq * 2.4) * amp;
      const y3 = baseY + Math.sin(p + freq * 3.6) * amp;
      const d = `M -40 ${f(y0)} C 320 ${f(y1)}, 680 ${f(y2)}, ${W + 40} ${f(y3)}`;
      const isAccent = i === accentIdx || i === accentIdx + 1;
      shapes.push(`<path d="${d}" fill="none" stroke="${isAccent ? 'var(--accent)' : 'currentColor'}" stroke-opacity="${isAccent ? '.52' : f(0.18 + (i % 3) * 0.05)}" stroke-width="${isAccent ? '2.2' : '1.6'}"/>`);
    }
    for (let i = 0; i < 5; i++) {
      const px = range(160, 1080);
      const py = range(60, 360);
      shapes.push(`<circle cx="${f(px)}" cy="${f(py)}" r="${f(range(3, 5))}" fill="var(--accent)" fill-opacity=".55" stroke="none"/>`);
    }
  } else {
    // 六角蜂巢格紋
    const r = 46;
    const w = r * 1.5;
    const h = Math.sqrt(3) * r;
    const cols = Math.ceil(W / w) + 2;
    const rows = Math.ceil(H / h) + 2;
    const hexPts = (cx, cy, rad) => {
      const pts = [];
      for (let k = 0; k < 6; k++) {
        const a = (Math.PI / 3) * k;
        pts.push(`${f(cx + Math.cos(a) * rad)},${f(cy + Math.sin(a) * rad)}`);
      }
      return pts.join(' ');
    };
    for (let c = -1; c < cols; c++) {
      for (let row = -1; row < rows; row++) {
        const cx = c * w;
        const cy = row * h + (c % 2 ? h / 2 : 0);
        const pick = rand();
        if (pick < 0.11) {
          shapes.push(`<polygon points="${hexPts(cx, cy, r - 2)}" fill="var(--accent)" fill-opacity="${f(range(0.10, 0.19))}" stroke="var(--accent)" stroke-opacity=".44" stroke-width="1.6"/>`);
        } else if (pick < 0.22) {
          shapes.push(`<polygon points="${hexPts(cx, cy, r - 2)}" fill="currentColor" fill-opacity=".06" stroke="currentColor" stroke-opacity=".24" stroke-width="1.5"/>`);
          shapes.push(`<polygon points="${hexPts(cx, cy, r * 0.56)}" fill="none" stroke="currentColor" stroke-opacity=".20" stroke-width="1.4"/>`);
        } else {
          shapes.push(`<polygon points="${hexPts(cx, cy, r - 2)}" fill="none" stroke="currentColor" stroke-opacity=".18" stroke-width="1.4"/>`);
        }
      }
    }
  }

  return `<div class="post-hero post-hero-geo" aria-hidden="true"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">${shapes.join('')}</svg></div>`;
}

// 文章頂部的淡化背景圖：有 cover 用 cover，沒有則用 defaultCover，皆無則產生幾何圖案
function postHero(p, ctx) {
  const src = p.cover || config.defaultCover || '';
  if (!src) return postHeroGeo(p.slug);
  const r = resolveSrc(src, ctx);
  if (!r.ok) { warnings.push(`${p.file}：找不到封面 ${src}`); return postHeroGeo(p.slug); }
  return `<div class="post-hero" aria-hidden="true"><img src="${esc(r.href)}" alt="" decoding="async" fetchpriority="high"></div>`;
}

function buildPost(p, prev, next) {
  const root = '../';
  const ctx = { root, file: p.file, ids: new Set(), toc: [], lang: null, feed: false, breaks: p.breaks };
  const html = markdown(p.body, ctx);
  const tocItems = ctx.toc
    .map((h) => `<li class="toc-l${h.level}${h.lang ? ` i18n-${h.lang}` : ''}"><a href="#${h.id}">${h.html}</a></li>`)
    .join('');
  const toc = ctx.toc.length >= 2
    ? `<nav class="toc" aria-label="${esc('目錄 Contents')}"><p class="toc-h">${t('目錄', 'Contents')}</p><ol>${tocItems}</ol></nav>`
    : '';
  const tocMobile = ctx.toc.length >= 2
    ? `<details class="toc-mobile"><summary>${t('目錄', 'Contents')}</summary><ol>${tocItems}</ol></details>`
    : '';
  let note = '';
  if (!p.bilingual) {
    note = p.lang === 'zh'
      ? `<p class="lang-note i18n-en" lang="en">This post is written in Traditional Chinese.</p>`
      : `<p class="lang-note i18n-zh" lang="zh-Hant">本文以英文撰寫。</p>`;
  }
  const navLink = (q, dir) => q
    ? `<a class="post-nav-${dir}" href="${encodeURIComponent(q.slug)}.html"><span class="post-nav-k">${dir === 'prev' ? t('較新', 'Newer') : t('較舊', 'Older')}</span><span class="post-nav-t">${t(esc(q.title), esc(q.titleEn))}</span></a>`
    : '<span></span>';
  const summary = p.summary || p.summaryEn;
  const body = `<article class="post">
  ${postHero(p, ctx)}
  <header class="post-head wrap">
    <a class="back" href="index.html"><span aria-hidden="true">←</span> ${t('所有文章', 'All posts')}</a>
    <p class="post-meta">${postMeta(p, root)}</p>
    <h1 class="display display-post">${t(esc(p.title), esc(p.titleEn))}</h1>
    ${summary ? `<p class="lede">${t(esc(p.summary || p.summaryEn), esc(p.summaryEn || p.summary))}</p>` : ''}
    ${tagList(p, root)}
  </header>
  <div class="wrap post-grid${toc ? '' : ' no-toc'}">
    ${toc ? `<aside class="post-aside">${toc}</aside>` : ''}
    <div class="prose" lang="${p.bilingual ? '' : p.lang === 'zh' ? 'zh-Hant' : 'en'}">
      ${tocMobile}
      ${note}
${html}
    </div>
  </div>
  ${commentsHtml(p, toc)}
  <nav class="wrap post-nav" aria-label="${esc('更多文章 More posts')}">${navLink(prev, 'prev')}${navLink(next, 'next')}</nav>
</article>`;
  return page({
    root, active: 'blog', title: p.title, titleEn: p.titleEn,
    description: p.summary || p.summaryEn || config.description.zh,
    canonical: SITE_URL ? `${SITE_URL}/blog/${encodeURIComponent(p.slug)}.html` : '',
    ogType: 'article',
    ogImage: p.cover || config.defaultCover || '',
    body,
  });
}

function buildFeed(posts) {
  const base = SITE_URL || '';
  const cdata = (s) => `<![CDATA[${String(s).replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
  const rfc = (d) => new Date(`${d}T00:00:00+08:00`).toUTCString();
  const items = posts
    .filter((p) => !p.draft)
    .slice(0, config.feedPostCount)
    .map((p) => {
      const ctx = { root: `${base}/`, file: p.file, ids: new Set(), toc: [], lang: null, feed: true, breaks: p.breaks };
      const link = `${base}/blog/${encodeURIComponent(p.slug)}.html`;
      return `    <item>
      <title>${esc(p.titleEn && p.titleEn !== p.title ? `${p.title} / ${p.titleEn}` : p.title)}</title>
      <link>${esc(link)}</link>
      <guid isPermaLink="true">${esc(link)}</guid>
      <pubDate>${rfc(p.date)}</pubDate>
${p.category ? `      <category>${esc(p.category)}</category>\n` : ''}${p.tags.map((tg) => `      <category>${esc(tg)}</category>\n`).join('')}      <description>${esc(p.summary || p.summaryEn || '')}</description>
      <content:encoded>${cdata(markdown(p.body, ctx))}</content:encoded>
    </item>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>${esc(config.name)}</title>
    <link>${esc(base)}/</link>
    <description>${esc(config.description.zh)} ${esc(config.description.en)}</description>
    <language>zh-TW</language>
    <lastBuildDate>${posts[0] ? rfc(posts[0].date) : new Date().toUTCString()}</lastBuildDate>
    <atom:link href="${esc(base)}/feed.xml" rel="self" type="application/rss+xml"/>
${items}
  </channel>
</rss>
`;
}

/* ----------------------------------------------------------------- main */

function write(rel, content) {
  const file = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return rel;
}

// GitHub Pages 用的附加檔：CNAME（自訂網域）、404.html、舊路徑的轉址頁
const RESERVED_DIRS = new Set(['.', '..', 'assets', 'blog', 'content', '.git']);
function buildHosting(rels) {
  const out = [];
  const host = SITE_URL ? new URL(SITE_URL).hostname : '';
  if (host && !host.endsWith('github.io') && new URL(SITE_URL).pathname === '/') out.push(write('CNAME', `${host}\n`));

  const moved = String(config.movedFrom || '').replace(/^\/*|\/*$/g, '');
  if (moved) {
    if (RESERVED_DIRS.has(moved) || /[\\/]|\.\./.test(moved)) {
      throw new BuildError(`site.config.mjs：movedFrom 設定不安全（${config.movedFrom}）`);
    }
    fs.rmSync(path.join(ROOT, moved), { recursive: true, force: true });
    for (const rel of rels) {
      const to = `/${rel.replace(/(^|\/)index\.html$/, '$1')}`;
      out.push(write(`${moved}/${rel}`, redirectPage(to)));
    }
    // RSS 閱讀器不會跟 meta 轉址，舊的 feed 網址直接放一份一樣的
    fs.copyFileSync(path.join(ROOT, 'feed.xml'), path.join(ROOT, moved, 'feed.xml'));
    out.push(`${moved}/feed.xml`);
  }

  return out;
}

// 404：舊網址先轉走（以前的路徑、舊部落格的文章），其他才顯示找不到
function build404() {
  const moved = String(config.movedFrom || '').replace(/^\/*|\/*$/g, '');
  const oldBlog = String(config.oldBlog || '').replace(/\/+$/, '');
  const rules = safeJson({ moved: moved ? `/${moved}/` : '', oldBlog, oldPaths: ['posts/', 'about', 'archive/', 'page/', 'rss.xml', 'tags/', 'categories/'] });
  const script404 = `(function(){var r=${rules},p=location.pathname,s=location.search+location.hash;
if(r.moved&&p.indexOf(r.moved)===0){var rest=p.slice(r.moved.length).replace(/^[\\/\\\\]+/,''),dest=new URL('/'+rest+s,location.origin);if(dest.origin===location.origin){location.replace(dest.href);return}}
if(r.oldBlog){var q;try{q=decodeURIComponent(p).slice(1)}catch(e){q=p.slice(1)}for(var i=0;i<r.oldPaths.length;i++){if(q.indexOf(r.oldPaths[i])===0){location.replace(r.oldBlog+p+s);return}}}})();`;
  const body = `<section class="page-head">
  <div class="wrap">
    <p class="annot"><span class="annot-num">404</span> / Not found <span class="annot-sub-inline">找不到</span></p>
    <h1 class="display display-sm">${hl({ lead: '找不到這頁。', rest: '可能搬家了。' }, { lead: 'Page not found.', rest: 'It may have moved.' })}</h1>
    <p class="lede"><a href="/index.html">${t('回首頁', 'Back home')}</a> · <a href="/blog/index.html">${t('所有文章', 'All posts')}</a></p>
    <img src="https://http.cat/404" alt="HTTP 404 Not Found" loading="lazy" decoding="async" referrerpolicy="no-referrer" style="display:block;width:100%;max-width:500px;height:auto;margin:2rem auto 0;border-radius:12px">
  </div>
</section>
<script>${script404}</script>`;
  return page({
    root: '/', active: '', title: '找不到頁面', titleEn: 'Page not found', description: '', canonical: '',
    body, extraScriptHashes: [sha256Csp(script404)],
  });
}

function redirectPage(to) {
  const abs = `${SITE_URL}${to}`;
  return `<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="referrer" content="strict-origin-when-cross-origin">
<title>已搬家 · Moved</title>
<meta name="robots" content="noindex">
<link rel="canonical" href="${esc(abs)}">
<meta http-equiv="refresh" content="0; url=${esc(to)}">
<script>location.replace(${safeJson(to)}+location.search+location.hash)</script>
</head>
<body><p>這頁搬到 <a href="${esc(to)}">${esc(abs)}</a>。 This page moved to <a href="${esc(to)}">${esc(abs)}</a>.</p></body>
</html>
`;
}

function buildSitemap(posts) {
  const base = SITE_URL || '';
  const urls = [
    { loc: `${base}/`, lastmod: posts[0]?.date || '' },
    { loc: `${base}/blog/`, lastmod: posts[0]?.date || '' },
    { loc: `${base}/archive.html`, lastmod: posts[0]?.date || '' },
    ...posts.filter((p) => !p.draft).map((p) => ({
      loc: `${base}/blog/${encodeURIComponent(p.slug)}.html`,
      lastmod: p.date,
    })),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${esc(u.lastmod)}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`;
}

function main() {
  const t0 = Date.now();
  const { posts, drafts } = loadPosts();
  // blog/ 全部由產生器輸出，每次重建，避免改名或刪文後留下舊檔。
  fs.rmSync(BLOG_DIR, { recursive: true, force: true });
  fs.mkdirSync(BLOG_DIR, { recursive: true });
  const pages = [
    ['index.html', buildHome(posts)],
    ['archive.html', buildArchive(posts)],
    ['blog/index.html', buildBlogIndex(posts)],
    ...posts.map((p, k) => [`blog/${p.slug}.html`, buildPost(p, posts[k - 1], posts[k + 1])]),
    ['404.html', build404()],
  ];
  const glyphs = [...serifGlyphs].filter((c) => CJK.test(c)).sort().join('');
  const serifUrl = `https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@400&display=swap&text=${encodeURIComponent(glyphs)}`;
  const out = pages.map(([rel, html]) => write(rel, html.replace('@@SERIF_TC@@', esc(serifUrl))));
  out.push(write('feed.xml', buildFeed(posts)));
  if (SITE_URL) {
    out.push(write('sitemap.xml', buildSitemap(posts)));
    out.push(write('robots.txt', `User-agent: *\nAllow: /\nDisallow: /tools/\nSitemap: ${SITE_URL}/sitemap.xml\n`));
  }
  out.push(...buildHosting(pages.map(([rel]) => rel).filter((rel) => rel !== '404.html')));
  for (const w of warnings) console.warn(`  ! ${w}`);
  console.log(`✓ ${out.length} 個檔案，${posts.length} 篇文章${drafts ? `（略過 ${drafts} 篇草稿，加 --drafts 可預覽）` : ''}，${Date.now() - t0} ms`);
  for (const f of out) console.log(`  ${f}`);
}

try {
  main();
} catch (e) {
  if (e instanceof BuildError) {
    console.error(`✗ 建置失敗：${e.message}`);
    process.exit(1);
  }
  throw e;
}
