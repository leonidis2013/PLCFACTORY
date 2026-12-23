'use strict';
// Rockwell-style language features: integer limits and minor faults, AOIs (ST and ladder), program tags, enums, text, alarms, history.
const { Runtime, canonUnits } = require('../server/engine/runtime');
const plants = require('../server/plants');
let bad = 0;
const ok = (n, c, x) => { console.log(`${c ? 'ok  ' : 'FAIL'} lang: ${n}${c ? '' : ' → ' + JSON.stringify(x)}`); if (!c) bad++; };
const st = (name, src, id) => ({ id: id || name, name, lang: 'ST', src });
function mk(u) {
  const rt = new Runtime(plants); rt.logs = []; rt.log = (t, m) => rt.logs.push(t + ' ' + m);
  const p = Object.assign({ scen: 'sandbox', ws: 'sb-t', layout: { components: [] }, sensors: [], alarms: [], hmi: [], pens: [], actFaults: {}, types: '', globals: '' }, u);
  p.pous = typeof u.pous === 'string' ? [st('Main', u.pous)] : u.pous;
  rt.res = rt.load(p); if (rt.res.ok) rt.setMode('RUN'); rt.go = (n = 1, dt = 50) => { for (let i = 0; i < n; i++) rt.scan(dt); return rt; };
  return rt;
}
const V = (rt, ...n) => n.map(x => rt.leafValue(x)), J = JSON.stringify;
const eq = (n, src, names, want, more = {}) => { const rt = mk(Object.assign({ pous: src }, more)); if (!rt.res.ok) return ok(n, false, rt.res); rt.go(more.scans || 1); ok(n, J(V(rt, ...names)) === J(want), [V(rt, ...names), rt.fault]); return rt; };
const err = (n, u, re) => { const rt = mk(typeof u === 'string' ? { pous: u } : u); ok(n, !rt.res.ok && re.test(rt.res.msg), rt.res); return rt.res; };

// ---- numbers and faults
let rt = eq('INT wraps, sets S:V and logs a minor fault, PLC keeps running', 'VAR a : INT := 32767; v, m, v2 : BOOL; END_VAR IF S:FS THEN a := a + 1; v := S:V; m := S:MINOR; a := a; v2 := S:V; END_IF;', ['a', 'v', 'm', 'v2'], [-32768, true, true, false], { scans: 3 });
ok('…RUN, counted once, with the fault code', rt.plc === 'RUN' && rt.minor && rt.minor.count === 1 && rt.minor.code === 'Type 04 Code 04' && rt.minor.unit === 'Main', rt.minor);
eq('other sizes wrap too', 'VAR s : SINT; b : BYTE; u : UINT; d : DINT; END_VAR s := 200; b := 256 + 7; u := -1; d := 2147483647 + 1;', ['s', 'b', 'u', 'd'], [-56, 7, 65535, -2147483648]);
eq('REAL to INT rounds .5 to even, TRUNC cuts', 'VAR a, b, c, d, e : INT; END_VAR a := 2.5; b := 3.5; c := 2.7; d := TRUNC(2.7); e := -2.5;', ['a', 'b', 'c', 'd', 'e'], [2, 4, 3, 2, -2]);
rt = eq('divide by zero is a minor fault: integers keep Source A', 'VAR a, m : INT; z : INT; r : REAL; END_VAR a := 7 / z; m := 7 MOD z; r := 7.0 / z;', ['a', 'm', 'r'], [7, 7, 3.4028234663852886e38]); ok('…and the PLC stays in RUN', rt.plc === 'RUN' && rt.minor.count === 3, rt.minor);
rt = mk({ pous: 'VAR a : ARRAY[0..3] OF INT; i : INT := 4; END_VAR a[i] := 1;' }).go(); ok('array index out of range is a major fault 4:20', rt.plc === 'FAULT' && /Type 04 Code 20/.test(rt.fault), rt.fault);
ok('the minor fault log is not flooded', mk({ pous: 'VAR a : INT; END_VAR a := 40000;' }).go(200).logs.filter(l => /MINOR/.test(l)).length === 1);
eq('16#, 2#, 8# and **', 'VAR a, b, c, d : DINT; r : REAL; END_VAR a := 16#FF; b := 2#1010_0001; c := 8#17; d := 2 ** 10; r := 2.0 ** 0.5 * 2.0 ** 0.5;', ['a', 'b', 'c', 'd'], [255, 161, 15, 1024]);
eq('INT.15 sets the sign bit without a fault', 'VAR a : INT; END_VAR a.15 := TRUE;', ['a'], [-32768]);
rt = mk({ pous: 'VAR a : INT; END_VAR' }).go(); rt.write('a', 99999); ok('HMI writes are limited to the type', rt.leafValue('a') === 32767);

// ---- Logix timer members
eq('.PRE .ACC .DN .TT .EN', 'VAR t : TON; c : CTU; q, tt, en, dn : BOOL; acc, pre : DINT; END_VAR t(IN := TRUE, PT := T#1s); tt := t.TT; en := t.EN; dn := t.DN; acc := t.ACC; pre := t.PRE; c(CU := TRUE, PV := 1); q := c.DN;', ['tt', 'en', 'dn', 'acc', 'pre', 'q', 't.ACC'], [true, true, false, 100, 1000, true, 100], { scans: 2 });
rt = mk({ globals: 'VAR_GLOBAL In, Rst : BOOL; R : RTO; END_VAR', pous: [{ id: 'm', name: 'Main', lang: 'LD', rungs: [{ rows: [[{ t: 'NO', a: 'In' }]], outs: [{ t: 'RTO', a: 'R', b: 'T#1s' }] }, { rows: [[{ t: 'NO', a: 'Rst' }]], outs: [{ t: 'RES', a: 'R' }] }] }] });
rt.write('In', true); rt.go(10); rt.write('In', false); rt.go(10); const kept = rt.leafValue('R.ACC'); rt.write('In', true); rt.go(10); const dn = rt.leafValue('R.DN'); rt.write('In', false); rt.write('Rst', true); rt.go(1);
ok('RTO keeps its time until RES', kept === 500 && dn === true && rt.leafValue('R.ACC') === 0 && rt.leafValue('R.DN') === false, [kept, dn, rt.leafValue('R.ACC')]);

// ---- named steps
const PH = 'TYPE Phase : (Idle, Filling, Draining := 10, Done); END_TYPE';
eq('CASE with enumeration values', 'VAR p : Phase; n : INT; END_VAR CASE p OF Idle: p := Filling; Filling, Done: n := n + 1; p := Draining; Draining: n := n + 100; END_CASE;', ['p', 'n'], [10, 101], { types: PH, scans: 3 });
eq('CASE with constants and ranges', 'VAR CONSTANT LO : INT := 3; HI : INT := 5; END_VAR VAR s : INT := 4; r : INT; END_VAR CASE s OF LO..HI: r := 1; ELSE r := 2; END_CASE;', ['r'], [1]);
err('a plain variable is refused as a CASE label', 'VAR a, s : INT; END_VAR CASE s OF a: s := 1; END_CASE;', /can't be a CASE label/);
ok('enumerations are listed for the HMI and tags', mk({ types: PH, pous: ';' }).typeList()[0].values.Draining === 10);

// ---- text
eq('STRING: assign, CONCAT, DTOS, MID, FIND, STOD, .LEN, compare', "VAR a, b, c, d : STRING; n, f, len : DINT; same : BOOL; END_VAR a := 'Batch '; b := CONCAT(a, DTOS(42)); CONCAT(b, '$'!', c); d := MID(b, 2, 7); n := STOD(b); f := FIND(b, '42', 1); len := b.LEN; same := d = '42';",
  ['b', 'c', 'd', 'n', 'f', 'len', 'same'], ['Batch 42', "Batch 42'!", '42', 42, 7, 8, true]);
err('text into a number is refused', "VAR n : INT; END_VAR n := 'x';", /STOD/); err('text + text suggests CONCAT', "VAR s : STRING; END_VAR s := 'a' + 'b';", /CONCAT/);
rt = mk({ pous: "VAR s : STRING; END_VAR" }).go(); rt.write('s', 'hello'); ok('text can be written from the HMI', rt.leafValue('s') === 'hello' && J(rt.snapshot()).includes('hello'));

// ---- program tags
const two = { globals: 'VAR_GLOBAL Shared : INT; END_VAR', pous: [st('Main', 'VAR Step : INT; END_VAR Step := Step + 1; Shared := Shared + 1;', 'm'), st('Pump Ctl', 'VAR Step : INT; END_VAR Step := Step + 10; Shared := Shared + 1;', 'p')] };
rt = mk(two).go(3); ok('two programs can each have a Step', rt.res.ok && J(V(rt, 'Program:Main.Step', 'Program:PumpCtl.Step', 'Shared')) === '[3,30,6]', [rt.res, V(rt, 'Program:Main.Step', 'Program:PumpCtl.Step')]);
rt = mk({ pous: [st('Main', 'VAR Step : INT; T1 : TON; END_VAR Step := Step + 1; T1(IN := TRUE, PT := T#9s);', 'm')], hmi: [{ id: 'w', type: 'value', tag: 'Step', label: 'Step' }], alarms: [{ id: 'a', tag: 'Step', cond: '>', val: '5' }], pens: [{ tag: 'T1.ET' }] }).go(4);
let r = rt.download({ pous: [rt.project.pous[0], st('Pump', 'VAR Step : INT; T1 : TON; END_VAR ;', 'p')] });
ok('HMI, alarms and trends follow a tag that became a program tag, and it keeps its value', r.ok && rt.project.hmi[0].tag === 'Program:Main.Step' && rt.project.alarms[0].tag === 'Program:Main.Step' && rt.project.pens[0].tag === 'Program:Main.T1.ET' && rt.project.hmi[0].label === 'Step' && rt.leafValue('Program:Main.Step') === 4, [r, rt.project.hmi, rt.project.pens, V(rt, 'Program:Main.Step')]);
r = rt.download({ pous: [rt.project.pous[0]] }); ok('…and back again', r.ok && rt.project.hmi[0].tag === 'Step' && rt.project.pens[0].tag === 'T1.ET' && rt.leafValue('Step') === 4, rt.project.hmi);
ok('Program:Main.X also finds a tag only Main has', (() => { const q = mk({ pous: [st('Main', 'VAR Sp : INT := 7; T : TON; END_VAR T(IN := TRUE, PT := T#9s);'), st('B', ';')] }).go(); q.write('Program:Main.Sp', 9); return q.leafValue('Sp') === 9 && q.leafValue('Program:Main.T.ACC') === 50 && q.leafValue('Program:B.Sp') === undefined; })());
eq('a program tag hides a controller tag of the same name', [st('Main', 'VAR X : INT; END_VAR X := 1;'), st('B', 'X := 2;')], ['X', 'Program:Main.X'], [2, 1], { globals: 'VAR_GLOBAL X : INT; END_VAR' });
err('using another program\'s tag explains itself', { pous: [st('A', 'VAR Q : INT; END_VAR'), st('B', 'VAR Q : INT; END_VAR'), st('C', 'Q := 1;')] }, /program tag in A and B/);

// ---- Add-On Instructions
const MOTOR = { id: 'x1', name: 'Motor_AOI', lang: 'ST', src: 'VAR_INPUT Start, Stop : BOOL; Delay : TIME; END_VAR VAR_OUTPUT Run : BOOL; Starts : INT; END_VAR VAR_IN_OUT Hours : DINT; END_VAR VAR T : TON; Old : BOOL; END_VAR\nT(IN := (Start OR Run) AND NOT Stop, PT := Delay); Run := T.DN; IF Run AND NOT Old THEN Starts := Starts + 1; END_IF; Old := Run; IF Run THEN Hours := Hours + 1; END_IF;' };
const G = 'VAR_GLOBAL M1, M2 : Motor_AOI; S1, S2, X, R1, R2 : BOOL; H1, H2 : DINT; N : INT; END_VAR';
rt = mk({ aois: [MOTOR], globals: G, pous: 'Motor_AOI(M1, S1, X, T#100ms, R1, N, H1); M2(Start := S2, Stop := X, Hours := H2, Run => R2);' });
if (!rt.res.ok) ok('AOI compiles', false, rt.res); else {
  rt.write('S1', true); rt.go(10);
  ok('AOI: both call styles, separate instances, InOut by reference', V(rt, 'R1', 'R2', 'N', 'H2')[0] === true && rt.leafValue('R2') === false && rt.leafValue('N') === 1 && rt.leafValue('H1') === 9 && rt.leafValue('H2') === 0, V(rt, 'R1', 'R2', 'N', 'H1', 'H2'));
  ok('AOI members show up as tags', V(rt, 'M1.Run', 'M1.T.ACC')[0] === true && rt.leafValue('M1.T.ACC') === 100 && J(rt.typeList().find(t => t.kind === 'aoi').inst) === '["M1","M2"]');
  const again = rt.download(canonUnits(rt.project)); ok('AOI instances keep their state in a warm download', again.ok && rt.leafValue('M1.Starts') === 1 && rt.leafValue('M1.Run') === true, again);
}
const LDA = { id: 'x2', name: 'Seal', lang: 'LD', decl: 'VAR_INPUT\n  Start, Stop : BOOL;\nEND_VAR\nVAR_OUTPUT\n  Run : BOOL;\n  Edges : INT;\nEND_VAR', rungs: [{ rows: [[{ t: 'NO', a: 'Start' }], [{ t: 'NO', a: 'Run' }]], post: [{ t: 'NC', a: 'Stop' }], outs: [{ t: 'COIL', a: 'Run' }] }, { rows: [[{ t: 'P', a: 'Start' }]], outs: [{ t: 'ADD', a: 'Edges', b: '1', c: 'Edges' }] }] };
const LG = 'VAR_GLOBAL A, B : Seal; En, P1, P2, Q1 : BOOL; END_VAR';
rt = mk({ aois: [LDA], globals: LG, pous: [{ id: 'm', name: 'Main', lang: 'LD', rungs: [{ rows: [[{ t: 'NO', a: 'En' }]], outs: [{ t: 'AOI', a: 'A', b: 'Seal', args: { Start: 'P1', Run: 'Q1' } }, { t: 'AOI', a: 'B', b: 'Seal', args: { Start: 'P2' } }] }] }] });
if (!rt.res.ok) ok('ladder AOI compiles', false, rt.res); else {
  rt.write('En', true); rt.write('P1', true); rt.go(3); rt.write('P1', false); rt.go(3);
  ok('ladder AOI in ladder: seals in, edges are per instance', J(V(rt, 'Q1', 'A.Run', 'B.Run', 'A.Edges', 'B.Edges')) === '[true,true,false,1,0]', V(rt, 'Q1', 'A.Run', 'B.Run', 'A.Edges', 'B.Edges'));
  rt.write('En', false); rt.go(2); ok('EnableIn false: outputs hold, as in Logix', rt.leafValue('A.Run') === true && rt.leafValue('A.EnableIn') === false);
  ok('rung internals stay hidden', !rt.leaves.some(l => /_L\d+_/.test(l.key)), rt.leaves.map(l => l.key).filter(k => /_L/.test(k)));
}
eq('an AOI can use another AOI and arrays of UDTs', 'VAR o : Outer; END_VAR o(Lim := 3, List := L);', ['L[1].N', 'L[2].N', 'o.Sum'], [3, 3, 6], { types: 'TYPE Rec : STRUCT N : INT; END_STRUCT; END_TYPE', globals: 'VAR_GLOBAL L : ARRAY[1..2] OF Rec; END_VAR', scans: 9,
  aois: [{ id: 'o', name: 'Outer', lang: 'ST', src: 'VAR_INPUT Lim : INT; END_VAR VAR_IN_OUT List : ARRAY[1..2] OF Rec; END_VAR VAR_OUTPUT Sum : INT; END_VAR VAR C : ARRAY[1..2] OF Cap; i : INT; END_VAR Sum := 0; FOR i := 1 TO 2 DO C[i](Max := Lim, V := List[i].N); Sum := Sum + List[i].N; END_FOR;' }, { id: 'c', name: 'Cap', lang: 'ST', src: 'VAR_INPUT Max : INT; END_VAR VAR_IN_OUT V : INT; END_VAR IF V < Max THEN V := V + 1; END_IF;' }] });
const A = src => ({ aois: [{ id: 'a', name: 'Foo', lang: 'ST', src }], globals: 'VAR_GLOBAL F : Foo; Glob, I : INT; R : REAL; END_VAR', pous: 'F();' });
r = err('AOI logic can\'t reach controller tags', A('Glob := 1;'), /pass it in as a parameter/); ok('…reported in the AOI itself', r.unit === 'Foo' && r.line === 1, r);
err('AOI can\'t call itself', { aois: [{ id: 'a', name: 'Foo', lang: 'ST', src: 'VAR X : Foo; END_VAR' }], pous: ';' }, /can't call itself/);
err('InOut must be connected', A('VAR_IN_OUT Z : INT; END_VAR'), /must be connected/); err('InOut type must match', Object.assign(A('VAR_IN_OUT Z : INT; END_VAR'), { pous: 'F(Z := R);' }), /match exactly/);
err('AOI local tags are private', Object.assign(A('VAR Loc : INT; END_VAR'), { pous: 'I := F.Loc;' }), /only the instruction's own logic/);
err('VAR_INPUT outside an AOI', 'VAR_INPUT a : INT; END_VAR', /Add-On Instruction/);
r = err('a mistake in a ladder AOI\'s tags gives the line', { aois: [Object.assign({}, LDA, { decl: 'VAR_INPUT\n  Start : BOLL;\nEND_VAR' })], pous: ';' }, /Tags, line 2/); ok('…and a mistake in a rung gives the rung', mk({ aois: [Object.assign({}, LDA, { decl: LDA.decl.replace('Edges', 'Edge') })], pous: ';' }).res.rung === 2);
rt = mk({ pous: [{ id: 'm', name: 'Main', lang: 'LD', decl: 'VAR\n  Cnt : CTU;\nEND_VAR', rungs: [{ rows: [[{ t: 'NO', a: 'S:FS' }]], outs: [{ t: 'CTU', a: 'Cnt', b: '3' }] }] }] }).go(3); ok('ladder programs can have their own tags', rt.res.ok && rt.leafValue('Cnt.ACC') === 1, rt.res);
rt = mk({ aois: [MOTOR], globals: G, pous: ';' }); ok('AOIs can\'t be edited online', /cannot be edited while/.test(rt.download({ globals: G, aois: [Object.assign({}, MOTOR, { src: MOTOR.src + ' ' })], pous: [st('Main', ';')] }, true, false, { online: true }).msg || ''));

// ---- alarms
const clock = Date.now; let now = clock(); Date.now = () => now;
const tick = (rt, s) => { for (let i = 0; i < s * 10; i++) { now += 100; rt.scan(100); } };
rt = mk({ pous: 'VAR L : REAL; END_VAR', alarms: [{ id: 'h', tag: 'L', cond: '>', val: '90', db: '5', delay: '2', msg: 'High', pri: 'High' }] }); const evs = []; rt.onAlarm = e => evs.push(e.type);
rt.write('L', 95); tick(rt, 1); const early = rt.alarmList().length; tick(rt, 1.5); const on = rt.alarmList().length; rt.write('L', 87); tick(rt, 1); const held = rt.alarmList()[0].active; rt.write('L', 84); tick(rt, 1);
ok('alarm delay and deadband', early === 0 && on === 1 && held === true && rt.alarmList()[0].active === false, [early, on, held]);
rt.ack('all', 'op'); rt.shelve('h', 5, 'op'); rt.write('L', 99); tick(rt, 4); const hid = rt.alarmList().length, sh = rt.shelvedList().length; tick(rt, 300);
ok('shelving hides an alarm, keeps logging it, and ends by itself', hid === 0 && sh === 1 && rt.alarmList().length === 1 && rt.shelvedList().length === 0 && evs.join() === 'ALARM,CLEAR,ACK,SHELVE,ALARM,UNSHELVE', evs);

// ---- long history
rt = mk({ pous: 'VAR L : REAL; END_VAR', pens: [{ tag: 'L' }] }); rt.keepLong = true;
for (let i = 0; i < 9 * 3600; i++) { now += 1000; rt.leafMap.L.set(i === 9 * 3600 - 4000 ? 500 : i % 100); rt.sampleLong(); }
const R = rt.long.range(), q = rt.long.query(['L'], now - 2 * 3600e3, now, 300); ok('8 hours of history; a one-second spike survives a 2-hour view', Math.abs(R.to - R.from - 8 * 3600e3) < 2000 && q.t.length <= 300 && Math.max(...q.v.L) === 500, [R, q.t.length]);
Date.now = clock;
process.exit(bad ? 1 : 0);
