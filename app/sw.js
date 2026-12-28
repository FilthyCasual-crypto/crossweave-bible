/* Crossweave service worker - pure ASCII, scope-relative for GitHub Pages and localhost */
var CACHE_VERSION = '__CW_BUILD__';
var SHELL_CACHE = 'cw-shell-' + CACHE_VERSION;
var DATA_CACHE = 'cw-data-' + CACHE_VERSION;

var SHELL_PATHS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './data/index.json',
  './data/threads.json',
  './data/geo/places.json'
];

function scopeUrl(rel) {
  return new URL(rel, self.registration.scope).href;
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(function (cache) {
      return cache.addAll(SHELL_PATHS.map(scopeUrl));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          if (key.indexOf('cw-') === 0 && key !== SHELL_CACHE && key !== DATA_CACHE) {
            return caches.delete(key);
          }
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  var scopePath = new URL(self.registration.scope).pathname;
  if (url.pathname.indexOf(scopePath) !== 0) return;

  /* Never cache the service worker script itself */
  if (url.pathname === scopePath + 'sw.js') return;

  /* Navigation: network-first, fallback to cached app shell */
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(SHELL_CACHE).then(function (c) {
            c.put(scopeUrl('./index.html'), copy);
          });
        }
        return res;
      }).catch(function () {
        return caches.open(SHELL_CACHE).then(function (c) {
          return c.match(scopeUrl('./index.html')).then(function (hit) {
            return hit || c.match(scopeUrl('./'));
          });
        });
      })
    );
    return;
  }

  /* Data JSON: cache-first, populate DATA_CACHE on miss */
  if (url.pathname.indexOf(scopePath + 'data/') === 0) {
    event.respondWith(
      caches.match(req).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            caches.open(DATA_CACHE).then(function (c) {
              c.put(req, copy);
            });
          }
          return res;
        });
      })
    );
    return;
  }

  /* Static assets: cache-first in SHELL_CACHE */
  event.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(SHELL_CACHE).then(function (c) {
            c.put(req, copy);
          });
        }
        return res;
      });
    })
  );
});

self.addEventListener('message', function (event) {
  var msg = event.data || {};
  var port = event.ports && event.ports[0];

  if (msg.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (msg.type === 'CACHE_BATCH' && Array.isArray(msg.urls)) {
    event.waitUntil(
      caches.open(DATA_CACHE).then(function (cache) {
        var cached = 0;
        var failed = 0;
        return Promise.all(
          msg.urls.map(function (rel) {
            var full = scopeUrl(rel);
            return cache.match(full).then(function (hit) {
              if (hit) {
                cached++;
                return;
              }
              return fetch(full).then(function (res) {
                if (res && res.ok) {
                  cached++;
                  return cache.put(full, res);
                }
                failed++;
              }).catch(function () {
                failed++;
              });
            });
          })
        ).then(function () {
          if (port) port.postMessage({ ok: failed === 0, cached: cached, failed: failed });
        });
      })
    );
    return;
  }

  if (msg.type === 'CLEAR_DATA') {
    event.waitUntil(
      caches.delete(DATA_CACHE).then(function () {
        if (port) port.postMessage({ ok: true });
      })
    );
    return;
  }

  if (msg.type === 'GET_STATUS') {
    event.waitUntil(
      caches.open(DATA_CACHE).then(function (cache) {
        return cache.keys();
      }).then(function (keys) {
        if (port) port.postMessage({ version: CACHE_VERSION, dataCount: keys.length });
      })
    );
  }
});
