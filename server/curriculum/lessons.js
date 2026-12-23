'use strict';
/*
 * Lessons = a machine with checks (machines.js) + its words (text/*.js).
 * The two are tied together here, and a mismatch stops the server from starting:
 *   - every rule names one check and every check has a rule, so nothing is tested that the lesson doesn't say
 *   - the I/O list is generated from the machine, so it can't disagree with it
 *   - tags that a check reads by name are found in the check itself and marked in the list
 */
const { makeSandbox } = require('../plants/sandbox');
const { MACHINES } = require('./machines');
const { SCREENS } = require('./screens');

const COURSES = [
  { id: 'plc', title: 'PLC programming', blurb: 'From one button and one light to sorting parts on a conveyor.' },
  { id: 'process', title: 'Process control', blurb: 'Tanks, levels and temperatures: scaling, limits, sequences and PID.' },
  { id: 'safety', title: 'Safety & diagnostics', blurb: 'Safety relays, and machines that notice when something is wrong.' },
  { id: 'hmi', title: 'HMI', blurb: 'Alarms, screen buttons and numbers that people type in.' },
  { id: 'scada', title: 'SCADA & networks', blurb: 'Machines that are run from somewhere else.' },
];
const MODULES = [
  { id: 'fund', course: 'plc', title: 'Fundamentals', lessons: ['L01', 'L02', 'F01', 'L03', 'F02', 'L04', 'F03'] },
  { id: 'core', course: 'plc', title: 'Timers, counters & edges', lessons: ['L05', 'L06', 'K01', 'L07', 'L08', 'K02', 'K03', 'K04'] },
  { id: 'motion', course: 'plc', title: 'Data & motion', lessons: ['L13', 'L14', 'D01', 'D02', 'D03'] },
  { id: 'proc', course: 'process', title: 'Analog & process', lessons: ['L09', 'L10', 'P02', 'P03', 'P01', 'L11', 'L15', 'P04'] },
  { id: 'safety', course: 'safety', title: 'Machine safety & diagnostics', lessons: ['L16', 'S01', 'S02', 'S03', 'S04'] },
  { id: 'hmi', course: 'hmi', title: 'Operator interface', lessons: ['L12', 'X01', 'X03'] },
  { id: 'scada', course: 'scada', title: 'Remote operation', lessons: ['X02', 'X04'] },
];
const TEXT = Object.assign({}, ...['fund', 'core', 'motion', 'proc', 'safety', 'hmi'].map(f => require('./text/' + f)));
const ORDER = MODULES.flatMap(m => m.lessons);
const bad = msg => { throw new Error('Lesson text: ' + msg); };

// ---------------------------------------------------------------- markup
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const link = s => s.replace(/\{\{(\w+)\}\}/g, (m, id) => { const i = ORDER.indexOf(id); if (i < 0) bad(`link to unknown lesson ${id}`); return `lesson ${i + 1} (${TEXT[id].title})`; });
const html = s => esc(link(s)).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*]+)\*/g, '$1<i>$2</i>');
const plain = s => link(s).replace(/`|\*\*?/g, '');
const pick = (v, lang) => (v && typeof v === 'object' ? v[lang === 'LD' ? 'ld' : 'st'] : v);

// ---------------------------------------------------------------- example rungs:  A, B | C ; D => outputs
const T = { XIC: 'NO', XIO: 'NC', OSR: 'P', OSF: 'N', ONS: 'ONS', CMP: 'CMP', OTE: 'COIL', OTL: 'SET', OTU: 'RST' };
const BOXES = ['TON', 'TOF', 'RTO', 'TP', 'CTU', 'CTD', 'RES', 'MOV', 'ADD', 'SUB', 'MUL', 'DIV', 'BSL', 'BSR'];
function element(s) {
  s = s.trim();
  if (s.startsWith('ST ')) return { t: 'ST', a: s.slice(3) };
  const [op, a, b, c] = s.split(/\s+/);
  if (op === 'CMP') return { t: 'CMP', a, op: b, b: c };
  const t = T[op] || (BOXES.includes(op) ? op : bad(`unknown instruction in an example: ${s}`));
  return Object.assign({ t, a }, b !== undefined ? { b } : {}, c !== undefined ? { c } : {});
}
const series = s => { const out = []; let d = 0, cur = ''; for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && !d) { out.push(cur); cur = ''; } else cur += ch; } if (cur.trim()) out.push(cur); return out.map(element); };
function rungs(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    let comment = '';
    if (!list[i].includes('=>')) comment = list[i++];
    const [cond, outs] = list[i].split('=>'), [br, post] = cond.split(';');
    out.push({ comment, rows: br.trim() ? br.split('|').map(series) : [], post: post ? series(post) : [], outs: series(outs) });
  }
  return out;
}

// ---------------------------------------------------------------- I/O list, generated from the machine
const COLOR = { green: 'green', red: 'red', amber: 'amber', blue: 'blue', white: 'white', black: 'black' };
function sensorText(s, comps) {
  const [id, sig] = s.signal.split('.'), c = comps.find(x => x.id === id), n = c.name, nc = s.contact === 'NC';
  if (s.type === 'probe') { const at = ` at ${(s.pos / 1000).toFixed(2).replace(/0$/, '')} m`; return { part: `Photoeye on ${n}${at}: TRUE while a part is there`, metal: `Metal sensor on ${n}${at}: TRUE while metal is in front of it`, tall: `Height sensor on ${n}${at}: TRUE while a tall part is there` }[sig]; }
  switch (c.type + '.' + sig) {
    case 'pushbutton.pressed': return c.props.latch ? `Switch ${n}: TRUE = on. It stays where you put it` : nc ? `Button ${n}, wired NC: TRUE = not pressed, FALSE = pressed or wire broken` : `Button ${n}: TRUE while pressed`;
    case 'motor.running': case 'pump.running': return `Auxiliary contact of ${n}: TRUE = really running`;
    case 'motor.ol': return `Overload relay of ${n}, wired NC: TRUE = healthy, FALSE = tripped`;
    case 'motor.speed': return `Measured speed of ${n}, %`;
    case 'tank.level': return s.scale === 'mA' ? `Level of ${n} as a current: 4 mA = 0 %, 20 mA = 100 %` : `Level of ${n}, 0–100 %`;
    case 'tank.temp': return `Temperature of ${n}, °C`;
    case 'pot.value': return `Knob ${n}, ${c.props.min}–${c.props.max} ${c.props.unit}`;
    case 'valve.zso': return `Limit switch of ${n}: TRUE = fully open`;
    case 'valve.zsc': return `Limit switch of ${n}: TRUE = fully closed`;
    case 'cylinder.ext': return `Reed switch of ${n}: TRUE = fully out`;
    case 'cylinder.ret': return `Reed switch of ${n}: TRUE = fully in`;
    case 'safetyrelay.ok': return `Safety relay ${n}: TRUE = safety power is on`;
    case 'safetyrelay.fault': return `Safety relay ${n}: TRUE = it found a wiring fault`;
  }
  if (c.type === 'selector' && /^p\d$/.test(sig)) return `Selector ${n}: TRUE = ${c.props.labels.split(',')[+sig[1]]}`;
  bad(`no description for signal ${s.signal}`);
}
function outputText(name, comps) {
  const c = comps.filter(x => new RegExp(`^(Q|AO)_${x.name}(_|$)`).test(name)).sort((a, b) => b.name.length - a.name.length)[0], n = c.name, k = name.slice(name.indexOf(n) + n.length + 1);
  if (name.startsWith('AO_')) return k === 'Speed' ? `Speed reference to ${n}, 0–100 %` : `Power of ${n}, 0–100 %`;
  return { 'pilot.': `Light ${n} (${COLOR[c.props.color] || ''})`, 'motor.Run': `Runs motor ${n}`, 'motor.Fwd': `Runs ${n} forward`, 'motor.Rev': `Runs ${n} in reverse`, 'pump.Run': `Runs pump ${n}`, 'valve.Open': `Opens valve ${n}`,
    'conveyor.Run': `Runs conveyor ${n}`, 'cylinder.Ext': `Pushes ${n} out. It goes back in when FALSE`, 'heater.On': `Switches heater ${n} on`,
    'stacklight.Red': `Stack light ${n}: red`, 'stacklight.Amber': `Stack light ${n}: amber`, 'stacklight.Green': `Stack light ${n}: green`, 'stacklight.Horn': `Stack light ${n}: horn` }[`${c.type}.${k}`] || bad(`no description for output ${name}`);
}
/** "Run, Fwd : BOOL := x;  (* why *)" → tags with type and comment */
function declared(units) {
  const txt = [units.globals].concat(units.pous.map(p => p.src || p.decl || '')).join('\n'), out = [];
  for (const blk of txt.match(/\bVAR(?:_GLOBAL)?\b[\s\S]*?\bEND_VAR\b/g) || [])
    for (const m of blk.matchAll(/^\s*(?:VAR(?:_GLOBAL)?\s+)?([A-Za-z]\w*(?:\s*,\s*\w+)*)\s*:\s*([^;:]+?)\s*(?::=\s*([^;]+))?;[ \t]*(?:\(\*\s*(.*?)\s*\*\))?/gm))
      for (const n of m[1].split(',')) out.push({ tag: n.trim(), type: m[2], text: (m[4] || '') + (m[3] && !/\(/.test(m[3]) ? `${m[4] ? ', ' : ''}starts at ${m[3].trim()}` : '') });
  return out;
}
/** the internal tags a lesson starts with, unless their declaration already has a comment */
const VAR_TEXT = {
  Run: 'Memory: the machine has been started', Fwd: 'Memory: running forward', Rev: 'Memory: running in reverse', StartReq: 'Memory: someone asked for the conveyor', Warn: 'Timer for the warning', RunOn: 'Timer for the fan',
  Shot: 'Pulse timer for the pump', Batch: 'Counter for the parts', Edge: 'Finds the moment the button goes down', On: 'Memory: the lamp is on', OneShot: 'TRUE for one scan per press', TOn: 'Timer for the on time', TOff: 'Timer for the off time',
  Count: 'Cars inside', Fifo: 'One place per part between sensor and pusher. TRUE = push it off', N: 'How many places of Fifo are in use', Step: 'The current step', MixTmr: 'Timer for mixing', Level: 'Tank level in %, worked out by you', TxFault: 'TRUE = the signal can\'t be trusted',
  Filling: 'Memory: filling until the upper limit', Heating: 'Memory: heating until the upper limit', HiTrip: 'Memory: high trip is active', LoTrip: 'Memory: low trip is active', Fill: 'Memory: a fill is in progress', TempSP: 'Temperature setpoint, °C', Done: 'Memory: the batch is complete',
  Fault: 'Memory: a fault that waits for Reset', FailStart: 'Memory: the motor didn\'t start', FailStop: 'Memory: the motor didn\'t stop', Horn: 'Memory: the horn is sounding', HiActive: 'The level is too high right now', HiUnack: 'Nobody has acknowledged it yet', HiEdge: 'Finds the moment HiActive turns on', Blink: 'Half-second timer', Flash: 'Changes every half second',
  HMI_Start: 'Start button on the screen. The screen sets it, you clear it', HMI_Stop: 'Stop button on the screen. The screen sets it, you clear it', HMI_SP: 'The setpoint the operator typed', SP: 'The setpoint your program uses', Status: 'Status number for the screen', Auto: 'Memory: automatic mode is on',
  FO1: 'Oil was first', FO2: 'Temperature was first', FO3: 'Vibration was first',
};
function ioList(x, units, solution) {
  const comps = x.layout.components, sol = JSON.stringify(solution).replace(/\\n/g, ' '), uses = t => new RegExp(`\\b${t}\\b`).test(sol);
  const readBy = new Set(Object.values(x.checks).flatMap(f => [...f.toString().matchAll(/h\.(?:tag|write|has)\(\s*'(\w+)/g)].map(m => m[1])));
  const sens = new Set(x.sensors.map(s => s.tag));
  const inputs = x.sensors.map(s => ({ tag: s.tag, type: s.type === 'analog' ? 'REAL' : 'BOOL', text: sensorText(s, comps), unused: !uses(s.tag) }));
  const outputs = makeSandbox(x.layout).actuators.map(([n, type]) => ({ tag: n, type, text: outputText(n, comps), unused: !uses(n) }));
  const vars = declared(units).map(v => Object.assign(v, { text: v.text || VAR_TEXT[v.tag] || bad(`no description for tag ${v.tag}`), named: readBy.has(v.tag) }));
  for (const n of readBy) if (!sens.has(n) && !vars.some(v => v.tag === n)) vars.push({ tag: n, type: '', text: '', named: true, missing: true });
  return { inputs, outputs, vars };
}

// ---------------------------------------------------------------- put it together
const LESSONS = ORDER.map(id => {
  const x = MACHINES[id] || bad(`no machine for ${id}`), t = TEXT[id] || bad(`no text for ${id}`), mod = MODULES.find(m => m.lessons.includes(id));
  const want = Object.keys(x.checks), have = t.rules.map(r => r[0]);
  if (want.length !== have.length || want.some(k => !have.includes(k))) bad(`${id}: rules (${have}) and checks (${want}) don't match`);
  const tries = t.rules.map(r => r[2]).join(' ');
  const face = lang => {
    const u = x[lang === 'LD' ? 'ld' : 'st'], p = v => html(pick(v, lang));
    return {
      idea: t.idea.map(p), given: t.given ? html(t.given) : '', steps: t.steps.map(p), hints: t.hints.map(p),
      ex: { what: html(t.ex.what), st: lang === 'ST' ? t.ex.st : t.ex.pre || '', rungs: lang === 'LD' ? rungs(t.ex.ld) : null },
      io: ioList(x, u.starter, u.solution),
    };
  };
  const st = face('ST'), ld = face('LD');
  return { id, module: mod.id, course: mod.course, unit: mod.title, title: t.title, summary: plain(t.goal), goal: html(t.goal), minutes: x.minutes, capstone: !!x.capstone, powerUpOK: !!x.powerUpOK,
    layout: x.layout, sensors: x.sensors, hmi: SCREENS[id] || [],
    tabs: [...new Set([].concat(x.tabs || [], SCREENS[id] ? 'hmi' : [], /\*\*I\/O\*\*/.test(tries) ? 'io' : [], /\*\*Trend\*\*/.test(tries) ? 'trend' : []))],
    rules: t.rules.map(([k, text, how, see]) => ({ id: k, text: html(text), how: html(how), see: html(see) })), recap: t.recap.map(html),
    objectives: t.rules.map(([k, text]) => ({ id: k, text: plain(text), test: x.checks[k], needs: (x.needs || {})[k] })),
    starter: x.st.starter, solution: x.st.solution, hints: st.hints, face: st,
    ld: { starter: x.ld.starter, solution: x.ld.solution, hints: ld.hints, face: ld } };
});
for (const k of Object.keys(MACHINES).concat(Object.keys(TEXT))) if (!ORDER.includes(k)) bad(`${k} is not in any module`);

module.exports = { LESSONS, COURSES, MODULES, TEXT, rungs };
