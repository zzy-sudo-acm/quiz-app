const CACHE_NAME = "quiz-book-v9-editorial-ui";
const APP_FILES = [
  "./index.html",
  "./style.css",
  "./app.js",
  "./assets/source-sans-3-latin.woff2",
  "./coa-questions.json",
  "./questions.json",
  "./cloud-questions.json",
  "./network-questions.json",
  "./network-mock.json",
  "./manifest.json",
  "./icon.svg",
];

function cacheUrl(path) {
  return new URL(path, self.registration.scope).href;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(APP_FILES.map((path) => new Request(cacheUrl(path), { cache: "reload" })));
      await self.skipWaiting();
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => /^(quiz-pwa|mayuan-quiz|quiz-book)-/.test(key) && key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") {
    return;
  }

  const requestUrl = new URL(request.url);
  if (requestUrl.origin !== self.location.origin) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match(cacheUrl("./index.html")))
    );
    return;
  }

  const cachedUrls = new Set(APP_FILES.map(cacheUrl));
  if (!cachedUrls.has(requestUrl.href)) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then(async (response) => {
        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(requestUrl.href, response.clone()).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(requestUrl.href))
  );
});
