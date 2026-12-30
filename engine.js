/* Runs HomeSim's own Python inside the page (Pyodide), in a worker so that the picture stays smooth. See homesim/web.py. */
let py, web, busy = Promise.resolve(), have = new Set(), timer = 0
const chan = new MessageChannel(); chan.port1.onmessage = () => go()
const say = (m, t) => postMessage(m, t ?? [])
const step = (text, part) => say({ type: 'load', text, part })
const next = w => { if (w > .003) timer = setTimeout(go, w * 1000); else chan.port2.postMessage(0) }
let on = false, sim = ''  // sim: whose messages these are. The page drops those of a simulation it no longer shows: their positions belong to another robot
function send(L, to = '') { for (const x of L) { if (typeof x === 'string') say({ type: 'text' + to, sim, data: x }); else { const a = x.slice().buffer; say({ type: 'bytes' + to, sim, data: a }, [a]) } } }
const mineOnly = b => { if (b.id !== sim) throw new Error('This simulation has ended.') }
function js(p) { const r = p.toJs({ create_proxies: false }); p.destroy(); return r }
function go() { if (!on) return; const [w, L] = js(web.turn()); send(L); if (w === null || w === undefined) { on = false; return } next(w) }
const rest = ms => new Promise(f => setTimeout(f, ms)), BROKE = 'The download keeps breaking off. Check your connection, then tap Start again. What has arrived is kept.'
const half = {}  // url -> what has arrived of it, so that a broken download goes on where it stopped
/** One file, in as many tries as a bad connection needs. seen(new bytes), told(arrived, of how many, whether it is waiting to try again). */
async function bytes(url, seen, told = () => { }) {
  const h = half[url] ??= { out: [], n: 0, all: 0, tag: '' }; let bad = 0, pieces = h.n > 0; seen(h.n)
  for (;;) {
    const cut = new AbortController(); let idle = setTimeout(() => cut.abort(), 25000); const alive = () => { clearTimeout(idle); idle = setTimeout(() => cut.abort(), 25000) }  // a phone's connection can stop without a word
    try {
      const r = await fetch(url, { signal: cut.signal, headers: h.n ? { Range: `bytes=${h.n}-`, ...(h.tag ? { 'If-Range': h.tag } : {}) } : {} })
      if (r.status === 416 || (r.status === 206 && !(r.headers.get('content-range') ?? '').startsWith(`bytes ${h.n}-`))) { seen(-h.n); h.out = []; h.n = 0; throw new Error('start over') }
      if (!r.ok) { if (r.status < 500 && r.status !== 429) { delete half[url]; bad = 99 } throw new Error(`${url.split('/').pop().split('?')[0]}: ${r.status}`) }
      if (r.status === 200 && h.n) { seen(-h.n); h.out = []; h.n = 0 }
      if (r.status === 200) { h.all = r.headers.get('content-encoding') ? 0 : +(r.headers.get('content-length') ?? 0); h.tag = r.headers.get('etag') ?? ''; if (h.tag.startsWith('W/')) h.tag = '' } else pieces = true
      const rd = r.body.getReader(); for (;;) { alive(); const { done, value } = await rd.read(); if (done) break; h.out.push(value); h.n += value.length; bad = 0; seen(value.length); told(h.n, h.all, false) }
      if (h.all && h.n < h.all) throw new Error('cut short')
      break
    } catch (x) { console.log(`download: ${x.message ?? x}, have ${h.n} of ${h.all}`); if (bad >= 90) throw x; if (++bad > 7) throw new Error(BROKE); told(h.n, h.all, true); clearTimeout(idle); await rest(Math.min(8000, 500 * 2 ** bad)) } finally { clearTimeout(idle) }
  }
  const a = new Uint8Array(h.n); let i = 0; for (const c of h.out) { a.set(c, i); i += c.length } delete half[url]
  if (pieces) try { const c = await caches.open('homesim-1'), u = new URL(url); for (const k of await c.keys()) { const x = new URL(k.url); if (x.pathname === u.pathname && x.search !== u.search) await c.delete(k) } await c.put(url, new Response(a)) } catch { /* no room: it is downloaded again next time */ }  // sw.js keeps only files that came in one piece
  return a
}
let boot
const ahead = {}, names = b => [b.home && 'home-' + b.home, b.robot && 'robot-' + b.robot].filter(Boolean)
const CORE = ['pyodide.mjs', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']
/** Python itself, from files that are already here. Pyodide would fetch them in one go each, which a bad connection never finishes. */
async function python(base, F) {
  const real = self.fetch, type = { wasm: 'application/wasm', json: 'application/json' }, code = async n => { const u = URL.createObjectURL(new Blob([F[n]], { type: 'text/javascript' })); try { return await import(u) } catch (x) { console.log('runtime: ' + (x.message ?? x)); return await import(base + 'py/' + n) } finally { URL.revokeObjectURL(u) } }
  self.fetch = (u, o) => { const n = String(u?.url ?? u).split('/').pop().split('?')[0]; return F[n] ? Promise.resolve(new Response(F[n], { headers: { 'Content-Type': type[n.split('.').pop()] ?? 'application/octet-stream' } })) : real(u, o) }
  try { const { loadPyodide } = await code('pyodide.mjs'); await code('pyodide.asm.js'); return await loadPyodide({ indexURL: base + 'py/', env: { HOMESIM_DATA: '/data', HOME: '/home/pyodide', PYTHONDONTWRITEBYTECODE: '1' }, stdout: s => console.log(s), stderr: s => console.log(s) }) }
  finally { self.fetch = real }
}
async function open(conf, more) {
  const base = conf.base, also = more.map(n => n + '.zip').filter(f => conf.v[f]), total = conf.size.runtime + conf.size.engine + also.reduce((a, f) => a + (conf.bytes?.[f] ?? 0), 0); let got = 0, slow = false
  const seen = n => { got += n; step(`${slow ? 'Connection lost, trying again' : 'Downloading'}: ${Math.round(got / 1e6)} of ${Math.round(total / 1e6)} MB`, Math.min(.8, .8 * got / total)) }, told = (_, __, again) => { if (slow !== again) { slow = again; seen(0) } }
  step('Downloading', 0)
  const get = (f, v = '') => bytes(base + 'py/' + f + v, seen, told), C = CORE.map(f => get(f)), P = conf.packs.map(f => get(f, conf.v[f])), M = also.map(f => ahead[f.slice(0, -4)] = get(f, conf.v[f])); for (const x of [...C, ...P, ...M]) x.catch(() => { })
  let F = Object.fromEntries((await Promise.all(C)).map((b, i) => [CORE[i], b])); py = await python(base, F); F = null
  const L = Promise.all(P); await Promise.all(M)
  const packs = await L; step('Unpacking', .84); const site = py.runPython('import site; site.getsitepackages()[0]')
  for (let i = 0; i < packs.length; i++) { py.unpackArchive(packs[i], 'zip', { extractDir: conf.packs[i].startsWith('app') ? '/app' : site }); packs[i] = null }  // free each download at once: phones close pages that take too much memory
  step('Starting the physics', .9); py.runPython("import sys, warnings; sys.path.insert(0, '/app'); warnings.simplefilter('ignore')"); web = py.pyimport('homesim.web'); py.runPython("import os\nfor m in list(sys.modules.values()):\n    f = getattr(m, '__file__', None) or ''\n    if f.endswith('.so') and os.path.exists(f): os.unlink(f)")  // loaded already: the files would only take memory
  step('Starting the physics', 1)
}
async function need(conf, name) { const soon = ahead[name]; delete ahead[name]; if (have.has(name)) return; if (name.startsWith('robot-') && !conf.v[name + '.zip']) { const f = mine[name.slice(6)]; if (!f) throw new Error('This robot is not on this device'); const p = py.toPy(f); web.put_robot(name.slice(6), p); p.destroy(); have.add(name); return } const what = name.startsWith('robot-') ? 'the robot' : 'the room', mb = n => (n / 1e6).toFixed(n < 1e7 ? 1 : 0), z = soon ? await soon : await bytes(conf.base + 'py/' + name + '.zip' + conf.v[name + '.zip'], () => { }, (n, all, again) => all > 3e5 && step(`${again ? 'Connection lost, trying again' : 'Downloading ' + what}: ${mb(n)} of ${mb(all)} MB`, Math.min(.99, n / all))); step('Starting the physics', 1); py.unpackArchive(z, 'zip', { extractDir: '/app/homesim' }); have.add(name) }
let testing = 0, mine = {}, live = ''
function test() { if (!testing) return; const [more, L] = js(web.batch_turn()); send(L, 'test'); if (more) setTimeout(test); else testing = 0 }
const DO = {
  async batch(b, conf) { on = false; clearTimeout(timer); testing = 0; const s = JSON.parse(b.spec); await need(conf, 'home-' + s.home); for (const r of s.robots) await need(conf, 'robot-' + r); web.batch(b.id, b.spec); testing = 1; setTimeout(test); return true },
  mine(b) { mine = b },
  async robot(b, conf) { on = false; testing = 0; web.batch_stop(); clearTimeout(timer); await need(conf, 'home-living_room'); const p = py.toPy(b.files), k = py.toPy(b.wheels ?? null), r = js(web.robot(b.name, b.title, b.wheels ? k : undefined, p, b.model)); p.destroy(); k?.destroy?.(); if (b.wheels) have.add('robot-' + b.name); return [JSON.parse(r[0]), r[1].map(([n, d]) => [n, d.slice()])] },
  halt() { testing = 0; web.batch_stop(); return true },
  async replay(b, conf) { const r = JSON.parse(b.run); await need(conf, 'home-' + r.home); await need(conf, 'robot-' + r.robot); return js(web.replay_glb(b.run)).slice().buffer },
  async start(b, conf) { on = false; testing = 0; web.batch_stop(); clearTimeout(timer); await need(conf, 'home-' + b.home); await need(conf, 'robot-' + b.robot); const p = py.toPy(b), L = js(web.start(p)); p.destroy(); sim = b.id; send(L); on = live === sim; if (on) next(0) },
  async fit(b, conf) { await need(conf, 'home-' + b.home); await need(conf, 'robot-' + b.robot); return JSON.parse(web.fit(b.home, b.robot, b.clutter, b.seed)) },
  brief(b) { mineOnly(b); return JSON.parse(web.brief(b.text, JSON.stringify(b.history ?? []))) },
  heard(b) { mineOnly(b); return JSON.parse(web.heard(b.answer)) },
  can(b) { mineOnly(b); return JSON.parse(web.can(b.item)) },
  glb(b) { mineOnly(b); return js(web.scene_glb()).slice().buffer },
  past(b) { mineOnly(b); return js(web.past(b.t0, b.t1, b.n)).slice().buffer },
}
onmessage = e => {
  const m = e.data
  if (m.type === 'tell') { if (m.sim === sim) web?.tell(m.text); return }
  if (m.type === 'show') { live = m.sim; const was = on; on = !!sim && live === sim && !testing; clearTimeout(timer); if (on) { if (was) timer = setTimeout(go); else next(0) } return }  // only the simulation on the screen runs
  busy = busy.then(async () => {
    try { boot ??= open(m.conf, names(m.body)); await boot; const r = await DO[m.type](m.body, m.conf); say({ type: 'reply', id: m.id, data: r }) }
    catch (x) { if (!web) boot = undefined; console.error(x); say({ type: 'reply', id: m.id, error: String(x.message ?? x).trim().split('\n').pop().replace(/^\w*Error: /, '') }) }
  })
}
