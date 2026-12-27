// tools/studio/markdown.js
// 瀏覽器端 Markdown 渲染器與 frontmatter 解析/序列化工具，規則與 build.mjs 保持一致。

(function (global) {
  'use strict';

  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const unesc = (s) =>
    String(s ?? '')
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');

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
  const CJK = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;
  const indentOf = (l) => l.match(/^ */)[0].length;
  const closesFence = (l, fence) => new RegExp(`^ {0,3}\\${fence[0]}{${fence.length},}\\s*$`).test(l);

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

  function isTableStart(lines, i) {
    const a = lines[i], b = lines[i + 1];
    return a.includes('|') && b != null && RE.tableSep.test(b) && b.includes('-') && (b.includes('|') || splitRow(a).length > 1);
  }

  function isBlockStart(lines, i) {
    const l = lines[i];
    return RE.fence.test(l) || RE.heading.test(l) || RE.hr.test(l) || RE.quote.test(l) ||
      RE.list.test(l) || RE.container.test(l) || isTableStart(lines, i);
  }

  function joinLines(lines, ctx) {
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
  const RAW_HTML = /<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>|<\/?(?:img|br|kbd|sub|sup|mark|u)\b[^>]*>/gi;

  function attrs(tag) {
    const o = {};
    for (const m of tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      o[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4];
    }
    return o;
  }

  function resolveImgUrl(src, ctx) {
    const raw = unesc(src).trim();
    if (/^https?:\/\//i.test(raw) || /^data:image\/(?:png|jpe?g|gif|webp|avif);/i.test(raw) || /^blob:/i.test(raw)) {
      return raw;
    }
    if (typeof ctx.resolveImage === 'function') {
      return ctx.resolveImage(raw);
    }
    return raw;
  }

  function imageHtml(alt, src, title, ctx) {
    const resolved = resolveImgUrl(src, ctx);
    if (!resolved) {
      return `<span class="img-missing"><span>圖片暫缺</span>${alt ? `<small>${alt}</small>` : ''}</span>`;
    }
    return `<img src="${esc(resolved)}" alt="${alt}"${title ? ` title="${title}"` : ''} loading="lazy" decoding="async">`;
  }

  function linkHref(href) {
    href = unesc(href).replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/^<|>$/g, '');
    if (!href || href.startsWith('//')) return '#';
    if (/^(?:https?:|mailto:|\/|#)/i.test(href)) return href;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) return '#';
    return href;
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
      return `<span class="embed"><iframe src="${esc(a.src)}" title="${esc(a.title || 'Embedded content')}" loading="lazy" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></span>`;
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
      const h = linkHref(href);
      return put(`<a href="${esc(h)}" target="_blank" rel="noopener noreferrer"${title ? ` title="${title}"` : ''}>${emph(text)}</a>`);
    });
    s = s.replace(/&lt;(https?:\/\/[^\s&]+(?:&amp;[^\s&]+)*)&gt;/g, (_, u) => put(`<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`));
    s = s.replace(/(^|[\s(（])(https?:\/\/[^\s<\u0000]*[^\s<\u0000.,;:!?)）」。，、])/g, (_, pre, u) =>
      pre + put(`<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`));
    s = emph(s);
    for (let k = 0; k < 5 && s.includes('\u0000'); k++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => stash[n]);
    return s.replace(/\u0001/g, '<br>');
  }

  const HL_LANGS = {
    py: {
      com: /#[^\n]*/,
      str: /(?:\b[rRbBfFuU]{0,2})(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/,
      kw: /\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield)\b/,
      type: /\b(?:int|str|bytes|bytearray|list|dict|set|tuple|bool|float|object|Exception|print|len|range|open|hex|chr|ord)\b/,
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
      type: /\b(?:bool|byte|char|double|float|int|int8_t|int16_t|int32_t|int64_t|long|short|size_t|string|uint8_t|uint16_t|uint32_t|uint64_t|unsigned|void|Promise|Array|Object|String|Number|Map|Set)\b/,
    },
    json: { str: /"(?:\\.|[^"\\\n])*"/, kw: /\b(?:true|false|null)\b/ },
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
    const parts = [], names = [];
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

  const CALLOUTS = {
    note: '註記 / Note', tip: '提示 / Tip', important: '重要 / Important',
    warning: '注意 / Warning', caution: '小心 / Caution',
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
        out.push(`<figure class="code-block"><figcaption class="code-head"><span class="code-lang">${esc(lang || 'text')}</span></figcaption><pre><code>${highlightCode(buf.join('\n'), lang)}</code></pre></figure>`);
        continue;
      }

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
          out.push(`<div class="lang-block"><div class="lang-block-tag">:::${kind}</div>${renderBlocks(buf, ctx)}</div>`);
        } else if (kind === 'spoiler') {
          out.push(`<details class="spoiler" open><summary>${arg ? inline(arg, ctx) : '展開 / Show'}</summary>${renderBlocks(buf, ctx)}</details>`);
        } else {
          const k = { success: 'success', info: 'note', note: 'note', tip: 'tip', warning: 'warning', danger: 'caution' }[kind] || 'note';
          out.push(`<div class="callout callout-${k}">${renderBlocks(buf, ctx)}</div>`);
        }
        continue;
      }

      if ((m = line.match(RE.heading))) {
        const level = m[1].length;
        out.push(`<h${level}>${inline(m[2], ctx)}</h${level}>`);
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
          out.push(`<blockquote class="callout callout-${k}"><p class="callout-title">${CALLOUTS[k]}</p>${renderBlocks(buf.slice(1), ctx)}</blockquote>`);
        } else {
          out.push(`<blockquote>${renderBlocks(buf, ctx)}</blockquote>`);
        }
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
        out.push(`<div class="table-wrap"><table><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table></div>`);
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
      } else {
        out.push(`<p>${inline(text, ctx)}</p>`);
      }
    }
    return out.join('\n');
  }

  function renderMarkdown(src, options = {}) {
    const lines = String(src || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
    return renderBlocks(lines, {
      breaks: Boolean(options.breaks),
      resolveImage: options.resolveImage,
    });
  }

  function countStats(md) {
    const plain = String(md || '').replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`~\[\]()!|-]/g, ' ');
    const cjk = (plain.match(new RegExp(CJK.source, 'g')) || []).length;
    const words = (plain.replace(new RegExp(CJK.source, 'g'), ' ').match(/[A-Za-z0-9][\w'.-]*/g) || []).length;
    return { chars: cjk + words, minutes: Math.max(1, Math.round(cjk / 300 + words / 220)) };
  }

  global.StudioMarkdown = {
    esc,
    parseFrontmatter,
    serializePost,
    renderMarkdown,
    countStats,
  };
})(window);
