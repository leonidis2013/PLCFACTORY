'use strict';
/*
 * PLCFACTORY — IEC 61131-3 Structured Text compiler (subset)
 * Compiles ST source into JavaScript closures bound directly to tag objects.
 *
 * Supported: TYPE/STRUCT (UDTs), ARRAY[lo..hi] OF, VAR/VAR_GLOBAL blocks, BOOL/INT/DINT/REAL/LREAL/TIME,
 * member/index/bit access (Motor.Tmr.Q, Track[i].Bad, Word.3), BSL/BSR array shift registers,
 * SHL/SHR/ROL/ROR, bitwise AND/OR/XOR/NOT on integers, FB_RESET,
 * :=, IF/ELSIF/ELSE, CASE (lists + ranges), FOR, WHILE, REPEAT, EXIT, RETURN,
 * AND/OR/XOR/NOT/&, = <> < > <= >=, + - * / MOD, T#.. time literals,
 * function blocks TON TOF TP CTU CTD CTUD R_TRIG F_TRIG SR RS,
 * Add-On Instructions (AOIs) with VAR_INPUT/VAR_OUTPUT/VAR_IN_OUT, program-scoped tags, enums, STRING,
 * 16#FF 2#1010 literals, **, Logix member names (.DN .ACC .PRE .TT .EN) and S:FS S:V S:MINOR,
 * functions ABS SQRT MIN MAX LIMIT SEL TRUNC SIN COS EXP LN and X_TO_Y conversions.
 */

class PlcError extends Error { constructor(line, msg) { super(msg); this.line = line; } }
class RtError extends Error {}
const EXIT = { exit: true }, RETURN = { ret: true };

const KW = new Set(('PROGRAM END_PROGRAM VAR VAR_GLOBAL END_VAR TYPE END_TYPE STRUCT END_STRUCT ARRAY IF THEN ELSIF ELSE END_IF CASE OF END_CASE ' +
  'FOR TO BY DO END_FOR WHILE END_WHILE REPEAT UNTIL END_REPEAT AND OR XOR NOT MOD TRUE FALSE EXIT RETURN').split(' '));

const ELEM = { BOOL: 'BOOL', INT: 'INT', DINT: 'INT', SINT: 'INT', LINT: 'INT', UINT: 'INT', UDINT: 'INT', USINT: 'INT',
  ULINT: 'INT', STRING: 'STRING',
  WORD: 'INT', DWORD: 'INT', BYTE: 'INT', REAL: 'REAL', LREAL: 'REAL', TIME: 'TIME' };

const LOOP_MAX = 100000;
const RT = { dt: 0, until: Infinity, ops: 0, v: false, minorBit: false, minors: 0, lastMinor: null };
/** Minor fault, type 4 code 4 (arithmetic overflow): sets S:V and S:MINOR, is logged, and the PLC keeps running — like a Logix controller. */
function minor(where, what) { RT.v = true; RT.minorBit = true; RT.minors++; RT.lastMinor = { type: 4, code: 4, unit: where.unit, line: where.line, msg: what }; }
const REAL_MAX = 3.4028234663852886e38, STR_MAX = 82;
/** called on every loop pass: stops a runaway program while it is running, instead of after it finishes */
function loopTick(line) { if ((++RT.ops & 255) === 0 && Date.now() > RT.until) throw new RtError(`Watchdog: the scan took too long — a loop is running away (line ${line})`); }

const truthy = v => v === true || (typeof v === 'number' && v !== 0);
const num = v => (typeof v === 'boolean' ? (v ? 1 : 0) : v);
const defVal = b => (b === 'BOOL' ? false : b === 'STRING' ? '' : 0);
const roundEven = x => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r; };      // Logix rounds .5 to the nearest even number
function coerce(b, v) {
  switch (b) {
    case 'BOOL': return truthy(v);
    case 'STRING': return String(v == null ? '' : v).slice(0, STR_MAX);
    case 'INT': { const n = Math.trunc(num(v)); return Number.isFinite(n) ? n : 0; }
    case 'TIME': { const n = Math.round(num(v)); return Number.isFinite(n) ? n : 0; }
    default: { const n = num(v); return Number.isFinite(n) ? n : 0; }
  }
}

const FB_TYPES = {
  TON: { in: { IN: 'BOOL', PT: 'TIME' }, out: { Q: 'BOOL', ET: 'TIME' }, desc: 'On-delay timer',
    run(s, dt) { if (s.IN) { s.ET = Math.min(s.PT, s.ET + dt); s.Q = s.ET >= s.PT; } else { s.ET = 0; s.Q = false; } } },
  TOF: { in: { IN: 'BOOL', PT: 'TIME' }, out: { Q: 'BOOL', ET: 'TIME' }, desc: 'Off-delay timer',
    run(s, dt) { if (s.IN) { s.Q = true; s.ET = 0; } else if (s.Q) { s.ET = Math.min(s.PT, s.ET + dt); if (s.ET >= s.PT) s.Q = false; } } },
  TP: { in: { IN: 'BOOL', PT: 'TIME' }, out: { Q: 'BOOL', ET: 'TIME' }, desc: 'Pulse timer',
    run(s, dt) {
      if (!s.Q && s.IN && !s._p && s.ET === 0) s.Q = true;
      if (s.Q) { s.ET = Math.min(s.PT, s.ET + dt); if (s.ET >= s.PT) s.Q = false; }
      if (!s.IN && !s.Q) s.ET = 0;
      s._p = s.IN;
    } },
  CTU: { in: { CU: 'BOOL', R: 'BOOL', PV: 'INT' }, out: { Q: 'BOOL', CV: 'INT' }, desc: 'Up counter',
    run(s) { if (s.R) s.CV = 0; else if (s.CU && !s._p) s.CV++; s._p = s.CU; s.Q = s.CV >= s.PV; } },
  CTD: { in: { CD: 'BOOL', LD: 'BOOL', PV: 'INT' }, out: { Q: 'BOOL', CV: 'INT' }, desc: 'Down counter',
    run(s) { if (s.LD) s.CV = s.PV; else if (s.CD && !s._p) s.CV--; s._p = s.CD; s.Q = s.CV <= 0; } },
  CTUD: { in: { CU: 'BOOL', CD: 'BOOL', R: 'BOOL', LD: 'BOOL', PV: 'INT' }, out: { QU: 'BOOL', QD: 'BOOL', CV: 'INT' }, desc: 'Up/down counter',
    run(s) {
      if (s.R) s.CV = 0; else if (s.LD) s.CV = s.PV;
      else { if (s.CU && !s._p) s.CV++; if (s.CD && !s._p2) s.CV--; }
      s._p = s.CU; s._p2 = s.CD; s.QU = s.CV >= s.PV; s.QD = s.CV <= 0;
    } },
  RTO: { in: { IN: 'BOOL', PT: 'TIME' }, out: { Q: 'BOOL', ET: 'TIME' }, desc: 'Retentive on-delay timer (keeps its time until RES)',
    run(s, dt) { if (s.IN) s.ET = Math.min(s.PT, s.ET + dt); s.Q = s.PT > 0 ? s.ET >= s.PT : s.IN; } },
  R_TRIG: { in: { CLK: 'BOOL' }, out: { Q: 'BOOL' }, desc: 'Rising edge detector',
    run(s) { s.Q = s.CLK && !s._p; s._p = s.CLK; } },
  F_TRIG: { in: { CLK: 'BOOL' }, out: { Q: 'BOOL' }, desc: 'Falling edge detector',
    run(s) { s.Q = !s.CLK && s._p; s._p = s.CLK; } },
  SR: { in: { S1: 'BOOL', R: 'BOOL' }, out: { Q1: 'BOOL' }, desc: 'Set-dominant latch',
    run(s) { s.Q1 = s.S1 || (s.Q1 && !s.R); } },
  RS: { in: { S: 'BOOL', R1: 'BOOL' }, out: { Q1: 'BOOL' }, desc: 'Reset-dominant latch',
    run(s) { s.Q1 = !s.R1 && (s.S || s.Q1); } },
  PID: {
    in: { ACTUAL: 'REAL', SETPOINT: 'REAL', KP: 'REAL', TN: 'REAL', TV: 'REAL', Y_MIN: 'REAL', Y_MAX: 'REAL',
      MANUAL: 'BOOL', Y_MANUAL: 'REAL', RESET: 'BOOL', REVERSE: 'BOOL', DEADBAND: 'REAL' },
    out: { Y: 'REAL', E: 'REAL', P: 'REAL', I: 'REAL', D: 'REAL', LIMITS_ACTIVE: 'BOOL' },
    init: { KP: 1, TN: 0, TV: 0, Y_MIN: 0, Y_MAX: 100 },
    desc: 'PID controller (ideal form: Y = KP·(e + 1/TN·∫e dt + TV·de/dt)), TN/TV in seconds',
    run(s, dtMs) {
      const dt = Math.max(dtMs, 1) / 1000;
      const lo = Math.min(s.Y_MIN, s.Y_MAX), hi = Math.max(s.Y_MIN, s.Y_MAX);
      let e = s.REVERSE ? s.ACTUAL - s.SETPOINT : s.SETPOINT - s.ACTUAL;
      if (Math.abs(e) < Math.abs(s.DEADBAND)) e = 0;
      s.E = e;
      if (s._pv === undefined) s._pv = s.ACTUAL;
      // derivative on measurement, first-order filtered (avoids setpoint kick)
      const dpv = (s.ACTUAL - s._pv) / dt * (s.REVERSE ? -1 : 1);
      s._pv = s.ACTUAL;
      const dRaw = -s.KP * s.TV * dpv;
      const a = s.TV > 0 ? dt / (dt + s.TV / 8) : 1;
      s.D = s.TV > 0 ? s.D + a * (dRaw - s.D) : 0;
      s.P = s.KP * e;
      if (s.RESET) { s.I = 0; s.D = 0; s.Y = Math.min(hi, Math.max(lo, 0)); s.LIMITS_ACTIVE = false; return; }
      if (s.MANUAL) {
        s.Y = Math.min(hi, Math.max(lo, s.Y_MANUAL));
        s.I = s.Y - s.P - s.D;                     // bumpless transfer back to auto
        s.LIMITS_ACTIVE = s.Y <= lo || s.Y >= hi;
        return;
      }
      if (s.TN > 0) {
        // anti-windup: conditional integration + integral clamped to the output range
        const iNew = s.I + s.KP * e * dt / s.TN, y = s.P + iNew + s.D;
        if (!((y > hi && e * s.KP > 0) || (y < lo && e * s.KP < 0))) s.I = iNew;
        s.I = Math.min(hi, Math.max(lo, s.I));
      } else s.I = 0;
      const yc = Math.min(hi, Math.max(lo, s.P + s.I + s.D));
      s.Y = yc;
      s.LIMITS_ACTIVE = yc <= lo || yc >= hi;
    } },
};

// Rockwell member names on timers and counters
const TMR = { PRE: 'PT', ACC: 'ET', DN: 'Q', EN: 'IN' }, CNT = { PRE: 'PV', ACC: 'CV', DN: 'Q' };
const ALIAS = { TON: TMR, TOF: TMR, TP: TMR, RTO: TMR, CTU: CNT, CTD: CNT, CTUD: { PRE: 'PV', ACC: 'CV', DN: 'QU' } };
const alias = (T, m) => (ALIAS[T] && ALIAS[T][m]) || m;
const timing = (T, s) => (T === 'TOF' ? !s.IN && s.Q : T === 'TP' ? s.Q : s.IN && !s.Q);
/** value of a function block member, by IEC or Rockwell name */
const fbMember = (T, s, m) => (m === 'TT' && ALIAS[T] === TMR ? timing(T, s) : s[alias(T, m)]);

function newFb(T) {
  const d = FB_TYPES[T], s = { _p: false, _p2: false };
  for (const k in d.in) s[k] = defVal(d.in[k]);
  for (const k in d.out) s[k] = defVal(d.out[k]);
  if (d.init) Object.assign(s, d.init);
  return s;
}

function parseTime(s, line) {
  const str = s.replace(/_/g, '').toLowerCase();
  const re = /(\d+(?:\.\d+)?)(ms|d|h|m|s)/y;
  const mult = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 };
  let i = 0, ms = 0;
  if (!str) throw new PlcError(line, 'Empty TIME literal');
  while (i < str.length) {
    re.lastIndex = i;
    const m = re.exec(str);
    if (!m) throw new PlcError(line, `Bad TIME literal 'T#${s}'. Examples: T#500ms, T#5s, T#1m30s`);
    ms += parseFloat(m[1]) * mult[m[2]];
    i = re.lastIndex;
  }
  return Math.round(ms);
}

function tokenize(src) {
  const toks = [];
  let i = 0, line = 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (src.startsWith('(*', i)) {
      const e = src.indexOf('*)', i + 2);
      const end = e < 0 ? src.length : e + 2;
      for (let k = i; k < end; k++) if (src[k] === '\n') line++;
      i = end; continue;
    }
    if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; continue; }
    const rest = src.slice(i, i + 200);
    let m;
    if (c === "'") {
      let s = '', k = i + 1;
      for (; k < src.length && src[k] !== "'" && src[k] !== '\n'; k++) { if (src[k] === '$' && k + 1 < src.length) { k++; s += { N: '\n', L: '\n', T: '\t', R: '\r' }[src[k].toUpperCase()] || src[k]; } else s += src[k]; }
      if (src[k] !== "'") throw new PlcError(line, "Text is missing its closing '");
      toks.push({ t: 'str', v: s, line }); i = k + 1; continue;
    }
    if ((m = /^S:(FS|V|MINOR)\b/i.exec(rest))) { toks.push({ t: 'flag', v: m[1].toUpperCase(), line }); i += m[0].length; continue; }
    if ((m = /^(2|8|16)#([0-9A-Za-z_]+)/.exec(rest))) {
      const b = +m[1], d = m[2].replace(/_/g, '');
      if (!(b === 2 ? /^[01]+$/ : b === 8 ? /^[0-7]+$/ : /^[0-9a-f]+$/i).test(d)) throw new PlcError(line, `'${m[0]}' is not a valid base-${b} number`);
      toks.push({ t: 'num', v: parseInt(d, b), line }); i += m[0].length; continue;
    }
    if ((m = /^(?:T|TIME)#([0-9a-zA-Z_.]+)/i.exec(rest))) {
      toks.push({ t: 'num', v: parseTime(m[1], line), time: true, line }); i += m[0].length; continue;
    }
    if ((m = /^[0-9][0-9_]*(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(rest))) {
      toks.push({ t: 'num', v: parseFloat(m[0].replace(/_/g, '')), real: !!(m[1] || m[2]), line }); i += m[0].length; continue;
    }
    if ((m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest))) {
      const up = m[0].toUpperCase();
      toks.push(KW.has(up) ? { t: 'kw', v: up, line } : { t: 'id', v: m[0], line });
      i += m[0].length; continue;
    }
    const two = src.substr(i, 2);
    if ([':=', '<=', '>=', '<>', '=>', '..', '**'].includes(two)) { toks.push({ t: 'op', v: two, line }); i += 2; continue; }
    if ('+-*/()=<>;:,.&[]'.includes(c)) { toks.push({ t: 'op', v: c, line }); i++; continue; }
    throw new PlcError(line, `Unexpected character '${c}'`);
  }
  toks.push({ t: 'eof', v: '', line });
  return toks;
}

const seqf = ss => { if (!ss.length) return () => {}; if (ss.length === 1) return ss[0]; return () => { for (let i = 0; i < ss.length; i++) ss[i](); }; };
const arithTy = (a, b) => (a === 'REAL' || b === 'REAL') ? 'REAL' : (a === 'TIME' || b === 'TIME') ? 'TIME' : 'INT';
const MAX_ARRAY = 2000;

// ---------- type system ----------
// elementary {k:'e', b, name} · struct {k:'s', name, fields:[{name,N,t,init}]} · array {k:'a', lo, hi, of, name} · fb {k:'f', name}
const ET = {};
for (const n of Object.keys(ELEM)) ET[n] = { k: 'e', b: ELEM[n], name: n };
for (const [n, bits, signed] of [['SINT', 8, 1], ['INT', 16, 1], ['DINT', 32, 1], ['USINT', 8, 0], ['BYTE', 8, 0], ['UINT', 16, 0], ['WORD', 16, 0], ['UDINT', 32, 0], ['DWORD', 32, 0]])
  ET[n].rng = signed ? [-(2 ** (bits - 1)), 2 ** (bits - 1) - 1, 2 ** bits] : [0, 2 ** bits - 1, 2 ** bits];
/** keep the low bits, as the hardware does */
const wrap = (r, n) => { let x = n % r[2]; if (x < 0) x += r[2]; return x > r[1] ? x - r[2] : x; };
/** returns the function that turns an expression value into what the destination really stores */
function storer(t, where) {
  const r = t.rng, b = t.b;
  if (b === 'INT') return v => { let n = num(v); if (!Number.isInteger(n)) n = Number.isFinite(n) ? roundEven(n) : 0; if (r && (n < r[0] || n > r[1])) { minor(where, `${n} does not fit in ${t.name} (${r[0]} to ${r[1]})`); n = wrap(r, n); } return n; };
  if (b === 'REAL') return v => { const n = num(v); if (n > REAL_MAX || n < -REAL_MAX) { if (!RT.v) minor(where, 'the result is too large for a REAL'); return n > 0 ? REAL_MAX : -REAL_MAX; } return Number.isFinite(n) ? n : 0; };
  return v => coerce(b, v);
}
/** a value written from outside the program (HMI, force, Modbus): limited to the type's range */
function clampTo(t, v) { const n = coerce(t.b, v); return t.rng ? Math.min(t.rng[1], Math.max(t.rng[0], n)) : n; }
const BOOLT = ET.BOOL;
const elemT = b => ({ BOOL: ET.BOOL, INT: ET.DINT, REAL: ET.REAL, TIME: ET.TIME })[b] || ET.REAL;
function tagType(tag) {
  if (tag.t) return tag.t;
  if (tag.kind === 'FB') return { k: 'f', name: tag.type };
  return ET[tag.type] || elemT(tag.base);
}
function makeVal(t, init) {
  switch (t.k) {
    case 'e': return init !== undefined ? coerce(t.b, init) : defVal(t.b);
    case 's': { const o = {}; for (const f of t.fields) o[f.N] = makeVal(f.t, init && init[f.N] !== undefined ? init[f.N] : f.init); return o; }
    case 'a': { const a = []; for (let i = 0; i <= t.hi - t.lo; i++) a.push(makeVal(t.of, Array.isArray(init) ? init[i] : t.init ? t.init[i] : undefined)); return a; }
    case 'f': return Object.assign(newFb(t.name), t.init || {}, init || {});
  }
}
function clone(t, v) {
  switch (t.k) {
    case 'e': return v;
    case 's': { const o = {}; for (const f of t.fields) o[f.N] = clone(f.t, v[f.N]); return o; }
    case 'a': return v.map(x => clone(t.of, x));
    case 'f': return Object.assign({}, v);
  }
}
function sameType(a, b) {
  if (!a || !b || a.k !== b.k) return false;
  if (a.k === 'e') return a.b === b.b;
  if (a.k === 'a') return a.hi - a.lo === b.hi - b.lo && sameType(a.of, b.of);
  return a === b || a.name === b.name;
}
function fbReset(st, T) {
  const d = FB_TYPES[T];
  for (const k in d.out) st[k] = defVal(d.out[k]);
  st._p = false; st._p2 = false; st.I = st.I !== undefined && T === 'PID' ? 0 : st.I;
  if (T === 'CTD' || T === 'CTUD') st.CV = 0;
}

class Parser {
  constructor(toks, ctx) { this.t = toks; this.i = 0; this.ctx = ctx; this.tags = ctx.tags; }
  get where() { return { unit: this.ctx.unit, line: this.peek().line }; }
  /** look a name up the way a Logix program does: its own tags first, then controller tags */
  find(name) { const N = name.toUpperCase(), k = this.ctx.scope && this.ctx.scope[N]; return k ? this.tags[k] : this.tags[N]; }
  enumVal(name) { const N = name.toUpperCase(); return !this.find(N) && N in this.ctx.enums ? this.ctx.enums[N] : undefined; }
  peek(o = 0) { return this.t[Math.min(this.i + o, this.t.length - 1)]; }
  next() { return this.t[this.i++]; }
  isKw(v) { const p = this.peek(); return p.t === 'kw' && p.v === v; }
  isOp(v) { const p = this.peek(); return p.t === 'op' && p.v === v; }
  accKw(v) { if (this.isKw(v)) { this.i++; return true; } return false; }
  accOp(v) { if (this.isOp(v)) { this.i++; return true; } return false; }
  fail(msg) {
    const p = this.peek();
    throw new PlcError(p.line, msg + (p.t === 'eof' ? ' but reached the end of the program' : ` but found '${p.v}'`));
  }
  expKw(v) { if (!this.accKw(v)) this.fail(`Expected ${v}`); }
  expOp(v, hint = '') { if (!this.accOp(v)) this.fail(`Expected '${v}'${hint}`); }
  expId() { const p = this.peek(); if (p.t !== 'id') this.fail('Expected a name'); this.i++; return p; }
  ref(id) {
    const tag = this.find(id.v);
    if (!tag && this.ctx.aoi) throw new PlcError(id.line, `'${id.v}' isn't a parameter or local tag of ${this.ctx.aoi.name}. An Add-On Instruction can't reach controller or program tags — pass it in as a parameter.`);
    const dup = !tag && this.ctx.dup && this.ctx.dup[id.v.toUpperCase()];
    if (dup) throw new PlcError(id.line, `'${id.v}' is a program tag in ${dup.join(' and ')}, so it can't be used from here. Declare it in Globals to share it.`);
    if (!tag) throw new PlcError(id.line, `Undeclared variable '${id.v}'. Declare it in a VAR ... END_VAR block (or in Globals).`);
    return tag;
  }

  // ---------- top level ----------
  unit() {
    const body = [];
    if (this.accKw('PROGRAM')) this.expId();
    while (!(this.peek().t === 'eof' || this.isKw('END_PROGRAM'))) {
      if (this.isVar()) this.varBlock();
      else if (this.isKw('TYPE')) this.typeBlock();
      else body.push(this.stmt());
    }
    this.accKw('END_PROGRAM');
    const b = seqf(body);
    return () => { try { b(); } catch (e) { if (e !== RETURN) throw e; } };
  }

  isVar() { const p = this.peek(); return this.isKw('VAR') || this.isKw('VAR_GLOBAL') || (p.t === 'id' && /^VAR_(INPUT|OUTPUT|IN_OUT)$/i.test(p.v)); }
  // ---------- types ----------
  typeSpec() {
    if (this.accKw('ARRAY')) {
      this.expOp('[');
      const lo = this.constInt(), _ = this.expOp('..'), hi = this.constInt();
      const line = this.peek().line;
      if (this.isOp(',')) throw new PlcError(line, 'Multi-dimensional arrays are not supported — use an array of a STRUCT, or an ARRAY OF ARRAY type');
      this.expOp(']');
      this.expKw('OF');
      const of = this.typeSpec();
      if (hi < lo) throw new PlcError(line, `Array upper bound ${hi} is below lower bound ${lo}`);
      if (hi - lo + 1 > MAX_ARRAY) throw new PlcError(line, `Arrays are limited to ${MAX_ARRAY} elements`);
      return { k: 'a', lo, hi, of, name: `ARRAY[${lo}..${hi}] OF ${of.name}` };
    }
    const id = this.expId(), T = id.v.toUpperCase();
    if (ET[T]) return ET[T];
    if (FB_TYPES[T]) return { k: 'f', name: T };
    if (this.ctx.types[T]) return this.ctx.types[T];
    if (this.ctx.aoiSrc && this.ctx.aoiSrc[T]) return compileAoi(this.ctx, T, id.line);
    throw new PlcError(id.line, `Unknown type '${id.v}'. Use BOOL, INT, DINT, REAL, TIME, ARRAY[..] OF, a function block (TON, CTU, PID…) or a TYPE you declared`);
  }
  constInt() {
    const neg = this.accOp('-');
    const p = this.peek();
    if (p.t === 'num') { this.i++; return neg ? -p.v : p.v; }
    if (p.t === 'id') { const c = this.find(p.v), v = c && c.constant ? c.v : this.enumVal(p.v); if (v !== undefined) { this.i++; return neg ? -v : v; } }
    this.fail('Expected a whole number');
  }
  typeBlock() {
    this.expKw('TYPE');
    while (!this.accKw('END_TYPE')) {
      if (this.peek().t === 'eof') this.fail('Expected END_TYPE');
      const nameTok = this.expId(), N = nameTok.v.toUpperCase();
      if (this.ctx.types[N] || ET[N] || FB_TYPES[N] || (this.ctx.aoiSrc && this.ctx.aoiSrc[N])) throw new PlcError(nameTok.line, `Type '${nameTok.v}' is already defined`);
      this.expOp(':');
      if (this.accKw('STRUCT')) {
        const t = { k: 's', name: nameTok.v, fields: [] };
        this.ctx.types[N] = t;            // allows arrays of itself? no — but lets later types refer to it
        while (!this.accKw('END_STRUCT')) {
          if (this.peek().t === 'eof') this.fail('Expected END_STRUCT');
          const names = [this.expId()];
          while (this.accOp(',')) names.push(this.expId());
          this.expOp(':');
          const ft = this.typeSpec();
          if (ft === t) throw new PlcError(names[0].line, 'A STRUCT cannot contain itself');
          let init;
          if (this.accOp(':=')) init = this.initValue(ft);
          this.expOp(';');
          for (const n of names) {
            const FN = n.v.toUpperCase();
            if (t.fields.some(f => f.N === FN)) throw new PlcError(n.line, `Duplicate member '${n.v}'`);
            t.fields.push({ name: n.v, N: FN, t: ft, init });
          }
        }
        if (!t.fields.length) throw new PlcError(nameTok.line, `STRUCT '${nameTok.v}' has no members`);
      } else if (this.accOp('(')) {             // enumeration: TYPE Phase : (Idle, Filling, Done := 10);
        const vals = {}; let n = 0;
        do {
          const m = this.expId(), M = m.v.toUpperCase();
          if (M in this.ctx.enums) throw new PlcError(m.line, `'${m.v}' is already a name in another list`);
          if (this.accOp(':=')) n = this.constInt();
          this.ctx.enums[M] = n; vals[m.v] = n; n++;
        } while (this.accOp(','));
        this.expOp(')');
        this.ctx.types[N] = Object.assign({}, ET.DINT, { name: nameTok.v, enum: vals });
      } else {
        const alias = this.typeSpec();
        this.ctx.types[N] = Object.assign({}, alias, { name: nameTok.v });
      }
      this.accOp(';');
    }
    this.accOp(';');
  }
  // constant initialisers: 5 · (A := 1, B := TRUE) · [1, 2, 3]
  initValue(t) {
    if (t.k === 'e') return coerce(t.b, this.expr().f());
    if (t.k === 'a') {
      this.expOp('[', ' — initialise an array like  := [1, 2, 3]');
      const a = [];
      if (!this.isOp(']')) do { a.push(this.initValue(t.of)); } while (this.accOp(','));
      this.expOp(']');
      return a;
    }
    this.expOp('(', ` — initialise a ${t.name} like  := (NAME := value, ...)`);
    const o = {};
    if (!this.isOp(')')) {
      do {
        const pn = this.expId(), P = pn.v.toUpperCase();
        let ft;
        if (t.k === 'f') { const d = FB_TYPES[t.name]; if (!(P in d.in)) throw new PlcError(pn.line, `${t.name} has no input '${pn.v}'. Inputs: ${Object.keys(d.in).join(', ')}`); ft = ET[d.in[P]] || elemT(ELEM[d.in[P]]); }
        else { const f = t.fields.find(x => x.N === P); if (!f) throw new PlcError(pn.line, `${t.name} has no member '${pn.v}'`); ft = f.t; }
        this.expOp(':=');
        o[P] = this.initValue(ft);
      } while (this.accOp(','));
    }
    this.expOp(')');
    return o;
  }

  varBlock() {
    const kindTok = this.next(), dir = { VAR_INPUT: 'in', VAR_OUTPUT: 'out', VAR_IN_OUT: 'io' }[kindTok.v.toUpperCase()] || 'local';
    const aoi = this.ctx.aoi;
    if (dir !== 'local' && !aoi) throw new PlcError(kindTok.line, `${kindTok.v} blocks belong in an Add-On Instruction. Use VAR here.`);
    if (aoi && kindTok.v === 'VAR_GLOBAL') throw new PlcError(kindTok.line, 'An Add-On Instruction has no global tags. Use VAR for its local tags.');
    let constant = false, retain = false;
    const p0 = this.peek();
    if (p0.t === 'id' && /^(RETAIN|PERSISTENT|CONSTANT)$/i.test(p0.v)) { constant = /^CONSTANT$/i.test(p0.v); retain = !constant; this.i++; }
    while (!this.accKw('END_VAR')) {
      if (this.peek().t === 'eof') this.fail('Expected END_VAR');
      const names = [this.expId()];
      while (this.accOp(',')) names.push(this.expId());
      this.expOp(':');
      const t = this.typeSpec();
      let init;
      if (this.accOp(':=')) init = this.initValue(t);
      this.expOp(';');
      for (const n of names) {
        const N = n.v.toUpperCase(), prog = this.ctx.prog;
        if (N in this.ctx.enums) throw new PlcError(n.line, `'${n.v}' is a value of an enumeration — pick another name`);
        if (aoi) { declareAoi(this.ctx, n, t, init, dir); continue; }
        // a name used by more than one program (or by a program and Globals) becomes a program tag: Program:Main.Step
        const own = prog && this.ctx.dup && this.ctx.dup[N], K = own ? `PROGRAM:${prog.N}.${N}` : N, shown = own ? `Program:${prog.name}.${n.v}` : n.v;
        if (this.tags[K]) {
          const o = this.tags[K];
          throw new PlcError(n.line, `'${n.v}' is already declared${o.kind !== 'MEM' && o.kind !== 'FB' ? ' (it is a built-in I/O or system tag)' : ''}`);
        }
        if (this.ctx.types[N]) throw new PlcError(n.line, `'${n.v}' is the name of a TYPE — pick another variable name`);
        let tag;
        if (t.k === 'f') { const st = makeVal(t, init); tag = { name: shown, type: t.name, kind: 'FB', fb: st, v: st, t, desc: FB_TYPES[t.name].desc }; }
        else if (t.k === 'e') tag = { name: shown, type: t.name, base: t.b, kind: 'MEM', v: makeVal(t, init), t, desc: '', constant };
        else tag = { name: shown, type: t.name, kind: 'MEM', v: makeVal(t, init), t, desc: '' };
        if (retain) tag.retain = true;
        if (prog) { tag.own = prog.id + '|' + N; this.ctx.scope[N] = K; }
        this.tags[K] = tag;
        this.ctx.declared.push(K);
      }
    }
    this.accOp(';');
  }

  // ---------- access paths: Var · Var.Member · Var[i] · Var.3 (bit) · FbInst.Q ----------
  path(id) {
    const tag = this.ref(id);
    let t = tagType(tag), name = id.v, readonly = tag.kind === 'SYS' || tag.constant, fbOut = false;
    let get = tag.kind === 'FB' ? () => tag.fb : () => tag.v;
    let set = tag.kind === 'FB' ? null : v => { tag.v = v; };
    let depth = 0;
    for (;;) {
      if (this.isOp('.')) {
        this.i++;
        const m = this.next();
        const g = get, s = set;
        if (t.k === 's' && m.t === 'id') {
          const f = t.fields.find(x => x.N === m.v.toUpperCase());
          if (t.aoi && (t.io.some(x => x.N === m.v.toUpperCase()) || (f && f.dir === 'local'))) throw new PlcError(m.line, `'${m.v}' is ${f ? 'a local tag' : 'an InOut parameter'} of ${t.name}: only the instruction's own logic can use it. Make it an output to read it here.`);
          if (!f) throw new PlcError(m.line, `${t.name} has no member '${m.v}'. Members: ${t.fields.filter(x => x.dir !== 'local').map(x => x.name).join(', ')}`);
          const F = f.N;
          get = () => g()[F]; set = v => { g()[F] = v; }; t = f.t; name += '.' + f.name;
        } else if (t.k === 'f' && m.t === 'id') {
          const T = t.name, d = FB_TYPES[T], M0 = m.v.toUpperCase(), M = alias(T, M0), ty = d.in[M] || d.out[M];
          if (M0 === 'TT' && ALIAS[T] === TMR) { get = () => timing(T, g()); set = null; fbOut = true; t = ET.BOOL; name += '.TT'; depth++; continue; }
          if (!ty) throw new PlcError(m.line, `${t.name} has no member '${m.v}'. Members: ${[...Object.keys(d.in), ...Object.keys(d.out)].join(', ')}`);
          fbOut = !(M in d.in) && M0 !== 'ACC';       // Logix lets a program write .ACC
          get = () => g()[M]; set = v => { g()[M] = v; }; t = ET[ty] || elemT(ELEM[ty]); name += '.' + M;
        } else if (t.k === 'e' && t.b === 'INT' && m.t === 'num' && Number.isInteger(m.v) && m.v >= 0 && m.v < 32) {
          const n = m.v;
          get = () => ((g() >>> n) & 1) === 1;
          const r = t.rng;
          set = v => { const x = v ? (g() | (1 << n)) : (g() & ~(1 << n)); s(r ? wrap(r, x) : x); };
          t = BOOLT; name += '.' + n;
        } else if (t.k === 'e' && t.b === 'STRING' && m.t === 'id' && m.v.toUpperCase() === 'LEN') {
          get = () => String(g()).length; set = null; fbOut = true; t = ET.DINT; name += '.LEN';
        } else if (t.k === 'e' && m.t === 'num') {
          throw new PlcError(m.line, `Bit access needs an integer variable and a bit number 0–31 (e.g. Word.3)`);
        } else throw new PlcError(m.line, `'${name}' has no members`);
      } else if (this.isOp('[')) {
        if (t.k !== 'a') throw new PlcError(this.peek().line, `'${name}' is not an array`);
        const line = this.peek().line;
        this.i++;
        const e = this.expr(); this.expOp(']');
        this.elem(e, line);
        const lo = t.lo, hi = t.hi, g = get, ef = e.f;
        const idx = () => { const i = Math.trunc(num(ef())); if (!(i >= lo && i <= hi)) throw new RtError(`Type 04 Code 20 — array index ${i} out of range [${lo}..${hi}] for ${name} (line ${line})`); return i - lo; };
        get = () => g()[idx()]; set = v => { g()[idx()] = v; }; t = t.of; name += '[]';
      } else break;
      depth++;
    }
    return { t, get, set, name, tag, readonly: readonly && depth === 0, fbOut, line: id.line };
  }
  elem(e, line) {
    if (e.ty === 'ANY') throw new PlcError(line || this.peek().line, `A ${e.t ? e.t.name : 'structure'} can't be used in an expression — pick one of its members`);
    return e;
  }

  block(ends) {
    const ss = [];
    while (!(this.peek().t === 'kw' && ends.includes(this.peek().v))) {
      if (this.peek().t === 'eof') this.fail(`Expected ${ends[ends.length - 1]}`);
      ss.push(this.stmt());
    }
    return seqf(ss);
  }

  stmt() {
    const p = this.peek();
    if (p.t === 'op' && p.v === ';') { this.i++; return () => {}; }
    if (p.t === 'kw') {
      switch (p.v) {
        case 'IF': return this.ifStmt();
        case 'CASE': return this.caseStmt();
        case 'FOR': return this.forStmt();
        case 'WHILE': return this.whileStmt();
        case 'REPEAT': return this.repeatStmt();
        case 'EXIT': this.i++; this.accOp(';'); return () => { throw EXIT; };
        case 'RETURN': this.i++; this.accOp(';'); return () => { throw RETURN; };
        case 'VAR': case 'VAR_GLOBAL': case 'TYPE': throw new PlcError(p.line, `${p.v} blocks must be at the top level, not inside a statement`);
      }
      throw new PlcError(p.line, `Unexpected '${p.v}' (check for a missing or extra END_IF / END_CASE / semicolon)`);
    }
    if (p.t === 'id') {
      // procedure-style call of a function (BSL(...), FB_RESET(...)): not a variable
      if (this.peek(1).t === 'op' && this.peek(1).v === '(' && !this.find(p.v)) {
        this.i++;
        const at = this.ctx.types[p.v.toUpperCase()] || (this.ctx.aoiSrc && this.ctx.aoiSrc[p.v.toUpperCase()] && compileAoi(this.ctx, p.v.toUpperCase(), p.line));
        if (at && at.aoi) return this.aoiCall(at, p);
        const e = this.funcCall(p);
        this.expOp(';', ' at end of statement');
        const f = e.f; return () => { f(); };
      }
      this.i++;
      const pa = this.path(p);
      if (this.isOp('(')) return this.fbCall(pa);
      if (this.isOp('=')) this.fail("Expected ':=' (use := for assignment, = is a comparison)");
      this.expOp(':=');
      const e = this.expr();
      this.expOp(';', ' at end of statement');
      return this.assign(pa, e);
    }
    this.fail('Expected a statement');
  }
  assign(pa, e) {
    if (pa.readonly) throw new PlcError(pa.line, `'${pa.name}' is read-only`);
    if (pa.tag && (pa.tag.kind === 'DI' || pa.tag.kind === 'AI')) throw new PlcError(pa.line, `'${pa.name}' is a physical input — the PLC reads it from the field every scan and can't write it. Use it as a condition (a contact) and drive an internal bit or an output instead.`);
    if (pa.fbOut) throw new PlcError(pa.line, `'${pa.name}' is a function block output and can't be written`);
    const t = pa.t, set = pa.set;
    if (t.k === 'f' || !set) throw new PlcError(pa.line, `Can't assign to a function block instance. Call it instead: ${pa.name}(...);`);
    if (t.k === 'e') {
      this.elem(e, pa.line);
      if ((t.b === 'STRING') !== (e.ty === 'STRING')) throw new PlcError(pa.line, t.b === 'STRING' ? `'${pa.name}' is a STRING. Convert the number with DTOS(…) or RTOS(…).` : `Can't store text in '${pa.name}' (${t.name}). Convert it with STOD(…) or STOR(…).`);
      const f = e.f, st = storer(t, { unit: this.ctx.unit, line: pa.line });
      if (t.b === 'BOOL' || t.b === 'STRING') return () => { set(st(f())); };      // only math instructions touch S:V
      return () => { RT.v = false; set(st(f())); };
    }
    if (!e.t || !sameType(t, e.t)) throw new PlcError(pa.line, `Type mismatch: '${pa.name}' is ${t.name}${e.t ? ', value is ' + e.t.name : ''}`);
    const f = e.f; return () => { set(clone(t, f())); };
  }

  fbCall(pa) {
    if (pa.t.aoi) return this.aoiNamed(pa);
    if (pa.t.k !== 'f') throw new PlcError(pa.line, `'${pa.name}' is not a function block instance, so it can't be called`);
    const T = pa.t.name, def = FB_TYPES[T], get = pa.get, sets = [], outs = [];
    this.expOp('(');
    if (!this.isOp(')')) {
      do {
        const pn = this.expId(), P = pn.v.toUpperCase();
        if (this.accOp(':=')) {
          if (!(P in def.in)) throw new PlcError(pn.line, `${T} has no input '${pn.v}'. Inputs: ${Object.keys(def.in).join(', ')}`);
          const e = this.elem(this.expr(), pn.line), ty = ELEM[def.in[P]], f = e.f;
          sets.push(st => { st[P] = coerce(ty, f()); });
        } else if (this.accOp('=>')) {
          if (!(P in def.out)) throw new PlcError(pn.line, `${T} has no output '${pn.v}'. Outputs: ${Object.keys(def.out).join(', ')}`);
          const tgt = this.expId();
          const lp = this.path(tgt);
          const ty = ET[def.out[P]] || elemT(ELEM[def.out[P]]);
          let cur;
          const asg = this.assign(lp, { ty: ty.b, t: ty, f: () => cur[P] });
          outs.push(st => { cur = st; asg(); });
        } else this.fail(`Expected ':=' after parameter '${pn.v}'`);
      } while (this.accOp(','));
    }
    this.expOp(')');
    this.expOp(';', ' at end of statement');
    const run = def.run;
    return () => {
      const st = get();
      for (let i = 0; i < sets.length; i++) sets[i](st);
      run(st, RT.dt);
      for (let i = 0; i < outs.length; i++) outs[i](st);
    };
  }

  /** an operand passed to an output or InOut parameter: it must be a tag, not an expression */
  argTag(aoi, p) { const x = this.peek(); if (x.t !== 'id') throw new PlcError(x.line, `${aoi.name}: ${p.dir === 'out' ? 'output' : 'InOut'} parameter '${p.name}' needs a tag`); this.i++; return this.path(x); }
  aoiArg(aoi, p, line, use) {
    if (p.dir === 'in') {
      const e = this.expr();
      if (p.t.k === 'e') {
        this.elem(e, line);
        if ((p.t.b === 'STRING') !== (e.ty === 'STRING')) throw new PlcError(line, `${aoi.name}: '${p.name}' is ${p.t.name}`);
        const f = e.f, st = storer(p.t, { unit: this.ctx.unit, line }); use.ins.push(s => { s[p.N] = st(f()); });
      } else { if (!e.t || !sameType(p.t, e.t)) throw new PlcError(line, `${aoi.name}: '${p.name}' must be a ${p.t.name}`); const f = e.f; use.ins.push(s => { s[p.N] = clone(p.t, f()); }); }
    } else {
      const pa = this.argTag(aoi, p);
      if (p.dir === 'out') { let cur; const asg = this.assign(pa, { ty: p.t.k === 'e' ? p.t.b : 'ANY', t: p.t, f: () => cur[p.N] }); use.outs.push(s => { cur = s; asg(); }); }
      else {
        if (!sameType(p.t, pa.t) || (p.t.k === 'e' && p.t.name !== pa.t.name)) throw new PlcError(line, `${aoi.name}: InOut '${p.name}' is ${p.t.name}, but '${pa.name}' is ${pa.t.name}. They must match exactly.`);
        if (pa.readonly || pa.tag.kind === 'DI' || pa.tag.kind === 'AI') throw new PlcError(line, `${aoi.name}: '${pa.name}' can't be an InOut because it is read-only. Use an input parameter.`);
        use.io[p.N] = { get: pa.get, set: pa.set };
      }
    }
    use.given.add(p.N);
  }
  aoiRun(aoi, get, use, line) {
    const miss = aoi.io.find(p => !use.given.has(p.N));
    if (miss) throw new PlcError(line, `${aoi.name}: InOut parameter '${miss.name}' must be connected`);
    return () => {
      const s = get();
      for (let i = 0; i < use.ins.length; i++) use.ins[i](s);
      s.ENABLEIN = true; s.ENABLEOUT = true;
      aoi.run(s, use.io);
      for (let i = 0; i < use.outs.length; i++) use.outs[i](s);
    };
  }
  /** Rockwell form: Motor_AOI(M1, Start, Stop, RunOut);  — the instance, then the parameters in order */
  aoiCall(aoi, id) {
    this.expOp('(');
    const it = this.peek(); if (it.t !== 'id') this.fail(`${aoi.name}: the first operand is the instance tag`);
    this.i++;
    const inst = this.path(it), use = { ins: [], outs: [], io: {}, given: new Set() };
    if (inst.t !== aoi) throw new PlcError(it.line, `${aoi.name}: '${inst.name}' must be a tag of type ${aoi.name}`);
    let n = 0;
    while (this.accOp(',')) { const p = aoi.params[n++]; if (!p) throw new PlcError(id.line, `${aoi.name} has only ${aoi.params.length} parameter(s): ${aoi.params.map(x => x.name).join(', ')}`); this.aoiArg(aoi, p, id.line, use); }
    this.expOp(')'); this.expOp(';', ' at end of statement');
    return this.aoiRun(aoi, inst.get, use, id.line);
  }
  /** named form: M1(Start := I_Start, Run => Q_Motor); */
  aoiNamed(pa) {
    const aoi = pa.t, use = { ins: [], outs: [], io: {}, given: new Set() };
    this.expOp('(');
    if (!this.isOp(')')) do {
      const pn = this.expId(), p = aoi.params.find(x => x.N === pn.v.toUpperCase());
      if (!p) throw new PlcError(pn.line, `${aoi.name} has no parameter '${pn.v}'. Parameters: ${aoi.params.map(x => x.name).join(', ')}`);
      if (use.given.has(p.N)) throw new PlcError(pn.line, `'${p.name}' is connected twice`);
      if (!this.accOp(':=') && !(p.dir !== 'in' && this.accOp('=>'))) this.fail(`Expected ':=' after parameter '${pn.v}'`);
      this.aoiArg(aoi, p, pn.line, use);
    } while (this.accOp(','));
    this.expOp(')'); this.expOp(';', ' at end of statement');
    return this.aoiRun(aoi, pa.get, use, pa.line);
  }
  ifStmt() {
    this.expKw('IF');
    const branches = [];
    let c = this.elem(this.expr()); this.expKw('THEN');
    branches.push([c.f, this.block(['ELSIF', 'ELSE', 'END_IF'])]);
    let els = null;
    for (;;) {
      if (this.accKw('ELSIF')) { c = this.elem(this.expr()); this.expKw('THEN'); branches.push([c.f, this.block(['ELSIF', 'ELSE', 'END_IF'])]); }
      else if (this.accKw('ELSE')) { els = this.block(['END_IF']); }
      else { this.expKw('END_IF'); break; }
    }
    this.accOp(';');
    return () => {
      for (let i = 0; i < branches.length; i++) if (truthy(branches[i][0]())) { branches[i][1](); return; }
      if (els) els();
    };
  }

  caseNum() {
    const neg = this.accOp('-');
    const p = this.peek();
    if (p.t === 'id') {
      const c = this.find(p.v), v = c && c.constant ? c.v : this.enumVal(p.v);
      if (v === undefined) throw new PlcError(p.line, `'${p.v}' can't be a CASE label. Use a number, a VAR CONSTANT or an enumeration value.`);
      this.i++; return neg ? -v : v;
    }
    if (p.t !== 'num') this.fail('Expected a CASE label (a number, a constant or an enumeration value)');
    this.i++;
    return neg ? -p.v : p.v;
  }
  caseArmEnd() {
    const p = this.peek();
    if (p.t === 'eof') this.fail('Expected END_CASE');
    return p.t === 'num' || (p.t === 'kw' && (p.v === 'ELSE' || p.v === 'END_CASE')) ||
      (p.t === 'op' && p.v === '-' && this.peek(1).t === 'num') ||
      (p.t === 'id' && this.peek(1).t === 'op' && [':', ',', '..'].includes(this.peek(1).v));      // Filling:
  }
  caseStmt() {
    this.expKw('CASE');
    const sel = this.elem(this.expr()); this.expKw('OF');
    const arms = []; let els = null;
    for (;;) {
      if (this.accKw('ELSE')) { els = this.block(['END_CASE']); this.expKw('END_CASE'); break; }
      if (this.accKw('END_CASE')) break;
      const labels = [];
      do {
        const a = this.caseNum();
        if (this.accOp('..')) labels.push([a, this.caseNum()]); else labels.push([a, a]);
      } while (this.accOp(','));
      this.expOp(':');
      const ss = [];
      while (!this.caseArmEnd()) ss.push(this.stmt());
      arms.push([labels, seqf(ss)]);
    }
    this.accOp(';');
    const f = sel.f;
    return () => {
      const v = num(f());
      for (const [labels, body] of arms) for (const [a, b] of labels) if (v >= a && v <= b) { body(); return; }
      if (els) els();
    };
  }

  forStmt() {
    this.expKw('FOR');
    const id = this.expId(), tag = this.ref(id);
    if (tag.constant || tag.kind !== 'MEM' || !tag.base || tag.base === 'BOOL') throw new PlcError(id.line, 'FOR loop variable must be a declared INT/DINT variable');
    this.expOp(':=');
    const a = this.elem(this.expr()); this.expKw('TO');
    const b = this.elem(this.expr());
    let st = { f: () => 1 };
    if (this.accKw('BY')) st = this.elem(this.expr());
    this.expKw('DO');
    const body = this.block(['END_FOR']); this.expKw('END_FOR'); this.accOp(';');
    const line = id.line;
    return () => {
      const step = num(st.f()), end = num(b.f());
      if (step === 0) throw new RtError(`FOR loop step is 0 (line ${line})`);
      tag.v = coerce(tag.base, a.f());
      let n = 0;
      try {
        while (step > 0 ? tag.v <= end : tag.v >= end) {
          loopTick(line);
          body();
          tag.v = coerce(tag.base, tag.v + step);      // counts one past the end value, like Logix
          if (++n > LOOP_MAX) throw new RtError(`FOR loop ran ${LOOP_MAX} times in one scan (line ${line})`);
        }
      } catch (e) { if (e !== EXIT) throw e; }
    };
  }

  whileStmt() {
    const line = this.peek().line;
    this.expKw('WHILE');
    const c = this.elem(this.expr()); this.expKw('DO');
    const body = this.block(['END_WHILE']); this.expKw('END_WHILE'); this.accOp(';');
    const f = c.f;
    return () => {
      let n = 0;
      try {
        while (truthy(f())) { loopTick(line); body(); if (++n > LOOP_MAX) throw new RtError(`WHILE loop ran ${LOOP_MAX} times in one scan — infinite loop? (line ${line})`); }
      } catch (e) { if (e !== EXIT) throw e; }
    };
  }

  repeatStmt() {
    const line = this.peek().line;
    this.expKw('REPEAT');
    const body = this.block(['UNTIL']); this.expKw('UNTIL');
    const c = this.elem(this.expr()); this.expKw('END_REPEAT'); this.accOp(';');
    const f = c.f;
    return () => {
      let n = 0;
      try {
        do { loopTick(line); body(); if (++n > LOOP_MAX) throw new RtError(`REPEAT loop ran ${LOOP_MAX} times in one scan — infinite loop? (line ${line})`); } while (!truthy(f()));
      } catch (e) { if (e !== EXIT) throw e; }
    };
  }

  // ---------- expressions ----------
  expr() { return this.orE(); }
  bin(next, ops, mk) {
    let l = next.call(this);
    for (;;) {
      const p = this.peek();
      if (!((p.t === 'op' || p.t === 'kw') && ops.includes(p.v))) return l;
      this.i++;
      const r = next.call(this);
      this.elem(l, p.line); this.elem(r, p.line);
      if (l.ty === 'STRING' || r.ty === 'STRING') { if (l.ty !== r.ty || !['=', '<>', '<', '>', '<=', '>='].includes(p.v)) throw new PlcError(p.line, l.ty === r.ty ? `'${p.v}' doesn't work on text. Use CONCAT(…) to join strings.` : `Can't use '${p.v}' between text and a number`); }
      l = mk(p.v, l, r, p.line);
    }
  }
  // AND/OR/XOR: logical on BOOL, bitwise on integers
  logic(op, a, b) {
    const f = a.f, g = b.f;
    if (a.ty === 'INT' && b.ty === 'INT') {
      if (op === 'OR') return { ty: 'INT', f: () => num(f()) | num(g()) };
      if (op === 'XOR') return { ty: 'INT', f: () => num(f()) ^ num(g()) };
      return { ty: 'INT', f: () => num(f()) & num(g()) };
    }
    if (op === 'OR') return { ty: 'BOOL', f: () => truthy(f()) || truthy(g()) };
    if (op === 'XOR') return { ty: 'BOOL', f: () => truthy(f()) !== truthy(g()) };
    return { ty: 'BOOL', f: () => truthy(f()) && truthy(g()) };
  }
  orE() { return this.bin(this.xorE, ['OR'], (o, a, b) => this.logic('OR', a, b)); }
  xorE() { return this.bin(this.andE, ['XOR'], (o, a, b) => this.logic('XOR', a, b)); }
  andE() { return this.bin(this.eqE, ['AND', '&'], (o, a, b) => this.logic('AND', a, b)); }
  eqE() {
    return this.bin(this.relE, ['=', '<>'], (o, a, b) => {
      const f = a.f, g = b.f;
      if (a.ty === 'STRING') return { ty: 'BOOL', f: o === '=' ? () => f() === g() : () => f() !== g() };
      return o === '=' ? { ty: 'BOOL', f: () => num(f()) === num(g()) } : { ty: 'BOOL', f: () => num(f()) !== num(g()) };
    });
  }
  relE() {
    return this.bin(this.addE, ['<', '>', '<=', '>='], (o, a, b) => {
      const f = a.f, g = b.f;
      switch (o) {
        case '<': return { ty: 'BOOL', f: () => num(f()) < num(g()) };
        case '>': return { ty: 'BOOL', f: () => num(f()) > num(g()) };
        case '<=': return { ty: 'BOOL', f: () => num(f()) <= num(g()) };
        default: return { ty: 'BOOL', f: () => num(f()) >= num(g()) };
      }
    });
  }
  addE() {
    return this.bin(this.mulE, ['+', '-'], (o, a, b) => {
      const f = a.f, g = b.f, ty = arithTy(a.ty, b.ty);
      return o === '+' ? { ty, f: () => num(f()) + num(g()) } : { ty, f: () => num(f()) - num(g()) };
    });
  }
  powE() {
    return this.bin(this.unary, ['**'], (o, a, b) => { const f = a.f, g = b.f; return { ty: a.ty === 'REAL' || b.ty === 'REAL' ? 'REAL' : 'INT', f: () => { const v = Math.pow(num(f()), num(g())); return Number.isNaN(v) ? 0 : v; } }; });
  }
  mulE() {
    return this.bin(this.powE, ['*', '/', 'MOD'], (o, a, b, line) => {
      const f = a.f, g = b.f, ty = arithTy(a.ty, b.ty), W = { unit: this.ctx.unit, line }, zero = () => minor(W, 'division by zero');
      if (o === '*') return { ty, f: () => num(f()) * num(g()) };
      if (o === 'MOD') return { ty: 'INT', f: () => { const d = Math.trunc(num(g())); if (d === 0) { zero(); return Math.trunc(num(f())); } return Math.trunc(num(f())) % d; } };
      if (ty === 'REAL') return { ty, f: () => { const d = num(g()), n = num(f()); if (d === 0) { zero(); return n < 0 ? -REAL_MAX : REAL_MAX; } return n / d; } };
      return { ty, f: () => { const d = num(g()), n = num(f()); if (d === 0) { zero(); return n; } return Math.trunc(n / d); } };
    });
  }
  unary() {
    const p = this.peek();
    if (p.t === 'kw' && p.v === 'NOT') {
      this.i++; const a = this.elem(this.unary(), p.line), f = a.f;
      if (a.ty === 'INT') return { ty: 'INT', f: () => ~num(f()) };
      return { ty: 'BOOL', f: () => !truthy(f()) };
    }
    if (p.t === 'op' && p.v === '-') { this.i++; const a = this.elem(this.unary(), p.line), f = a.f; return { ty: a.ty === 'BOOL' ? 'INT' : a.ty, f: () => -num(f()) }; }
    if (p.t === 'op' && p.v === '+') { this.i++; return this.unary(); }
    return this.primary();
  }
  primary() {
    const p = this.next();
    if (p.t === 'num') { const v = p.v; return { ty: p.time ? 'TIME' : p.real ? 'REAL' : 'INT', f: () => v }; }
    if (p.t === 'str') { const v = p.v; return { ty: 'STRING', f: () => v }; }
    if (p.t === 'flag') {
      if (p.v === 'FS') { const fs = this.tags.FIRSTSCAN; return { ty: 'BOOL', f: () => !!(fs && fs.v) }; }
      return { ty: 'BOOL', f: p.v === 'V' ? () => RT.v : () => RT.minorBit };
    }
    if (p.t === 'kw' && (p.v === 'TRUE' || p.v === 'FALSE')) { const v = p.v === 'TRUE'; return { ty: 'BOOL', f: () => v }; }
    if (p.t === 'op' && p.v === '(') { const e = this.expr(); this.expOp(')'); return e; }
    if (p.t === 'id') {
      if (this.isOp('(') && !this.find(p.v)) return this.funcCall(p);
      const ev = this.enumVal(p.v); if (ev !== undefined) return { ty: 'INT', f: () => ev };
      const pa = this.path(p);
      if (this.isOp('(')) throw new PlcError(p.line, `Function block calls must be a statement on their own: ${pa.name}(...);`);
      if (pa.t.k === 'e') return { ty: pa.t.b, t: pa.t, f: pa.get, path: pa };
      if (pa.t.k === 'f') {
        const o = Object.keys(FB_TYPES[pa.t.name].out)[0];
        throw new PlcError(p.line, `'${pa.name}' is a ${pa.t.name}; read one of its outputs, e.g. ${pa.name}.${o}`);
      }
      return { ty: 'ANY', t: pa.t, f: pa.get, path: pa };
    }
    this.i--;
    this.fail('Expected a value or expression');
  }
  funcCall(id) {
    const N = id.v.toUpperCase();
    this.expOp('(');
    const args = [];
    if (!this.isOp(')')) { do { args.push(this.expr()); } while (this.accOp(',')); }
    this.expOp(')');
    const need = n => { if (args.length !== n) throw new PlcError(id.line, `${id.v} expects ${n} argument(s), got ${args.length}`); };
    // ---- array / structure built-ins ----
    if (N === 'BSL' || N === 'BSR') {
      need(2);
      const arr = args[0];
      if (!arr.t || arr.t.k !== 'a') throw new PlcError(id.line, `${N}: the first argument must be an ARRAY (e.g. ${N}(Track, NewBit))`);
      const et = arr.t.of, inp = args[1];
      let getIn;
      if (et.k === 'e') { this.elem(inp, id.line); const f = inp.f, b = et.b; getIn = () => coerce(b, f()); }
      else {
        if (!inp.t || !sameType(et, inp.t)) throw new PlcError(id.line, `${N}: the value shifted in must be a ${et.name}`);
        const f = inp.f; getIn = () => clone(et, f());
      }
      const ga = arr.f, left = N === 'BSL';
      return { ty: et.k === 'e' ? et.b : 'ANY', t: et, f: () => {
        const a = ga(), v = getIn(), n = a.length;
        let out;
        if (left) { out = a[n - 1]; for (let i = n - 1; i > 0; i--) a[i] = a[i - 1]; a[0] = v; }
        else { out = a[0]; for (let i = 0; i < n - 1; i++) a[i] = a[i + 1]; a[n - 1] = v; }
        return out;
      } };
    }
    if (N === 'LOWER_BOUND' || N === 'UPPER_BOUND') {
      if (args.length < 1 || !args[0].t || args[0].t.k !== 'a') throw new PlcError(id.line, `${N}(array, 1) needs an ARRAY`);
      const v = N === 'LOWER_BOUND' ? args[0].t.lo : args[0].t.hi; return { ty: 'INT', f: () => v };
    }
    if (N === 'FB_RESET') {
      need(1);
      const a = args[0];
      const pa = a.path;
      if (!pa) {
        // FB instances are rejected by primary(); re-parse isn't possible, so FB_RESET takes the instance via a path marker
        throw new PlcError(id.line, 'FB_RESET needs a function block instance, e.g. FB_RESET(MyTimer)');
      }
      throw new PlcError(id.line, 'FB_RESET needs a function block instance');
    }
    const fs = args.map(a => this.elem(a, id.line).f);
    // ---- text ---- as a function (S := DTOS(N)) or the Logix way with a destination (DTOS(N, S))
    const TXT = { CONCAT: [2, 'STRING', (a, b) => a + b], DTOS: [1, 'STRING', a => String(Math.trunc(num(a)))], RTOS: [1, 'STRING', a => String(+(+num(a)).toPrecision(7))], UPPER: [1, 'STRING', a => String(a).toUpperCase()], LOWER: [1, 'STRING', a => String(a).toLowerCase()],
      MID: [3, 'STRING', (s, n, at) => String(s).substr(Math.max(0, num(at) - 1), Math.max(0, num(n)))], FIND: [3, 'INT', (s, q, at) => String(s).indexOf(q, Math.max(0, num(at) - 1)) + 1], STOD: [1, 'INT', a => { const m = /-?\d+/.exec(a); return m ? +m[0] : 0; }], STOR: [1, 'REAL', a => { const m = /-?\d+(\.\d+)?/.exec(a); return m ? +m[0] : 0; }], LEN: [1, 'INT', a => String(a).length] };
    if (Object.prototype.hasOwnProperty.call(TXT, N)) {
      const [n, ty, fn] = TXT[N], text = { CONCAT: [0, 1], UPPER: [0], LOWER: [0], MID: [0], FIND: [0, 1], STOD: [0], STOR: [0], LEN: [0] }[N] || [];
      if (args.length !== n && args.length !== n + 1) throw new PlcError(id.line, `${id.v} expects ${n} argument(s), or ${n + 1} with a destination`);
      for (let i = 0; i < n; i++) if ((args[i].ty === 'STRING') !== text.includes(i)) throw new PlcError(id.line, `${id.v}: argument ${i + 1} must be ${text.includes(i) ? 'text' : 'a number'}`);
      const f = () => fn(...fs.slice(0, n).map(x => x()));
      if (args.length === n) return { ty, f };
      if (!args[n].path) throw new PlcError(id.line, `${id.v}: the destination must be a tag`);
      return { ty, f: this.assign(args[n].path, { ty, f }) };
    }
    if (args.some(a => a.ty === 'STRING') && N !== 'SEL') throw new PlcError(id.line, `${id.v} doesn't work on text`);
    const m = /^[A-Z]+_TO_([A-Z]+)$/.exec(N);
    if (m && ELEM[m[1]]) { need(1); const b = ELEM[m[1]], f = fs[0]; const cv = b === 'STRING' ? null : storer(ET[m[1]], { unit: this.ctx.unit, line: id.line }); return cv ? { ty: b, f: () => cv(f()) } : { ty: b, f: () => String(num(f())) }; }
    const real1 = fn => { need(1); const f = fs[0]; return { ty: 'REAL', f: () => fn(num(f())) }; };
    const sh = fn => { need(2); const [a, b] = fs; return { ty: 'INT', f: () => fn(num(a()) | 0, Math.max(0, Math.min(31, num(b()) | 0))) }; };
    switch (N) {
      case 'ABS': { need(1); const f = fs[0]; return { ty: args[0].ty, f: () => Math.abs(num(f())) }; }
      case 'SQRT': return real1(Math.sqrt);
      case 'SIN': return real1(Math.sin);
      case 'COS': return real1(Math.cos);
      case 'EXP': return real1(Math.exp);
      case 'LN': return real1(Math.log);
      case 'ROUND': { need(1); const f = fs[0]; return { ty: 'INT', f: () => roundEven(num(f())) }; }
      case 'TAN': return real1(Math.tan); case 'ATAN': return real1(Math.atan); case 'ASIN': return real1(Math.asin); case 'ACOS': return real1(Math.acos); case 'LOG': return real1(Math.log10);
      case 'TRUNC': { need(1); const f = fs[0]; return { ty: 'INT', f: () => Math.trunc(num(f())) }; }
      case 'SHL': return sh((x, n) => (x << n) | 0);
      case 'SHR': return sh((x, n) => (x >>> n) | 0);
      case 'ROL': return sh((x, n) => ((x << n) | (x >>> (32 - n))) | 0);
      case 'ROR': return sh((x, n) => ((x >>> n) | (x << (32 - n))) | 0);
      case 'MIN': case 'MAX': {
        if (args.length < 2) throw new PlcError(id.line, `${id.v} needs at least 2 arguments`);
        const ty = args.reduce((t, a) => arithTy(t, a.ty), 'INT'), fn = N === 'MIN' ? Math.min : Math.max;
        return { ty, f: () => { let r = num(fs[0]()); for (let i = 1; i < fs.length; i++) r = fn(r, num(fs[i]())); return r; } };
      }
      case 'LIMIT': { need(3); const [mn, v, mx] = fs; return { ty: args[1].ty, f: () => Math.min(num(mx()), Math.max(num(mn()), num(v()))) }; }
      case 'SEL': { need(3); const [g, a, b] = fs; return { ty: args[1].ty, f: () => (truthy(g()) ? b() : a()) }; }
    }
    throw new PlcError(id.line, `Unknown function '${id.v}'`);
  }
}

// FB_RESET(instance) is handled before expression parsing, because FB instances are not values.
const _stmt = Parser.prototype.stmt;
Parser.prototype.stmt = function () {
  const p = this.peek();
  if (p.t === 'id' && p.v.toUpperCase() === 'FB_RESET' && this.peek(1).t === 'op' && this.peek(1).v === '(') {
    this.i += 2;
    const id = this.expId();
    const pa = this.path(id);
    if (pa.t.k !== 'f') throw new PlcError(id.line, `FB_RESET needs a function block instance; '${pa.name}' is ${pa.t.name}`);
    this.expOp(')'); this.expOp(';', ' at end of statement');
    const g = pa.get, T = pa.t.name;
    return () => { fbReset(g(), T); };
  }
  return _stmt.call(this);
};

/** names declared in the VAR blocks of a token list */
function declaredNames(toks) {
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    if (!(toks[i].t === 'kw' && (toks[i].v === 'VAR' || toks[i].v === 'VAR_GLOBAL'))) continue;
    i++;
    if (toks[i] && toks[i].t === 'id' && /^(RETAIN|PERSISTENT|CONSTANT)$/i.test(toks[i].v) && toks[i + 1] && toks[i + 1].t === 'id') i++;
    while (i < toks.length && !(toks[i].t === 'kw' && toks[i].v === 'END_VAR') && toks[i].t !== 'eof') {
      while (toks[i].t === 'id') { out.push(toks[i].v.toUpperCase()); i++; if (toks[i].t === 'op' && toks[i].v === ',') i++; }
      while (i < toks.length && toks[i].t !== 'eof' && !(toks[i].t === 'op' && toks[i].v === ';') && !(toks[i].t === 'kw' && toks[i].v === 'END_VAR')) i++;
      if (toks[i] && toks[i].t === 'op') i++;
    }
  }
  return out;
}

/* Add-On Instruction = a structure (parameters + local tags) with logic attached. Every instance is an ordinary tag, so HMI, trends,
   forcing, warm downloads and RETAIN work on its members. The logic is compiled once; `cell` points at the instance being run. */
function declareAoi(ctx, n, t, init, dir) {
  const a = ctx.aoi, N = n.v.toUpperCase(), cell = ctx.cell;
  if (ctx.tags[N] || a.fields.some(f => f.N === N)) throw new PlcError(n.line, `'${n.v}' is already declared in ${a.name}`);
  if (ctx.types[N]) throw new PlcError(n.line, `'${n.v}' is the name of a TYPE — pick another name`);
  const p = { name: n.v, N, t, init, dir };
  if (dir === 'io') a.io.push(p); else a.fields.push(p);
  if (dir !== 'local') a.params.push(p);
  const tag = { name: n.v, type: t.name, base: t.k === 'e' ? t.b : undefined, kind: t.k === 'f' ? 'FB' : 'MEM', t, desc: '' };
  const get = dir === 'io' ? () => cell.io[N].get() : () => cell.st[N], set = dir === 'io' ? v => cell.io[N].set(v) : v => { cell.st[N] = v; };
  Object.defineProperty(tag, 'v', { get, set }); Object.defineProperty(tag, 'fb', { get });
  ctx.tags[N] = tag;
}
function compileAoi(ctx, N, line) {
  if (ctx.types[N]) return ctx.types[N];
  const u = ctx.aoiSrc[N];
  if (u.busy) throw new PlcError(line, `${u.name} contains itself. An Add-On Instruction can't call itself, directly or through another one.`);
  if (ET[N] || FB_TYPES[N]) { const e = new PlcError(0, `'${u.name}' is the name of a built-in type — pick another name`); e.unit = u.name; throw e; }
  u.busy = true;
  const cell = { st: null, io: null };
  const f = (name, init) => ({ name, N: name.toUpperCase(), t: ET.BOOL, init, dir: 'sys' });
  const a = { k: 's', name: u.name, aoi: true, fields: [f('EnableIn', true), f('EnableOut', false)], params: [], io: [] };
  const tags = {};
  for (const K of ['FIRSTSCAN', 'SCANCOUNT']) if (ctx.tags[K]) tags[K] = ctx.tags[K];
  for (const x of a.fields) tags[x.N] = Object.defineProperty({ name: x.name, type: 'BOOL', base: 'BOOL', kind: 'MEM', t: ET.BOOL }, 'v', { get: () => cell.st[x.N], set: v => { cell.st[x.N] = v; } });
  const sub = { tags, types: ctx.types, enums: ctx.enums, declared: [], aoiSrc: ctx.aoiSrc, aoi: a, cell, unit: u.name, scope: {} };
  let body;
  try { body = new Parser(tokenize(u.src || ''), sub).unit(); }
  catch (e) { if (e instanceof PlcError && !e.unit) e.unit = u.name; throw e; }
  a.run = (st, io) => { const s = cell.st, o = cell.io; cell.st = st; cell.io = io; try { body(); } finally { cell.st = s; cell.io = o; } };
  u.busy = false;
  ctx.types[N] = a;
  return a;
}

/**
 * Compile a project: an ordered list of units [{name, src}] sharing one tag table and type registry.
 * Returns { fn, declared, types }. Throws PlcError with .unit set.
 */
function compileUnits(units, tags) {
  const ctx = { tags, types: {}, enums: {}, declared: [], aoiSrc: {}, unit: '' };
  const fns = [];
  const toks = new Map(), strip = s => String(s).replace(/\s+/g, '');
  const tok = u => { if (!toks.has(u)) toks.set(u, tokenize(u.src || '')); return toks.get(u); };
  // which names are declared in more than one place? those become program-scoped tags
  const seen = {};
  for (const u of units) if (u.kind !== 'types' && u.kind !== 'aoi') {
    let t; try { t = tok(u); } catch (e) { if (e instanceof PlcError) e.unit = u.name; throw e; }
    for (const N of new Set(declaredNames(t))) (seen[N] = seen[N] || []).push(u.name);
  }
  ctx.dup = {}; for (const N in seen) if (seen[N].length > 1) ctx.dup[N] = seen[N];
  for (const u of units) if (u.kind === 'aoi') ctx.aoiSrc[u.name.toUpperCase()] = u;
  const done = () => { for (const N in ctx.aoiSrc) if (!ctx.types[N]) compileAoi(ctx, N, 0); };
  for (const u of units) {
    if (u.kind === 'aoi') { done(); continue; }
    ctx.unit = u.name; ctx.scope = {};
    ctx.prog = u.kind ? null : { id: u.id || u.name, name: strip(u.name), N: strip(u.name).toUpperCase() };
    try {
      const p = new Parser(tok(u), ctx);
      fns.push(p.unit());
    } catch (e) {
      if (e instanceof PlcError && !e.unit) e.unit = u.name;
      throw e;
    }
  }
  const fn = () => { for (let i = 0; i < fns.length; i++) fns[i](); };
  return { fn, declared: ctx.declared, types: ctx.types, enums: ctx.enums };
}
function compile(src, tags) { return compileUnits([{ name: 'Main', src }], tags); }

module.exports = { compile, compileUnits, PlcError, RtError, FB_TYPES, ELEM, ET, RT, truthy, num, coerce, defVal, newFb, makeVal, tagType, clone, clampTo, fbMember, alias };
