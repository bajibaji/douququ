/* 通用工具：DOM 简写、本地存储、提示条、转义、格式化、分享、base64 解码 */

export const $ = id => document.getElementById(id);

export const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(k);
      return v ? JSON.parse(v) : d;
    } catch (e) {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch (e) {}
  }
};

/* 底部轻提示 */
export function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("show"), 2400);
}

/* HTML 转义（文本与属性通用） */
export function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function fmtTime(sec) {
  if (sec < 60) return sec + "秒";
  if (sec < 3600) return Math.round(sec / 60) + "分钟";
  return (sec / 3600).toFixed(1) + "小时";
}

export function fmtMB(bytes) {
  return (bytes / 1048576).toFixed(1);
}

export function todayKey() {
  const d = new Date();
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}

export async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg);
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      toast(okMsg);
    } catch (e2) {
      toast("复制失败，长按文字手动复制");
    }
    ta.remove();
  }
}

export function chapterUrl(i) {
  return location.origin + location.pathname + "#ch=" + (i + 1);
}

export async function shareText(title, text, url) {
  if (navigator.share) {
    try {
      await navigator.share({title: title, text: text, url: url});
      return;
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
  }
  copyText(text + " " + url, "链接已复制");
}

/* base64 文本（可含换行）→ Blob URL，漫画页与短剧分片共用。
   支持传入分片数组：逐段解码后再拼 Blob，避免先把几 MB 文本拼成一个大字符串 */
export function base64ToBlobUrl(input, type) {
  const parts = Array.isArray(input) ? input : [input];
  const buffers = parts.map(part => {
    const bin = atob(String(part).replace(/\s/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  });
  return URL.createObjectURL(new Blob(buffers, {type: type}));
}
