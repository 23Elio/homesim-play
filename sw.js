/* Keeps what was downloaded, so that the installed app starts fast and works without a connection.
   Files with ?v=, /assets/ and Pyodide never change under one address: cache first. The rest: network first, and never from the browser's own cache,
   which can hand out a page that is days old when a phone reopens a tab. tools/web.py fills in SHELL: this release's page and small files. */
const SHELL = ["assets/index-BttuFpNg.css", "assets/index-DyIlWgHg.js", "files/engine.json", "files/fit-kitchen-g1.json", "files/fit-kitchen-rby1.json", "files/fit-kitchen-robin.json", "files/fit-kitchen-stretch3.json", "files/fit-living_room-g1.json", "files/fit-living_room-rby1.json", "files/fit-living_room-robin.json", "files/fit-living_room-stretch3.json", "files/fit-test_hall-g1.json", "files/fit-test_hall-rby1.json", "files/fit-test_hall-robin.json", "files/fit-test_hall-stretch3.json", "files/homes-kitchen.jpg", "files/homes-living_room.jpg", "files/homes-test_hall.jpg", "files/homes.json", "files/me.json", "files/meta-kitchen.json", "files/meta-living_room.json", "files/meta-test_hall.json", "files/robots-g1.jpg", "files/robots-rby1.jpg", "files/robots-robin.jpg", "files/robots-stretch3.jpg", "files/robots.json"]
const C = 'homesim-1', BASE = new URL('./', location).href, same = u => u.origin === location.origin, name = u => new URL(u).pathname.split('/').pop()
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil((async () => { const c = await caches.open(C); await Promise.all(['', ...SHELL].map(async f => { const a = await fetch(BASE + f, { cache: 'no-cache' }); if (!a.ok) throw new Error(f + ' ' + a.status); await c.put(BASE + f, a) })) })()) })
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('homesim-') && k !== C) await caches.delete(k)
  const c = await caches.open(C); for (const k of await c.keys()) { const u = new URL(k.url); if (/\/assets\/index-/.test(u.pathname) && !SHELL.includes('assets/' + name(u)) || (u.pathname === new URL(BASE).pathname && u.search)) await c.delete(k) }
  const rooms = SHELL.map(f => /^files\/meta-(.+)\.json$/.exec(f)?.[1]).filter(Boolean)  // a room that is gone from the page goes from the visitor's device, too
  for (const k of await c.keys()) { const x = /\/(?:files\/(?:homes|home|meta|fit)|py\/home)-(.+)$/.exec(new URL(k.url).pathname); if (x && !rooms.some(r => x[1].startsWith(r))) await c.delete(k) }
  await clients.claim(); for (const w of await clients.matchAll({ type: 'window' })) renew(w)
})()))
/** A page of an earlier release would run with today's simulator, and nothing in it would move: load it again. Pages say which release they are; the oldest cannot answer. */
async function renew(w) {
  const ch = new MessageChannel(), got = await new Promise(f => { ch.port1.onmessage = m => f(m.data); w.postMessage({ homesim: 'which' }, [ch.port2]); setTimeout(() => f(''), 5000) })
  if (!SHELL.includes('assets/' + got)) try { const u = new URL(w.url); await w.navigate(BASE + '?new=' + Date.now() + u.hash) } catch { /* it is closed already */ }
}
async function store(c, u, a) { try { if (u.search) for (const k of await c.keys()) { const x = new URL(k.url); if (x.pathname === u.pathname && x.search !== u.search) await c.delete(k) } await c.put(u.href, a) } catch { /* no room: play on without a copy */ } }
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET' || !same(u)) return
  const page = r.mode === 'navigate', fixed = !page && (u.search.startsWith('?v=') || u.pathname.includes('/assets/') || /\/py\/(pyodide|python_stdlib)/.test(u.pathname)); if (page) u.search = ''; u.hash = ''  // a sign-in code in the address is not for keeping
  e.respondWith((async () => {
    const c = await caches.open(C); if (fixed) { const h = await c.match(u.href); if (h) return h }
    try { const a = await (page ? fetch(u.href, { cache: 'no-cache' }) : fetch(fixed ? r : new Request(r, { cache: 'no-cache' }))); if (a.ok && a.status === 200) e.waitUntil(store(c, u, a.clone())); return a } catch (x) { const h = await c.match(u.href); if (h) return h; throw x }
  })())
})
