'use strict';
/*
 * PLCFACTORY runtime: scan cycle, configurable sensor layer, actuator layer,
 * forces, alarms, events and trend history. One instance runs in the server.
 */
const C = require('./compiler');
const NET = require('./network');
const LD = require('./ladder');
const { makeSandbox, normalizeLayout } = require('../plants/sandbox');
const { History } = require('../history');
const { truthy, num, coerce, defVal, ELEM } = C;

const PANEL_SIGNALS = {
  pb_start: { label: 'Operator panel: START pushbutton pressed', kind: 'bool' },
  pb_stop: { label: 'Operator panel: STOP pushbutton pressed', kind: 'bool' },
  estop: { label: 'Operator panel: E-STOP tripped', kind: 'bool' },
};

const ANALOG_FAULTS = ['none', 'stuck', 'drift', 'noisy', 'fail_low', 'fail_high', 'wire_break'];
const DISCRETE_FAULTS = ['none', 'stuck_off', 'stuck_on', 'wire_break'];
const ACT_FAULTS = ['none', 'stuck_off', 'stuck_on'];

const WATCHDOG = 200;      // ms per scan
const HIST_MAX = 1200;     // 120 s at 10 Hz
const HIST_EVERY = 100;    // ms

function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

class Runtime {
  constructor(plants) {
    this.plants = plants;          // { id: plantDef }
    this.plc = 'STOP';
    this.fault = '';
    this.scanMs = 50;
    this.scanTime = 0;
    this.scanCount = 0;
    this.firstScan = false;
    this.tags = {};
    this.io = {};
    this.program = null;
    this.loaded = '';
    this.leaves = []; this.leafMap = {}; this.fbs = []; this.fbMap = {};
    this.forces = {};
    this.panel = { pb_start: false, pb_stop: false, estop: false };
    this.alm = {};
    this.events = [];
    this.evVer = 0;
    this.almVer = 0;
    this.tagVer = 0;
    this.projVer = 0;
    this.hist = { t: [], v: {} };
    this.histAcc = 0;
    this.sensorRt = {};
    this.long = new History(); this.longAcc = 0;
    this.minor = null; this.minorSeen = {};
    this.onAlarm = () => {};
    this.onChange = () => {};
  }

  // ---------- project / scenario ----------
  resolveDef(project) {
    if (project.scen === 'sandbox') { project.layout = normalizeLayout(project.layout).layout; return makeSandbox(project.layout); }
    return this.plants[project.scen];
  }
  load(project) {
    const def = this.resolveDef(project);
    if (!def) throw new Error('Unknown scenario ' + project.scen);
    this.def = def;
    this.project = project;
    this.st = def.create();
    this.plc = 'STOP'; this.fault = '';
    this.forces = {};
    this.alm = {}; this.sensorRt = {};
    this.hidden = Object.assign({ sensors: {}, acts: {} }, (project.challenge && project.challenge.hidden) || {});
    this.loto = !!(project.challenge && project.challenge.loto);
    this.hist = { t: [], v: {} }; this.long.reset(); this.minor = null;
    this.buildIo();
    normalizeProject(project);
    const r = this.download(unitsOf(project), false);
    this.log('SYS', `Loaded scenario: ${def.name}${r.ok ? '' : ' (program has errors — fix and download)'}`);
    this.projVer++;
    return r;
  }

  signalCatalog() {
    const sig = {};
    for (const k in PANEL_SIGNALS) sig[k] = PANEL_SIGNALS[k];
    Object.assign(sig, this.def.signals);
    return { signals: sig, probes: this.def.probes || {} };
  }

  buildIo() {
    const io = {};
    const add = (name, type, kind, desc, extra) => {
      const K = name.toUpperCase();
      io[K] = Object.assign({ name, type, base: ELEM[type], kind, desc, v: defVal(ELEM[type]) }, extra || {});
    };
    for (const s of this.project.sensors) {
      if (!s.tag || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(s.tag)) continue;
      let type = 'BOOL', kind = 'DI';
      if (s.type === 'analog') { kind = 'AI'; type = s.scale === 'raw' ? 'INT' : 'REAL'; }
      add(s.tag, type, kind, s.desc || this.sensorDesc(s), { sensor: s.id });
    }
    for (const [name, type, kind, desc] of this.def.actuators) add(name, type, kind, desc);
    add('FirstScan', 'BOOL', 'SYS', 'TRUE during the first scan after the PLC enters RUN');
    io.FIRSTSCAN.kind = 'SYS';
    add('ScanCount', 'DINT', 'SYS', 'Number of scans since RUN');
    io.SCANCOUNT.kind = 'SYS';
    this.net = NET.evaluate(this.project.network, this.netPoints());
    for (const n in this.net.sys) { add(n, 'BOOL', 'SYS', 'TRUE while this network device is online (connection OK)'); io[n.toUpperCase()].kind = 'SYS'; }
    // keep previous values where possible
    for (const K in io) if (this.io[K] && this.io[K].base === io[K].base) io[K].v = this.io[K].v;
    this.io = io;
  }

  netPoints() {
    const pts = [];
    for (const s of this.project.sensors || []) if (s.tag) pts.push({ tag: s.tag, k: s.type === 'analog' ? 'AI' : 'DI' });
    for (const [name, type] of this.def.actuators) pts.push({ tag: name, k: type === 'BOOL' ? 'DO' : 'AO' });
    return pts;
  }

  /** network edited (or a cable unplugged / device powered off) */
  setNetwork(network) {
    this.project.network = network;
    const before = Object.keys((this.net || {}).sys || {}).join();
    this.net = NET.evaluate(network, this.netPoints());
    let r = { ok: true };
    if (Object.keys(this.net.sys).join() !== before) {
      this.buildIo();
      r = this.download(unitsOf(this.project), true);
      if (!r.ok && this.plc === 'RUN') this.setMode('STOP');
    }
    const bad = Object.keys(this.net.bad).length;
    this.log('SYS', 'Network changed' + (bad ? ` — ${bad} I/O point${bad > 1 ? 's' : ''} faulted` : ''));
    this.projVer++;
    return r;
  }

  sensorDesc(s) {
    const cat = this.signalCatalog();
    const lab = (cat.signals[s.signal] || cat.probes[s.signal] || { label: s.signal }).label;
    switch (s.type) {
      case 'analog': return `${lab} (${s.lo}–${s.hi}${(cat.signals[s.signal] || {}).unit ? ' ' + cat.signals[s.signal].unit : ''}${s.scale === 'mA' ? ', as 4–20 mA' : s.scale === 'raw' ? ', raw 0–27648' : ''})`;
      case 'switch': return `${lab} ${s.op} ${s.sp} (${s.contact})`;
      case 'probe': return `${lab} at ${s.pos} mm (${s.contact})`;
      default: return `${lab} (${s.contact})`;
    }
  }

  /** Sandbox: replace the machine layout, keeping the state of components that still exist. */
  setLayout(raw) {
    const { layout, errors } = normalizeLayout(raw);
    const old = this.st, oldLayout = this.project.layout;
    this.project.layout = layout;
    this.def = makeSandbox(layout);
    const st = this.def.create();
    if (old && old.c && oldLayout) {
      const oldTypes = Object.fromEntries((oldLayout.components || []).map(c => [c.id, c.type]));
      for (const c of layout.components) if (old.c[c.id] && oldTypes[c.id] === c.type) Object.assign(st.c[c.id], old.c[c.id]);
      st.faults = old.faults || {};
    }
    this.st = st;
    this.sensorRt = {};
    this.buildIo();
    const r = this.download(unitsOf(this.project), true);
    if (!r.ok && this.plc === 'RUN') this.setMode('STOP');
    this.log('SYS', 'Machine layout changed' + (r.ok ? '' : ' — program no longer compiles, PLC stopped'));
    this.projVer++;
    return Object.assign(r, { layoutErrors: errors });
  }

  setSensors(sensors) {
    this.project.sensors = sensors;
    this.sensorRt = {};
    this.buildIo();
    const r = this.download(unitsOf(this.project), true);
    this.log('SYS', 'I/O configuration changed' + (r.ok ? '' : ' — program no longer compiles, PLC stopped'));
    if (!r.ok && this.plc === 'RUN') this.setMode('STOP');
    this.projVer++;
    return r;
  }

  // ---------- program ----------
  /** units = { types, globals, pous:[{id,name,lang,src|rungs}] } */
  download(units, warm = true, dry = false, opts = {}) {
    units = canonUnits(units);
    if (opts.online && (units.types || '').replace(/\s+/g, ' ').trim() !== (this.project.types || '').replace(/\s+/g, ' ').trim())
      return { ok: false, unit: 'Data types', line: 0, online: true, msg: 'Data types (UDTs) cannot be changed while the PLC is running. Stop the PLC and do a full download — in a live plant that stops production.' };
    const tags = {};
    for (const k in this.io) tags[k] = this.io[k];
    if (opts.online && JSON.stringify(units.aois || []) !== JSON.stringify(canonUnits(this.project).aois || []))
      return { ok: false, unit: '', line: 0, online: true, msg: 'Add-On Instructions cannot be edited while the PLC is running. Stop the PLC and do a full download.' };
    const st = [{ name: 'Data types', kind: 'types', src: units.types || '' }, { name: 'Globals', kind: 'globals', src: units.globals || '' }];
    const maps = {};
    let cur = null;
    try {
      const build = (p, i) => {
        cur = p.name;
        if (p.lang !== 'LD') return { name: p.name, id: p.id, lang: 'ST', src: p.src || '' };
        const g = LD.toST(p, i + 1), decl = p.decl ? p.decl + '\n' : '', skip = decl ? decl.split('\n').length - 1 : 0;      // ladder has its tags in a separate declaration text
        maps[p.name] = { map: g.map, skip };
        return { name: p.name, id: p.id, lang: 'LD', src: decl + g.src };
      };
      (units.pous || []).forEach((p, i) => st.push(build(p, i)));
      st.splice(1, 0, ...(units.aois || []).map((a, i) => Object.assign(build(a, 100 + i), { kind: 'aoi' })));
    } catch (e) {
      if (e instanceof LD.LdError) return { ok: false, unit: cur, rung: e.rung, line: 0, msg: `Rung ${e.rung}: ${e.message}` };
      throw e;
    }
    const names = new Set();
    for (const a of units.aois || []) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(a.name || '')) return { ok: false, unit: a.name, line: 0, msg: `Instruction name '${a.name}' must start with a letter (letters, digits, _)` };
      if (names.has(a.name.toUpperCase())) return { ok: false, unit: a.name, line: 0, msg: `Two instructions are called '${a.name}'` };
      names.add(a.name.toUpperCase());
    }
    for (const p of units.pous || []) {
      if (!/^[A-Za-z_][A-Za-z0-9_ ]{0,31}$/.test(p.name || '')) return { ok: false, unit: p.name, line: 0, msg: `Program name '${p.name}' must start with a letter (letters, digits, spaces, _)` };
      const N = p.name.replace(/\s+/g, '').toUpperCase();
      if (names.has(N)) return { ok: false, unit: p.name, line: 0, msg: `The name '${p.name}' is used twice` };
      names.add(N);
    }
    let res;
    try { res = C.compileUnits(st, tags); }
    catch (e) {
      if (e instanceof C.PlcError) {
        const m = maps[e.unit];
        if (m && e.line <= m.skip) return { ok: false, unit: e.unit, line: e.line, decl: true, msg: `Tags, line ${e.line}: ${e.message}` };
        if (m) { const rung = m.map[(e.line || 1) - 1 - m.skip] || 0; return { ok: false, unit: e.unit, rung, line: 0, msg: (rung ? `Rung ${rung}: ` : '') + e.message.replace(/_L\d+_/g, '') }; }
        return { ok: false, unit: e.unit, line: e.line, msg: e.message };
      }
      return { ok: false, line: 0, msg: String(e.message || e) };
    }
    if (dry) return { ok: true, vars: res.declared.length };
    // a program tag's name can change when another program declares the same one: follow it by its owner
    const oldKey = {}, moved = {};
    if (this.tagsOf === this.project) {
      const was = {}; for (const K in this.tags) if (this.tags[K].own) was[this.tags[K].own] = K;
      for (const K of res.declared) { const o = tags[K].own && was[tags[K].own]; if (o && o !== K) { oldKey[K] = o; moved[o] = tags[K].name; } }
    }
    const prev = K => this.tags[oldKey[K] || K];
    if (opts.online) {
      const sig = t => { try { return JSON.stringify(C.tagType(t)); } catch (e) { return String(t.type); } };
      for (const K of res.declared) {
        const n = tags[K], o = prev(K);
        if (!o || o.kind === 'DI' || o.kind === 'AI' || o.kind === 'DO' || o.kind === 'AO' || o.kind === 'SYS') continue;
        if (n.kind !== o.kind || (n.kind === 'FB' ? n.type !== o.type : sig(n) !== sig(o)))
          return { ok: false, line: 0, online: true, msg: `'${n.name}' changes data type or size. Existing variables cannot be redeclared online — stop the PLC and do a full download, or add a new variable instead.` };
      }
    }
    if (warm) {
      for (const K of res.declared) {
        const n = tags[K], o = prev(K);
        if (!o || o.kind === 'DI' || o.kind === 'AI') continue;
        if (n.kind === 'FB' && o.kind === 'FB' && n.type === o.type) Object.assign(n.fb, o.fb);
        else if (n.kind === 'MEM' && o.kind === 'MEM') n.v = merge(n.t, n.v, o.v);
      }
    }
    // a download passes through program mode: outputs drop, and the new program drives the ones it uses.
    // (Without this, an output the new program never writes keeps its old value and looks "alive".)
    for (const K in tags) if ((tags[K].kind === 'DO' || tags[K].kind === 'AO') && this.tags[K]) tags[K].v = tags[K].kind === 'DO' ? false : 0;
    // first good program after this project was loaded: put the RETAIN values back (not after a cold download)
    if (this.tagsOf !== this.project) { this.tagsOf = this.project; if (!opts.cold) restoreRetained(this.project.retain, tags); }
    this.tags = tags;
    this.types = res.types;
    if (Object.keys(moved).length) this.followTags(moved);
    this.program = res.fn;
    this.buildLeaves();
    for (const k in this.forces) if (!this.leafMap[k]) delete this.forces[k];
    this.loaded = JSON.stringify(units);
    Object.assign(this.project, { types: units.types || '', globals: units.globals || '', aois: units.aois, pous: units.pous || [] });
    delete this.project.src;
    this.tagVer++;
    return { ok: true, vars: res.declared.length };
  }

  /** current values of the variables declared in VAR RETAIN / PERSISTENT blocks: { NAME: { t: type, v: value } } */
  retained() {
    if (this.tagsOf !== this.project) return this.project.retain;      // its program never compiled: keep what was saved
    let out;
    for (const K in this.tags) { const t = this.tags[K]; if (t.retain) (out = out || {})[K] = { t: t.type, v: JSON.parse(JSON.stringify(t.v)) }; }
    return out;
  }

  /** HMI, alarms and trend pens keep pointing at the same tag when its full name changes */
  followTags(moved) {
    const fix = s => { const K = normKey(s || ''); for (const o in moved) if (K === o || (K.startsWith(o) && /[.[]/.test(K[o.length]))) return moved[o] + String(s).replace(/\s+/g, '').slice(o.length); return s; };
    for (const w of this.project.hmi || []) for (const k of ['tag', 'tag2']) if (w[k]) w[k] = fix(w[k]);
    for (const a of this.project.alarms || []) a.tag = fix(a.tag);
    for (const p of this.project.pens || []) p.tag = fix(p.tag);
    for (const o in moved) this.log('SYS', `${o} is now ${moved[o]}: more than one program uses that name`);
    this.projVer++;
  }

  // Flatten every variable into elementary "leaves" (Motor1.Run, Track[2].Bad …) for tags/HMI/alarms/trend/Modbus
  buildLeaves() {
    const leaves = [], fbs = [], map = {}, fbMap = {}, inst = {};
    const LIMIT = 6000;
    const walk = (t, name, key, get, set, kind, desc, top) => {
      if (leaves.length >= LIMIT) return;
      if (t.k === 'e') {
        const leaf = { key, name, type: t.name, base: t.b, t, kind, desc, get, set, top };
        leaves.push(leaf); map[key] = leaf;
      } else if (t.k === 's') {
        if (t.aoi) (inst[t.name] = inst[t.name] || []).push(name);
        for (const f of t.fields) if (!/^_L\d+_/.test(f.N)) walk(f.t, `${name}.${f.name}`, `${key}.${f.N}`, () => get()[f.N], v => { get()[f.N] = v; }, kind, '', top);
      } else if (t.k === 'a') {
        for (let i = t.lo; i <= t.hi; i++) { const j = i - t.lo; walk(t.of, `${name}[${i}]`, `${key}[${i}]`, () => get()[j], v => { get()[j] = v; }, kind, '', top); }
      } else if (t.k === 'f') {
        const fb = { key, name, type: t.name, kind: 'FB', desc: C.FB_TYPES[t.name].desc, get, top };
        fbs.push(fb); fbMap[key] = fb;
      }
    };
    for (const K in this.tags) {
      const tag = this.tags[K];
      if (/^_L\d+_/.test(K)) continue;       // ladder internals
      const t = C.tagType(tag);
      walk(t, tag.name, K, tag.kind === 'FB' ? () => tag.fb : () => tag.v, v => { tag.v = v; }, tag.kind === 'FB' ? 'MEM' : tag.kind, tag.desc || '', K);
    }
    this.leaves = leaves; this.leafMap = map; this.fbs = fbs; this.fbMap = fbMap; this.aoiInst = inst;
  }

  setMode(m) {
    if (m === 'RUN') {
      if (!this.program) return { ok: false, msg: 'No program downloaded' };
      this.plc = 'RUN'; this.fault = ''; this.minor = null; this.minorSeen = {}; this.firstScan = true; this.scanCount = 0;
    } else this.plc = 'STOP';
    this.log('PLC', `PLC → ${this.plc}`);
    return { ok: true };
  }

  faultPlc(msg) {
    this.plc = 'FAULT'; this.fault = msg;
    this.log('FAULT', 'PLC FAULT: ' + msg);
  }

  // ---------- sensors ----------
  sig(key) {
    if (key in this.panel) return this.panel[key];
    return this.def.sig(this.st, key);
  }

  readSensors(dt) {
    const sec = dt / 1000;
    const cat = this.def.signals;
    for (const s of this.project.sensors) {
      const tag = this.io[(s.tag || '').toUpperCase()];
      if (!tag) continue;
      const rt = this.sensorRt[s.id] || (this.sensorRt[s.id] = { state: false, drift: 0, last: null });
      const fault = this.hidden.sensors[(s.tag || '').toUpperCase()] || s.fault || 'none';
      if (s.type === 'analog') {
        const lo = +s.lo, hi = +s.hi, span = (hi - lo) || 1;
        let v = num(this.sig(s.signal));
        const meta = cat[s.signal] || {};
        v += gauss() * span * (+s.noise || 0) / 100;
        if (fault === 'noisy') v += gauss() * span * 0.05;
        if (fault === 'drift') { rt.drift += span * 0.004 * sec; v += rt.drift; } else rt.drift = 0;
        if (fault === 'stuck') { if (rt.last === null) rt.last = v; v = rt.last; } else rt.last = v;
        const frac = (v - lo) / span;
        let out;
        if (s.scale === 'mA') {
          out = Math.min(20.5, Math.max(3.8, 4 + 16 * frac));
          if (fault === 'fail_low') out = 3.6; else if (fault === 'fail_high') out = 21.0; else if (fault === 'wire_break') out = 0;
          out = Math.round(out * 1000) / 1000;
        } else if (s.scale === 'raw') {
          out = Math.round(Math.min(32511, Math.max(-4864, 27648 * frac)));
          if (fault === 'fail_low') out = -4864; else if (fault === 'fail_high' || fault === 'wire_break') out = 32767;
        } else {
          out = Math.min(hi + span * 0.03, Math.max(lo - span * 0.03, v));
          if (fault === 'fail_low' || fault === 'wire_break') out = lo; else if (fault === 'fail_high') out = hi;
          const d = meta.dec != null ? meta.dec + 1 : 3;
          out = Math.round(out * 10 ** d) / 10 ** d;
        }
        tag.v = coerce(tag.base, out);
      } else {
        let phys;
        if (s.type === 'switch') {
          const v = num(this.sig(s.signal)), sp = +s.sp, h = Math.abs(+s.hyst || 0);
          if (s.op === '<=') { if (!rt.state && v <= sp) rt.state = true; else if (rt.state && v > sp + h) rt.state = false; }
          else { if (!rt.state && v >= sp) rt.state = true; else if (rt.state && v < sp - h) rt.state = false; }
          phys = rt.state;
        } else if (s.type === 'probe') {
          phys = !!this.def.probe(this.st, s.signal, +s.pos);
        } else {
          phys = truthy(this.sig(s.signal));
        }
        if (fault === 'stuck_off') phys = false; else if (fault === 'stuck_on') phys = true;
        let out = s.contact === 'NC' ? !phys : phys;
        if (fault === 'wire_break') out = false;
        tag.v = out;
      }
    }
  }

  applyForces() {
    for (const K in this.forces) { const l = this.leafMap[K]; if (l) l.set(coerce(l.base, this.forces[K])); }
  }

  outputs() {
    const out = {}, af = this.project.actFaults || {};
    for (const [name, type] of this.def.actuators) {
      const t = this.io[name.toUpperCase()];
      let v = t.v;
      if (this.loto) { out[name] = type === 'BOOL' ? false : 0; continue; }   // locked out: energy isolated
      if (this.net.bad[name]) { out[name] = type === 'BOOL' ? false : 0; continue; }   // module faulted / not wired: safe state
      const f = this.hidden.acts[name] || af[name];
      if (f === 'stuck_off') v = type === 'BOOL' ? false : 0;
      else if (f === 'stuck_on') v = type === 'BOOL' ? true : 100;
      out[name] = v;
    }
    return out;
  }

  // ---------- scan ----------
  scan(dt) {
    this.readSensors(dt);
    if (this.net.active) {
      for (const t in this.net.bad) { const x = this.io[t.toUpperCase()]; if (x && (x.kind === 'DI' || x.kind === 'AI')) x.v = defVal(x.base); }
      for (const n in this.net.sys) this.io[n.toUpperCase()].v = this.net.sys[n];
    }
    this.applyForces();
    this.io.FIRSTSCAN.v = this.plc === 'RUN' && this.firstScan;
    if (this.plc === 'RUN' && this.program) {
      C.RT.dt = dt;
      const t0 = process.hrtime.bigint();
      C.RT.until = Date.now() + WATCHDOG;
      C.RT.minors = 0; C.RT.minorBit = false; C.RT.v = false;
      try { this.program(); }
      catch (e) { this.faultPlc(e instanceof C.RtError ? e.message : 'Runtime error: ' + (e.message || e)); }
      this.scanTime = Number(process.hrtime.bigint() - t0) / 1e6;
      if (this.scanTime > WATCHDOG && this.plc !== 'FAULT') this.faultPlc(`Type 06 Code 01 — Watchdog: scan took ${this.scanTime.toFixed(0)} ms (limit ${WATCHDOG} ms)`);
      if (C.RT.minors) this.minorFault(C.RT.minors, C.RT.lastMinor);
      this.firstScan = false;
      this.scanCount++;
      this.io.SCANCOUNT.v = this.scanCount;
    }
    if (this.plc !== 'RUN') {
      for (const [name, type] of this.def.actuators) this.io[name.toUpperCase()].v = defVal(ELEM[type]);
    }
    this.applyForces();
    this.def.step(this.st, this.outputs(), dt / 1000, this);
    this.evalAlarms();
    this.histAcc += dt;
    if (this.histAcc >= HIST_EVERY) { this.histAcc = 0; this.sample(); }
    this.longAcc += dt;
    if (this.longAcc >= 1000) { this.longAcc = 0; if (this.keepLong) this.sampleLong(); }
  }

  /** minor faults are logged and counted; the PLC keeps running */
  minorFault(n, f) {
    const now = Date.now(), k = f.unit + '|' + f.line + '|' + f.msg.replace(/-?\d+(\.\d+)?/, '#');
    this.minor = { count: ((this.minor || {}).count || 0) + n, t: now, code: `Type 0${f.type} Code 0${f.code}`, unit: f.unit, line: f.line, msg: f.msg.replace(/_L\d+_\w+/g, 'rung') };
    if (now - (this.minorSeen[k] || 0) > 30000) { this.minorSeen[k] = now; this.log('MINOR', `Minor fault (${this.minor.code}) in ${f.unit}: ${this.minor.msg}`); }
  }
  sampleLong() {
    const read = K => { const v = this.leafValue(K); return v === undefined || typeof v === 'string' ? undefined : num(v); };
    this.long.prune(K => this.leafValue(K) !== undefined);
    const keys = [], pens = (this.project.pens || []).map(p => this.resolve(p.tag || '')).filter(Boolean);
    for (const K of pens) if (read(K) !== undefined) this.long.want(K);
    for (const l of this.leaves) if (l.kind !== 'MEM' && l.kind !== 'SYS') keys.push(l.key);
    for (const l of this.leaves) if (l.kind === 'MEM' && keys.length < 400) keys.push(l.key);
    this.long.add(Date.now(), read, keys);
  }

  // ---------- tags ----------
  /** tag key for a name. Program:Main.Speed also finds Speed when only Main declares it. */
  resolve(name) {
    const K = normKey(name), m = /^PROGRAM:([^.]+)\.(.+)$/.exec(K);
    if (!m || K in this.leafMap) return K;
    const base = /^\w+/.exec(m[2])[0], own = this.tags[`PROGRAM:${m[1]}.${base}`] ? null : (this.tags[base] || {}).own;
    const p = own && (this.project.pous || []).find(x => normKey(x.name) === m[1]);
    return p && own === `${p.id}|${base}` ? m[2] : K;
  }
  write(name, value) {
    const parse = v => (typeof v === 'string' ? (v === 'true' ? true : v === 'false' ? false : parseFloat(v)) : v);
    const K = this.resolve(name);
    const l = this.leafMap[K];
    if (l) {
      if (l.kind === 'SYS') return false;
      const v = l.base === 'STRING' ? coerce('STRING', value) : C.clampTo(l.t, parse(value));
      if (K in this.forces) this.forces[K] = v;
      l.set(v);
      return true;
    }
    const dot = K.lastIndexOf('.');                 // function block input, e.g. TempPID.KP or Loop[1].Pid.KP
    if (dot > 0) {
      const fb = this.fbMap[K.slice(0, dot)];
      if (!fb) return false;
      const mem = C.alias(fb.type, K.slice(dot + 1));
      const ty = C.FB_TYPES[fb.type].in[mem];
      if (!ty) return false;
      fb.get()[mem] = coerce(ELEM[ty], parse(value));
      return true;
    }
    return false;
  }
  force(name, value) {
    const K = this.resolve(name), l = this.leafMap[K];
    if (!l) return false;
    if (value === null || value === undefined) { delete this.forces[K]; this.log('FORCE', `Force removed: ${l.name}`); }
    else { this.forces[K] = C.clampTo(l.t, value); l.set(this.forces[K]); this.log('FORCE', `Forced ${l.name} = ${this.forces[K]}`); }
    return true;
  }
  leafValue(name) {
    const K = this.resolve(name), l = this.leafMap[K];
    if (l) return l.get();
    const dot = K.lastIndexOf('.');
    if (dot > 0) { const fb = this.fbMap[K.slice(0, dot)]; if (fb) return C.fbMember(fb.type, fb.get(), K.slice(dot + 1)); }
    return undefined;
  }

  // ---------- alarms ----------
  evalAlarms() {
    const now = Date.now();
    for (const a of this.project.alarms) {
      const tv = this.leafValue(a.tag || '');
      let act = false;
      if (tv !== undefined && typeof tv !== 'object') {
        const v = num(tv), x = parseFloat(a.val);
        switch (a.cond) {
          case 'TRUE': act = truthy(tv); break;
          case 'FALSE': act = !truthy(tv); break;
          case '>': act = v > x; break;
          case '<': act = v < x; break;
          case '>=': act = v >= x; break;
          case '<=': act = v <= x; break;
          case '=': act = v === x; break;
          case '<>': act = v !== x; break;
        }
      }
      let r = this.alm[a.id];
      if (!r) r = this.alm[a.id] = { active: false, acked: true, t: 0, since: 0 };
      // deadband: once in alarm, an analog value must come back past the limit by this much before it clears
      const db = Math.abs(parseFloat(a.db) || 0);
      if (r.active && db && !act && tv !== undefined && typeof tv !== 'object') { const v = num(tv), x = parseFloat(a.val); if (a.cond[0] === '>') act = v > x - db; else if (a.cond[0] === '<' && a.cond !== '<>') act = v < x + db; }
      // on-delay: the condition must hold this long before the alarm is raised
      const delay = Math.max(0, parseFloat(a.delay) || 0) * 1000;
      if (!act) r.since = 0; else if (!r.since) r.since = now;
      if (act && !r.active && delay && now - r.since < delay) act = false;
      if (r.shelved && r.shelved <= now) { r.shelved = 0; this.almVer++; this.alarmEvent('UNSHELVE', a, 'time is up'); }
      if (act && !r.active) { r.active = true; r.acked = false; r.t = now; this.almVer++; this.alarmEvent('ALARM', a, r.shelved ? 'shelved' : ''); }
      else if (!act && r.active) { r.active = false; r.tc = now; this.almVer++; this.alarmEvent('CLEAR', a, `after ${dur(now - r.t)}`); }
    }
  }
  alarmEvent(type, a, note, user) {
    const v = this.leafValue(a.tag || '');
    this.log(type, `${a.msg || a.tag}${note ? ` (${note})` : ''}${user ? ' — ' + user : ''}`, a.pri);
    this.onAlarm({ t: Date.now(), type, tag: a.tag || '', msg: a.msg || a.tag || '', pri: a.pri || 'Medium', val: typeof v === 'number' ? +v.toPrecision(6) : v, note: note || undefined, user: user || undefined });
  }
  /** hide an alarm for a while (minutes; 0 = bring it back). It keeps being logged. */
  shelve(id, minutes, user) {
    const a = this.project.alarms.find(x => x.id === id); if (!a) return false;
    const r = this.alm[id] || (this.alm[id] = { active: false, acked: true, t: 0, since: 0 }), m = Math.min(480, Math.max(0, +minutes || 0));
    r.shelved = m ? Date.now() + m * 60000 : 0;
    this.almVer++; this.alarmEvent(m ? 'SHELVE' : 'UNSHELVE', a, m ? `for ${m} min` : '', user);
    return true;
  }
  ack(id, user) {
    for (const a of this.project.alarms) {
      if (id !== 'all' && a.id !== id) continue;
      const r = this.alm[a.id];
      if (r && !r.acked) { r.acked = true; this.alarmEvent('ACK', a, '', user); }
    }
    this.almVer++;
  }
  alarmList() {
    const out = [];
    for (const a of this.project.alarms) {
      const r = this.alm[a.id];
      if (r && !r.shelved && (r.active || !r.acked)) out.push({ id: a.id, msg: a.msg || a.tag, pri: a.pri || 'Medium', active: r.active, acked: r.acked, t: r.t });
    }
    const pr = { High: 0, Medium: 1, Low: 2 };
    return out.sort((x, y) => (pr[x.pri] - pr[y.pri]) || (y.t - x.t));
  }

  shelvedList() { return this.project.alarms.filter(a => (this.alm[a.id] || {}).shelved).map(a => ({ id: a.id, msg: a.msg || a.tag, pri: a.pri || 'Medium', active: this.alm[a.id].active, until: this.alm[a.id].shelved })); }

  log(type, msg, pri) {
    this.events.unshift({ t: Date.now(), type, msg, pri: pri || '' });
    if (this.events.length > 300) this.events.length = 300;
    this.evVer++;
  }

  // ---------- history ----------
  sample() {
    const h = this.hist;
    h.t.push(Date.now());
    if (h.t.length > HIST_MAX) h.t.shift();
    const n = Math.min(this.leaves.length, 800);
    for (let i = 0; i < n; i++) {
      const l = this.leaves[i];
      let a = h.v[l.key];
      if (!a) a = h.v[l.key] = [];
      a.push(l.base === 'STRING' ? null : num(l.get()));
      if (a.length > HIST_MAX) a.shift();
    }
    for (const K in h.v) if (!this.leafMap[K]) delete h.v[K];
  }

  // ---------- snapshots ----------
  tagValues() {
    const v = {}, fb = {};
    for (const l of this.leaves) v[l.key] = l.get();
    for (const f of this.fbs) { const st = f.get(), o = {}; for (const m in st) if (m[0] !== '_') o[m] = st[m]; fb[f.key] = o; }
    return { v, fb };
  }
  tagMeta() {
    const out = this.leaves.map(l => ({ key: l.key, name: l.name, type: l.type, kind: l.kind, desc: l.desc || '', top: l.top, sensor: (this.tags[l.top] || {}).sensor || null }));
    for (const f of this.fbs) out.push({ key: f.key, name: f.name, type: f.type, kind: 'FB', desc: f.desc || '', top: f.top });
    return out;
  }
  typeList() {
    return Object.values(this.types || {}).map(t => t.aoi ? { name: t.name, kind: 'aoi', params: t.params.map(p => ({ name: p.name, type: p.t.name, dir: p.dir })), inst: (this.aoiInst || {})[t.name] || [] } : t.enum ? { name: t.name, kind: 'enum', values: t.enum } : ({ name: t.name, kind: t.k, fields: t.k === 's' ? t.fields.map(f => ({ name: f.name, type: f.t.name })) : null, of: t.k === 'a' ? t.name : null }));
  }
  snapshot() {
    const tv = this.tagValues();
    return {
      scen: this.project.scen, ws: this.project.ws, plc: this.plc, fault: this.fault, scanTime: this.scanTime, scanMs: this.scanMs, scanCount: this.scanCount,
      tags: tv.v, fb: tv.fb, forces: this.forces, panel: this.panel, loto: !!this.loto,
      net: this.net.active ? { online: this.net.online, hmi: this.net.hmi, scada: this.net.scada, bad: Object.keys(this.net.bad).length } : null,
      out: this.outputs(),
      plant: this.def.view(this.st), alarms: this.alarmList(), shelved: this.shelvedList(), minor: this.minor,
      almVer: this.almVer, evVer: this.evVer, tagVer: this.tagVer, projVer: this.projVer, t: Date.now(),
    };
  }
}

function restoreRetained(saved, tags) {
  if (!saved || typeof saved !== 'object') return;
  for (const K of Object.keys(saved)) {
    const n = tags[K], o = saved[K];
    if (!n || !n.retain || !o || o.t !== n.type || o.v === undefined || o.v === null) continue;     // renamed, removed or another type: starts fresh
    if (n.kind === 'FB') { if (typeof o.v === 'object') Object.assign(n.fb, o.v); } else n.v = merge(n.t, n.v, o.v);
  }
}
const dur = ms => { const s = Math.round(ms / 1000); return s < 60 ? s + ' s' : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min`; };
function normKey(name) { return String(name).replace(/\s+/g, '').toUpperCase(); }
function merge(t, nv, ov) {
  if (ov === undefined || ov === null) return nv;
  if (t.k === 'e') return typeof ov === 'object' ? nv : C.coerce(t.b, ov);
  if (t.k === 's') { if (typeof ov !== 'object') return nv; for (const f of t.fields) if (f.N in ov) nv[f.N] = merge(f.t, nv[f.N], ov[f.N]); return nv; }
  if (t.k === 'a') { if (!Array.isArray(ov)) return nv; for (let i = 0; i < nv.length && i < ov.length; i++) nv[i] = merge(t.of, nv[i], ov[i]); return nv; }
  if (t.k === 'f') { if (typeof ov === 'object') Object.assign(nv, ov); return nv; }
  return nv;
}
/** Bring old single-program projects up to the multi-unit format. */
function normalizeProject(p) {
  if (!Array.isArray(p.pous)) {
    p.pous = [{ id: 'main', name: 'Main', lang: 'ST', src: p.src || '' }];
    delete p.src;
  }
  if (typeof p.types !== 'string') p.types = '';
  if (typeof p.globals !== 'string') p.globals = '';
  p.pous.forEach((q, i) => { if (!q.id) q.id = 'p' + i + Math.random().toString(36).slice(2, 6); if (!q.lang) q.lang = 'ST'; });
  return p;
}
/** Canonical shape (also mirrored in the client) so "matches the PLC" comparisons are exact. */
function canonUnits(b) {
  const str = (v, max) => String(v == null ? '' : v).slice(0, max);
  const unit = (p, i) => {
    const o = { id: str(p.id || 'p' + i, 40), name: str(p.name || 'Program' + (i + 1), 32).trim(), lang: p.lang === 'LD' ? 'LD' : 'ST' };
    if (o.lang === 'LD') o.rungs = (Array.isArray(p.rungs) ? p.rungs : []).slice(0, 500).map(r => ({
      comment: str(r.comment, 300),
      rows: (Array.isArray(r.rows) ? r.rows : []).slice(0, 12).map(row => (Array.isArray(row) ? row : []).slice(0, 16).map(el => ({ t: str(el.t, 8), a: str(el.a, 120), b: str(el.b, 120), op: str(el.op, 3) }))),
      ...(Array.isArray(r.post) && r.post.length ? { post: r.post.slice(0, 16).map(el => ({ t: str(el.t, 8), a: str(el.a, 120), b: str(el.b, 120), op: str(el.op, 3) })) } : {}),
      outs: (Array.isArray(r.outs) ? r.outs : []).slice(0, 12).map(el => ({ t: str(el.t, 8), a: str(el.a, 200), b: str(el.b, 120), c: str(el.c, 120), ...(el.args && typeof el.args === 'object' ? { args: Object.fromEntries(Object.entries(el.args).slice(0, 40).map(([k, v]) => [str(k, 40), str(v, 120)])) } : {}) })),
    }));
    else o.src = str(p.src, 400000);
    if (o.lang === 'LD' && p.decl) o.decl = str(p.decl, 100000);
    if (p.desc) o.desc = str(p.desc, 300);
    return o;
  };
  const pous = (Array.isArray(b.pous) ? b.pous : []).slice(0, 32).map(unit), aois = (Array.isArray(b.aois) ? b.aois : []).slice(0, 64).map(unit);
  return { types: str(b.types, 200000), globals: str(b.globals, 200000), ...(aois.length ? { aois } : {}), pous };
}
function unitsOf(p) { return { types: p.types, globals: p.globals, aois: p.aois, pous: p.pous }; }

module.exports = { normalizeProject, unitsOf, canonUnits, Runtime, PANEL_SIGNALS, ANALOG_FAULTS, DISCRETE_FAULTS, ACT_FAULTS };
