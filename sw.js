/* Service Worker：离线缓存壳资源；内容分片不进缓存 */
const CACHE = "douququ-9c41e7b2a6d8";
const SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./js/util.js",
  "./js/reader.js",
  "./js/drama.js",
  "./js/comic.js",
  "./js/app.js",
  "./manifest.webmanifest",
  "./icon.svg"
];

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 漫画更新清单：永远走网络拿最新
  if (url.pathname.endsWith("comic-manifest.json")) {
    e.respondWith(fetch(req, {cache: "no-store"}));
    return;
  }

  // 漫画 / 短剧的 base64 分片体积大，不进缓存，避免撑爆手机存储
  if (/\/(comic|drama)\//.test(url.pathname) && url.pathname.endsWith(".txt")) return;

  // 页面导航：网络优先，离线时回退到缓存的首页
  const isPage = req.mode === "navigate" || url.pathname.endsWith("/") || url.pathname.endsWith("index.html");
  if (isPage) {
    e.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put("./index.html", copy));
        return res;
      }).catch(() => caches.match("./index.html"))
    );
    return;
  }

  // 其它静态资源：先用缓存保证秒开，同时后台更新缓存
  e.respondWith(
    caches.match(req).then(hit => {
      const fresh = fetch(req).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => hit);
      return hit || fresh;
    })
  );
});
