/* 短剧「电视机」：频道列表、分片下载解码、进度与雪花屏 */
import { $, toast, esc, fmtMB, base64ToBlobUrl } from "./util.js";
import { closePanels, stopSpeak } from "./reader.js";

let dramaCh = -1;
let snowTimer = 0;
let tvOn = true;

function drawSnow() {
  const c = $("snow");
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(c.width, c.height);
  const buf = new Uint32Array(img.data.buffer);
  for (let i = 0; i < buf.length; i++) {
    const v = Math.random() * 255 | 0;
    buf[i] = (255 << 24) | (v << 16) | (v << 8) | v;
  }
  ctx.putImageData(img, 0, 0);
}

function startSnow() {
  stopSnow();
  drawSnow();
  snowTimer = setInterval(drawSnow, 66);
}

function stopSnow() {
  if (snowTimer) clearInterval(snowTimer);
  snowTimer = 0;
}

function buildChannels() {
  $("channels").innerHTML = DRAMA.map((d, i) =>
    '<button class="channel" data-ch="' + i + '"><span class="ch">CH ' + String(i + 1).padStart(2, "0") + '</span>' +
    '<span class="ct"><b>' + esc(d.t) + "</b><span>" + esc(d.s || "") + '</span></span>' +
    '<span class="cs">' + (i === dramaCh ? "播放中" : "待播") + "</span></button>"
  ).join("");
  document.querySelectorAll(".channel").forEach(el => {
    el.classList.toggle("on", Number(el.dataset.ch) === dramaCh);
    el.onclick = () => tuneChannel(Number(el.dataset.ch), true);
  });
}

function showWait(text) {
  $("tvScreen").classList.remove("playing");
  $("tvWait").textContent = text;
  startSnow();
}

function showLoad(loaded, total) {
  const pct = total > 0 ? Math.min(100, Math.floor(loaded * 100 / total)) : 0;
  const box = $("tvLoad");
  box.classList.add("show");
  box.setAttribute("aria-valuenow", String(pct));
  $("tvLoadPct").textContent = String(pct);
  $("tvLoadBar").style.width = (total > 0 ? Math.min(100, loaded * 100 / total) : 0) + "%";
  $("tvLoadMeta").textContent = "载入中 " + fmtMB(loaded) + " / " + fmtMB(total) + " MB";
  $("tvWait").textContent = "";
}

function hideLoad() {
  $("tvLoad").classList.remove("show");
}

/* 已下载的剧集 Blob URL 缓存：最多留 2 集，超出按最久未用释放，避免手机内存越用越大 */
const DRAMA_CACHE_MAX = 2;
const dramaCache = {};
const dramaCacheOrder = [];

function rememberDrama(src, url) {
  dramaCache[src] = url;
  const at = dramaCacheOrder.indexOf(src);
  if (at >= 0) dramaCacheOrder.splice(at, 1);
  dramaCacheOrder.push(src);
  while (dramaCacheOrder.length > DRAMA_CACHE_MAX) {
    const old = dramaCacheOrder.shift();
    URL.revokeObjectURL(dramaCache[old]);
    delete dramaCache[old];
  }
}

let dramaAbort = null;

async function fetchPart(url, onBytes, signal) {
  const res = await fetch(url, {cache: "no-cache", signal: signal});
  if (!res.ok) throw new Error("load");
  if (!res.body || !res.body.getReader) {
    const buf = await res.arrayBuffer();
    onBytes(buf.byteLength);
    return new TextDecoder().decode(buf);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    onBytes(chunk.value.byteLength);
    text += decoder.decode(chunk.value, {stream: true});
  }
  text += decoder.decode();
  return text;
}

/* 把一集短剧下载并拼成 mp4 的 Blob URL（分片 base64 文本） */
async function dramaUrl(d, onProgress, signal) {
  const src = d.src;
  const total = Number(d.bytes) || (Array.isArray(d.sizes) ? d.sizes.reduce((a, b) => a + Number(b || 0), 0) : 0);
  if (dramaCache[src]) {
    rememberDrama(src, dramaCache[src]);
    if (onProgress) onProgress(total, total);
    return dramaCache[src];
  }
  if (!d.n) {
    if (!total) return src;
    let loaded = 0;
    const res = await fetch(src, {cache: "no-cache", signal: signal});
    if (!res.ok) throw new Error("load");
    if (!res.body || !res.body.getReader) {
      const blob = await res.blob();
      if (onProgress) onProgress(total, total);
      const url = URL.createObjectURL(blob);
      rememberDrama(src, url);
      return url;
    }
    const reader = res.body.getReader();
    const chunks = [];
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      chunks.push(chunk.value);
      loaded += chunk.value.byteLength;
      if (onProgress) onProgress(Math.min(loaded, total), total);
    }
    if (onProgress) onProgress(total, total);
    const directUrl = URL.createObjectURL(new Blob(chunks, {type: "video/mp4"}));
    rememberDrama(src, directUrl);
    return directUrl;
  }
  const parts = new Array(d.n);
  let loaded = 0;
  let next = 0;
  if (onProgress) onProgress(0, total);
  async function worker() {
    while (next < d.n) {
      const i = next++;
      parts[i] = await fetchPart(src + "." + String(i).padStart(2, "0") + ".txt", n => {
        loaded += n;
        if (onProgress) onProgress(total ? Math.min(loaded, total) : loaded, total);
      }, signal);
    }
  }
  await Promise.all(Array.from({length: Math.min(4, d.n)}, worker));
  const url = base64ToBlobUrl(parts, "video/mp4");
  rememberDrama(src, url);
  if (onProgress) onProgress(total, total);
  return url;
}

function tuneChannel(i, play) {
  if (!DRAMA.length) return;
  dramaCh = ((i % DRAMA.length) + DRAMA.length) % DRAMA.length;
  const d = DRAMA[dramaCh];
  const ch = dramaCh;
  $("tvOsd").textContent = "CH " + String(dramaCh + 1).padStart(2, "0");
  buildChannels();
  const v = $("tvVideo");
  v.pause();
  v.removeAttribute("src");
  v.load();
  if (dramaAbort) dramaAbort.abort();
  dramaAbort = ("AbortController" in window) ? new AbortController() : null;
  const signal = dramaAbort ? dramaAbort.signal : undefined;
  showWait("");
  showLoad(0, Number(d.bytes) || 0);
  setTimeout(async () => {
    if (!tvOn || ch !== dramaCh) return;
    try {
      v.src = await dramaUrl(d, (loaded, total) => {
        if (tvOn && ch === dramaCh) showLoad(loaded, total);
      }, signal);
      if (!tvOn || ch !== dramaCh) return;
      showLoad(Number(d.bytes) || 0, Number(d.bytes) || 0);
      v.load();
      if (play) {
        const p = v.play();
        if (p && p.catch) p.catch(() => {
          if (ch === dramaCh) {
            hideLoad();
            showWait("点 屏 幕 播 放");
          }
        });
      } else {
        hideLoad();
        showWait("点 屏 幕 播 放");
      }
    } catch (e) {
      if (tvOn && ch === dramaCh && !(e && e.name === "AbortError")) {
        hideLoad();
        showWait("待 播");
      }
    }
  }, 420);
}

function openDrama() {
  closePanels();
  stopSpeak(false);
  $("dramaView").classList.add("show");
  tvOn = true;
  buildChannels();
  if (dramaCh < 0) {
    $("tvOsd").textContent = "CH 01";
    hideLoad();
    showWait("待 播");
  } else if (!$("tvScreen").classList.contains("playing")) {
    startSnow();
  }
}

function closeDrama() {
  $("dramaView").classList.remove("show");
  if (dramaAbort) dramaAbort.abort();
  hideLoad();
  $("tvVideo").pause();
  stopSnow();
}

/* ---------- 初始化入口 ---------- */
export function initDrama() {
  /* ---------- 事件绑定 ---------- */

  $("tvVideo").addEventListener("playing", () => {
    hideLoad();
    $("tvScreen").classList.add("playing");
    stopSnow();
  });
  $("tvVideo").addEventListener("error", () => {
    hideLoad();
    showWait("待 播");
  }, true);
  $("tvVideo").addEventListener("ended", () => {
    if (dramaCh < DRAMA.length - 1) tuneChannel(dramaCh + 1, true);
    else {
      hideLoad();
      showWait("播 放 完");
    }
  });
  $("tvScreen").addEventListener("click", e => {
    if ($("tvLoad").classList.contains("show")) return;
    if (dramaCh < 0) tuneChannel(0, true);
    else if (!$("tvVideo").paused) $("tvVideo").pause();
    else if ($("tvVideo").src) $("tvVideo").play().catch(() => tuneChannel(dramaCh, true));
    else tuneChannel(dramaCh, true);
  });

  $("btnDrama").onclick = openDrama;
  $("dramaClose").onclick = closeDrama;
  $("knobCh").onclick = () => tuneChannel(dramaCh + 1, true);
  $("knobVol").onclick = () => {
    const v = $("tvVideo");
    v.muted = !v.muted;
    toast(v.muted ? "电视已静音" : "电视声音开");
  };
  $("knobPower").onclick = () => {
    if (tvOn) {
      tvOn = false;
      if (dramaAbort) dramaAbort.abort();
      hideLoad();
      $("tvVideo").pause();
      stopSnow();
      $("tvScreen").classList.remove("playing");
      $("tvWait").textContent = "";
      $("tvOsd").textContent = "";
      const ctx = $("snow").getContext("2d");
      ctx.fillStyle = "#050807";
      ctx.fillRect(0, 0, $("snow").width, $("snow").height);
    } else {
      tvOn = true;
      tuneChannel(dramaCh < 0 ? 0 : dramaCh, true);
    }
  };
}
