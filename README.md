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
  reader.js            小说阅读器
  drama.js             短剧电视
  comic.js             漫画阅读器
  app.js               启动流程：更新提示、恢复进度、注册 Service Worker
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

## 本地预览

```bash
python -m http.server 8000
# 浏览器打开 http://127.0.0.1:8000/
```

Service Worker 只在 `http://localhost` 或 HTTPS 下生效。

## 开发约定

- 零依赖、零构建，直接用浏览器打开就能调试。
- 脚本按 `util.js → reader.js → drama.js → comic.js → app.js` 的顺序加载，共享全局作用域，新增模块时注意依赖顺序。
- 新增或改名静态文件时，记得同步更新 `sw.js` 的 `SHELL` 列表。
- 漫画/短剧的 `.txt` 分片请求在 Service Worker 里直接放行，不要加回缓存。
