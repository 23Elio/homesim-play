/* Keeps what was downloaded, so that the installed app starts fast and works without a connection.
   Files with ?v=, /assets/ and Pyodide never change under one address: cache first. The rest: network first. */
const C = 'homesim-1', same = u => u.origin === location.origin
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('homesim-') && k !== C) await caches.delete(k); await clients.claim() })()))
async function store(c, r, a) { try { const u = new URL(r.url); if (u.search) for (const k of await c.keys()) { const x = new URL(k.url); if (x.pathname === u.pathname && x.search !== u.search) await c.delete(k) } await c.put(r.url, a) } catch { /* no room: play on without a copy */ } }
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET' || !same(u)) return
  const fixed = u.search.startsWith('?v=') || u.pathname.includes('/assets/') || /\/py\/(pyodide|python_stdlib)/.test(u.pathname)
  e.respondWith((async () => {
    const c = await caches.open(C); if (fixed) { const h = await c.match(r.url); if (h) return h }
    try { const a = await fetch(r); if (a.ok && a.status === 200) e.waitUntil(store(c, r, a.clone())); return a } catch (x) { const h = await c.match(r.url); if (h) return h; throw x }
  })())
})
