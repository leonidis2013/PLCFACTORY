'use strict';
// The words of the lessons must match the machines: tags, controls, faults, examples. And the checks must accept
// other correct programs than the reference one, and reject typical mistakes.
const plants = require('../server/plants');
const { makeSandbox } = require('../server/plants/sandbox');
const { grade } = require('../server/engine/grader');
const { Runtime } = require('../server/engine/runtime');
const { LESSONS, TEXT, rungs } = require('../server/curriculum/lessons');
let bad = 0, n = 0;
const no = (id, msg) => { bad++; console.log('FAIL', id, msg); };
const proj = (L, u) => Object.assign({ scen: 'sandbox', layout: L.layout, sensors: L.sensors, hmi: [], alarms: [], pens: [], actFaults: {} }, JSON.parse(JSON.stringify(u)));

// ---------------------------------------------------------------- words against machines
const UI = ['Download', 'Tags', 'Trend', 'I/O', 'HMI', 'Plant controls & process faults', 'Data types', 'Globals', 'Main', '＋ Rung', '＋ output'];
for (const L of LESSONS) {
  const t = TEXT[L.id], def = makeSandbox(L.layout), sol = JSON.stringify([L.starter, L.solution, L.ld.starter, L.ld.solution]);
  const known = new Set([...L.sensors.map(s => s.tag), ...def.actuators.map(a => a[0])]), names = L.layout.components.map(c => c.name);
  const flat = JSON.stringify([t.rules, t.steps, t.hints, t.given || '', t.idea]);
  for (const m of flat.matchAll(/\b(?:I|Q|AI|AO)_\w+/g)) { n++; if (!known.has(m[0])) no(L.id, `text names ${m[0]}, which this machine doesn't have`); }
  for (const m of flat.matchAll(/\bHMI_\w+/g)) { n++; if (!sol.includes(m[0])) no(L.id, `text names ${m[0]}`); }
  // bold single words in the rules are parts of the machine
  for (const r of t.rules) for (const m of (r[1] + r[2]).matchAll(/\*\*([^*]+)\*\*/g)) { n++;
    if (!names.includes(m[1]) && !UI.includes(m[1]) && !/^(horn|amber|green|red|not|before)$/.test(m[1])) no(L.id, `“${m[1]}” is not on this machine (${names.join(', ')})`); }
  // quoted labels are what the screen says
  const labels = [...def.faults.map(f => f[1]), ...def.actions.map(a => a.label), 'Reset plant to initial state', 'wire break', 'stuck off', 'stuck on', 'none'];
  for (const r of t.rules) for (const m of r[2].matchAll(/"([^"]+)"/g)) { n++; if (!labels.includes(m[1])) no(L.id, `“${m[1]}” is not a label on the screen`); }
  // an example uses its own tags, never the lesson's
  const ex = JSON.stringify(t.ex); for (const k of known) if (new RegExp(`\\b${k}\\b`).test(ex)) no(L.id, `the example uses ${k} from the lesson`);
  for (const v of L.face.io.vars.concat(L.ld.face.io.vars)) if (v.tag.length > 2 && new RegExp(`\\b${v.tag}\\b`).test(ex)) no(L.id, `the example uses ${v.tag} from the lesson`);
  for (const lang of ['ST', 'LD']) for (const v of (lang === 'LD' ? L.ld.face : L.face).io.outputs) if (v.unused && flat.includes(v.tag)) no(L.id, `${v.tag} is called unused`);
}

// ---------------------------------------------------------------- every example compiles
const compile = (id, lang, u) => { n++; const rt = new Runtime(plants); rt.log = () => {}; const r = rt.load(Object.assign({ scen: 'sandbox', layout: { components: [] }, sensors: [], hmi: [], alarms: [], pens: [], actFaults: {} }, u)); if (!r.ok) no(id, `${lang} example: ${r.msg}`); };
const FB = { NextEdge: 'R_TRIG', HeartEdge: 'R_TRIG', HitEdge: 'R_TRIG', FlapIn: 'R_TRIG', Arrive: 'R_TRIG', NewCall: 'R_TRIG', CamOut: 'F_TRIG', RoundEnd: 'F_TRIG' };
function declare(id, src, given) {      // give every tag in an example the type its use asks for
  const v = {}, code = src.replace(/\(\*[\s\S]*?\*\)/g, ' ').replace(/T#\w+/g, ' '), key = /^(IF|THEN|ELSE|ELSIF|END_IF|CASE|OF|END_CASE|AND|OR|NOT|XOR|TRUE|FALSE|LIMIT|ABS|BSR|IN|PT|PV|CU|R|CLK|ACTUAL|SETPOINT|Q|Y)$/;
  for (const m of code.matchAll(/(?<![.\w])[A-Za-z_]\w*/g)) if (!key.test(m[0]) && !given.includes(m[0])) v[m[0]] = v[m[0]] || 'BOOL';
  for (const k in v) {
    if (FB[k]) v[k] = FB[k];
    else if (new RegExp(`\\b${k}\\(IN`).test(code)) v[k] = { TOF: /Hold/, TP: /Buzz/ }.TOF.test(k) ? 'TOF' : /Buzz/.test(k) ? 'TP' : 'TON';
    else if (new RegExp(`\\b${k}\\(CU`).test(code)) v[k] = 'CTU'; else if (new RegExp(`\\b${k}\\(ACTUAL`).test(code)) v[k] = 'PID';
    else if (new RegExp(`\\b${k}\\[|BSR\\(${k}`).test(code)) v[k] = 'ARRAY[0..9] OF BOOL';
    else if (/Temp$|_mA$|^Bar$|_Level$|_Valve$|^Water$|^Freezer$|^Dial$|_Power$/.test(k) && !/Water_Valve/.test(k)) v[k] = 'REAL';
    else if (/^(Page|Samples|Lives|Count|Wash|Dish|Cycle|Mower_State)$/.test(k)) v[k] = 'INT';
  }
  return Object.entries(v).map(([k, t]) => `  ${k} : ${t};`).join('\n');
}
for (const L of LESSONS) {
  const t = TEXT[L.id].ex;
  if (L.id === 'L14') {
    const [ty, gl, main] = t.st.split(/\(\* (?:Data types|Globals|Main) \*\)\n/).slice(1), [pt, pg] = [t.pre.split('\n\nVAR_GLOBAL')[0], 'VAR_GLOBAL' + t.pre.split('VAR_GLOBAL')[1]];
    compile(L.id, 'ST', { types: ty, globals: gl, pous: [{ id: 'm', name: 'Main', lang: 'ST', src: main }] });
    compile(L.id, 'LD', { types: pt, globals: pg, pous: [{ id: 'm', name: 'Main', lang: 'LD', rungs: rungs(t.ld) }] });
    continue;
  }
  compile(L.id, 'ST', { types: '', globals: `VAR_GLOBAL\n${declare(L.id, t.st, [])}\nEND_VAR`, pous: [{ id: 'm', name: 'Main', lang: 'ST', src: t.st }] });
  const rg = rungs(t.ld), dt = {}, put = (k, ty) => { if (/^[A-Za-z_]\w*$/.test(k || '')) dt[k] = dt[k] && dt[k] !== 'BOOL' ? dt[k] : ty; };
  for (const r of rg) for (const e of [].concat(...r.rows, r.post, r.outs)) {
    if (['TON', 'TOF', 'TP', 'CTU'].includes(e.t)) put(e.a, e.t);
    else if (['NO', 'NC', 'P', 'N', 'COIL', 'SET', 'RST'].includes(e.t)) put(e.a, 'BOOL');
    else if (['CMP', 'MOV', 'ADD', 'SUB', 'MUL'].includes(e.t)) { const real = /\.\d/.test([e.a, e.b, e.c].join(' ')) || /Temp|RoomPID/.test(e.a + e.b); for (const k of [e.a, e.b, e.c]) put(k, /^Remove$/.test(k) ? 'BOOL' : real ? 'REAL' : 'INT'); }
  }
  if (L.id === 'L13') Object.assign(dt, { Line: 'ARRAY[0..9] OF BOOL', Burnt: 'BOOL', Remove: 'BOOL' });
  if (L.id === 'L15') Object.assign(dt, { RoomPID: 'PID', Room_Temp: 'REAL', Heating_Valve: 'REAL' });
  compile(L.id, 'LD', { types: '', globals: `VAR_GLOBAL\n${Object.entries(dt).map(([k, v]) => `  ${k} : ${v};`).join('\n')}\nEND_VAR`, pous: [{ id: 'm', name: 'Main', lang: 'LD', rungs: rg }] });
}

// ---------------------------------------------------------------- an empty program earns nothing
for (const L of LESSONS) for (const [lang, u] of [['ST', L.starter], ['LD', L.ld.starter]]) for (const r of grade(plants, proj(L, u), L.objectives)) { n++; if (r.pass) no(L.id, `the ${lang} starting program already passes “${r.text}”`); }

// ---------------------------------------------------------------- other ways to do it, and typical mistakes
const st = (src, vars = '', globals = '') => ({ types: '', globals, pous: [{ id: 'main', name: 'Main', lang: 'ST', src: (vars ? `VAR\n${vars}\nEND_VAR\n` : '') + src }] });
const L = id => LESSONS.find(x => x.id === id);
const HMI = 'VAR_GLOBAL HMI_Start, HMI_Stop : BOOL; Status : INT; END_VAR';
const PIDV = (kp, tn) => st('Q_In_Open := TRUE; Q_Out_Open := TRUE; TIC(ACTUAL := AI_Temp, SETPOINT := TempSP); Q_H1_On := TRUE; AO_H1_Power := TIC.Y;', `TempSP : REAL := 45.0; TIC : PID := (KP := ${kp}, TN := ${tn});`);
const GOOD = [
  ['L03', 'latch and unlatch', st('IF I_Start THEN Run := TRUE; END_IF; IF NOT I_Stop THEN Run := FALSE; END_IF; Q_M1_Run := Run; Q_RunLamp := I_M1_Running;', 'Run : BOOL;')],
  ['L04', 'IF chain', st('IF NOT I_Stop THEN Fwd := FALSE; Rev := FALSE; ELSIF I_Rev AND NOT Fwd THEN Rev := TRUE; ELSIF I_Fwd AND NOT Rev THEN Fwd := TRUE; END_IF; Q_M1_Fwd := Fwd; Q_M1_Rev := Rev;', 'Fwd, Rev : BOOL;')],
  ['L05', 'step number', st('IF NOT I_Stop THEN S := 0; ELSIF S = 0 AND I_Start THEN S := 1; ELSIF S = 1 AND W.Q THEN S := 2; END_IF; W(IN := S = 1, PT := T#3s); Q_SL_Horn := S = 1; Q_SL_Amber := S = 1; Q_C1_Run := S = 2; Q_SL_Green := S = 2;', 'S : INT; W : TON;')],
  ['L07', 'own counting', st('E(CLK := I_PE); IF E.Q THEN C := C + 1; END_IF; IF I_Reset THEN C := 0; END_IF; Run := (I_Start OR Run) AND I_Stop AND C < 5; Q_C1_Run := Run; Q_Done := C >= 5;', 'E : R_TRIG; C : INT; Run : BOOL;')],
  ['L08', 'remembering the last scan', st('IF I_Toggle AND NOT Last THEN On := NOT On; END_IF; Last := I_Toggle; Q_Lamp := On;', 'Last, On : BOOL;')],
  ['K02', 'one timer and a flip', st('B(IN := I_Alarm_P1 AND NOT B.Q, PT := T#500ms); IF B.Q THEN F := NOT F; END_IF; Q_Beacon := F AND I_Alarm_P1; Q_Normal := NOT I_Alarm_P1;', 'B : TON; F : BOOL;')],
  ['K04', 'one shared timer', st('T1(IN := I_Run_P1 AND NOT T1.Q, PT := T#1s); IF NOT I_Run_P1 THEN S := 0; N := 0; ELSIF S = 0 THEN S := 1; END_IF; IF T1.Q THEN N := N + 1; END_IF; IF I_Walk THEN Req := TRUE; END_IF; IF S = 1 AND N >= 5 THEN S := 2; N := 0; ELSIF S = 2 AND N >= 2 THEN S := 3; N := 0; ELSIF S = 3 AND N >= 5 THEN S := 1; N := 0; Req := FALSE; END_IF; Q_TL_Green := S = 1; Q_TL_Amber := S = 2; Q_TL_Red := S = 3 OR S = 0; Q_WalkLamp := S = 3 AND Req;', 'T1 : TON; S, N : INT; Req : BOOL;'), 'timing'],
  ['L09', 'factor 6.25', st('TxFault := AI_T1_mA < 3.8; Level := (AI_T1_mA - 4.0) * 6.25; Q_Fill_Open := Level < 75.0 AND NOT TxFault; Q_High := Level > 80.0 AND NOT TxFault;', 'Level : REAL; TxFault : BOOL;')],
  ['L10', 'as the hints say', st('Q_Out_Open := I_Demand_P1; Filling := AI_Level <= 40.0 OR (Filling AND AI_Level < 60.0); Q_Fill_Open := Filling; Q_LowLow := AI_Level < 20.0;', 'Filling : BOOL;')],
  ['L13', 'no FIFO shift, two indexes', st('Run := (I_Start OR Run) AND I_Stop; IF I_PE_Det AND I_Metal THEN M := TRUE; END_IF; D(CLK := I_PE_Det); IF D.Q THEN Fifo[W] := M; W := (W + 1) MOD 10; M := FALSE; END_IF; A(CLK := I_PE_Rej); IF A.Q THEN IF Fifo[Rd] THEN St := 10; END_IF; Rd := (Rd + 1) MOD 10; END_IF; IF St = 10 AND I_Rej_Ext THEN St := 20; ELSIF St = 20 AND I_Rej_Ret THEN St := 0; END_IF; Q_C1_Run := Run AND St = 0; Q_Rej_Ext := St = 10;', 'Run, M : BOOL; Fifo : ARRAY[0..9] OF BOOL; W, Rd, St : INT; D : F_TRIG; A : R_TRIG;')],
  ['D02', 'without LIMIT', st('Run := (I_Start OR Run) AND I_Stop; Q_M1_Run := Run; AO_M1_Speed := 0.0; IF Run THEN AO_M1_Speed := AI_Speed; IF AO_M1_Speed < 20.0 THEN AO_M1_Speed := 20.0; END_IF; END_IF; E := AI_M1_Speed - AO_M1_Speed; Q_AtSpeed := Run AND E < 5.0 AND E > -5.0;', 'Run : BOOL; E : REAL;')],
  ['P04', 'latches', st('IF I_Start AND S = 0 THEN S := 1; Dn := FALSE; END_IF; IF S = 1 AND AI_Level >= 60.0 THEN S := 2; END_IF; H(IN := S = 2 AND (H.IN OR AI_Temp >= 50.0), PT := T#10s); IF H.Q THEN S := 3; END_IF; IF S = 3 AND AI_Level <= 5.0 THEN S := 0; Dn := TRUE; END_IF; IF NOT I_Stop THEN S := 0; END_IF; Q_Fill_Open := S = 1; Q_Mix_Run := S = 2; Q_H1_On := S = 2 AND AI_Temp < 50.0; Q_P1_Run := S = 3; Q_Done := Dn;', 'S : INT; Dn : BOOL; H : TON;')],
  ['S04', 'as the hints say', st('IF I_Ack THEN Horn := FALSE; FailStart := FALSE; END_IF; Run := (I_Start OR Run) AND I_Stop AND I_SR1_OK AND NOT FailStart; T1(IN := Run AND NOT I_M1_Running, PT := T#2s); IF T1.Q THEN FailStart := TRUE; Run := FALSE; END_IF; E(CLK := FailStart); IF E.Q THEN Horn := TRUE; END_IF; Q_M1_Run := Run; Q_SL_Green := I_M1_Running; Q_SL_Amber := NOT I_SR1_OK AND NOT I_SR1_Fault; Q_SL_Red := FailStart OR I_SR1_Fault; Q_SL_Horn := Horn;', 'Run, FailStart, Horn : BOOL; T1 : TON; E : R_TRIG;')],
  ['X01', 'seal-in', st('Run := (HMI_Start OR Run) AND NOT HMI_Stop AND I_M1_OL; HMI_Start := FALSE; HMI_Stop := FALSE; Q_M1_Run := Run; Status := 0; IF I_M1_Running THEN Status := 1; END_IF; IF NOT I_M1_OL THEN Status := 2; END_IF;', 'Run : BOOL;', HMI)],
  ...[[8, 40], [15, 40], [10, 35], [12, 45]].map(([k, t]) => ['L15', `KP ${k}, TN ${t} (inside the hint)`, PIDV(k, t)]),
];
for (const [id, how, u, loose] of GOOD) { n++; const r = grade(plants, proj(L(id), u), L(id).objectives).filter(x => !x.pass); if (r.length) no(id, `${how}: rejected: ${r.map(x => `${x.text} — ${x.msg}`).join(' | ')}`); }
const WRONG = [
  ['L02', 'inverted', st('Q_Ready := NOT I_Stop;')],
  ['L03', 'lamp shows the command', st('Run := (I_Start OR Run) AND I_Stop; Q_M1_Run := Run; Q_RunLamp := Run;', 'Run : BOOL;'), 'aux'],
  ['F02', 'jog seals in', st('Q_M1_Run := (I_Start OR I_Jog OR Q_M1_Run) AND I_Stop;'), 'jog'],
  ['F03', 'overload only blocks the output', st('Run := (I_Start OR Run) AND I_Stop; Q_M1_Run := (Run OR I_Jog) AND I_Stop AND I_M1_OL; Q_RunLamp := I_M1_Running; Q_Fault := NOT I_M1_OL;', 'Run : BOOL;'), 'norestart'],
  ['L08', 'no edge', st('IF I_Toggle THEN On := NOT On; END_IF; Q_Lamp := On;', 'On : BOOL;')],
  ['K03', 'no edge', st('IF I_In THEN Count := Count + 1; END_IF; IF I_Out AND Count > 0 THEN Count := Count - 1; END_IF; Q_Full := Count >= 5; Q_Free := NOT Q_Full;', 'Count : INT;'), 'hold'],
  ['L10', 'one limit', st('Q_Out_Open := I_Demand_P1; Q_Fill_Open := AI_Level < 50.0; Q_LowLow := AI_Level < 20.0;'), 'chatter'],
  ['L11', 'mixer not protected', st('IF NOT I_Stop THEN S := 0; END_IF; M(IN := S = 20, PT := T#10s); CASE S OF 0: IF I_Start AND I_Stop THEN S := 10; END_IF; 10: IF AI_Level >= 70.0 THEN S := 20; END_IF; 20: IF M.Q THEN S := 30; END_IF; 30: IF AI_Level <= 5.0 THEN S := 0; END_IF; END_CASE; Q_Fill_Open := S = 10; Q_Mixer_Run := S = 20; Q_Drain_Run := S = 30; Q_Busy := S <> 0;', 'S : INT; M : TON;'), 'dry'],
  ['L16', 'relay not in the seal-in', st('Run := (I_Start OR Run) AND I_Stop; Q_M1_Run := Run; Q_ResetLamp := NOT I_SR1_OK AND NOT I_SR1_Fault; Q_FaultLamp := I_SR1_Fault;', 'Run : BOOL;'), 'norestart'],
  ['X02', 'old commands kept', st('IF (I_Start AND NOT I_Mode_P1) OR (HMI_Start AND I_Mode_P1) THEN Run := TRUE; HMI_Start := FALSE; END_IF; IF NOT I_Stop OR (HMI_Stop AND I_Mode_P1) THEN Run := FALSE; HMI_Stop := FALSE; END_IF; Q_P1_Run := Run; Q_RemoteLamp := I_Mode_P1;', 'Run : BOOL;', HMI), 'stale'],
];
for (const [id, how, u, rule] of WRONG) { n++; const r = grade(plants, proj(L(id), u), L(id).objectives).filter(x => !x.pass); if (!r.length) no(id, `${how}: accepted, but it is wrong`); else if (rule && !r.some(x => x.id === rule)) no(id, `${how}: failed ${r.map(x => x.id)} instead of ${rule}`); }
console.log(bad ? `${bad} problems` : `ok   lesson text: ${n} statements, examples and programs checked`);
if (bad) process.exit(1);
