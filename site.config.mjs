// 網站設定。改這裡就好，不需要動 build.mjs。
// 所有文字都是純文字，產生器會自動跳脫 HTML。

export default {
  // 正式網址，用在 RSS 與 canonical。結尾不要加斜線。
  url: 'https://zack.siiway.org',
  // 網站以前放的路徑。這底下的舊網址會自動轉到新網址，舊連結才不會壞。留空就不產生。
  movedFrom: '/zackzheng-site',
  // 舊部落格搬到的位置。它以前的網址（/posts/…、/about/ 等）會轉過去。
  oldBlog: 'https://zackzheng1121.github.io/zackzheng1121-fwari',

  name: 'Zack Zheng',
  author: 'Zack Zheng',
  description: {
    zh: 'Zack Zheng 的個人網站與部落格。網路安全、CTF、小工具與遊戲。',
    en: 'Personal site and blog of Zack Zheng. Security, CTFs, small tools and games.',
  },

  github: 'https://github.com/zackzheng1121',
  githubHandle: 'zackzheng1121',
  // 想公開 email 再填，例如 'hi@example.com'。留空就不顯示。
  email: 'zackzheng.1121@gmail.com',
  // Discord 使用者名稱。留空就不顯示；點一下會複製。
  discord: 'zackzheng_online',
  // 其他連結，會出現在聯絡區塊與頁尾。
  links: [
    { label: { zh: '舊部落格', en: 'Previous blog' }, href: 'https://zackzheng1121.github.io/zackzheng1121-fwari/' },
  ],

  since: 2025,

  // 文章留言（giscus，存在 GitHub Discussions）。
  // repoId、categoryId 到 https://giscus.app 填入 repo 後就會顯示。兩個都填了才會出現留言區。
  comments: {
    repo: 'zackzheng1121/zackzheng-site',
    repoId: 'R_kgDOWAWlGA',
    category: 'Announcements',
    categoryId: 'DIC_kwDOWAWlGM4DMTvV',
  },

  // 分類與標籤的英文顯示名稱。沒列到的會直接顯示原名。
  categories: {
    '網路安全': 'Security',
    '開發': 'Development',
    '筆記': 'Notes',
  },
  tags: {
    '筆記': 'Notes',
    '遊戲': 'Games',
    '逆向': 'Reversing',
    '資安': 'Infosec',
    '營隊': 'Camp',
  },

  // 文章頂部的淡化背景圖。文章 frontmatter 有 cover 就用 cover，沒有就用這張。留空就不顯示。
  defaultCover: '/assets/img/ais3-2026.jpg',

  homePostCount: 4,
  feedPostCount: 20,

  // 主頁文案
  home: {
    eyebrow: {
      zh: '學生 · CTF 選手 · 開發者 · 台灣',
      en: 'Student · CTF player · Developer · Taiwan',
    },
    // 「重新定義 ___」句式：lead 正常色，rest 淡色。
    title: {
      // words：rest 會用打字效果輪流換成這些詞（第一個是沒有 JS 時顯示的）。不想要動畫就刪掉 words。
      zh: { lead: '重新定義', rest: '紀錄。', words: ['紀錄。', '解題。', '拆解。', '資安。', '學習。', '好奇心。', '遊戲。'] },
      en: { lead: 'Redefining', rest: 'the record.', words: ['the record.', 'the solve.', 'the breakdown.', 'security.', 'learning.', 'curiosity.', 'the game.'] },
    },
    lede: {
      zh: '我在這裡寫下解題、拆解與製作的過程。網路安全為主。偶爾是工具與遊戲。',
      en: 'Notes on solving, taking apart, and building. Mostly security. Sometimes tools and games.',
    },
    about: [
      {
        zh: '我是 Zack，台灣的學生。打 CTF，寫一點程式，也玩很多遊戲。',
        en: "I'm Zack, a student in Taiwan. I play CTFs, write a bit of code, and play a lot of games.",
      },
      {
        zh: 'Python 和 C# 寫得最多，C++ 會一點。成分有點複雜，自己也說不太清楚。',
        en: 'Mostly Python and C#, a little C++. A mixed bag, honestly. Even I am not sure how to sum it up.',
      },
      {
        zh: '喜歡把東西拆開來看：網頁、執行檔、封包，還有出題者藏起來的謎。拆不回去的時候比較多。',
        en: 'I like taking things apart: web apps, binaries, packet captures, and the puzzles people hide in them. Putting them back together goes less well.',
      },
      {
        zh: '這裡是我的筆記本。寫得慢，偶爾寫錯，發現了就改。GitHub 上很多 repo 是以前亂 fork 的，別太認真看。',
        en: 'This is my notebook. Slow to write, sometimes wrong, fixed when I notice. Many repos on my GitHub are old forks. Do not read too much into them.',
      },
    ],
    facts: [
      { k: { zh: '所在', en: 'Based in' }, v: { zh: '台灣', en: 'Taiwan' } },
      { k: { zh: '身分', en: 'Role' }, v: { zh: '學生、CTF 選手、開發者', en: 'Student, CTF player, developer' } },
      { k: { zh: '常寫', en: 'Writes' }, v: { zh: 'Python · C# · C++', en: 'Python · C# · C++' } },
      { k: { zh: '主題', en: 'Focus' }, v: { zh: '網路安全', en: 'Security' } },
    ],
    interests: [
      {
        title: { zh: 'Web 漏洞', en: 'Web exploitation' },
        body: {
          zh: '從請求開始讀。找出伺服器沒想到的那一種輸入。',
          en: 'Read the request first. Find the input the server did not expect.',
        },
      },
      {
        title: { zh: '逆向工程', en: 'Reverse engineering' },
        body: {
          zh: '反組譯，下斷點，重建邏輯。答案通常在比較指令附近。',
          en: 'Disassemble, break, rebuild the logic. The answer is usually near a compare.',
        },
      },
      {
        title: { zh: '數位取證', en: 'Forensics' },
        body: {
          zh: '封包、記憶體映像、被刪掉的檔案。證據不說謊。只是很安靜。',
          en: 'Packets, memory images, deleted files. Evidence does not lie. It is just quiet.',
        },
      },
      {
        title: { zh: '謎題型 CTF', en: 'Puzzle CTFs' },
        body: {
          zh: '沒有固定題型。靠觀察，靠耐心，偶爾靠運氣。',
          en: 'No fixed format. Observation, patience, and some luck.',
        },
      },
      {
        title: { zh: '小工具與遊戲', en: 'Tools and games' },
        body: {
          zh: '解題時順手寫的腳本。有些長成工具，有些長成遊戲。',
          en: 'Scripts written mid-solve. Some become tools. Some become games.',
        },
      },
      {
        title: { zh: '一天一 CTF', en: 'One CTF a day' },
        body: {
          zh: '每天一題。不求快。只求不停。',
          en: 'One challenge a day. Not fast. Just steady.',
        },
      },
    ],
    // ---------- 成就 ----------
    // 文字都可以改。note 是小字註記，留空就不顯示。year 不知道就留空。
    achievements: {
      competitions: [
        {
          title: { zh: '2026 北區技職聯盟資安與程式設計競賽', en: '2026 Northern Vocational Alliance Security & Programming Contest' },
          detail: { zh: '資安學科競賽', en: 'Security theory track' },
          result: { zh: '第一名', en: '1st place' },
          year: '2026',
        },
        {
          title: { zh: 'CyberSpace', en: 'CyberSpace' },
          detail: { zh: '團隊：駭客幽靈', en: 'Team: 駭客幽靈 (Hacker Ghost)' },
          result: { zh: '第三名', en: '3rd place' },
          year: '2025',
        },
      ],
      // 營隊與活動。url 可以連到心得文章（站內用 'blog/xxx.html'），留空就不連。
      camps: [
        {
          title: { zh: 'AIS3 2026', en: 'AIS3 2026' },
          detail: { zh: '新型態資安暑期課程 · 主辦：教育部跨領域資通訊安全人才培育計畫', en: 'Advanced Information Security Summer School · Organized by the MOE Cybersecurity Talent Program' },
          result: { zh: '參加', en: 'Participant' },
          year: '2026',
          url: 'blog/2026-07-19-ais3-2026.html',
        },
        {
          title: { zh: '一日資安體驗營 2026', en: 'One-Day Cybersecurity Camp 2026' },
          detail: { zh: '台北場', en: 'Taipei' },
          result: { zh: '參加', en: 'Participant' },
          year: '2026',
          url: '',
        },
      ],
      certifications: [
        { title: { zh: '網路架設 丙級技術士', en: 'Network Installation, Level C' }, issuer: { zh: '勞動部', en: 'Ministry of Labor, Taiwan' } },
        { title: { zh: '工業電子 丙級技術士', en: 'Industrial Electronics, Level C' }, issuer: { zh: '勞動部', en: 'Ministry of Labor, Taiwan' } },
        { title: { zh: '電腦硬體裝修 丙級技術士', en: 'Computer Hardware Repair, Level C' }, issuer: { zh: '勞動部', en: 'Ministry of Labor, Taiwan' } },
        { title: { zh: 'iPAS 資訊安全工程師 初級', en: 'iPAS Information Security Engineer, Associate' }, issuer: { zh: '經濟部', en: 'Ministry of Economic Affairs, Taiwan' } },
        { title: { zh: 'ITS Cybersecurity', en: 'IT Specialist: Cybersecurity' }, issuer: { zh: 'Certiport', en: 'Certiport' } },
      ],
      ctf: {
        profile: 'https://ctftime.org/user/263153',
        note: {
          zh: 'HITCON 是跟二十個人一起打的。說實話我沒什麼貢獻，大部分時間在看別人解題。',
          en: 'HITCON was a team of twenty. Honestly, I did not contribute much. I spent most of it watching others solve.',
        },
        events: [
          {
            title: 'HITCON CTF 2026',
            url: 'https://ctftime.org/event/3340',
            team: '世界上最難測量的東西，你，因為是難量',
            teamUrl: 'https://ctftime.org/team/452411',
            teamNote: { zh: '隊名是諧音梗。念快一點就懂了。', en: 'The team name is a Chinese pun. It does not survive translation.' },
            result: { zh: '第 121 名', en: '121st' },
          },
        ],
        teams: [
          { name: '0xD34DB33F.top', url: 'https://ctftime.org/team/440429', note: { zh: '跟朋友組的小隊', en: 'A small team with friends' } },
        ],
      },
      opensource: {
        note: {
          zh: '大部分是繁體中文翻譯。看到好用的工具沒有繁中，就順手補上。',
          en: 'Mostly Traditional Chinese translations. When a good tool has no zh-TW, I fill it in.',
        },
        projects: [
          { repo: 'meetrevision/revision-tool', what: { zh: '繁體中文翻譯，從 2023 年一路補到現在', en: 'Traditional Chinese translation, kept up since 2023' }, merged: 6, since: '2023' },
          { repo: 'MCSManager/MCSManager', what: { zh: '改善繁體中文翻譯', en: 'Improved Traditional Chinese translation' }, merged: 1, since: '2026' },
          { repo: 'owenliu0924/Miyoria', what: { zh: '調整 AI 角色的說話方式，讓她像朋友而不是助理', en: 'Made the AI persona talk like a friend, not an assistant' }, merged: 1, since: '2026' },
          { repo: 'MCSLTeam/MCServerLauncher.Translations', what: { zh: '繁體中文語系檔', en: 'Traditional Chinese locale' }, merged: 1, since: '2025' },
          { repo: '87owo/PYAS', what: { zh: '加入中文介面', en: 'Added a Chinese interface' }, merged: 1, since: '2024' },
        ],
      },
    },

    contact: {
      zh: '想聊題目、合作或指正文章，GitHub 最快。',
      en: 'For challenges, collaboration, or corrections, GitHub is the fastest way.',
    },
  },
};
