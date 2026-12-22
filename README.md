# 救世主 2.0 · 电子斗蛐蛐

一个纯静态的 PWA（不用安装依赖、不用构建），上传到静态托管（如 GitHub Pages）就能用，手机可以「添加到主屏幕」离线看。

## 里面有什么

| 功能 | 说明 |
| --- | --- |
| 小说阅读器 | 章节阅读、目录、书签、全文搜索、听书朗读、阅读设置（字号/行距/主题/字体等）、手势翻页 |
| 漫画阅读器 | 条漫 / 翻页两种模式、双指缩放、进度条拖动、目录切书、新章节自动提示与增量同步 |
| 短剧电视 | 复古电视机界面，按分片下载解码播放 mp4，换台、音量、电源开关 |
| 离线能力 | Service Worker 缓存页面壳资源；漫画/视频分片不进缓存，避免撑爆手机存储 |

## 目录结构

```
index.html             页面骨架 + 内嵌内容数据（小说章节、短剧列表、漫画书目）
styles.css             全部样式
js/
  util.js              通用工具：存储、提示条、转义、格式化、分享、base64 解码
  reader.js            小说阅读器（initReader）
  drama.js             短剧电视（initDrama）
  comic.js             漫画阅读器（initComic）
  app.js               唯一入口：调用各模块初始化，处理更新提示、恢复进度、注册 Service Worker
scripts/
  check.mjs            项目自检（零依赖）
sw.js                  Service Worker（离线缓存）
manifest.webmanifest   PWA 清单
icon.svg              图标
comic/                 漫画图片（base64 分片 .txt）
drama/                 短剧视频（base64 分片 .txt）
comic-manifest.json    漫画内容清单，用于检查更新
```

## 内容数据怎么更新

`index.html` 里有一段单独的 `<script>`，只放数据，每个变量占一行：

```js
const CHAPTERS = [...];      // 小说章节正文
const LATEST = "...";        // 最新章节标题（封面/更新提示用）
const DRAMA = [...];         // 短剧列表
const COMIC = [...];         // 旧版漫画字段（保留兼容，页面不再使用）
const COMIC_BOOKS = [...];   // 漫画书目和章节
const COMIC_VERSION = "..."; // 漫画版本号，和 comic-manifest.json 的 version 对应
```

内容更新脚本只需要替换这几行，不用动其它代码。改完数据后把 `sw.js` 里的 `CACHE` 版本号改一下（随便换个新字符串），让老用户的离线缓存刷新。

## 本地预览与检查

```bash
python -m http.server 8000     # 或 npm run serve
# 浏览器打开 http://127.0.0.1:8000/

npm run check                  # 自检：数据行、分片文件、离线清单、模块引用、语法
```

Service Worker 和 ES Modules 都要求通过 `http://localhost` 或 HTTPS 访问，不能直接双击打开文件。

## 架构约定

- **零依赖、零构建**：浏览器原生 ES Modules，`index.html` 只加载 `js/app.js` 一个入口。
- **模块边界**（import 关系）：
  - `util.js`：纯工具，不依赖其它模块。
  - `reader.js`：小说阅读器，依赖 `util.js`；对外提供 `initReader`、`goChapter`、`renderCover`、`speakButtons`、`closePanels`、`stopSpeak`、`progress`。
  - `drama.js`：短剧电视，依赖 `util.js`、`reader.js`（复用关闭面板、停止朗读），对外提供 `initDrama`。
  - `comic.js`：漫画阅读器，依赖 `util.js`，对外提供 `initComic`、`openComic`、`checkComicUpdate`。
  - `app.js`：入口，只做组装和启动流程，不写业务逻辑。
- **数据来源**：`CHAPTERS`、`LATEST`、`DRAMA`、`COMIC_BOOKS`、`COMIC_VERSION` 由 `index.html` 的内联脚本定义（内容更新脚本维护），模块里直接读取，不要改成 `import`。
- **模块初始化**：每个模块把事件绑定和初始化收在 `initXxx()` 里，由 `app.js` 按需调用，模块加载本身不产生界面副作用。
- 新增或改名静态文件时，同步更新 `sw.js` 的 `SHELL` 列表；`npm run check` 会校验。
- 漫画/短剧的 `.txt` 分片请求在 Service Worker 里直接放行，不要加回缓存。
- 每次发版前跑一遍 `npm run check`；改动 `index.html` 数据结构时同步更新 `scripts/check.mjs` 的校验规则。
