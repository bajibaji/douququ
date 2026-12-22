/* 漫画阅读器：条漫/翻页双模式、缩放拖拽、进度条、目录与增量更新 */
import { $, toast, esc, base64ToBlobUrl } from "./util.js";

const COMIC_NEAR = 3;        // 当前页前后保留已载入的页数（手机内存有限，别开太大）
const COMIC_IMAGE_TYPE = "image/webp";
const COMIC_DEFAULT_BOOK = "kongxiang";

/* ---------- 状态 ---------- */

const comicCache = {};       // 页地址 -> Blob URL（远页会释放，切书时清空）
const comicPending = {};     // 页地址 -> 正在下载的 Promise，避免重复请求
let comicBuilt = false;
let comicStarted = false;
let comicTotal = 0;
let comicObserver = null;
let comicFlatCache = null;   // 扁平页表缓存，comicData 引用变化时重建
let comicFlatSource = null;

let comicBooks = COMIC_BOOKS;
let comicBookId = COMIC_DEFAULT_BOOK;
try {
  if (localStorage.getItem("douququComicBookMigrated")) {
    comicBookId = localStorage.getItem("douququComicBook") || COMIC_DEFAULT_BOOK;
  } else {
    const legacy = localStorage.getItem("douququComicBook");
    if (legacy && legacy !== "jiushizhu") comicBookId = legacy;
    localStorage.setItem("douququComicBook", comicBookId);
    localStorage.setItem("douququComicBookMigrated", "1");
  }
} catch (e) {}
if (!comicBooks.some(b => b.id === comicBookId)) {
  comicBookId = comicBooks.some(b => b.id === COMIC_DEFAULT_BOOK) ? COMIC_DEFAULT_BOOK : comicBooks[0].id;
}

function comicBook() {
  return comicBooks.find(b => b.id === comicBookId) || comicBooks[0];
}

let comicData = comicBook().chapters;
let comicVersion = COMIC_VERSION;
let comicChecking = false;
let comicDismissedVersion = "";
let comicNoticeTimer = 0;
let comicNoticeVersion = "";
try { comicDismissedVersion = sessionStorage.getItem("douququComicDismissed") || ""; } catch (e) {}
let comicNoticeTarget = null;
let comicNoticeReload = false;
let comicMode = "strip";
let comicIndex = 0;
let comicBarsTimer = 0;
let comicZoom = 1;
let comicZoomX = 0;
let comicZoomY = 0;
try {
  comicMode = localStorage.getItem("douququComicMode") === "paged" ? "paged" : "strip";
  comicIndex = Math.max(0, Number(localStorage.getItem("douququComicPos-" + comicBookId) || (comicBookId === "jiushizhu" ? localStorage.getItem("douququComicPos") : 0)) || 0);
} catch (e) {}

/* 把章节数组摊平成 [{pg, ci, pi}] */
function comicFlatOf(chapters) {
  const flat = [];
  chapters.forEach((chap, ci) => (chap.pages || []).forEach((pg, pi) => flat.push({pg: pg, ci: ci, pi: pi})));
  return flat;
}

function comicFlat() {
  if (comicFlatSource !== comicData) {
    comicFlatSource = comicData;
    comicFlatCache = comicFlatOf(comicData);
  }
  return comicFlatCache;
}

function comicChapterStart(ci) {
  let start = 0;
  for (let i = 0; i < ci && i < comicData.length; i++) start += (comicData[i].pages || []).length;
  return start;
}

/* ---------- 页面解码与加载队列 ---------- */

async function comicPageUrl(pg) {
  if (comicCache[pg.src]) return comicCache[pg.src];
  if (comicPending[pg.src]) return comicPending[pg.src];
  comicPending[pg.src] = (async () => {
    const parts = await Promise.all(Array.from({length: pg.n}, (_, i) =>
      fetch(pg.src + "." + String(i).padStart(2, "0") + ".txt", {cache: "no-cache"}).then(res => {
        if (!res.ok) throw new Error("comic fetch failed");
        return res.text();
      })
    ));
    const url = base64ToBlobUrl(parts.join(""), COMIC_IMAGE_TYPE);
    comicCache[pg.src] = url;
    return url;
  })();
  try {
    return await comicPending[pg.src];
  } finally {
    delete comicPending[pg.src];
  }
}

function comicStatusText() {
  const status = $("comicStatus");
  if (!status) return;
  status.textContent = "漫画共 " + comicTotal + " 页，往下划继续看";
}

async function loadOneComic(pg) {
  const img = document.querySelector('img[data-comic="' + pg.src + '"]');
  if (!img || img.src || img.dataset.loading) return;
  img.dataset.loading = "1";
  try {
    const url = await comicPageUrl(pg);
    const fig0 = img.closest("figure");
    if (fig0) fig0.classList.remove("failed");
    img.src = url;
    if (img.decode) await img.decode().catch(() => {});
    comicStatusText();
  } catch (e) {
    const fig = img.closest("figure");
    if (fig) fig.classList.add("failed");
    const status = $("comicStatus");
    if (status) status.textContent = "有页没载入，点那一页重试";
  } finally {
    delete img.dataset.loading;
  }
}

/* 释放离当前页太远的图片和 Blob URL，防止手机内存爆掉；radius 不传时用默认保留范围 */
function unloadFarComicPages(radius) {
  const keep = radius === undefined ? COMIC_NEAR : radius;
  document.querySelectorAll("#comicBody .comic-page img").forEach(img => {
    const pageEl = img.closest(".comic-page");
    if (!pageEl) return;
    if (Math.abs(Number(pageEl.dataset.index) - comicIndex) <= keep) return;
    if (!img.src) return;
    const src = img.dataset.comic;
    img.removeAttribute("src");
    if (comicCache[src]) {
      URL.revokeObjectURL(comicCache[src]);
      delete comicCache[src];
    }
  });
  comicStatusText();
}

let comicQueue = [];
let comicQueueBusy = false;

async function runComicQueue() {
  if (comicQueueBusy) return;
  comicQueueBusy = true;
  while (comicQueue.length) {
    const idx = comicQueue.shift();
    const item = comicFlat()[idx];
    if (item && Math.abs(idx - comicIndex) <= COMIC_NEAR) await loadOneComic(item.pg);
  }
  comicQueueBusy = false;
  unloadFarComicPages();
}

function preloadComicAround(index) {
  comicQueue = comicQueue.filter(i => Math.abs(i - comicIndex) <= COMIC_NEAR);
  unloadFarComicPages();
  [index, index + 1, index - 1].forEach(i => {
    if (i >= 0 && i < comicFlat().length && !comicQueue.includes(i)) comicQueue.push(i);
  });
  runComicQueue();
}

function observeComicImg(pg) {
  const img = document.querySelector('img[data-comic="' + pg.src + '"]');
  if (!img || img.src) return;
  // 没有 IntersectionObserver 时不批量加载，靠页码变化触发附近预加载，避免一次装满内存
  if (!comicObserver) return;
  comicObserver.observe(img);
}

function comicPageHtml(chap, pg, i) {
  return '<div class="comic-page"><figure><img loading="lazy" decoding="async" data-comic="' + pg.src + '" alt="' + esc(chap.t) + '第' + (i + 1) + '页" draggable="false"></figure></div>';
}

function comicReindex() {
  document.querySelectorAll("#comicBody .comic-page").forEach((el, i) => { el.dataset.index = String(i); });
}

function loadComicPages() {
  if (comicStarted) {
    preloadComicAround(comicIndex);
    return;
  }
  comicStarted = true;
  const flat = comicFlat();
  comicTotal = flat.length;
  const status = $("comicStatus");
  if (status) status.textContent = "正在载入";
  if ("IntersectionObserver" in window) {
    comicObserver = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const pageEl = entry.target.closest(".comic-page");
          if (pageEl) preloadComicAround(Number(pageEl.dataset.index));
        }
      });
    }, {root: $("comicView"), rootMargin: "200px 0px"});
  }
  preloadComicAround(comicIndex);
  if (comicObserver) {
    // 一次查完所有图片再逐个观察，避免对每一页重复做全文档选择器查询
    document.querySelectorAll("#comicBody .comic-page img").forEach(img => {
      if (!img.src) comicObserver.observe(img);
    });
  }
}

/* ---------- 界面渲染 ---------- */

function updateComicUI() {
  const flat = comicFlat();
  comicTotal = flat.length;
  if (comicIndex > flat.length - 1) comicIndex = Math.max(0, flat.length - 1);
  const item = flat[comicIndex];
  const chap = item ? comicData[item.ci] : null;
  $("comicBarTitle").innerHTML = chap ? esc(chap.t) + "<span>" + esc(chap.s || "") + "</span>" : "漫画<span>救世主 2.0</span>";
  $("comicPageLabel").textContent = item ? (item.pi + 1) + "/" + (chap.pages || []).length : "";
  const pill = $("comicPagePill");
  if (pill) pill.textContent = item ? (comicIndex + 1) + " / " + flat.length : "";
  document.querySelectorAll("#comicModeSeg button").forEach(b => b.setAttribute("aria-pressed", b.dataset.mode === comicMode ? "true" : "false"));
  const slider = $("comicProgress");
  slider.max = String(Math.max(0, flat.length - 1));
  slider.value = String(comicIndex);
  slider.style.setProperty("--fill", (flat.length > 1 ? comicIndex / (flat.length - 1) * 100 : 0) + "%");
  $("comicPrevChap").disabled = !item || item.ci <= 0;
  $("comicNextChap").disabled = !item || item.ci >= comicData.length - 1;
  document.querySelectorAll("#comicNav button").forEach((btn, i) => {
    btn.classList.toggle("current", !!item && i === item.ci);
  });
  const prevEl = document.querySelector("#comicBody .comic-page.current");
  if (prevEl) prevEl.classList.remove("current");
  const curEl = document.querySelector('#comicBody .comic-page[data-index="' + comicIndex + '"]');
  if (curEl) curEl.classList.add("current");
}

function renderComicBookSwitch() {
  const wrap = $("comicBookSwitch");
  if (!wrap) return;
  wrap.innerHTML = "";
  comicBooks.forEach(book => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = book.title;
    btn.setAttribute("aria-pressed", book.id === comicBookId ? "true" : "false");
    btn.onclick = () => switchComicBook(book.id);
    wrap.appendChild(btn);
  });
}

function switchComicBook(id) {
  if (id === comicBookId || !comicBooks.some(b => b.id === id)) return;
  Object.keys(comicCache).forEach(src => {
    URL.revokeObjectURL(comicCache[src]);
    delete comicCache[src];
  });
  Object.keys(comicPending).forEach(src => delete comicPending[src]);
  comicBookId = id;
  comicData = comicBook().chapters;
  try {
    localStorage.setItem("douququComicBook", id);
    comicIndex = Math.max(0, Number(localStorage.getItem("douququComicPos-" + id)) || 0);
  } catch (e) {
    comicIndex = 0;
  }
  comicQueue = [];
  if (comicObserver) {
    comicObserver.disconnect();
    comicObserver = null;
  }
  comicStarted = false;
  comicBuilt = true;
  buildComic();
  loadComicPages();
  setComicIndex(comicIndex, true);
  showComicBars();
}

function renderComicNav() {
  renderComicBookSwitch();
  const nav = $("comicNav");
  nav.innerHTML = "";
  const flat = comicFlat();
  const cur = flat[comicIndex];
  const sub = $("comicDrawerSub");
  if (sub) sub.textContent = comicBook().title + " · 共" + comicData.length + comicBook().unit + " " + flat.length + "页" + (cur ? "，读到" + comicData[cur.ci].t + "第" + (cur.pi + 1) + "页" : "");
  comicData.forEach((chap, i) => {
    const btn = document.createElement("button");
    const pages = (chap.pages || []).length;
    const start = comicChapterStart(i);
    let state = "未读";
    let pct = 0;
    if (cur && i < cur.ci) { state = "已读"; pct = 100; }
    else if (cur && i === cur.ci) { state = "在读"; pct = pages ? Math.round((cur.pi + 1) / pages * 100) : 0; }
    btn.innerHTML = '<span class="nav-no">' + (i + 1) + '</span><span class="nav-main"><b>' + esc(chap.t) + " " + esc(chap.s || "") + "</b><span>" + pages + '页</span></span><span class="nav-state">' + state + '</span><i class="nav-bar" style="width:' + pct + '%"></i>';
    btn.onclick = () => {
      closeComicDrawer();
      setComicIndex(start, true);
      showComicBars();
    };
    nav.appendChild(btn);
  });
  updateComicUI();
}

function buildComic() {
  let htmlText = '<div class="comic-status" id="comicStatus">正在载入</div>';
  comicData.forEach((chap, ci) => {
    htmlText += '<section class="comic-chapter" id="comicChap' + ci + '"><div class="comic-title">' + esc(chap.t) + '<span>' + esc(chap.s || "") + '</span></div>';
    (chap.pages || []).forEach((pg, i) => {
      htmlText += comicPageHtml(chap, pg, i);
    });
    htmlText += "</section>";
  });
  $("comicBody").innerHTML = htmlText;
  comicReindex();
  renderComicNav();
}

function resetComicZoom() {
  comicZoom = 1;
  comicZoomX = 0;
  comicZoomY = 0;
  document.querySelectorAll("#comicBody .comic-page figure").forEach(el => { el.style.transform = ""; });
}

function applyComicZoom() {
  const el = document.querySelector('#comicBody .comic-page[data-index="' + comicIndex + '"] figure');
  if (el) el.style.transform = comicZoom > 1 ? "translate(" + comicZoomX + "px," + comicZoomY + "px) scale(" + comicZoom + ")" : "";
}

function setComicIndex(index, scroll) {
  const flat = comicFlat();
  if (!flat.length) return;
  const next = Math.max(0, Math.min(flat.length - 1, index));
  if (next !== comicIndex) resetComicZoom();
  comicIndex = next;
  try {
    localStorage.setItem("douququComicPos-" + comicBookId, String(comicIndex));
    if (comicBookId === "jiushizhu") localStorage.setItem("douququComicPos", String(comicIndex));
  } catch (e) {}
  updateComicUI();
  preloadComicAround(comicIndex);
  if (scroll && comicMode === "strip") {
    const el = document.querySelector('#comicBody .comic-page[data-index="' + comicIndex + '"]');
    if (el && el.scrollIntoView) el.scrollIntoView({behavior: "auto", block: "start"});
  }
}

function applyComicMode() {
  $("comicView").classList.toggle("paged", comicMode === "paged");
  try { localStorage.setItem("douququComicMode", comicMode); } catch (e) {}
  resetComicZoom();
  updateComicUI();
  preloadComicAround(comicIndex);
  if (comicMode === "strip") {
    const el = document.querySelector('#comicBody .comic-page[data-index="' + comicIndex + '"]');
    if (el && el.scrollIntoView) el.scrollIntoView({behavior: "auto", block: "start"});
  }
}

function setComicMode(mode) {
  if (mode !== "strip" && mode !== "paged") return;
  if (comicMode === mode) return;
  comicMode = mode;
  applyComicMode();
}

function showComicBars() {
  $("comicView").classList.remove("bars-hidden");
  clearTimeout(comicBarsTimer);
  comicBarsTimer = setTimeout(() => {
    if ($("comicView").classList.contains("show") && !$("comicDrawer").classList.contains("show")) $("comicView").classList.add("bars-hidden");
  }, 3000);
}

function toggleComicBars() {
  if ($("comicView").classList.contains("bars-hidden")) {
    showComicBars();
  } else {
    clearTimeout(comicBarsTimer);
    $("comicView").classList.add("bars-hidden");
  }
}

function openComicDrawer() {
  renderComicNav();
  $("comicDrawer").classList.add("show");
  $("comicDrawerScrim").classList.add("show");
  const cur = document.querySelector("#comicNav button.current");
  if (cur && cur.scrollIntoView) cur.scrollIntoView({block: "center"});
}

function closeComicDrawer() {
  $("comicDrawer").classList.remove("show");
  $("comicDrawerScrim").classList.remove("show");
}

/* ---------- 更新提示与增量同步 ---------- */

function showComicNotice(text, goLabel, target, reload, version) {
  if (version && version === comicDismissedVersion) return;
  $("comicNoticeText").textContent = text;
  $("comicNoticeGo").textContent = goLabel;
  comicNoticeTarget = target;
  comicNoticeReload = !!reload;
  comicNoticeVersion = version || comicVersion;
  $("comicNotice").classList.add("show");
  clearTimeout(comicNoticeTimer);
  comicNoticeTimer = setTimeout(() => dismissComicNotice(), 15000);
}

function hideComicNotice() {
  clearTimeout(comicNoticeTimer);
  $("comicNotice").classList.remove("show");
}

function dismissComicNotice() {
  comicDismissedVersion = comicNoticeVersion || comicVersion;
  try { sessionStorage.setItem("douququComicDismissed", comicDismissedVersion); } catch (e) {}
  hideComicNotice();
}

/* 对比清单与当前数据：能增量追加就追加，结构变了就提示刷新 */
function applyComicUpdate(manifest) {
  let next = manifest.chapters;
  if (Array.isArray(manifest.books) && manifest.books.length) {
    const incoming = manifest.books.find(b => b.id === comicBookId);
    if (incoming) next = incoming.chapters;
    comicBooks = manifest.books;
  }
  const oldFlat = comicFlatOf(comicData);
  const newFlat = comicFlatOf(next);
  const newBySrc = {};
  newFlat.forEach(item => { newBySrc[item.pg.src] = item.pg; });
  let replaced = next.length < comicData.length;
  oldFlat.forEach(item => {
    const np = newBySrc[item.pg.src];
    if (!np || np.n !== item.pg.n || (np.bytes || 0) !== (item.pg.bytes || 0)) replaced = true;
  });
  comicData.forEach((chap, i) => {
    if (!next[i] || next[i].t !== chap.t || (next[i].s || "") !== (chap.s || "")) replaced = true;
  });
  if (replaced) {
    if (manifest.version !== comicDismissedVersion) {
      comicVersion = manifest.version;
      showComicNotice("漫画有新更新，点这里刷新查看", "刷新", null, true, manifest.version);
    }
    return;
  }
  const oldSrcs = {};
  oldFlat.forEach(item => { oldSrcs[item.pg.src] = true; });
  const addedChapters = [];
  let addedPages = 0;
  let firstTarget = null;
  if (!comicBuilt) {
    comicBuilt = true;
    buildComic();
  }
  next.forEach((chap, ci) => {
    if (ci >= comicData.length) {
      addedChapters.push(chap);
      const section = document.createElement("section");
      section.className = "comic-chapter";
      section.id = "comicChap" + ci;
      let htmlText = '<div class="comic-title">' + esc(chap.t) + '<span>' + esc(chap.s || "") + '</span></div>';
      (chap.pages || []).forEach((pg, i) => {
        htmlText += comicPageHtml(chap, pg, i);
        addedPages += 1;
      });
      section.innerHTML = htmlText;
      $("comicBody").appendChild(section);
      if (!firstTarget) firstTarget = "#comicChap" + ci;
    } else {
      const section = $("comicChap" + ci);
      (chap.pages || []).forEach((pg, i) => {
        if (!oldSrcs[pg.src]) {
          addedPages += 1;
          if (section) section.insertAdjacentHTML("beforeend", comicPageHtml(chap, pg, i));
          if (!firstTarget) firstTarget = 'img[data-comic="' + pg.src + '"]';
        }
      });
    }
  });
  comicData = next;
  comicVersion = manifest.version;
  comicTotal = newFlat.length;
  comicReindex();
  renderComicNav();
  comicStatusText();
  if (comicStarted) {
    newFlat.forEach(item => {
      if (!oldSrcs[item.pg.src]) observeComicImg(item.pg);
    });
    preloadComicAround(comicIndex);
  }
  if (addedChapters.length === 1) {
    showComicNotice("漫画更新了：新增" + addedChapters[0].t + "，已同步，往下划就能看", "去看", firstTarget, false, manifest.version);
  } else if (addedChapters.length > 1) {
    showComicNotice("漫画更新了：新增" + addedChapters.length + comicBook().unit + "，已同步，往下划就能看", "去看", firstTarget, false, manifest.version);
  } else if (addedPages > 0) {
    showComicNotice("漫画更新了：新增" + addedPages + "页，已同步，往下划就能看", "去看", firstTarget, false, manifest.version);
  }
}

export let comicLastCheck = 0;
const COMIC_CHECK_GAP = 15000; // 切回前台时最多 15 秒查一次更新，减少清单流量

async function checkComicUpdate() {
  if (comicChecking) return;
  const now = Date.now();
  if (now - comicLastCheck < COMIC_CHECK_GAP) return;
  comicLastCheck = now;
  comicChecking = true;
  try {
    const res = await fetch("comic-manifest.json?t=" + Date.now(), {cache: "no-store"});
    if (!res.ok) return;
    const manifest = await res.json();
    if (!manifest || !manifest.version || manifest.version === comicVersion || !Array.isArray(manifest.chapters)) return;
    applyComicUpdate(manifest);
  } catch (e) {
  } finally {
    comicChecking = false;
  }
}

/* ---------- 打开 / 关闭 ---------- */

let comicResumeToasted = false;

export function openComic() {
  if (!comicBuilt) {
    comicBuilt = true;
    buildComic();
  }
  $("comicView").classList.add("show");
  applyComicMode();
  loadComicPages();
  setComicIndex(comicIndex, true);
  showComicBars();
  if (!comicResumeToasted && comicIndex > 0) {
    comicResumeToasted = true;
    const item = comicFlat()[comicIndex];
    if (item) toast("已续读到" + comicData[item.ci].t + "第" + (item.pi + 1) + "页");
  }
}

function closeComic() {
  closeComicDrawer();
  $("comicView").classList.remove("show");
  // 收起漫画时只留当前页附近 1 页的图，其余立即释放；再打开时会自动补载
  unloadFarComicPages(1);
  toast("点屏幕中间，弹出菜单");
}

/* ---------- 初始化入口 ---------- */
export function initComic() {
  $("btnComic").onclick = openComic;
  $("comicClose").onclick = closeComic;
  $("comicTocBtn").onclick = openComicDrawer;
  $("comicDrawerScrim").onclick = closeComicDrawer;

  $("comicPrevChap").onclick = () => {
    const item = comicFlat()[comicIndex];
    if (item && item.ci > 0) setComicIndex(comicChapterStart(item.ci - 1), true);
    showComicBars();
  };
  $("comicNextChap").onclick = () => {
    const item = comicFlat()[comicIndex];
    if (item && item.ci < comicData.length - 1) setComicIndex(comicChapterStart(item.ci + 1), true);
    showComicBars();
  };

  /* ---------- 进度条拖动与气泡 ---------- */

  const comicModeSegEl = $("comicModeSeg");
  if (comicModeSegEl) {
    comicModeSegEl.addEventListener("click", e => {
      const btn = e.target && e.target.closest ? e.target.closest("button[data-mode]") : null;
      if (!btn || !comicModeSegEl.contains(btn)) return;
      setComicMode(btn.getAttribute("data-mode"));
    });
  }

  const scrubRange = $("comicProgress");
  const scrubBubble = $("comicScrubBubble");
  let scrubHideTimer = 0;

  function placeScrubBubble(value) {
    if (!scrubBubble || !scrubRange) return;
    const wrap = $("comicProgressWrap");
    const min = Number(scrubRange.min) || 0;
    const max = Number(scrubRange.max) || 0;
    const v = Number(value) || 0;
    const ratio = max > min ? Math.min(1, Math.max(0, (v - min) / (max - min))) : 0;
    const sItem = comicFlat()[Math.round(v)];
    scrubBubble.textContent = sItem
      ? comicData[sItem.ci].t + " " + (sItem.pi + 1) + "/" + (comicData[sItem.ci].pages || []).length
      : String(Math.round(v) + 1);
    const w = wrap ? wrap.clientWidth : 0;
    const bw = scrubBubble.offsetWidth || 44;
    const half = bw / 2;
    const pad = 10;
    let left = pad + ratio * Math.max(0, w - pad * 2);
    if (w > 0 && w >= half * 2) left = Math.max(half, Math.min(w - half, left));
    else if (w > 0) left = w / 2;
    scrubBubble.style.left = left + "px";
  }

  function showScrubBubble(value) {
    if (!scrubBubble) return;
    if (scrubHideTimer) {
      clearTimeout(scrubHideTimer);
      scrubHideTimer = 0;
    }
    placeScrubBubble(value);
    scrubBubble.classList.add("show");
  }

  function hideScrubBubble() {
    if (!scrubBubble) return;
    if (scrubHideTimer) clearTimeout(scrubHideTimer);
    scrubHideTimer = setTimeout(() => {
      scrubHideTimer = 0;
      scrubBubble.classList.remove("show");
    }, 120);
  }

  if (scrubRange) {
    ["change", "pointerup", "pointercancel", "touchend", "blur"].forEach(ev => {
      scrubRange.addEventListener(ev, hideScrubBubble);
    });
  }
  window.addEventListener("resize", hideScrubBubble);

  let comicSliderTimer = 0;
  if (scrubRange) {
    scrubRange.addEventListener("input", e => {
      const val = Number(e.target.value);
      const flat = comicFlat();
      const item = flat[val];
      if (item) $("comicPageLabel").textContent = (item.pi + 1) + "/" + (comicData[item.ci].pages || []).length;
      e.target.style.setProperty("--fill", (flat.length > 1 ? val / (flat.length - 1) * 100 : 0) + "%");
      showScrubBubble(val);
      clearTimeout(comicSliderTimer);
      comicSliderTimer = setTimeout(() => {
        setComicIndex(val, true);
        showComicBars();
      }, 160);
    });
  }

  /* ---------- 滚动定位当前页（条漫模式） ---------- */

  let comicScrollTick = false;
  $("comicView").addEventListener("scroll", () => {
    if (comicMode !== "strip" || comicScrollTick) return;
    comicScrollTick = true;
    requestAnimationFrame(() => {
      comicScrollTick = false;
      const view = $("comicView");
      const mid = view.scrollTop + view.clientHeight * 0.45;
      const pages = document.querySelectorAll("#comicBody .comic-page");
      let lo = 0;
      let hi = pages.length - 1;
      let best = comicIndex;
      while (lo <= hi) {
        const midIdx = (lo + hi) >> 1;
        if (pages[midIdx].offsetTop <= mid) { best = midIdx; lo = midIdx + 1; }
        else hi = midIdx - 1;
      }
      if (best !== comicIndex) setComicIndex(best, false);
    });
  }, {passive: true});

  /* ---------- 点击、双击缩放、翻页 ---------- */

  let comicTapTimer = 0;
  let comicLastTap = 0;

  $("comicView").addEventListener("click", e => {
    if (e.target.closest("button,input,#comicDrawer,#comicDrawerScrim,#comicNotice")) return;
    const failedFig = e.target.closest("figure.failed");
    if (failedFig) {
      const pageEl = failedFig.closest(".comic-page");
      if (pageEl) preloadComicAround(Number(pageEl.dataset.index));
      return;
    }
    const now = Date.now();
    if (now - comicLastTap < 320) {
      clearTimeout(comicTapTimer);
      comicLastTap = 0;
      if (comicZoom > 1) {
        resetComicZoom();
        applyComicZoom();
      } else {
        comicZoom = 2.2;
        comicZoomX = 0;
        comicZoomY = 0;
        const fig = document.querySelector('#comicBody .comic-page[data-index="' + comicIndex + '"] figure');
        if (fig) {
          const r = fig.getBoundingClientRect();
          const ox = r.width ? Math.max(0, Math.min(100, (e.clientX - r.left) / r.width * 100)) : 50;
          const oy = r.height ? Math.max(0, Math.min(100, (e.clientY - r.top) / r.height * 100)) : 50;
          fig.style.transformOrigin = ox + "% " + oy + "%";
        }
        applyComicZoom();
      }
      return;
    }
    comicLastTap = now;
    const x = e.clientX;
    const w = window.innerWidth || 1;
    if (comicMode === "paged" && comicZoom <= 1 && x < w * 0.3) {
      clearTimeout(comicTapTimer);
      comicLastTap = 0;
      setComicIndex(comicIndex - 1, false);
      showComicBars();
      return;
    }
    if (comicMode === "paged" && comicZoom <= 1 && x > w * 0.7) {
      clearTimeout(comicTapTimer);
      comicLastTap = 0;
      setComicIndex(comicIndex + 1, false);
      showComicBars();
      return;
    }
    comicTapTimer = setTimeout(() => {
      if (comicZoom > 1) return;
      toggleComicBars();
    }, 260);
  });

  /* ---------- 翻页模式的左右滑动 ---------- */

  let comicTouchX = 0;
  let comicTouchY = 0;
  $("comicView").addEventListener("touchstart", e => {
    if (e.touches.length === 1) {
      comicTouchX = e.touches[0].clientX;
      comicTouchY = e.touches[0].clientY;
    }
  }, {passive: true});
  $("comicView").addEventListener("touchmove", e => {
    if (comicMode !== "paged" || comicZoom > 1 || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - comicTouchX;
    const dy = e.touches[0].clientY - comicTouchY;
    if (Math.abs(dx) > Math.abs(dy)) {
      const fig = document.querySelector('#comicBody .comic-page[data-index="' + comicIndex + '"] figure');
      if (fig) fig.style.transform = "translateX(" + dx * 0.55 + "px)";
    }
  }, {passive: true});
  $("comicView").addEventListener("touchend", e => {
    const fig = document.querySelector('#comicBody .comic-page[data-index="' + comicIndex + '"] figure');
    if (fig && comicZoom <= 1) fig.style.transform = "";
    if (comicMode !== "paged" || comicZoom > 1 || !e.changedTouches.length) return;
    const dx = e.changedTouches[0].clientX - comicTouchX;
    const dy = e.changedTouches[0].clientY - comicTouchY;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      setComicIndex(comicIndex + (dx < 0 ? 1 : -1), false);
      showComicBars();
    }
  }, {passive: true});

  /* ---------- 双指缩放与放大后拖动 ---------- */

  $("comicView").addEventListener("contextmenu", e => e.preventDefault());

  const comicPointers = new Map();
  let comicPinchDist = 0;
  let comicDragX = 0;
  let comicDragY = 0;
  let comicZoomTick = false;

  $("comicView").addEventListener("pointerdown", e => {
    comicPointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    comicDragX = e.clientX;
    comicDragY = e.clientY;
    if (comicPointers.size === 2) {
      const pts = Array.from(comicPointers.values());
      comicPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  });

  $("comicView").addEventListener("pointermove", e => {
    if (!comicPointers.has(e.pointerId) || comicZoomTick) return;
    comicZoomTick = true;
    requestAnimationFrame(() => { comicZoomTick = false; });

    comicPointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (comicPointers.size === 2) {
      const pts = Array.from(comicPointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (comicPinchDist > 0) {
        comicZoom = Math.max(1, Math.min(4, comicZoom * dist / comicPinchDist));
        if (comicZoom <= 1.02) resetComicZoom();
        else applyComicZoom();
      }
      comicPinchDist = dist;
      return;
    }
    if (comicZoom > 1 && comicPointers.size === 1) {
      comicZoomX += e.clientX - comicDragX;
      comicZoomY += e.clientY - comicDragY;
      applyComicZoom();
    }
    comicDragX = e.clientX;
    comicDragY = e.clientY;
  });

  const comicPointerEnd = e => {
    comicPointers.delete(e.pointerId);
    if (comicPointers.size < 2) comicPinchDist = 0;
  };
  $("comicView").addEventListener("pointerup", comicPointerEnd);
  $("comicView").addEventListener("pointercancel", comicPointerEnd);

  document.addEventListener("keydown", e => {
    if (!$("comicView").classList.contains("show")) return;
    if (e.key === "ArrowRight" || e.key === "PageDown") setComicIndex(comicIndex + 1, comicMode === "strip");
    if (e.key === "ArrowLeft" || e.key === "PageUp") setComicIndex(comicIndex - 1, comicMode === "strip");
    if (e.key === "Escape") closeComicDrawer();
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) checkComicUpdate();
  });
  setTimeout(checkComicUpdate, 3000);

  /* ---------- 更新浮窗按钮 ---------- */

  ["pointerdown", "touchstart", "touchend", "click"].forEach(ev => {
    $("comicNotice").addEventListener(ev, e => e.stopPropagation(), {passive: true});
  });
  $("comicNoticeGo").onclick = () => {
    dismissComicNotice();
    if (comicNoticeReload) {
      location.reload();
      return;
    }
    openComic();
    if (comicNoticeTarget) {
      const chapMatch = String(comicNoticeTarget).match(/comicChap(\d+)/);
      if (chapMatch) {
        setComicIndex(comicChapterStart(Number(chapMatch[1])), true);
        return;
      }
      const flat = comicFlat();
      const idx = flat.findIndex(item => comicNoticeTarget.indexOf(item.pg.src) >= 0);
      if (idx >= 0) setComicIndex(idx, true);
    }
  };
  $("comicNoticeClose").onclick = () => {
    dismissComicNotice();
  };
}
