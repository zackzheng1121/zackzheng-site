# zackzheng-site

Zack Zheng 的個人網站與部落格。中英雙語，純靜態，沒有框架，也沒有任何 npm 相依。

## 需求

- Node.js 18 以上（只用來執行 `build.mjs`）
- Python 3（只用來本機預覽，可換成任何靜態伺服器）

## 快速開始

```bash
node build.mjs                    # 產生所有頁面
python3 -m http.server 4321       # 預覽：http://localhost:4321
```

## 新增文章

1. 在 `content/posts/` 新增一個 `.md`，例如 `2026-11-30-my-post.md`
2. 開頭寫 frontmatter：

   ```markdown
   ---
   title: 我的新文章
   titleEn: My new post
   date: 2026-11-30
   category: 網路安全
   tags: [CTF, 筆記]
   summary: 一句話摘要，會出現在列表與首頁。
   summaryEn: One-line summary shown in lists and on the home page.
   lang: zh
   ---
   ```

3. 執行 `node build.mjs`，重新整理瀏覽器。

| 欄位 | 必填 | 說明 |
| --- | --- | --- |
| `title` | 是 | 標題 |
| `date` | 是 | `YYYY-MM-DD` |
| `titleEn` / `summaryEn` | 否 | 英文介面時顯示；沒寫就顯示中文 |
| `category` | 否 | 單一分類，blog 首頁可依此篩選 |
| `tags` | 否 | `[a, b]` 或 `a, b` |
| `summary` | 否 | 列表、首頁與 RSS 的摘要 |
| `lang` | 否 | 內文語言 `zh`（預設）或 `en`；介面語言不同時會顯示一行提示 |
| `slug` | 否 | 覆蓋網址，預設是檔名 |
| `draft` | 否 | `true` 時不發布；`node build.mjs --drafts` 可在本機預覽 |
| `cover` | 否 | 封面圖，淡淡地鋪在文章頁標題後面；沒寫時若 `site.config.mjs` 有 `defaultCover` 就用它，否則自動依文章產生幾何圖案 |
| `breaks` | 否 | `true` 時每個換行都變成真的換行（HackMD 寫法）；預設是同一段落的行會接在一起 |

從 Fuwari 搬來的文章可以直接沿用 `published`、`description`、`image`，
產生器會當成 `date`、`summary`、`cover`。

網址規則：`2026-11-30-my-post.md` → `blog/2026-11-30-my-post.html`。

分類與標籤的英文名稱在 `site.config.mjs` 的 `categories`、`tags` 裡對照。

### 中英並列的內文

內文不會自動翻譯。想讓切換語言時只顯示一種，用 `:::zh` / `:::en` 包起來：

```markdown
:::zh
## 第一眼
這段只在中文介面顯示。
:::

:::en
## First look
This part only shows in English.
:::

區塊外的內容（例如程式碼）兩種語言都會顯示。
```

### 整篇英文翻譯

想保留原本的中文檔案不動、另外寫整篇英文版，就在同一個資料夾放一個同名的 `.en.md`：

```
content/posts/2026-11-30-my-post.md      中文原文（不用改）
content/posts/2026-11-30-my-post.en.md   英文版內文（不需要 frontmatter）
```

建置時會自動把原文包進 `:::zh`、譯文包進 `:::en`，切換語言就會換整篇內容。
圖片、程式碼要在 `.en.md` 裡也放一份。原文裡已經用了 `:::zh` / `:::en` 的文章不能再搭配 `.en.md`。


### 支援的 Markdown

標題、段落、粗體 `**`、斜體 `*` / `_`、刪除線 `~~`、行內程式碼、連結、自動連結、
圖片、清單（含巢狀、有序、`- [ ]` 待辦）、引言、程式碼區塊（附複製按鈕）、
表格（含對齊）、分隔線，以及 GitHub 風格的提示框：

```markdown
> [!WARNING]
> 這是一則提醒。
```

也支援 HackMD 的容器：

```markdown
:::spoiler 點開看解法
預設摺疊的內容。
:::

:::success
PGCTF{...}
:::
```

`:::info`、`:::warning`、`:::danger` 同理。文章裡可以直接寫 `<img>` 和嵌入影片的 `<iframe>`；
其他 HTML 會被當成文字顯示。
內文從 `##` 開始寫，`#` 是文章標題。兩個以上的 `##`／`###` 會自動產生側邊目錄。

### 圖片

把圖片放在 `assets/img/`，用根路徑引用：

```markdown
![說明文字](/assets/img/example.png)
```

只有一張圖的段落會變成帶說明的 figure。本機找不到的圖片會在建置時警告，
頁面上用佔位框取代，不會出現破圖。外部圖片載入失敗時也會自動隱藏。

## 結構

```
zackzheng-site/
├── index.html          主頁（產生）
├── archive.html        彙整（產生）
├── blog/               blog 首頁 + 每篇文章（產生，每次建置會整個重建）
├── feed.xml            RSS（產生）
├── 404.html            找不到頁面，也負責把舊網址轉走（產生）
├── CNAME               自訂網域，取自 site.config.mjs 的 url（產生）
├── zackzheng-site/     舊路徑 /zackzheng-site/ 的轉址頁（產生，由 movedFrom 控制）
├── build.mjs           產生器
├── site.config.mjs     名稱、網址、連結、主頁文案
├── content/posts/*.md  文章來源
└── assets/
    ├── css/site.css    design tokens、深淺色主題、版面
    ├── js/site.js      語言、主題、篩選、複製、目錄
    ├── img/            文章圖片
    └── favicon.svg
```

`blog/` 資料夾由產生器管理，不要手動放檔案進去。

## 設定

- `site.config.mjs` 的 `url` 改成正式網址，RSS 與 canonical 才會正確。
- `email` 留空不顯示；填了會出現在聯絡區塊。
- 主頁所有文案（hero、關於我、興趣卡片、聯絡）都在 `home` 底下。

## 留言（giscus）

文章底部的留言區用 [giscus](https://giscus.app)，留言存在這個 repo 的 GitHub Discussions，讀者用 GitHub 帳號登入留言。

1. repo 要是公開的，並在 Settings → General → Features 開啟 Discussions
2. 安裝 [giscus app](https://github.com/apps/giscus) 到這個 repo
3. 到 https://giscus.app 填入 repo、選分類（建議 Announcements），把產生的 `data-repo-id`、`data-category-id` 填進 `site.config.mjs` 的 `comments`
4. `node build.mjs`

`repoId`、`categoryId` 沒填齊時不會顯示留言區。每篇文章用 slug 對應一個討論串，主題與語言會跟著網站切換。

## 語言與主題

- 語言：預設跟隨瀏覽器（`zh*` → 中文，其他 → 英文），右上角切換，存在 `localStorage.lang`。
- 主題：預設跟隨系統 `prefers-color-scheme`。右上角按鈕依序切換「系統 → 淺色 → 深色」，
  頁尾也有三選一。存在 `localStorage.theme`，選「系統」時會清掉。
- 雙語字串輸出成 `<span class="i18n-zh">` 與 `<span class="i18n-en">`，由 `<html data-lang>` 透過 CSS 顯示其中一個。

## Blog Studio（文章上傳與管理工具）

內建零依賴雙模式部落格管理工具（`studio.mjs` + `tools/studio/`），支援 Markdown 編輯與即時預覽、拖放/貼上圖片上傳到 `assets/img/`、匯入 `.md` / HackMD 筆記、中英雙語 `.en.md` 對照編輯、AI 自動翻譯與產摘要，以及一鍵建置發布。

### 1. 本機模式（推薦，最安全）

```bash
cp .env.example .env    # 可選：填入 AI_API_KEY（.env 已加入 .gitignore，不會外洩）
node studio.mjs         # 啟動於 http://127.0.0.1:4322
```

- 僅監聽 `127.0.0.1`，具備 Host 檢查與一次性 Session Token 防護。
- AI API Key 保留在本機 `.env` 由後端代理呼叫，不會傳送給瀏覽器；支援 Google Gemini 與 OpenAI 相容介面（OpenAI / OpenRouter / DeepSeek / Ollama）。
- 支援 `node build.mjs --drafts` 實機預覽，確認無誤後可一鍵正式建置並 `git commit & push`。

### 2. 遠端 GitHub API 模式（出門備用）

為避免在公開主站（同源）下輸入 Token 產生同源 XSS 風險，遠端模式請使用匯出的獨立單檔，不要直接從主站網址開啟：

```bash
node studio.mjs --export   # 產生 blog-studio-portable.html（已加入 .gitignore）
```

把 `blog-studio-portable.html` 存到自己的手機、雲端硬碟或獨立私有位置開啟，填入僅授權此 repo（`Contents: Read and write`）的 **Fine-Grained PAT** 即可發文與上傳圖片。憑證預設僅存在記憶體，也可選擇以主密碼經 Web Crypto AES-GCM-256 加密暫存。

### 3. GitHub Actions 自動建置

`.github/workflows/build.yml` 會在 `content/**`、`assets/**`、`site.config.mjs` 或 `build.mjs` 推送到 `main` 時自動執行 `node build.mjs` 並提交更新後的靜態頁。

## 部署

整個資料夾就是網站，直接丟到 GitHub Pages、Cloudflare Pages 或任何靜態主機即可。
不需要上傳 `content/`、`build.mjs`、`studio.mjs`、`tools/`，但留著也無妨。

