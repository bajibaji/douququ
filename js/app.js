/* 启动入口：初始化各模块，处理更新提示、恢复阅读进度、注册 Service Worker */
import { $, store, toast, esc } from "./util.js";
import { initReader, goChapter, renderCover, speakButtons, progress } from "./reader.js";
import { initDrama } from "./drama.js";
import { initComic, openComic } from "./comic.js";

initReader();
initDrama();
initComic();

/* 新章节提示条 */
const seen = store.get("douququ-seen", null);
if (seen !== null && CHAPTERS.length > seen) {
  const bar = $("updateBar");
  bar.innerHTML = "有新章更新：" + esc(LATEST) + '<button id="updateGo">看最新章</button>';
  bar.classList.add("show");
  $("updateGo").onclick = () => goChapter(CHAPTERS.length - 1, 0, false);
  setTimeout(() => toast("更新了 " + (CHAPTERS.length - seen) + " 章：" + LATEST), 600);
} else if (seen === null) {
  store.set("douququ-seen", CHAPTERS.length);
}

/* 有章节锚点：直达该章；有进度：续读；否则显示封面 */
const hashMatch = location.hash.match(/ch=(\d+)/);
if (hashMatch) {
  const target = Math.max(0, Math.min(CHAPTERS.length - 1, Number(hashMatch[1]) - 1));
  goChapter(target, 0, false);
} else if (progress && progress.ch >= 0 && progress.ch < CHAPTERS.length) {
  goChapter(progress.ch, progress.ratio || 0, false);
  setTimeout(() => toast("继续读 " + CHAPTERS[progress.ch].t), 500);
} else {
  renderCover();
}
speakButtons();

/* 没有指定章节时默认直接进漫画 */
if (!hashMatch) openComic();

/* 第一次用章节链接进入时提示手势 */
if (hashMatch && !store.get("douququ-hint2", false)) {
  store.set("douququ-hint2", true);
  setTimeout(() => {
    $("hint").classList.add("show");
    setTimeout(() => $("hint").classList.remove("show"), 2400);
  }, 700);
}

/* 离线缓存 */
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").then(reg => {
    if (reg.update) reg.update();
  }).catch(() => {});
}
