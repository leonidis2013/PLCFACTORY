'use strict';
/*
 * Auto-grader: runs a project in a private, fast-forward copy of the runtime and checks objectives.
 * Tests are functions (h) => true | string(failure message) written in the lesson/challenge files.
 */
const { Runtime } = require('./runtime');

class Fail extends Error {}
const TEST_MS = 8000, GRADE_MS = 15000;      // real time allowed per test and per check: grading pauses the live PLC

function seeded(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

class Harness {
  constructor(plants, project, hidden, scanMs = 50) {
    this.dt = scanMs / 1000;
    this.rt = new Runtime(plants);
    this.rt.log = () => {};
    const p = JSON.parse(JSON.stringify(project));
    delete p.retain;          // every test starts from the declared values
    if (hidden) p.challenge = Object.assign({}, p.challenge, { hidden: JSON.parse(JSON.stringify(hidden)), loto: false });
    const r = this.rt.load(p);
    if (!r.ok) throw new Fail(`Your program doesn't compile${r.unit ? ' (' + r.unit + ')' : ''}: ${r.msg}`);
    this.rt.setMode('RUN');
    this.t = 0;
    this.giveUpAt = Date.now() + TEST_MS;
    this.watchers = [];
    this.log = [];            // what the check did and how the outputs answered, shown to the learner
    this.last = {}; this.flips = {};
  }
  note(text, who = 'check') { if (!this.quiet && this.log.length < 400) this.log.push({ t: +this.t.toFixed(2), who, text }); return this; }
  /** log every BOOL output that changed in this scan */
  observe() {
    const o = this.rt.outputs();
    for (const k in o) {
      if (typeof o[k] !== 'boolean' || o[k] === !!this.last[k]) continue;
      this.last[k] = o[k];
      const n = this.flips[k] = (this.flips[k] || 0) + 1;
      if (n <= 8) this.note(`${k} turns ${o[k] ? 'ON' : 'OFF'}`, 'plc'); else if (n === 9) this.note(`${k} keeps switching on and off`, 'plc');
    }
  }
  /** the story of a test: beginning and end if it is long */
  story() {
    const L = this.log, out = L.length > 16 ? L.slice(0, 5).concat({ t: null, who: '', text: `… ${L.length - 15} more events …` }, L.slice(-10)) : L.slice();
    const o = this.rt.outputs(), on = Object.keys(o).filter(k => o[k] === true), nums = Object.keys(o).filter(k => typeof o[k] === 'number').map(k => `${k} = ${o[k].toFixed(1)}`);
    out.push({ t: +this.t.toFixed(2), who: 'end', text: `End of test. ON: ${on.length ? on.join(', ') : 'nothing'}${nums.length ? '. ' + nums.join(', ') : ''}` });
    return out;
  }
  // ---- time ----
  scan() {
    if (Date.now() > this.giveUpAt) throw new Fail('Your program is too slow to check: each scan takes too long. Look for large or nested loops.');
    this.rt.scan(this.dt * 1000); this.t += this.dt;
    if (this.rt.plc === 'FAULT') throw new Fail('The PLC faulted: ' + this.rt.fault);
    this.observe();
    for (const w of this.watchers) w();
  }
  run(sec) { const n = Math.round(sec / this.dt); for (let i = 0; i < n; i++) this.scan(); return this; }
  /** run until fn() is true (checked every scan) or maxSec elapses; returns seconds taken or -1 */
  until(fn, maxSec) { const t0 = this.t, n = Math.round(maxSec / this.dt); for (let i = 0; i < n; i++) { if (fn()) return this.t - t0; this.scan(); } return fn() ? this.t - t0 : -1; }
  /** run sec seconds, calling fn every scan; returns false as soon as fn returns false */
  always(fn, sec) { const n = Math.round(sec / this.dt); for (let i = 0; i < n; i++) { this.scan(); if (!fn()) return false; } return true; }
  watch(fn) { this.watchers.push(fn); }
  // ---- inputs ----
  comp(name) { const c = (this.rt.def.layout ? this.rt.def.layout.components : []).find(x => x.name.toUpperCase() === String(name).toUpperCase() || x.id === name); if (!c) throw new Fail(`Component ${name} is missing from the machine`); return c; }
  press(name) { this.rt.def.doAction(this.rt.st, `ctl:${this.comp(name).id}:press`, true); return this.note(this.comp(name).props.latch ? `Flips switch ${name}` : `Presses ${name}`); }
  release(name) { this.rt.def.doAction(this.rt.st, `ctl:${this.comp(name).id}:press`, false); return this.comp(name).props.latch ? this : this.note(`Lets go of ${name}`); }
  tap(name, sec = 0.3) { this.press(name).run(sec); return this.release(name).run(0.2); }
  select(name, pos) { this.rt.def.doAction(this.rt.st, `ctl:${this.comp(name).id}:set`, pos); return this.note(`Turns ${name} to ${(this.comp(name).props.labels || '').split(',')[pos] || pos}`); }
  estop(name, on) { this.rt.def.doAction(this.rt.st, `ctl:${this.comp(name).id}:set`, on); return this.note(`${on ? 'Presses' : 'Releases'} E-stop ${name}`); }
  pot(name, v) { this.rt.def.doAction(this.rt.st, `ctl:${this.comp(name).id}:set`, v); return this.note(`Sets knob ${name} to ${(+v).toFixed(1).replace(/\.0$/, '')}`); }
  action(id, v) { this.rt.def.doAction(this.rt.st, id, v); return this; }
  ctl(name, what, v) { this.rt.def.doAction(this.rt.st, `ctl:${this.comp(name).id}:${what}`, v); return this.note(what === 'fill' ? `Sets the level of ${name} to ${v} %` : what === 'reset' ? `Resets the overload relay of ${name}` : `${name}: ${what}`); }
  panel(key, v) { this.rt.panel[key] = !!v; return this; }
  fault(key, v = true) { this.rt.st.faults[key] = !!v; const f = (this.rt.def.faults || []).find(x => x[0] === key); return this.note(`${v ? 'Fault' : 'Fault removed'}: ${f ? f[1] : key}`); }
  sensorFault(tag, f) { const s = this.rt.project.sensors.find(x => x.tag.toUpperCase() === tag.toUpperCase()); if (!s) throw new Fail(`Sensor ${tag} is missing`); s.fault = f; return this.note(f === 'none' ? `I/O fault of ${s.tag} removed` : `I/O fault of ${s.tag}: ${f.replace('_', ' ')}`); }
  write(tag, v) { if (!this.rt.write(tag, v)) throw new Fail(`Tag ${tag} doesn't exist in your program`); return this.note(`Writes ${v === true ? 'TRUE' : v === false ? 'FALSE' : v} to ${tag}`); }
  // ---- observations ----
  out(name) { return this.rt.outputs()[name]; }
  tag(name) { const v = this.rt.leafValue(name); if (v === undefined) throw new Fail(`Tag ${name} doesn't exist — declare it with exactly this name`); return v; }
  has(name) { return this.rt.leafValue(name) !== undefined; }
  sig(key) { return this.rt.def.sig(this.rt.st, key); }
  state(id) { return this.rt.st.c ? this.rt.st.c[this.comp(id).id] : this.rt.st; }
  plant() { return this.rt.st; }
  type(name) { const t = this.rt.tags[String(name).toUpperCase()]; return t ? t.type : null; }
}

/** objectives: [{ id, text, test(h) → true | string }] */
function grade(plants, project, objectives, opts = {}) {
  const results = [];
  const rnd = Math.random, stopAt = Date.now() + GRADE_MS;
  try {
    for (const o of objectives) {
      Math.random = seeded(1234 + results.length * 77);
      let pass = false, msg = '', h = null;
      if (Date.now() > stopAt) { results.push({ id: o.id, text: o.text, pass, msg: 'Not checked: the program is too slow' }); continue; }
      try {
        h = new Harness(plants, project, opts.hidden, opts.scanMs || 50);
        const r = o.test(h);
        pass = r === true; msg = r === true ? '' : (typeof r === 'string' ? r : 'Not met');
      } catch (e) {
        pass = false; msg = e instanceof Fail ? e.message : 'Test error: ' + (e.message || e);
      }
      results.push(Object.assign({ id: o.id, text: o.text, pass, msg }, opts.story && h ? { story: h.story() } : {}));
    }
    // "the motor stops" proves nothing if the motor never ran
    for (let again = true; again;) { again = false; for (const o of objectives) { const r = results.find(x => x.id === o.id), n = o.needs && results.findIndex(x => x.id === o.needs);
      if (o.needs && r.pass && !results[n].pass) { r.pass = false; r.waits = o.needs; r.msg = `Not counted yet. Rule ${n + 1} has to work first, or this proves nothing.`; delete r.story; again = true; } } }
  } finally { Math.random = rnd; }
  return results;
}

module.exports = { grade, Harness, Fail };
