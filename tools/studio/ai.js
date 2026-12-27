// tools/studio/ai.js
// 雙模式 AI 助手：本機模式經由 /api/ai 代理（.env 金鑰不碰瀏覽器）；遠端模式直連 Gemini 或 OpenAI 相容 API。

(function (global) {
  'use strict';

  function stripOuterFence(text) {
    const s = String(text || '').trim();
    const m = s.match(/^```(?:markdown|md|json)?\s*\n([\s\S]*?)\n```$/i);
    return m ? m[1].trim() : s;
  }

  function buildPrompts(action, payload, siteMeta) {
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
      const categories = Object.keys(siteMeta?.categories || {});
      const knownTags = Object.keys(siteMeta?.tags || {});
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

    throw new Error(`不支援的 AI 動作：${action}`);
  }

  async function callDirect({ action, payload, config, siteMeta }) {
    const provider = String(config.provider || 'gemini').toLowerCase();
    const apiKey = String(config.apiKey || '').trim();
    const model = String(config.model || (provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini')).trim();
    const rawBase = String(
      config.baseUrl ||
      (provider === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta' : 'https://api.openai.com/v1')
    ).trim().replace(/\/+$/, '');

    const isOllamaLocal = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\b/i.test(rawBase);
    if (!apiKey && !isOllamaLocal) {
      throw new Error('請先在「設定 / 連線」填入 AI API Key（本機模式也可設定 .env）');
    }
    if (!/^https:\/\//i.test(rawBase) && !isOllamaLocal) {
      throw new Error('AI API Base URL 僅允許 https:// 或本機 localhost');
    }

    const { system, user, expectJson } = buildPrompts(action, payload, siteMeta);

    if (provider === 'gemini') {
      const endpoint = `${rawBase}/models/${encodeURIComponent(model)}:generateContent`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: {
            temperature: expectJson ? 0.3 : 0.4,
            ...(expectJson ? { responseMimeType: 'application/json' } : {}),
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`Gemini API 錯誤：${data.error?.message || res.statusText}`);
      const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      if (!text.trim()) throw new Error('Gemini API 回傳空白內容');
      const cleaned = stripOuterFence(text);
      return expectJson ? { provider, model, data: JSON.parse(cleaned) } : { provider, model, text: cleaned };
    }

    if (provider === 'openai') {
      const endpoint = `${rawBase}/chat/completions`;
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          temperature: expectJson ? 0.3 : 0.4,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`OpenAI 相容 API 錯誤：${data.error?.message || res.statusText}`);
      const text = data.choices?.[0]?.message?.content || '';
      if (!text.trim()) throw new Error('AI API 回傳空白內容');
      const cleaned = stripOuterFence(text);
      if (expectJson) {
        try {
          return { provider, model, data: JSON.parse(cleaned) };
        } catch {
          const m = cleaned.match(/\{[\s\S]*\}/);
          if (m) return { provider, model, data: JSON.parse(m[0]) };
          throw new Error('AI 回傳的摘要 JSON 無法解析');
        }
      }
      return { provider, model, text: cleaned };
    }

    throw new Error(`不支援的 AI 服務商：${provider}`);
  }

  async function run({ action, payload, mode, localToken, aiConfig, siteMeta }) {
    if (mode === 'local' && localToken) {
      const body = { action, ...payload };
      if (aiConfig && (aiConfig.apiKey || aiConfig.overrideLocal)) {
        body.override = {
          provider: aiConfig.provider,
          model: aiConfig.model,
          baseUrl: aiConfig.baseUrl,
          apiKey: aiConfig.apiKey,
        };
      }
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Studio-Token': localToken,
        },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `AI 代理呼叫失敗 (${res.status})`);
      return data;
    }

    return callDirect({ action, payload, config: aiConfig || {}, siteMeta });
  }

  global.StudioAI = { run };
})(window);
