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
async function bytes(url, seen) {
  const r = await fetch(url); if (!r.ok) throw new Error(`${url.split('/').pop()}: ${r.status}`)
  const rd = r.body.getReader(), out = []; let n = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; out.push(value); n += value.length; seen(value.length) }
  const a = new Uint8Array(n); let i = 0; for (const c of out) { a.set(c, i); i += c.length } return a
}
let boot
async function open(conf) {
  const base = conf.base, size = conf.size, total = size.runtime + size.engine; let got = 0; const seen = n => { got += n; step(`Downloading the simulator: ${Math.round(got / 1e6)} of ${Math.round(total / 1e6)} MB`, Math.min(.8, .8 * got / total)) }
  step('Downloading the simulator', 0)
  const { loadPyodide } = await import(base + 'py/pyodide.mjs')
  const L = Promise.all(conf.packs.map(p => bytes(base + 'py/' + p + conf.v[p], seen))); L.catch(() => { })
  py = await loadPyodide({ indexURL: base + 'py/', env: { HOMESIM_DATA: '/data', HOME: '/home/pyodide', PYTHONDONTWRITEBYTECODE: '1' }, stdout: s => console.log(s), stderr: s => console.log(s) }); seen(size.core)
  const packs = await L; step('Unpacking', .84); const site = py.runPython('import site; site.getsitepackages()[0]')
  for (let i = 0; i < packs.length; i++) { py.unpackArchive(packs[i], 'zip', { extractDir: conf.packs[i].startsWith('app') ? '/app' : site }); packs[i] = null }  // free each download at once: phones close pages that take too much memory
  step('Starting the physics', .9); py.runPython("import sys, warnings; sys.path.insert(0, '/app'); warnings.simplefilter('ignore')"); web = py.pyimport('homesim.web'); py.runPython("import os\nfor m in list(sys.modules.values()):\n    f = getattr(m, '__file__', None) or ''\n    if f.endswith('.so') and os.path.exists(f): os.unlink(f)")  // loaded already: the files would only take memory
  step('Starting the physics', 1)
}
async function need(conf, name) { if (have.has(name)) return; if (name.startsWith('robot-') && !conf.v[name + '.zip']) { const f = mine[name.slice(6)]; if (!f) throw new Error('This robot is not on this device'); const p = py.toPy(f); web.put_robot(name.slice(6), p); p.destroy(); have.add(name); return } const z = await bytes(conf.base + 'py/' + name + '.zip' + conf.v[name + '.zip'], () => { }); py.unpackArchive(z, 'zip', { extractDir: '/app/homesim' }); have.add(name) }
let testing = 0, mine = {}, live = ''
function test() { if (!testing) return; const [more, L] = js(web.batch_turn()); send(L, 'test'); if (more) setTimeout(test); else testing = 0 }
const DO = {
  async batch(b, conf) { on = false; clearTimeout(timer); testing = 0; const s = JSON.parse(b.spec); await need(conf, 'home-' + s.home); for (const r of s.robots) await need(conf, 'robot-' + r); web.batch(b.id, b.spec); testing = 1; setTimeout(test); return true },
  mine(b) { mine = b },
  async robot(b, conf) { on = false; testing = 0; web.batch_stop(); clearTimeout(timer); await need(conf, 'home-living_room'); const p = py.toPy(b.files), k = py.toPy(b.wheels ?? null), r = js(web.robot(b.name, b.title, b.wheels ? k : undefined, p)); p.destroy(); k?.destroy?.(); if (b.wheels) have.add('robot-' + b.name); return [JSON.parse(r[0]), r[1].map(([n, d]) => [n, d.slice()])] },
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
    try { boot ??= open(m.conf); await boot; const r = await DO[m.type](m.body, m.conf); say({ type: 'reply', id: m.id, data: r }) }
    catch (x) { if (!web) boot = undefined; console.error(x); say({ type: 'reply', id: m.id, error: String(x.message ?? x).trim().split('\n').pop().replace(/^\w*Error: /, '') }) }
  })
}
