#!/usr/bin/env node
/*
 * 项目自检（零依赖）：
 *   1. index.html 内嵌内容数据行存在、是合法 JSON、关键字段齐全
 *   2. 漫画/短剧清单引用的分片 .txt 文件都存在
 *   3. COMIC_VERSION 与 comic-manifest.json 版本一致
 *   4. sw.js 的离线缓存清单与磁盘文件同步
 *   5. 各模块 import 的相对路径存在
 *   6. 所有 JS 文件语法正确
 * 用法：npm run check（或 node scripts/check.mjs）
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
const fail = msg => errors.push(msg);

function read(rel) {
  const p = join(root, rel);
  return existsSync(p) ? readFileSync(p, "utf8") : null;
}

function chunkFiles(src, n) {
  const files = [];
  for (let i = 0; i < (n || 1); i++) files.push(`${src}.${String(i).padStart(2, "0")}.txt`);
  return files;
}

/* ---------- 1. index.html 内嵌数据 ---------- */
const html = read("index.html") ?? "";
const inlineScripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
  .map(m => m[1])
  .filter(s => s.trim());
if (inlineScripts.length !== 1) fail(`index.html 应只有 1 个内嵌数据脚本，实际 ${inlineScripts.length} 个`);
const dataSrc = inlineScripts[0] || "";

const data = {};
for (const name of ["CHAPTERS", "LATEST", "DRAMA", "COMIC", "COMIC_BOOKS", "COMIC_VERSION"]) {
  const prefix = `const ${name} = `;
  const line = dataSrc.split("\n").find(l => l.startsWith(prefix) && l.endsWith(";"));
  if (!line) {
    fail(`index.html 缺少数据行：${prefix}...;`);
    continue;
  }
  try {
    data[name] = JSON.parse(line.slice(prefix.length, -1));
  } catch (e) {
    fail(`index.html 数据行 ${name} 不是合法 JSON：${e.message}`);
  }
}

if (Array.isArray(data.CHAPTERS)) {
  if (!data.CHAPTERS.length) fail("CHAPTERS 为空");
  data.CHAPTERS.forEach((c, i) => {
    if (typeof c.t !== "string" || typeof c.h !== "string") fail(`CHAPTERS[${i}] 缺少标题 t 或正文 h`);
  });
} else if (data.CHAPTERS !== undefined) {
  fail("CHAPTERS 应为数组");
}

const comicPages = [];
if (Array.isArray(data.COMIC_BOOKS)) {
  for (const book of data.COMIC_BOOKS) {
    if (typeof book.id !== "string" || typeof book.title !== "string") fail("COMIC_BOOKS 里有书目缺少 id/title");
    if (!Array.isArray(book.chapters)) fail(`漫画书 ${book.id} 缺少 chapters`);
    for (const chap of book.chapters || []) {
      for (const pg of chap.pages || []) {
        if (typeof pg.src !== "string") {
          fail(`漫画书 ${book.id} 有页缺少 src`);
          continue;
        }
        comicPages.push(pg);
      }
    }
  }
} else if (data.COMIC_BOOKS !== undefined) {
  fail("COMIC_BOOKS 应为数组");
}

const dramaItems = Array.isArray(data.DRAMA) ? data.DRAMA : [];

/* ---------- 2. 分片文件存在 ---------- */
for (const pg of comicPages) {
  for (const f of chunkFiles(pg.src, pg.n)) {
    if (!existsSync(join(root, f))) fail(`漫画分片缺失：${f}`);
  }
}
for (const d of dramaItems) {
  if (typeof d.src !== "string" || !d.n) continue;
  for (const f of chunkFiles(d.src, d.n)) {
    if (!existsSync(join(root, f))) fail(`短剧分片缺失：${f}`);
  }
}

/* ---------- 3. 漫画版本与清单一致 ---------- */
const manifestText = read("comic-manifest.json");
if (!manifestText) {
  fail("缺少 comic-manifest.json");
} else {
  try {
    const manifest = JSON.parse(manifestText);
    if (data.COMIC_VERSION !== undefined && manifest.version !== data.COMIC_VERSION) {
      fail(`COMIC_VERSION 与 comic-manifest.json 不一致：index.html=${data.COMIC_VERSION}，manifest=${manifest.version}`);
    }
  } catch (e) {
    fail(`comic-manifest.json 不是合法 JSON：${e.message}`);
  }
}

/* ---------- 4. sw.js 离线缓存清单与实际文件同步 ---------- */
const sw = read("sw.js") ?? "";
const shellMatch = sw.match(/const SHELL = \[([\s\S]*?)\];/);
if (!shellMatch) {
  fail("sw.js 缺少 SHELL 列表");
} else {
  const shell = [...shellMatch[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  for (const f of shell) {
    if (f === "./") continue;
    if (!existsSync(join(root, f))) fail(`sw.js SHELL 里的文件不存在：${f}`);
  }
  const jsDir = join(root, "js");
  if (existsSync(jsDir)) {
    for (const f of readdirSync(jsDir).filter(f => f.endsWith(".js"))) {
      if (!shell.includes(`./js/${f}`)) fail(`js/${f} 没有加入 sw.js 的 SHELL，离线时会失效`);
    }
  }
  for (const m of html.matchAll(/(?:href|src)="\.\/([^"]+)"/g)) {
    if (!shell.includes(`./${m[1]}`)) fail(`index.html 引用的 ./${m[1]} 没有加入 sw.js 的 SHELL`);
  }
}

/* ---------- 5. 模块 import 路径存在 ---------- */
const jsFiles = existsSync(join(root, "js"))
  ? readdirSync(join(root, "js")).filter(f => f.endsWith(".js"))
  : [];
for (const f of jsFiles) {
  const src = read(`js/${f}`) ?? "";
  for (const m of src.matchAll(/from\s+"(\.[^"]+)"/g)) {
    if (!existsSync(join(root, "js", m[1]))) fail(`js/${f} 引用了不存在的模块：${m[1]}`);
  }
}

/* ---------- 6. 语法检查 ---------- */
for (const f of [...jsFiles.map(f => `js/${f}`), "sw.js", "scripts/check.mjs"]) {
  const res = spawnSync(process.execPath, ["--check", join(root, f)], {encoding: "utf8"});
  if (res.status !== 0) fail(`语法错误：${f}\n${(res.stderr || "").trim()}`);
}

/* ---------- 结果 ---------- */
if (errors.length) {
  console.error(`检查未通过（${errors.length} 项）：\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
const chapterCount = Array.isArray(data.CHAPTERS) ? data.CHAPTERS.length : 0;
const bookCount = Array.isArray(data.COMIC_BOOKS) ? data.COMIC_BOOKS.length : 0;
console.log(`检查通过：小说 ${chapterCount} 章，漫画 ${bookCount} 本 ${comicPages.length} 页，短剧 ${dramaItems.length} 集`);
