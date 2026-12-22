/* 小说阅读器：设置、目录、书签、搜索、听书、手势与章节进度 */
import { $, store, toast, esc, fmtTime, todayKey, copyText, shareText, chapterUrl } from "./util.js";

const DEFAULT_SETTINGS = {fs: 19, lh: 19, gap: 11, mg: 22, br: 100, warm: 0, theme: "black", font: "serif", indent: true, rate: 10};
let settings = Object.assign({}, DEFAULT_SETTINGS, store.get("douququ-settings", {}));
export let progress = store.get("douququ-progress", null);
let marks = store.get("douququ-marks", []);
let stats = store.get("douququ-stats", {total: 0, days: {}});
let current = 0;
let barsOn = false;
let panelOpenedAt = 0;
let tapTimer = 0;
let lastTouchEndT = 0;
let barsChangedAt = 0;
let saveTimer = 0;
let actionPara = null;
const darkQuery = matchMedia("(prefers-color-scheme: dark)");

/* ---------- 外观设置 ---------- */

function effectiveTheme() {
  if (settings.theme !== "auto") return settings.theme;
  return darkQuery.matches ? "black" : "paper";
}

const THEME_NAMES = {auto: "跟随系统", black: "黑色", gray: "深灰", eye: "护眼", paper: "纸色"};
const THEME_COLORS = {black: "#000000", gray: "#1c1e22", eye: "#c7e8c7", paper: "#f4ecd8"};

function applySettings() {
  const theme = effectiveTheme();
  document.body.dataset.theme = theme;
  document.body.dataset.font = settings.font;
  const r = $("reader");
  r.style.fontSize = settings.fs + "px";
  r.style.lineHeight = settings.lh / 10;
  r.style.paddingLeft = settings.mg + "px";
  r.style.paddingRight = settings.mg + "px";
  r.style.setProperty("--gap", settings.gap / 10 + "em");
  r.style.setProperty("--indent", settings.indent ? "2em" : "0");
  $("dim").style.opacity = (100 - settings.br) / 130;
  $("warm").style.opacity = settings.warm / 220;
  $("fsRange").value = settings.fs;
  $("lhRange").value = settings.lh;
  $("gapRange").value = settings.gap;
  $("mgRange").value = settings.mg;
  $("brRange").value = settings.br;
  $("warmRange").value = settings.warm;
  $("rateRange").value = settings.rate;
  $("fsVal").textContent = settings.fs;
  $("lhVal").textContent = (settings.lh / 10).toFixed(1);
  $("gapVal").textContent = (settings.gap / 10).toFixed(1);
  $("mgVal").textContent = settings.mg;
  $("brVal").textContent = settings.br + "%";
  $("warmVal").textContent = settings.warm + "%";
  $("rateVal").textContent = (settings.rate / 10).toFixed(1) + "x";
  $("themeLabel").textContent = THEME_NAMES[settings.theme] || "";
  document.querySelectorAll(".swatch").forEach(b => b.classList.toggle("on", b.dataset.theme === settings.theme));
  document.querySelectorAll("#fontSeg button").forEach(b => b.classList.toggle("on", b.dataset.font === settings.font));
  $("indentSwitch").classList.toggle("on", settings.indent);
  $("themeColor").content = THEME_COLORS[theme] || "#000000";
  store.set("douququ-settings", settings);
}
if (darkQuery.addEventListener) darkQuery.addEventListener("change", applySettings);

/* ---------- 浮动栏与面板 ---------- */

function setBars(on) {
  barsOn = on;
  barsChangedAt = Date.now();
  $("topbar").classList.toggle("show", on);
  $("bottombar").classList.toggle("show", on);
}

export function closePanels() {
  $("drawer").classList.remove("show");
  $("sheet").classList.remove("show");
  $("actionSheet").classList.remove("show");
  $("scrim").classList.remove("show");
}

function openPanel(id) {
  clearTimeout(tapTimer);
  panelOpenedAt = Date.now();
  closePanels();
  $(id).classList.add("show");
  $("scrim").classList.add("show");
}

function openDrawer(pane) {
  openPanel("drawer");
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.pane === pane));
  document.querySelectorAll(".pane").forEach(p => p.classList.toggle("show", p.id === pane));
  if (pane === "paneToc") {
    const cur = document.querySelector(".toc-item.current");
    if (cur && cur.scrollIntoView) cur.scrollIntoView({block: "center"});
  }
  if (pane === "paneMarks") buildMarks();
  if (pane === "paneSearch") setTimeout(() => $("searchInput").focus(), 320);
}

/* ---------- 章节渲染与进度 ---------- */

function paras() {
  return Array.from(document.querySelectorAll("#content p, #content .gua, #content .pending"));
}

function chapterHTML(i) {
  const c = CHAPTERS[i];
  return '<h2 class="chapter-title">' + c.t + '</h2><div class="chapter-meta">第 ' + (i + 1) + ' / ' + CHAPTERS.length + ' 章 · 全书进度 ' + Math.round((i + 1) / CHAPTERS.length * 100) + '%</div>' + c.h;
}

function totalPercent() {
  if (!progress) return 0;
  return Math.min(100, Math.round((progress.ch + (progress.ratio || 0)) / CHAPTERS.length * 100));
}

function statsHTML() {
  return "<div><b>" + fmtTime(stats.days[todayKey()] || 0) + "</b><span>今日阅读</span></div>" +
    "<div><b>" + fmtTime(stats.total || 0) + "</b><span>累计阅读</span></div>" +
    "<div><b>" + totalPercent() + "%</b><span>全书进度</span></div>";
}

export function renderCover() {
  current = -1;
  $("content").innerHTML = '<div class="cover"><h1>救世主 2.0</h1><div class="sub">电 子 斗 蛐 蛐</div><div class="latest">更新至 ' + LATEST + '<br>共 ' + CHAPTERS.length + ' 章</div>' +
    '<div class="latest">点屏幕中间，弹出菜单</div>' +
    '<button class="go" id="startBtn">' + (progress ? "继续阅读" : "开始阅读") + '</button><br>' +
    '<button class="go2" id="latestBtn">直达最新章</button>' +
    '<div class="stats">' + statsHTML() + "</div></div>";
  $("endnav").style.display = "none";
  $("topChap").textContent = "更新至 " + LATEST;
  $("btnPrev").disabled = true;
  $("btnNext").disabled = false;
  $("startBtn").onclick = () => {
    if (progress) goChapter(progress.ch, progress.ratio, true);
    else goChapter(0, 0, false);
  };
  $("latestBtn").onclick = () => goChapter(CHAPTERS.length - 1, 0, false);
  window.scrollTo(0, 0);
  updateProgress();
}

function markSeen() {
  store.set("douququ-seen", CHAPTERS.length);
  $("updateBar").classList.remove("show");
}

export function goChapter(i, ratio, announce, paraIdx) {
  const dir = current >= 0 && i < current ? "slide-prev" : "slide-next";
  i = Math.max(0, Math.min(CHAPTERS.length - 1, i));
  stopSpeak(false);
  current = i;
  $("content").innerHTML = chapterHTML(i);
  $("content").classList.remove("slide-next", "slide-prev");
  void $("content").offsetWidth;
  $("content").classList.add(dir);
  $("endnav").style.display = "flex";
  $("endPrev").disabled = i === 0;
  $("endNext").disabled = i === CHAPTERS.length - 1;
  $("endNext").textContent = i === CHAPTERS.length - 1 ? "已是最新章" : "下一章";
  $("btnPrev").disabled = i === 0;
  $("btnNext").disabled = i === CHAPTERS.length - 1;
  $("topChap").textContent = CHAPTERS[i].t;
  document.title = CHAPTERS[i].t + " · 救世主 2.0";
  document.querySelectorAll(".toc-item").forEach((el, idx) => el.classList.toggle("current", idx === i));
  closePanels();
  paintMarks();
  try { history.replaceState(null, "", "#ch=" + (i + 1)); } catch (e) {}
  if (i === CHAPTERS.length - 1) markSeen();
  requestAnimationFrame(() => {
    if (paraIdx !== undefined && paraIdx !== null) {
      const el = paras()[paraIdx];
      if (el) {
        el.scrollIntoView({block: "center"});
        el.classList.add("flash");
        setTimeout(() => el.classList.remove("flash"), 1700);
      }
    } else {
      const h = document.documentElement;
      const max = h.scrollHeight - h.clientHeight;
      window.scrollTo(0, ratio ? max * ratio : 0);
    }
    updateProgress();
    saveProgress();
  });
  if (announce) toast("已回到 " + CHAPTERS[i].t);
}

function saveProgress() {
  if (current < 0) return;
  const h = document.documentElement;
  const max = h.scrollHeight - h.clientHeight;
  progress = {ch: current, ratio: max > 0 ? h.scrollTop / max : 0};
  store.set("douququ-progress", progress);
}

function updateProgress() {
  const h = document.documentElement;
  const max = h.scrollHeight - h.clientHeight;
  const p = max > 0 ? h.scrollTop / max : 0;
  $("progress").style.width = (p * 100) + "%";
}

function pageTurn(dir) {
  const h = document.documentElement;
  const max = h.scrollHeight - h.clientHeight;
  const step = h.clientHeight * 0.88;
  if (dir > 0 && h.scrollTop >= max - 4) {
    if (current < CHAPTERS.length - 1) goChapter(current + 1, 0, false);
    else toast("已是最新章，等下一章更新");
    return;
  }
  if (dir < 0 && h.scrollTop <= 4) {
    if (current > 0) goChapter(current - 1, 1, false);
    return;
  }
  window.scrollBy({top: dir * step, behavior: "smooth"});
}

function buildToc() {
  $("drawerSub").textContent = "共 " + CHAPTERS.length + " 章 · 更新至 " + LATEST;
  $("toc").innerHTML = CHAPTERS.map((c, i) =>
    '<button class="toc-item" data-i="' + i + '">' + c.t + (c.s ? "<small>" + c.s + "</small>" : "") + "</button>"
  ).join("");
  document.querySelectorAll(".toc-item").forEach(el => {
    el.onclick = () => goChapter(Number(el.dataset.i), 0, false);
  });
}

/* ---------- 书签 ---------- */

function paintMarks() {
  const set = new Set(marks.filter(m => m.ch === current).map(m => m.idx));
  paras().forEach((el, i) => el.classList.toggle("marked", set.has(i)));
}

function toggleMark(ch, idx, text) {
  const at = marks.findIndex(m => m.ch === ch && m.idx === idx);
  if (at >= 0) {
    marks.splice(at, 1);
    toast("已取消收藏");
  } else {
    marks.unshift({ch: ch, idx: idx, text: text.slice(0, 160), time: Date.now()});
    toast("已收藏此段");
  }
  store.set("douququ-marks", marks);
  paintMarks();
  buildMarks();
}

function buildMarks() {
  const box = $("marks");
  if (!marks.length) {
    box.innerHTML = '<div class="empty">还没有书签<br>长按或双击任意段落即可收藏</div>';
    return;
  }
  box.innerHTML = marks.map((m, i) =>
    '<div class="mark-item"><div class="mt">' + esc(CHAPTERS[m.ch] ? CHAPTERS[m.ch].t : "") + '</div><div class="mx">' + esc(m.text) + '</div>' +
    '<div class="ma"><button data-go="' + i + '">跳转</button><button data-del="' + i + '">删除</button></div></div>'
  ).join("");
  box.querySelectorAll("[data-go]").forEach(b => b.onclick = () => {
    const m = marks[Number(b.dataset.go)];
    goChapter(m.ch, 0, false, m.idx);
  });
  box.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
    marks.splice(Number(b.dataset.del), 1);
    store.set("douququ-marks", marks);
    buildMarks();
    paintMarks();
    toast("书签已删除");
  });
}

/* ---------- 全文搜索 ---------- */

const TEXTS = CHAPTERS.map(c => {
  const d = new DOMParser().parseFromString(c.h, "text/html");
  return Array.from(d.querySelectorAll("p, .gua, .pending")).map(el => el.textContent);
});
let searchTimer = 0;

function runSearch(q) {
  q = q.trim();
  const box = $("searchResults");
  if (!q) {
    $("searchMeta").textContent = "";
    box.innerHTML = '<div class="empty">输入人物名或关键词<br>全文 ' + CHAPTERS.length + ' 章一起搜</div>';
    return;
  }
  const hits = [];
  TEXTS.forEach((arr, ch) => arr.forEach((text, idx) => {
    if (text.includes(q)) hits.push({ch: ch, idx: idx, text: text});
  }));
  $("searchMeta").textContent = "找到 " + hits.length + " 处" + (hits.length > 80 ? "，只显示前 80 处" : "");
  if (!hits.length) {
    box.innerHTML = '<div class="empty">没有找到“' + esc(q) + '”</div>';
    return;
  }
  box.innerHTML = hits.slice(0, 80).map((h, i) => {
    const at = h.text.indexOf(q);
    const from = Math.max(0, at - 26);
    const snip = (from > 0 ? "…" : "") + h.text.slice(from, at + q.length + 42);
    const marked = esc(snip).split(esc(q)).join("<mark>" + esc(q) + "</mark>");
    return '<button class="hit" data-h="' + i + '"><small>' + esc(CHAPTERS[h.ch].t) + "</small>" + marked + "</button>";
  }).join("");
  box.querySelectorAll(".hit").forEach(b => b.onclick = () => {
    const h = hits[Number(b.dataset.h)];
    goChapter(h.ch, 0, false, h.idx);
  });
}

function shareChapter() {
  const i = current < 0 ? CHAPTERS.length - 1 : current;
  shareText("救世主 2.0", "《救世主 2.0》" + CHAPTERS[i].t, chapterUrl(i));
}

/* ---------- 听书 ---------- */

let speakState = {on: false, paused: false, ch: -1, idx: 0};

export function speakButtons() {
  const label = !speakState.on ? "听书朗读本章" : (speakState.paused ? "继续朗读" : "暂停朗读");
  $("btnListen").textContent = label;
  $("btnListenTop").textContent = !speakState.on ? "听书" : (speakState.paused ? "继续" : "暂停");
}

export function stopSpeak(announce) {
  if (window.speechSynthesis) speechSynthesis.cancel();
  speakState = {on: false, paused: false, ch: -1, idx: 0};
  document.querySelectorAll(".speaking").forEach(el => el.classList.remove("speaking"));
  speakButtons();
  if (announce) toast("已停止朗读");
}

function speakFrom(ch, idx) {
  if (!("speechSynthesis" in window)) {
    toast("这个浏览器不支持语音朗读");
    return;
  }
  speechSynthesis.cancel();
  speakState = {on: true, paused: false, ch: ch, idx: idx};
  speakButtons();
  speakNext();
}

function speakNext() {
  if (!speakState.on) return;
  const arr = TEXTS[speakState.ch] || [];
  if (speakState.idx >= arr.length) {
    if (speakState.ch < CHAPTERS.length - 1) {
      const next = speakState.ch + 1;
      goChapter(next, 0, false);
      speakState = {on: true, paused: false, ch: next, idx: 0};
      speakButtons();
      setTimeout(speakNext, 350);
    } else {
      stopSpeak(false);
      toast("朗读完了，已是最新章");
    }
    return;
  }
  const els = paras();
  document.querySelectorAll(".speaking").forEach(el => el.classList.remove("speaking"));
  const el = els[speakState.idx];
  if (el && speakState.ch === current) {
    el.classList.add("speaking");
    el.scrollIntoView({block: "center", behavior: "smooth"});
  }
  const u = new SpeechSynthesisUtterance(arr[speakState.idx]);
  u.lang = "zh-CN";
  u.rate = settings.rate / 10;
  const voice = speechSynthesis.getVoices().find(v => v.lang && v.lang.toLowerCase().startsWith("zh"));
  if (voice) u.voice = voice;
  u.onend = () => {
    if (!speakState.on || speakState.paused) return;
    speakState.idx += 1;
    speakNext();
  };
  u.onerror = () => {
    if (!speakState.on || speakState.paused) return;
    speakState.idx += 1;
    speakNext();
  };
  speechSynthesis.speak(u);
}

function toggleSpeak() {
  if (!speakState.on) {
    if (current < 0) goChapter(progress ? progress.ch : 0, progress ? progress.ratio : 0, false);
    setTimeout(() => speakFrom(current, 0), 80);
    toast("开始朗读，读完自动下一章");
    return;
  }
  if (speakState.paused) {
    speakState.paused = false;
    speechSynthesis.resume();
    if (!speechSynthesis.speaking && !speechSynthesis.pending) speakNext();
  } else {
    speakState.paused = true;
    speechSynthesis.pause();
  }
  speakButtons();
}

/* ---------- 段落操作菜单 ---------- */

function openAction(el) {
  const idx = paras().indexOf(el);
  if (idx < 0 || current < 0) return;
  actionPara = {ch: current, idx: idx, text: el.textContent};
  $("actionText").textContent = el.textContent;
  const has = marks.some(m => m.ch === current && m.idx === idx);
  $("actMark").textContent = has ? "取消收藏此段" : "收藏此段";
  openPanel("actionSheet");
}

function paraOf(e) {
  return e.target.closest ? e.target.closest("#content p, #content .gua, #content .pending") : null;
}

/* 点击/触摸这些区域时不触发阅读器手势 */
const GESTURE_IGNORE = "button, a, input, #bottombar, #topbar, #drawer, #sheet, #actionSheet, #scrim, #dramaView, #comicView, #comicNotice";

/* ---------- 初始化入口 ---------- */
export function initReader() {
  if ("speechSynthesis" in window) speechSynthesis.getVoices();
  /* ---------- 事件绑定 ---------- */

  $("btnToc").onclick = () => openDrawer("paneToc");
  $("btnSearch").onclick = () => openDrawer("paneSearch");
  $("btnMarks").onclick = () => openDrawer("paneMarks");
  $("btnSet").onclick = () => { $("sheetStats").innerHTML = statsHTML(); openPanel("sheet"); };
  $("btnPrev").onclick = () => { if (current > 0) goChapter(current - 1, 0, false); };
  $("btnNext").onclick = () => { if (current < 0) goChapter(0, 0, false); else if (current < CHAPTERS.length - 1) goChapter(current + 1, 0, false); };
  $("endPrev").onclick = () => { if (current > 0) goChapter(current - 1, 0, false); };
  $("endNext").onclick = () => { if (current < CHAPTERS.length - 1) goChapter(current + 1, 0, false); };
  $("btnShare").onclick = shareChapter;
  $("btnShare2").onclick = shareChapter;
  $("btnListen").onclick = toggleSpeak;
  $("btnListenTop").onclick = toggleSpeak;
  $("btnLatest").onclick = () => goChapter(CHAPTERS.length - 1, 0, false);
  $("scrim").onclick = () => { if (Date.now() - panelOpenedAt > 400) closePanels(); };
  document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => openDrawer(b.dataset.pane));
  $("searchInput").addEventListener("input", e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runSearch(e.target.value), 220);
  });

  const bindRange = (id, key) => {
    $(id).oninput = e => {
      settings[key] = Number(e.target.value);
      applySettings();
    };
  };
  bindRange("fsRange", "fs");
  bindRange("lhRange", "lh");
  bindRange("gapRange", "gap");
  bindRange("mgRange", "mg");
  bindRange("brRange", "br");
  bindRange("warmRange", "warm");
  bindRange("rateRange", "rate");

  document.querySelectorAll("[data-step]").forEach(b => b.onclick = () => {
    const parts = b.dataset.step.split(":");
    settings[parts[0]] = Math.max(13, Math.min(40, settings[parts[0]] + Number(parts[1])));
    applySettings();
  });
  document.querySelectorAll(".swatch").forEach(b => b.onclick = () => { settings.theme = b.dataset.theme; applySettings(); });
  document.querySelectorAll("#fontSeg button").forEach(b => b.onclick = () => { settings.font = b.dataset.font; applySettings(); });
  $("indentSwitch").onclick = () => { settings.indent = !settings.indent; applySettings(); };

  $("actMark").onclick = () => { if (actionPara) toggleMark(actionPara.ch, actionPara.idx, actionPara.text); closePanels(); };
  $("actCopy").onclick = () => { if (actionPara) copyText(actionPara.text, "段落已复制"); closePanels(); };
  $("actShare").onclick = () => {
    if (actionPara) shareText("救世主", actionPara.text + " ——《救世主 2.0》" + CHAPTERS[actionPara.ch].t, chapterUrl(actionPara.ch));
    closePanels();
  };
  $("actListen").onclick = () => { if (actionPara) speakFrom(actionPara.ch, actionPara.idx); closePanels(); };
  $("actCancel").onclick = closePanels;

  /* ---------- 阅读手势：点击翻页、长按/双击收藏、左右滑动翻页 ---------- */

  let touchX = 0, touchY = 0, touchT = 0, moved = false, longTimer = 0, longFired = false, lastTapT = 0, lastTapEl = null;

  document.addEventListener("touchstart", e => {
    const t = e.changedTouches[0];
    touchX = t.clientX;
    touchY = t.clientY;
    touchT = Date.now();
    moved = false;
    longFired = false;
    const el = paraOf(e);
    clearTimeout(longTimer);
    if (e.target.closest && e.target.closest(GESTURE_IGNORE)) clearTimeout(tapTimer);
    if (el && current >= 0) {
      longTimer = setTimeout(() => {
        if (!moved) {
          longFired = true;
          if (navigator.vibrate) navigator.vibrate(12);
          openAction(el);
        }
      }, 520);
    }
  }, {passive: true});

  document.addEventListener("touchmove", e => {
    const t = e.changedTouches[0];
    if (Math.abs(t.clientX - touchX) > 12 || Math.abs(t.clientY - touchY) > 12) {
      moved = true;
      clearTimeout(longTimer);
    }
  }, {passive: true});

  document.addEventListener("touchend", e => {
    clearTimeout(longTimer);
    lastTouchEndT = Date.now();
    if (longFired) { e.preventDefault(); return; }
    const t = e.changedTouches[0];
    const dx = t.clientX - touchX;
    const dy = t.clientY - touchY;
    const panelOpen = $("drawer").classList.contains("show") || $("sheet").classList.contains("show") || $("actionSheet").classList.contains("show");
    if (!panelOpen && current >= 0 && Math.abs(dx) > 72 && Math.abs(dy) < 56 && Date.now() - touchT < 600) {
      e.preventDefault();
      clearTimeout(tapTimer);
      pageTurn(dx < 0 ? 1 : -1);
      return;
    }
    if (moved || Date.now() - touchT > 350) return;
    if (panelOpen) return;
    if (e.target.closest(GESTURE_IGNORE)) return;
    e.preventDefault();
    const el = paraOf(e);
    const now = Date.now();
    if (el && current >= 0 && lastTapEl === el && now - lastTapT < 280) {
      lastTapT = 0;
      lastTapEl = null;
      toggleMark(current, paras().indexOf(el), el.textContent);
      return;
    }
    lastTapT = now;
    lastTapEl = el;
    clearTimeout(tapTimer);
    tapTimer = setTimeout(() => {
      if (lastTapT !== now) return;
      const w = window.innerWidth;
      if (current < 0) { setBars(!barsOn); return; }
      if (t.clientX < w * 0.3) pageTurn(-1);
      else if (t.clientX > w * 0.7) pageTurn(1);
      else setBars(!barsOn);
    }, 260);
  }, {passive: false});

  document.addEventListener("click", e => {
    if (Date.now() - lastTouchEndT < 800) return;
    if (e.target.closest(GESTURE_IGNORE)) return;
    const w = window.innerWidth;
    if (current < 0) { setBars(!barsOn); return; }
    if (e.clientX < w * 0.3) pageTurn(-1);
    else if (e.clientX > w * 0.7) pageTurn(1);
    else setBars(!barsOn);
  });

  document.addEventListener("dblclick", e => {
    if (Date.now() - lastTouchEndT < 800) return;
    const el = paraOf(e);
    if (el && current >= 0) toggleMark(current, paras().indexOf(el), el.textContent);
  });

  /* 滚动时更新顶部进度条，并延迟保存进度 */
  addEventListener("scroll", () => {
    updateProgress();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveProgress, 400);
  }, {passive: true});
  addEventListener("beforeunload", () => { saveProgress(); stopSpeak(false); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) saveProgress(); });

  /* ---------- 初始化 ---------- */
  applySettings();
  buildToc();
  buildMarks();
  runSearch("");

  /* 阅读时长统计：页面可见且正在看正文时每 5 秒记一次 */
  setInterval(() => {
    if (document.hidden || current < 0) return;
    stats.total = (stats.total || 0) + 5;
    const k = todayKey();
    stats.days[k] = (stats.days[k] || 0) + 5;
    store.set("douququ-stats", stats);
  }, 5000);
}
