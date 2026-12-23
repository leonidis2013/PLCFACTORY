'use strict';
/* Lesson machines: layout, I/O, starting program, reference program and the checks. No teaching text here:
   the words live in text/*.js, where every rule names the check that tests it.
   needs: { stop: 'seal' } = passing "stop" only counts once "seal" passes (a motor that never ran can't prove that Stop works). */

const C = (id, type, name, x, y, props = {}, rot = 0) => ({ id, type, name, x, y, rot, props });
const DI = (tag, signal, contact = 'NO', desc = '') => ({ id: 's_' + tag, tag, type: 'discrete', signal, contact, fault: 'none', desc });
const AI = (tag, signal, lo, hi, extra = {}) => Object.assign({ id: 's_' + tag, tag, type: 'analog', signal, lo, hi, scale: 'eng', noise: 0.1, fault: 'none' }, extra);
const PE = (tag, signal, pos, desc = '') => ({ id: 's_' + tag, tag, type: 'probe', signal, pos, contact: 'NO', fault: 'none', desc });
const ST = (src, globals = '') => ({ types: '', globals, pous: [{ id: 'main', name: 'Main', lang: 'ST', src }] });
const fail = (cond, msg) => (cond ? true : msg);
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const edges = (h, fn, sec) => { let n = 0, last = !!fn(); h.watch(() => { const v = !!fn(); if (v && !last) n++; last = v; }); h.run(sec); return n; };

const NO = a => ({ t: 'NO', a }), NC = a => ({ t: 'NC', a }), PE_ = a => ({ t: 'P', a }), NE_ = a => ({ t: 'N', a });
const CMP = (a, op, b) => ({ t: 'CMP', a, op, b });
const O = (t, a, b, c) => Object.assign({ t, a }, b !== undefined ? { b } : {}, c !== undefined ? { c } : {});
const R = (comment, rows, outs) => ({ comment, rows, outs });
const VG = s => (s ? `VAR_GLOBAL\n${s}\nEND_VAR\n` : '');
const LDU = (globals, rungs, types = '') => ({ types, globals: VG(globals), pous: [{ id: 'main', name: 'Main', lang: 'LD', rungs }] });

const MACHINES = {
  L01: { minutes: 5,
    layout: { components: [C('pb1', 'pushbutton', 'PB1', -0.6, 0, { color: 'green' }), C('pl1', 'pilot', 'PL1', 0.6, 0, { color: 'green' })] },
    sensors: [DI('I_PB1', 'pb1.pressed', 'NO', 'PB1 pushbutton')],
    st: { starter: ST('(* make PL1 follow PB1 *)\n\n'),
      solution: ST('Q_PL1 := I_PB1;\n') },
    ld: { starter: LDU('', []),
      solution: LDU('', [R('PL1 follows PB1', [[NO('I_PB1')]], [O('COIL', 'Q_PL1')])]) },
    checks: {
      on: h => { h.press('PB1').run(0.3); return fail(h.out('Q_PL1') === true, 'PL1 stayed off while PB1 was pressed'); },
      off: h => { h.press('PB1').run(0.3); if (!h.out('Q_PL1')) return 'PL1 never lit'; h.release('PB1').run(0.3); return fail(h.out('Q_PL1') === false, 'PL1 stayed on after release'); },
    },
  },
  L02: { minutes: 8,
    layout: { components: [C('pb', 'pushbutton', 'Stop', -0.6, 0, { color: 'red' }), C('pl', 'pilot', 'Ready', 0.6, 0, { color: 'white' })] },
    sensors: [DI('I_Stop', 'pb.pressed', 'NC', 'Stop pushbutton (NC)')],
    st: { starter: ST('(* Ready light from an NC stop button *)\n\n'),
      solution: ST('Q_Ready := I_Stop;   (* NC: TRUE while healthy *)\n') },
    ld: { starter: LDU('', []),
      solution: LDU('', [R('NC stop wiring: the input is TRUE while healthy', [[NO('I_Stop')]], [O('COIL', 'Q_Ready')])]) },
    needs: { press: 'idle', wire: 'idle' },
    checks: {
      idle: h => { h.run(0.3); return fail(h.out('Q_Ready') === true, 'Ready is off with the stop circuit healthy'); },
      press: h => { h.run(0.2); h.press('Stop').run(0.3); return fail(h.out('Q_Ready') === false, 'Ready stayed on with Stop pressed'); },
      wire: h => { h.run(0.2); h.sensorFault('I_Stop', 'wire_break'); h.run(0.3); return fail(h.out('Q_Ready') === false, 'A broken stop wire left Ready on — that is not fail-safe'); },
    },
  },
  L03: { minutes: 12,
    layout: { components: [C('st', 'pushbutton', 'Start', -1.2, -1, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -0.6, -1, { color: 'red' }),
      C('pl', 'pilot', 'RunLamp', 0, -1, { color: 'green' }), C('m1', 'motor', 'M1', 1, 0.6, { amps: 12 })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), DI('I_M1_Running', 'm1.running')],
    st: { starter: ST('(* 3-wire start/stop *)\nVAR\n  Run : BOOL;\nEND_VAR\n\n'),
      solution: ST('VAR\n  Run : BOOL;\nEND_VAR\nRun := (I_Start OR Run) AND I_Stop;\nQ_M1_Run := Run;\nQ_RunLamp := I_M1_Running;   (* aux contact, not the command *)\n') },
    ld: { starter: LDU('  Run : BOOL;', []),
      solution: { types: '', globals: 'VAR_GLOBAL\n  Run : BOOL;\nEND_VAR\n', pous: [{ id: 'main', name: 'Main', lang: 'LD', rungs: [
      { comment: 'Seal-in: Start OR Run, then the NC stop in series', rows: [[{ t: 'NO', a: 'I_Start' }, { t: 'NO', a: 'I_Stop' }], [{ t: 'NO', a: 'Run' }, { t: 'NO', a: 'I_Stop' }]], outs: [{ t: 'COIL', a: 'Run' }] },
      { comment: '', rows: [[{ t: 'NO', a: 'Run' }]], outs: [{ t: 'COIL', a: 'Q_M1_Run' }] },
      { comment: 'Status from the aux contact, not from the command', rows: [[{ t: 'NO', a: 'I_M1_Running' }]], outs: [{ t: 'COIL', a: 'Q_RunLamp' }] },
    ] }] } },
    needs: { stop: 'seal', wins: 'seal', wire: 'seal' },
    checks: {
      seal: h => { h.tap('Start').run(1); return fail(h.out('Q_M1_Run') === true, 'M1 is not running after Start was released'); },
      stop: h => { h.tap('Start').run(0.5); h.tap('Stop').run(1); return fail(h.out('Q_M1_Run') === false, 'M1 kept running after Stop'); },
      wins: h => { h.press('Start').press('Stop').run(0.5); return fail(h.out('Q_M1_Run') === false, 'M1 ran with Stop held'); },
      wire: h => { h.tap('Start').run(0.5); h.sensorFault('I_Stop', 'wire_break'); h.run(0.3); return fail(h.out('Q_M1_Run') === false, 'M1 kept running with the Stop wire broken'); },
      aux: h => {
        h.tap('Start').run(2); if (!h.out('Q_RunLamp')) return 'RunLamp is off while M1 runs';
        h.fault('m1.jam'); h.run(5); if (!h.sig('m1.ol')) return 'Test setup: overload did not trip';
        return fail(h.out('Q_RunLamp') === false, 'RunLamp stayed on although the overload tripped (use the aux contact)'); },
    },
  },
  L16: { minutes: 15,
    layout: { components: [C('st', 'pushbutton', 'Start', -1.8, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -1.2, -1.2, { color: 'red' }),
      C('es', 'estop', 'ES1', -0.5, -1.2), C('rs', 'pushbutton', 'Reset', 0.15, -1.2, { color: 'blue' }),
      C('rl', 'pilot', 'ResetLamp', 0.8, -1.2, { color: 'blue' }), C('fl', 'pilot', 'FaultLamp', 1.4, -1.2, { color: 'red' }),
      C('sr', 'safetyrelay', 'SR1', -0.5, 0.2, { estop: 'es', reset: 'rs', mode: 'manual' }), C('m1', 'motor', 'M1', 1, 0.6, { amps: 12 })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), DI('I_SR1_OK', 'sr.ok', 'NO', 'Safety relay SR1 status'), DI('I_SR1_Fault', 'sr.fault', 'NO', 'Safety relay SR1 fault'), DI('I_M1_Running', 'm1.running')],
    st: { starter: ST('(* standard control around a safety relay *)\nVAR\n  Run : BOOL;\nEND_VAR\n\n'),
      solution: ST('VAR\n  Run : BOOL;\nEND_VAR\n(* the run latch drops whenever the safety circuit opens: no restart without a new Start *)\nRun := (I_Start OR Run) AND I_Stop AND I_SR1_OK;\nQ_M1_Run := Run;\nQ_ResetLamp := NOT I_SR1_OK AND NOT I_SR1_Fault;\nQ_FaultLamp := I_SR1_Fault;\n') },
    ld: { starter: LDU('  Run : BOOL;', []),
      solution: LDU('  Run : BOOL;', [
      R('Seal-in, only while the safety relay is on — the latch drops when it opens', [[NO('I_Start'), NO('I_Stop'), NO('I_SR1_OK')], [NO('Run'), NO('I_Stop'), NO('I_SR1_OK')]], [O('COIL', 'Run')]),
      R('', [[NO('Run')]], [O('COIL', 'Q_M1_Run')]),
      R('Reset required', [[NC('I_SR1_OK'), NC('I_SR1_Fault')]], [O('COIL', 'Q_ResetLamp')]),
      R('Safety relay fault', [[NO('I_SR1_Fault')]], [O('COIL', 'Q_FaultLamp')])]) },
    needs: { blocked: 'power' },
    checks: {
      power: h => {
        h.run(0.3); if (!h.out('Q_ResetLamp')) return 'ResetLamp is off although the safety relay needs a reset';
        h.tap('Reset').run(0.3); if (h.out('Q_ResetLamp')) return 'ResetLamp still on after Reset';
        h.tap('Start').run(1.5); return fail(h.out('Q_M1_Run') && h.sig('m1.running'), 'M1 did not run after Reset and Start'); },
      drop: h => {
        h.tap('Reset').tap('Start').run(1.5); if (!h.sig('m1.running')) return 'M1 never started';
        h.estop('ES1', true).run(1); if (h.sig('m1.running')) return 'Test setup: M1 still running';
        return fail(!h.out('Q_M1_Run'), 'Q_M1_Run stayed TRUE — the run latch did not drop when the safety circuit opened'); },
      norestart: h => {
        h.tap('Reset').tap('Start').run(1.5); h.estop('ES1', true).run(0.5); h.estop('ES1', false).run(0.3); h.tap('Reset');
        if (!h.always(() => !h.sig('m1.running'), 3)) return 'M1 restarted by itself after the reset — unexpected restart!';
        h.tap('Start').run(1.5); return fail(h.sig('m1.running'), 'Start did not restart M1'); },
      blocked: h => {
        h.tap('Reset').run(0.2); h.estop('ES1', true).run(0.3); h.tap('Start'); h.estop('ES1', false).run(0.3); h.tap('Reset');
        return fail(h.always(() => !h.sig('m1.running'), 3), 'M1 started after reset because of a Start pressed during the E-stop'); },
      fault: h => {
        h.tap('Reset').run(0.2); h.fault('sr.weld'); h.estop('ES1', true).run(0.5);
        if (!h.sig('sr.fault')) return 'Test setup: relay did not detect the discrepancy';
        return fail(h.out('Q_FaultLamp') && !h.out('Q_ResetLamp'), 'Expected FaultLamp on and ResetLamp off during a relay fault'); },
    },
  },
  L04: { minutes: 12,
    layout: { components: [C('f', 'pushbutton', 'Fwd', -1.4, -1, { color: 'green' }), C('r', 'pushbutton', 'Rev', -0.8, -1, { color: 'blue' }), C('s', 'pushbutton', 'Stop', -0.2, -1, { color: 'red' }),
      C('m1', 'motor', 'M1', 1, 0.6, { reversible: true })] },
    sensors: [DI('I_Fwd', 'f.pressed'), DI('I_Rev', 'r.pressed'), DI('I_Stop', 's.pressed', 'NC')],
    st: { starter: ST('(* forward/reverse with interlocks *)\nVAR\n  Fwd, Rev : BOOL;\nEND_VAR\n\n'),
      solution: ST('VAR\n  Fwd, Rev : BOOL;\nEND_VAR\nFwd := (I_Fwd OR Fwd) AND I_Stop AND NOT Rev;\nRev := (I_Rev OR Rev) AND I_Stop AND NOT Fwd;\nQ_M1_Fwd := Fwd;\nQ_M1_Rev := Rev;\n') },
    ld: { starter: LDU('  Fwd, Rev : BOOL;', []),
      solution: LDU('  Fwd, Rev : BOOL;', [
      R('Forward seal-in, interlocked with reverse', [[NO('I_Fwd'), NO('I_Stop'), NC('Rev')], [NO('Fwd'), NO('I_Stop'), NC('Rev')]], [O('COIL', 'Fwd')]),
      R('Reverse seal-in, interlocked with forward', [[NO('I_Rev'), NO('I_Stop'), NC('Fwd')], [NO('Rev'), NO('I_Stop'), NC('Fwd')]], [O('COIL', 'Rev')]),
      R('', [[NO('Fwd')]], [O('COIL', 'Q_M1_Fwd')]),
      R('', [[NO('Rev')]], [O('COIL', 'Q_M1_Rev')])]) },
    needs: { never: 'fwd' },
    checks: {
      fwd: h => { h.tap('Fwd').run(2); return fail(h.out('Q_M1_Fwd') && !h.out('Q_M1_Rev') && h.sig('m1.speed') > 50, 'M1 is not running forward'); },
      rev: h => { h.tap('Rev').run(2); return fail(h.out('Q_M1_Rev') && !h.out('Q_M1_Fwd') && h.sig('m1.speed') < -50, 'M1 is not running in reverse'); },
      lock: h => { h.tap('Fwd').run(1); h.tap('Rev').run(1); return fail(h.out('Q_M1_Fwd') && !h.out('Q_M1_Rev'), 'Direction changed (or stopped) without pressing Stop'); },
      stoprev: h => { h.tap('Fwd').run(1); h.tap('Stop').run(1); h.tap('Rev').run(2); return fail(h.out('Q_M1_Rev') && !h.out('Q_M1_Fwd'), 'Could not reverse after stopping'); },
      never: h => {
        const ok = () => !(h.out('Q_M1_Fwd') && h.out('Q_M1_Rev'));
        h.press('Fwd').press('Rev'); if (!h.always(ok, 1)) return 'Both contactors were energised — short circuit!';
        h.release('Fwd').release('Rev'); if (!h.always(ok, 1)) return 'Both contactors were energised';
        h.tap('Rev'); if (!h.always(ok, 1)) return 'Both contactors were energised';
        return fail(!h.sig('m1.ol'), 'The motor tripped (short circuit)'); },
    },
  },
  L05: { minutes: 12,
    layout: { components: [C('st', 'pushbutton', 'Start', -1.6, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -1.0, -1.2, { color: 'red' }),
      C('sl', 'stacklight', 'SL', -0.2, -1.2), C('c1', 'conveyor', 'C1', -1.5, 0.5, { length: 3, speed: 0.3, interval: 3 })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC')],
    st: { starter: ST('(* pre-start warning *)\nVAR\n  StartReq : BOOL;\n  Warn     : TON;\nEND_VAR\n\n'),
      solution: ST(`VAR
  StartReq : BOOL;
  Warn     : TON;
END_VAR
StartReq := (I_Start OR StartReq) AND I_Stop;
Warn(IN := StartReq, PT := T#3s);
Q_SL_Horn  := StartReq AND NOT Warn.Q;
Q_SL_Amber := Q_SL_Horn;
Q_C1_Run   := Warn.Q;
Q_SL_Green := Warn.Q;
`) },
    ld: { starter: LDU('  StartReq : BOOL;\n  Warn     : TON;', []),
      solution: LDU('  StartReq : BOOL;\n  Warn     : TON;', [
      R('Start request (seal-in)', [[NO('I_Start'), NO('I_Stop')], [NO('StartReq'), NO('I_Stop')]], [O('COIL', 'StartReq')]),
      R('3 s warning timer', [[NO('StartReq')]], [O('TON', 'Warn', 'T#3s')]),
      R('Horn and amber during the warning', [[NO('StartReq'), NC('Warn.DN')]], [O('COIL', 'Q_SL_Horn'), O('COIL', 'Q_SL_Amber')]),
      R('Run after the warning', [[NO('Warn.DN')]], [O('COIL', 'Q_C1_Run'), O('COIL', 'Q_SL_Green')])]) },
    needs: { abort: 'horn', stop: 'delay' },
    checks: {
      horn: h => { h.tap('Start'); return fail(h.out('Q_SL_Horn') && h.out('Q_SL_Amber'), 'No horn/amber after Start'); },
      delay: h => { h.press('Start'); const t = h.until(() => h.out('Q_C1_Run'), 6); h.release('Start'); if (t < 0) return 'C1 never started'; return fail(near(t, 3, 0.3), `C1 started after ${t.toFixed(2)} s`); },
      run: h => { h.tap('Start').run(4); return fail(h.out('Q_C1_Run') && !h.out('Q_SL_Horn') && h.out('Q_SL_Green'), 'Expected C1 running, horn off, green on'); },
      abort: h => { h.tap('Start').run(1); h.tap('Stop').run(3); return fail(!h.out('Q_C1_Run') && !h.out('Q_SL_Horn'), 'C1 started or the horn kept sounding after Stop'); },
      stop: h => { h.tap('Start').run(4); h.tap('Stop').run(0.5); return fail(!h.out('Q_C1_Run'), 'C1 kept running'); },
    },
  },
  L06: { minutes: 8,
    layout: { components: [C('sw', 'selector', 'Heat', -0.8, -1, { positions: '2', labels: 'OFF,ON' }), C('pl', 'pilot', 'HeaterLamp', 0, -1, { color: 'amber' }), C('fan', 'motor', 'Fan', 1, 0.6, { amps: 3 })] },
    sensors: [DI('I_Heat_P1', 'sw.p1')],
    st: { starter: ST('(* fan run-on *)\nVAR\n  RunOn : TOF;\nEND_VAR\n\n'),
      solution: ST('VAR\n  RunOn : TOF;\nEND_VAR\nQ_HeaterLamp := I_Heat_P1;\nRunOn(IN := I_Heat_P1, PT := T#10s);\nQ_Fan_Run := RunOn.Q;\n') },
    ld: { starter: LDU('  RunOn : TOF;', []),
      solution: LDU('  RunOn : TOF;', [
      R('Heater lamp and fan run-on timer', [[NO('I_Heat_P1')]], [O('COIL', 'Q_HeaterLamp'), O('TOF', 'RunOn', 'T#10s')]),
      R('', [[NO('RunOn.DN')]], [O('COIL', 'Q_Fan_Run')])]) },
    checks: {
      on: h => { h.select('Heat', 1).run(0.5); return fail(h.out('Q_HeaterLamp') && h.out('Q_Fan_Run'), 'Lamp and fan should both be on'); },
      runon: h => {
        h.select('Heat', 1).run(2); h.select('Heat', 0).run(0.3); if (h.out('Q_HeaterLamp')) return 'Heater lamp stayed on';
        if (!h.out('Q_Fan_Run')) return 'Fan stopped immediately';
        const t = h.until(() => !h.out('Q_Fan_Run'), 15); return fail(t > 0 && near(t + 0.3, 10, 0.5), t < 0 ? 'Fan never stopped' : `Fan stopped after ${(t + 0.3).toFixed(1)} s`); },
      retrig: h => { h.select('Heat', 1).run(1); h.select('Heat', 0).run(5); h.select('Heat', 1); return fail(h.always(() => h.out('Q_Fan_Run'), 12), 'The fan stopped while Heat was ON'); },
    },
  },
  L07: { minutes: 12,
    layout: { components: [C('st', 'pushbutton', 'Start', -1.8, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -1.2, -1.2, { color: 'red' }), C('rs', 'pushbutton', 'Reset', -0.6, -1.2, { color: 'blue' }),
      C('dn', 'pilot', 'Done', 0.1, -1.2, { color: 'amber' }), C('c1', 'conveyor', 'C1', -1.5, 0.5, { length: 3, speed: 0.4, interval: 2 })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), DI('I_Reset', 'rs.pressed'), PE('I_PE', 'c1.part', 2850, 'End photoeye')],
    st: { starter: ST('(* batch counter *)\nVAR\n  Run   : BOOL;\n  Batch : CTU;\nEND_VAR\n\n'),
      solution: ST('VAR\n  Run   : BOOL;\n  Batch : CTU;\nEND_VAR\nBatch(CU := I_PE, R := I_Reset, PV := 5);\nRun := (I_Start OR Run) AND I_Stop AND NOT Batch.Q;\nQ_C1_Run := Run;\nQ_Done := Batch.Q;\n') },
    ld: { starter: LDU('  Run   : BOOL;\n  Batch : CTU;', []),
      solution: LDU('  Run   : BOOL;\n  Batch : CTU;', [
      R('Count parts', [[NO('I_PE')]], [O('CTU', 'Batch', '5')]),
      R('Reset the batch', [[NO('I_Reset')]], [O('RES', 'Batch')]),
      R('Run until the batch is complete', [[NO('I_Start'), NO('I_Stop'), NC('Batch.DN')], [NO('Run'), NO('I_Stop'), NC('Batch.DN')]], [O('COIL', 'Run')]),
      R('', [[NO('Run')]], [O('COIL', 'Q_C1_Run')]),
      R('', [[NO('Batch.DN')]], [O('COIL', 'Q_Done')])]) },
    checks: {
      run: h => { h.tap('Start').run(0.5); return fail(h.out('Q_C1_Run'), 'C1 not running'); },
      five: h => {
        let n = 0, last = false; h.watch(() => { const v = h.tag('I_PE'); if (v && !last) n++; last = v; });
        h.tap('Start'); const t = h.until(() => !h.out('Q_C1_Run'), 60); if (t < 0) return 'Conveyor never stopped';
        h.run(1); return fail(n === 5 && h.out('Q_Done'), `${n} parts passed the photoeye${h.out('Q_Done') ? '' : ' and Done is off'}`); },
      reset: h => {
        h.tap('Start'); if (h.until(() => h.out('Q_Done'), 60) < 0) return 'First batch never completed';
        h.tap('Reset'); if (h.out('Q_Done')) return 'Done still on after Reset'; if (h.out('Q_C1_Run')) return 'Reset started the belt';
        h.tap('Start').run(0.5); return fail(h.out('Q_C1_Run'), 'A new batch did not start'); },
    },
  },
  L08: { minutes: 8,
    layout: { components: [C('pb', 'pushbutton', 'Toggle', -0.6, 0, { color: 'white' }), C('pl', 'pilot', 'Lamp', 0.6, 0, { color: 'amber' })] },
    sensors: [DI('I_Toggle', 'pb.pressed')],
    st: { starter: ST('(* toggle *)\nVAR\n  Edge : R_TRIG;\n  On   : BOOL;\nEND_VAR\n\n'),
      solution: ST('VAR\n  Edge : R_TRIG;\n  On   : BOOL;\nEND_VAR\nEdge(CLK := I_Toggle);\nIF Edge.Q THEN On := NOT On; END_IF;\nQ_Lamp := On;\n') },
    ld: { starter: LDU('  On      : BOOL;\n  OneShot : BOOL;', []),
      solution: LDU('  On      : BOOL;\n  OneShot : BOOL;', [
      R('One-shot: TRUE for a single scan per press', [[PE_('I_Toggle')]], [O('COIL', 'OneShot')]),
      R('Flip-flop: the one-shot inverts On', [[NO('OneShot'), NC('On')], [NC('OneShot'), NO('On')]], [O('COIL', 'On')]),
      R('', [[NO('On')]], [O('COIL', 'Q_Lamp')])]) },
    needs: { off: 'on' },
    checks: {
      on: h => { h.tap('Toggle'); return fail(h.out('Q_Lamp') === true, 'Lamp is off after one press'); },
      hold: h => { h.press('Toggle').run(0.1); const v = h.out('Q_Lamp'); if (!v) return 'Lamp did not turn on'; return fail(h.always(() => h.out('Q_Lamp') === v, 2), 'Lamp changed while the button was held'); },
      off: h => { h.tap('Toggle').tap('Toggle'); if (h.out('Q_Lamp')) return 'Still on after 2 presses'; h.tap('Toggle').tap('Toggle'); return fail(!h.out('Q_Lamp'), 'On after 4 presses'); },
    },
  },
  L09: { minutes: 15, powerUpOK: true, tabs: ['io'],
    layout: { components: [C('t1', 'tank', 'T1', 0.4, 0.4, { capacity: 1000, level: 0 }), C('fv', 'valve', 'Fill', -1, 0.4, { from: '@supply', to: 't1', flow: 600 }),
      C('hi', 'pilot', 'High', -0.6, -1.2, { color: 'red' })] },
    sensors: [AI('AI_T1_mA', 't1.level', 0, 100, { scale: 'mA', noise: 0, desc: 'LT-1 level transmitter, 4–20 mA' })],
    st: { starter: ST('(* 4–20 mA scaling *)\nVAR\n  Level   : REAL;   (* % *)\n  TxFault : BOOL;\nEND_VAR\n\n'),
      solution: ST('VAR\n  Level   : REAL;\n  TxFault : BOOL;\nEND_VAR\nTxFault := AI_T1_mA < 3.8;\nLevel := (AI_T1_mA - 4.0) / 16.0 * 100.0;\nQ_Fill_Open := NOT TxFault AND Level < 75.0;\nQ_High := Level > 80.0 AND NOT TxFault;\n') },
    ld: { starter: LDU('  Level   : REAL;   (* % *)\n  TxFault : BOOL;', []),
      solution: LDU('  Level   : REAL;\n  TxFault : BOOL;', [
      R('Wire break below 3.8 mA', [[CMP('AI_T1_mA', '<', '3.8')]], [O('COIL', 'TxFault')]),
      R('Scale 4–20 mA to 0–100 % (100 / 16 = 6.25)', [], [O('SUB', 'AI_T1_mA', '4.0', 'Level'), O('MUL', 'Level', '6.25', 'Level')]),
      R('Fill to 75 %', [[NC('TxFault'), CMP('Level', '<', '75.0')]], [O('COIL', 'Q_Fill_Open')]),
      R('High level', [[CMP('Level', '>', '80.0'), NC('TxFault')]], [O('COIL', 'Q_High')])]) },
    checks: {
      scale: h => {
        for (const v of [0, 50, 100]) { h.ctl('T1', 'fill', v).run(0.2); const l = h.tag('Level'); if (!near(l, v, 1)) return `At ${v} % your Level is ${(+l).toFixed(1)}`; } return true; },
      fill: h => { h.ctl('T1', 'fill', 0).run(120); const l = h.sig('t1.level'); return fail(l >= 72 && l <= 79 && !h.out('Q_Fill_Open'), `Level ended at ${l.toFixed(1)} %`); },
      high: h => { h.ctl('T1', 'fill', 90).run(0.3); if (!h.out('Q_High')) return 'High is off at 90 %'; h.ctl('T1', 'fill', 60).run(0.3); return fail(!h.out('Q_High'), 'High is on at 60 %'); },
      wire: h => { h.ctl('T1', 'fill', 30); h.sensorFault('AI_T1_mA', 'wire_break'); h.run(0.5); return fail(h.tag('TxFault') === true && !h.out('Q_Fill_Open') && !h.out('Q_High'), 'Wire break not handled safely'); },
    },
  },
  L10: { minutes: 12, tabs: ['trend'],
    layout: { components: [C('t1', 'tank', 'T1', 0.3, 0.4, { capacity: 500, level: 50 }), C('fv', 'valve', 'Fill', -1, 0.4, { from: '@supply', to: 't1', flow: 300 }),
      C('ov', 'valve', 'Out', 1.6, 0.4, { from: 't1', to: '@drain', flow: 150 }), C('sw', 'selector', 'Demand', -1.2, -1.2, { positions: '2', labels: 'OFF,ON' }), C('ll', 'pilot', 'LowLow', -0.4, -1.2, { color: 'red' })] },
    sensors: [AI('AI_Level', 't1.level', 0, 100, { noise: 0.3 }), DI('I_Demand_P1', 'sw.p1')],
    st: { starter: ST('(* level control with hysteresis *)\nVAR\n  Filling : BOOL;\nEND_VAR\nQ_Out_Open := I_Demand_P1;   (* given *)\n\n'),
      solution: ST('VAR\n  Filling : BOOL;\nEND_VAR\nQ_Out_Open := I_Demand_P1;\nIF AI_Level <= 40.0 THEN Filling := TRUE;\nELSIF AI_Level >= 60.0 THEN Filling := FALSE; END_IF;\nQ_Fill_Open := Filling;\nQ_LowLow := AI_Level < 20.0;\n') },
    ld: { starter: LDU('  Filling : BOOL;', [R('Given: outlet follows demand', [[NO('I_Demand_P1')]], [O('COIL', 'Q_Out_Open')])]),
      solution: LDU('  Filling : BOOL;', [
      R('Given: outlet follows demand', [[NO('I_Demand_P1')]], [O('COIL', 'Q_Out_Open')]),
      R('Start filling at the low limit', [[CMP('AI_Level', '<=', '40.0')]], [O('SET', 'Filling')]),
      R('Stop filling at the high limit', [[CMP('AI_Level', '>=', '60.0')]], [O('RST', 'Filling')]),
      R('', [[NO('Filling')]], [O('COIL', 'Q_Fill_Open')]),
      R('Low-low', [[CMP('AI_Level', '<', '20.0')]], [O('COIL', 'Q_LowLow')])]) },
    needs: { idle: 'band' },
    checks: {
      band: h => { h.select('Demand', 1); return fail(h.always(() => { const l = h.sig('t1.level'); return l > 35 && l < 65; }, 240), `Level left the band (${h.sig('t1.level').toFixed(1)} %)`); },
      chatter: h => { let n = 0, last = false; h.watch(() => { const v = !!h.out('Q_Fill_Open'); if (v && !last) n++; last = v; }); h.select('Demand', 1).run(240); return fail(n >= 2 && n <= 14, `Fill valve opened ${n} times`); },
      idle: h => { return fail(h.always(() => !h.out('Q_Fill_Open'), 20), 'Fill valve opened with no demand above 40 %'); },
      ll: h => { h.ctl('T1', 'fill', 10).run(0.3); return fail(h.out('Q_LowLow'), 'LowLow is off at 10 %'); },
    },
  },
  L11: { minutes: 20, tabs: ['trend'],
    layout: { components: [C('t1', 'tank', 'T1', 0.3, 0.5, { capacity: 400, level: 0 }), C('fv', 'valve', 'Fill', -1, 0.5, { from: '@supply', to: 't1', flow: 400 }),
      C('mx', 'motor', 'Mixer', 0.3, 0.5, { attach: 't1', amps: 5 }), C('dp', 'pump', 'Drain', 1.6, 0.5, { from: 't1', to: '@drain', flow: 300 }),
      C('st', 'pushbutton', 'Start', -1.4, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -0.8, -1.2, { color: 'red' }), C('bz', 'pilot', 'Busy', -0.1, -1.2, { color: 'amber' })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), AI('AI_Level', 't1.level', 0, 100)],
    st: { starter: ST('(* batch sequence *)\nVAR\n  Step   : INT;\n  MixTmr : TON;\nEND_VAR\n\nCASE Step OF\n  0: ;\nEND_CASE;\n'),
      solution: ST(`VAR
  Step   : INT;
  MixTmr : TON;
END_VAR
IF NOT I_Stop THEN Step := 0; END_IF;
MixTmr(IN := Step = 20, PT := T#10s);
CASE Step OF
  0:  IF I_Start AND I_Stop THEN Step := 10; END_IF;
  10: IF AI_Level >= 70.0 THEN Step := 20; END_IF;
  20: IF MixTmr.Q THEN Step := 30; END_IF;
  30: IF AI_Level <= 5.0 THEN Step := 0; END_IF;
END_CASE;
Q_Fill_Open := Step = 10;
Q_Mixer_Run := Step = 20 AND AI_Level > 20.0;
Q_Drain_Run := Step = 30;
Q_Busy      := Step <> 0;
`) },
    ld: { starter: LDU('  Step   : INT;\n  MixTmr : TON;', []),
      solution: LDU('  Step   : INT;\n  MixTmr : TON;', [
      R('Stop aborts to idle', [[NC('I_Stop')]], [O('MOV', '0', 'Step')]),
      R('Mix timer runs in step 20', [[CMP('Step', '=', '20')]], [O('TON', 'MixTmr', 'T#10s')]),
      R('0 → 10: start', [[CMP('Step', '=', '0'), NO('I_Start'), NO('I_Stop')]], [O('MOV', '10', 'Step')]),
      R('10 → 20: full', [[CMP('Step', '=', '10'), CMP('AI_Level', '>=', '70.0')]], [O('MOV', '20', 'Step')]),
      R('20 → 30: mixed', [[CMP('Step', '=', '20'), NO('MixTmr.DN')]], [O('MOV', '30', 'Step')]),
      R('30 → 0: empty', [[CMP('Step', '=', '30'), CMP('AI_Level', '<=', '5.0')]], [O('MOV', '0', 'Step')]),
      R('Outputs from the step number', [[CMP('Step', '=', '10')]], [O('COIL', 'Q_Fill_Open')]),
      R('', [[CMP('Step', '=', '20'), CMP('AI_Level', '>', '20.0')]], [O('COIL', 'Q_Mixer_Run')]),
      R('', [[CMP('Step', '=', '30')]], [O('COIL', 'Q_Drain_Run')]),
      R('', [[CMP('Step', '<>', '0')]], [O('COIL', 'Q_Busy')])]) },
    checks: {
      fill: h => { h.tap('Start'); return fail(h.out('Q_Fill_Open') && !h.out('Q_Mixer_Run') && !h.out('Q_Drain_Run') && h.out('Q_Busy'), 'Expected only the fill valve (and Busy)'); },
      mix: h => { h.tap('Start'); if (h.until(() => !h.out('Q_Fill_Open'), 90) < 0) return 'Fill never stopped'; h.run(2); const l = h.sig('t1.level'); return fail(near(l, 71, 3) && h.out('Q_Mixer_Run'), `Level ${l.toFixed(1)} %, mixer ${h.out('Q_Mixer_Run') ? 'on' : 'off'}`); },
      time: h => { h.tap('Start'); if (h.until(() => h.out('Q_Mixer_Run'), 90) < 0) return 'Mixer never started'; const t = h.until(() => !h.out('Q_Mixer_Run'), 20); return fail(near(t, 10, 0.6) && h.out('Q_Drain_Run'), `Mixed ${t.toFixed(1)} s, drain ${h.out('Q_Drain_Run') ? 'on' : 'off'}`); },
      drain: h => { h.tap('Start'); if (h.until(() => h.out('Q_Drain_Run'), 120) < 0) return 'Drain never started'; if (h.until(() => !h.out('Q_Drain_Run'), 90) < 0) return 'Drain never stopped'; h.run(1); const l = h.sig('t1.level'); return fail(l <= 7 && !h.out('Q_Busy') && !h.out('Q_Fill_Open'), `Ended at ${l.toFixed(1)} %, Busy ${h.out('Q_Busy') ? 'on' : 'off'}`); },
      abort: h => { h.tap('Start').run(5); h.tap('Stop').run(0.5); if (h.out('Q_Fill_Open') || h.out('Q_Busy')) return 'Outputs still on after Stop'; h.tap('Start'); return fail(h.out('Q_Fill_Open'), 'Did not restart'); },
      dry: h => { h.tap('Start'); if (h.until(() => h.out('Q_Mixer_Run'), 90) < 0) return 'Mixer never started'; h.run(1).ctl('T1', 'fill', 10).run(0.3); return fail(!h.out('Q_Mixer_Run'), 'The mixer kept running at 10 % level'); },
    },
  },
  L12: { minutes: 18,
    layout: { components: [C('t1', 'tank', 'T1', 0.6, 0.5, { capacity: 200, level: 50 }), C('ak', 'pushbutton', 'Ack', -1, -1.2, { color: 'amber' }), C('sl', 'stacklight', 'SL', -0.3, -1.2)] },
    sensors: [AI('AI_Level', 't1.level', 0, 100, { noise: 0 }), DI('I_Ack', 'ak.pressed')],
    st: { starter: ST('(* alarm handling *)\nVAR\n  HiActive, HiUnack : BOOL;\n  HiEdge : R_TRIG;\n  Blink  : TON;\n  Flash  : BOOL;\nEND_VAR\n\n'),
      solution: ST(`VAR
  HiActive, HiUnack : BOOL;
  HiEdge : R_TRIG;
  Blink  : TON;
  Flash  : BOOL;
END_VAR
IF AI_Level > 90.0 THEN HiActive := TRUE; ELSIF AI_Level < 85.0 THEN HiActive := FALSE; END_IF;
HiEdge(CLK := HiActive);
IF HiEdge.Q THEN HiUnack := TRUE; END_IF;
IF I_Ack THEN HiUnack := FALSE; END_IF;
Blink(IN := NOT Blink.Q, PT := T#500ms);
IF Blink.Q THEN Flash := NOT Flash; END_IF;
Q_SL_Red  := (HiUnack AND Flash) OR (HiActive AND NOT HiUnack);
Q_SL_Horn := HiUnack;
`) },
    ld: { starter: LDU('  HiActive, HiUnack, Flash : BOOL;\n  Blink : TON;', []),
      solution: LDU('  HiActive, HiUnack, Flash : BOOL;\n  Blink : TON;', [
      R('Activate above 90 %', [[CMP('AI_Level', '>', '90.0')]], [O('SET', 'HiActive')]),
      R('Clear below 85 % (deadband)', [[CMP('AI_Level', '<', '85.0')]], [O('RST', 'HiActive')]),
      R('Each new activation is unacknowledged', [[PE_('HiActive')]], [O('SET', 'HiUnack')]),
      R('Acknowledge', [[NO('I_Ack')]], [O('RST', 'HiUnack')]),
      R('0.5 s pulse generator', [[NC('Blink.DN')]], [O('TON', 'Blink', 'T#500ms')]),
      R('Flasher flip-flop', [[NO('Blink.DN'), NC('Flash')], [NC('Blink.DN'), NO('Flash')]], [O('COIL', 'Flash')]),
      R('Red: flash while unacknowledged, steady while active', [[NO('HiUnack'), NO('Flash')], [NO('HiActive'), NC('HiUnack')]], [O('COIL', 'Q_SL_Red')]),
      R('Horn until acknowledged', [[NO('HiUnack')]], [O('COIL', 'Q_SL_Horn')])]) },
    checks: {
      act: h => { h.ctl('T1', 'fill', 95).run(0.5); return fail(h.tag('HiActive') === true && h.out('Q_SL_Horn'), 'Alarm/horn not active at 95 %'); },
      flash: h => { h.ctl('T1', 'fill', 95).run(0.3); let n = 0, last = h.out('Q_SL_Red'); h.watch(() => { const v = h.out('Q_SL_Red'); if (v !== last) n++; last = v; }); h.run(3); return fail(n >= 4, `Red changed ${n} times in 3 s`); },
      ack: h => { h.ctl('T1', 'fill', 95).run(1); h.tap('Ack'); if (h.out('Q_SL_Horn')) return 'Horn still on after Ack'; return fail(h.always(() => h.out('Q_SL_Red') === true, 2), 'Red is not steady'); },
      db: h => { h.ctl('T1', 'fill', 95).run(0.5); h.tap('Ack'); h.ctl('T1', 'fill', 88).run(0.5); if (!h.tag('HiActive')) return 'Cleared at 88 % (no deadband)'; h.ctl('T1', 'fill', 80).run(0.5); return fail(!h.tag('HiActive') && !h.out('Q_SL_Red'), 'Did not clear at 80 %'); },
      rtn: h => { h.ctl('T1', 'fill', 95).run(0.5); h.ctl('T1', 'fill', 80).run(0.5); if (h.tag('HiActive')) return 'Still active at 80 %'; if (!h.out('Q_SL_Horn')) return 'Horn stopped before Ack'; h.tap('Ack').run(1); return fail(!h.out('Q_SL_Horn') && !h.out('Q_SL_Red'), 'Not all off after Ack'); },
    },
  },
  L13: { minutes: 25,
    layout: { components: [C('c1', 'conveyor', 'C1', -1.8, 0.5, { length: 3.6, speed: 0.3, interval: 2.2, tallPct: 0, metalPct: 40 }),
      C('rej', 'cylinder', 'Rej', 0, 0, { conveyor: 'c1', pos: 2.6, mode: 'push', stroke: 0.4 }),
      C('st', 'pushbutton', 'Start', -1.6, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -1.0, -1.2, { color: 'red' })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), PE('I_PE_Det', 'c1.part', 800), PE('I_Metal', 'c1.metal', 800), PE('I_PE_Rej', 'c1.part', 2650),
      DI('I_Rej_Ext', 'rej.ext'), DI('I_Rej_Ret', 'rej.ret')],
    st: { starter: ST('(* reject tracking *)\nVAR\n  Run   : BOOL;\n  Fifo  : ARRAY[0..9] OF BOOL;\n  N     : INT;\nEND_VAR\n\n'),
      solution: ST(`VAR
  Run       : BOOL;
  Fifo      : ARRAY[0..9] OF BOOL;
  N         : INT;
  MetalSeen : BOOL;
  DetOut    : F_TRIG;
  AtRej     : R_TRIG;
  Reject    : BOOL;
  St        : INT;     (* 0 conveying, 10 extend, 20 retract *)
END_VAR
Run := (I_Start OR Run) AND I_Stop;
(* detector: remember metal while the part is in front of it *)
IF I_PE_Det AND I_Metal THEN MetalSeen := TRUE; END_IF;
DetOut(CLK := I_PE_Det);
IF DetOut.Q AND N <= 9 THEN Fifo[N] := MetalSeen; N := N + 1; MetalSeen := FALSE; END_IF;
(* pusher station *)
AtRej(CLK := I_PE_Rej);
IF AtRej.Q AND N > 0 THEN
  Reject := BSR(Fifo, FALSE);
  N := N - 1;
  IF Reject THEN St := 10; END_IF;
END_IF;
CASE St OF
  10: IF I_Rej_Ext THEN St := 20; END_IF;
  20: IF I_Rej_Ret THEN St := 0; END_IF;
END_CASE;
Q_C1_Run  := Run AND St = 0;
Q_Rej_Ext := St = 10;
`) },
    ld: { starter: LDU('  Run  : BOOL;\n  Fifo : ARRAY[0..9] OF BOOL;\n  N    : INT;', []),
      solution: LDU('  Run       : BOOL;\n  Fifo      : ARRAY[0..9] OF BOOL;\n  N         : INT;\n  MetalSeen : BOOL;\n  Reject    : BOOL;\n  St        : INT;   (* 0 conveying, 10 extend, 20 retract *)', [
      R('Belt seal-in', [[NO('I_Start'), NO('I_Stop')], [NO('Run'), NO('I_Stop')]], [O('COIL', 'Run')]),
      R('Remember metal while the part is at the detector', [[NO('I_PE_Det'), NO('I_Metal')]], [O('SET', 'MetalSeen')]),
      R('Part leaves the detector: push the result into the FIFO', [[NE_('I_PE_Det'), CMP('N', '<=', '9')]], [O('ST', 'Fifo[N] := MetalSeen'), O('ADD', 'N', '1', 'N'), O('RST', 'MetalSeen')]),
      R('Part arrives at the pusher: take the oldest result', [[PE_('I_PE_Rej'), CMP('N', '>', '0')]], [O('MOV', 'Fifo[0]', 'Reject'), O('BSR', 'Fifo', 'FALSE'), O('SUB', 'N', '1', 'N')]),
      R('Metal → start a push', [[NO('Reject'), CMP('St', '=', '0')]], [O('MOV', '10', 'St'), O('RST', 'Reject')]),
      R('Extended → retract', [[CMP('St', '=', '10'), NO('I_Rej_Ext')]], [O('MOV', '20', 'St')]),
      R('Retracted → done', [[CMP('St', '=', '20'), NO('I_Rej_Ret')]], [O('MOV', '0', 'St')]),
      R('Belt stops while pushing', [[NO('Run'), CMP('St', '=', '0')]], [O('COIL', 'Q_C1_Run')]),
      R('', [[CMP('St', '=', '10')]], [O('COIL', 'Q_Rej_Ext')])]) },
    needs: { jam: 'metal', array: 'metal' },
    checks: {
      run: h => { h.tap('Start').run(0.5); return fail(h.out('Q_C1_Run'), 'Belt not running'); },
      metal: h => { h.tap('Start').run(90); const r = h.state('Rej').bin; return fail(r.metal >= 4 && r.metal === r.n, `Reject bin: ${r.n} parts, ${r.metal} metal`); },
      plain: h => { h.tap('Start').run(90); const e = h.state('C1').bin; return fail(e.n >= 4 && e.metal === 0, `End bin: ${e.n} parts, ${e.metal} metal`); },
      jam: h => { h.tap('Start'); return fail(h.always(() => !h.state('C1').items.some(i => i.state === 'jam'), 90), 'A part jammed at the pusher'); },
      array: h => fail(Object.values(h.rt.tags).some(t => t.t && t.t.k === 'a' && !/^_L/.test(t.name)), 'No ARRAY variable found'),
    },
  },
  L14: { minutes: 20,
    layout: { components: [C('t1', 'tank', 'T1', 0, 0.6, { capacity: 5000, level: 60 }),
      C('p1', 'pump', 'P1', 1.4, 0.0, { from: 't1', to: '@drain', flow: 100 }), C('p2', 'pump', 'P2', 1.4, 0.6, { from: 't1', to: '@drain', flow: 100 }), C('p3', 'pump', 'P3', 1.4, 1.2, { from: 't1', to: '@drain', flow: 100 }),
      C('pot', 'pot', 'Demand', -1, -1.2, { min: 0, max: 3, unit: 'pumps' })] },
    sensors: [AI('AI_Demand', 'pot.value', 0, 3, { noise: 0 }), DI('I_P1_Running', 'p1.running'), DI('I_P2_Running', 'p2.running'), DI('I_P3_Running', 'p3.running')],
    st: { starter: { types: '(* declare PumpCtl here *)\nTYPE\nEND_TYPE\n', globals: 'VAR_GLOBAL\nEND_VAR\n', pous: [{ id: 'main', name: 'Main', lang: 'ST', src: '(* pumps *)\n' }] },
      solution: {
      types: 'TYPE\n  PumpCtl : STRUCT\n    Cmd, Running : BOOL;\n    Starts       : INT;\n    StartEdge    : R_TRIG;\n  END_STRUCT;\nEND_TYPE\n',
      globals: 'VAR_GLOBAL\n  Pumps : ARRAY[1..3] OF PumpCtl;\n  i     : INT;\nEND_VAR\n',
      pous: [{ id: 'main', name: 'Main', lang: 'ST', src: `FOR i := 1 TO 3 DO
  Pumps[i].Cmd := AI_Demand >= INT_TO_REAL(i) - 0.5;
END_FOR;
Q_P1_Run := Pumps[1].Cmd;
Q_P2_Run := Pumps[2].Cmd;
Q_P3_Run := Pumps[3].Cmd;
Pumps[1].Running := I_P1_Running;
Pumps[2].Running := I_P2_Running;
Pumps[3].Running := I_P3_Running;
FOR i := 1 TO 3 DO
  Pumps[i].StartEdge(CLK := Pumps[i].Running);
  IF Pumps[i].StartEdge.Q THEN Pumps[i].Starts := Pumps[i].Starts + 1; END_IF;
END_FOR;
` }] } },
    ld: { starter: { types: '(* declare PumpCtl here *)\nTYPE\nEND_TYPE\n', globals: 'VAR_GLOBAL\nEND_VAR\n', pous: [{ id: 'main', name: 'Main', lang: 'LD', rungs: [] }] },
      solution: Object.assign(LDU('  Pumps : ARRAY[1..3] OF PumpCtl;', [
      R('Pump 1 at demand ≥ 0.5', [[CMP('AI_Demand', '>=', '0.5')]], [O('COIL', 'Pumps[1].Cmd'), O('COIL', 'Q_P1_Run')]),
      R('Pump 2 at demand ≥ 1.5', [[CMP('AI_Demand', '>=', '1.5')]], [O('COIL', 'Pumps[2].Cmd'), O('COIL', 'Q_P2_Run')]),
      R('Pump 3 at demand ≥ 2.5', [[CMP('AI_Demand', '>=', '2.5')]], [O('COIL', 'Pumps[3].Cmd'), O('COIL', 'Q_P3_Run')]),
      R('Running feedback', [[NO('I_P1_Running')]], [O('COIL', 'Pumps[1].Running')]),
      R('', [[NO('I_P2_Running')]], [O('COIL', 'Pumps[2].Running')]),
      R('', [[NO('I_P3_Running')]], [O('COIL', 'Pumps[3].Running')]),
      R('Count starts', [[PE_('Pumps[1].Running')]], [O('ADD', 'Pumps[1].Starts', '1', 'Pumps[1].Starts')]),
      R('', [[PE_('Pumps[2].Running')]], [O('ADD', 'Pumps[2].Starts', '1', 'Pumps[2].Starts')]),
      R('', [[PE_('Pumps[3].Running')]], [O('ADD', 'Pumps[3].Starts', '1', 'Pumps[3].Starts')])]),
      { types: 'TYPE\n  PumpCtl : STRUCT\n    Cmd, Running : BOOL;\n    Starts       : INT;\n  END_STRUCT;\nEND_TYPE\n' }) },
    checks: {
      udt: h => { for (const n of ['Pumps[1].Cmd', 'Pumps[3].Running', 'Pumps[2].Starts']) if (!h.has(n)) return `${n} not found`; return true; },
      demand: h => { h.pot('Demand', 2).run(1); return fail(h.out('Q_P1_Run') && h.out('Q_P2_Run') && !h.out('Q_P3_Run'), 'Wrong pumps running for demand 2'); },
      fb: h => { h.pot('Demand', 3).run(2); if (!(h.tag('Pumps[1].Running') && h.tag('Pumps[3].Running'))) return 'Running not set while pumps run'; h.pot('Demand', 0).run(2); return fail(!h.tag('Pumps[2].Running'), 'Running still TRUE after stop'); },
      starts: h => { for (let k = 0; k < 2; k++) { h.pot('Demand', 1).run(2); h.pot('Demand', 0).run(2); } return fail(h.tag('Pumps[1].Starts') === 2 && h.tag('Pumps[2].Starts') === 0, `Starts = ${h.tag('Pumps[1].Starts')} / ${h.tag('Pumps[2].Starts')}`); },
    },
  },
  L15: { minutes: 25, powerUpOK: true, tabs: ['trend'],
    layout: { components: [C('t1', 'tank', 'T1', 0.2, 0.5, { capacity: 200, level: 80, temp: 20 }), C('h1', 'heater', 'H1', 0.2, 0.5, { tank: 't1', rate: 1.2, scr: true }),
      C('in', 'valve', 'In', -1.1, 0.5, { from: '@supply', to: 't1', flow: 20 }), C('out', 'valve', 'Out', 1.5, 0.5, { from: 't1', to: '@drain', flow: 20 })] },
    sensors: [AI('AI_Temp', 't1.temp', 0, 100, { noise: 0.1 })],
    st: { starter: ST('(* PID temperature *)\nVAR\n  TempSP : REAL := 45.0;\nEND_VAR\nQ_In_Open  := TRUE;   (* given: cold water flows through *)\nQ_Out_Open := TRUE;\n\n'),
      solution: ST('VAR\n  TempSP : REAL := 45.0;\n  TIC    : PID := (KP := 12.0, TN := 40.0);\nEND_VAR\nQ_In_Open  := TRUE;\nQ_Out_Open := TRUE;\nTIC(ACTUAL := AI_Temp, SETPOINT := TempSP);\nQ_H1_On := TRUE;\nAO_H1_Power := TIC.Y;\n') },
    ld: { starter: LDU('  TempSP : REAL := 45.0;', [R('Given: cold water flows through', [], [O('COIL', 'Q_In_Open'), O('COIL', 'Q_Out_Open')])]),
      solution: LDU('  TempSP : REAL := 45.0;\n  TIC    : PID := (KP := 12.0, TN := 40.0);', [
      R('Given: cold water flows through', [], [O('COIL', 'Q_In_Open'), O('COIL', 'Q_Out_Open')]),
      R('Temperature loop', [], [O('COIL', 'Q_H1_On'), O('ST', 'TIC(ACTUAL := AI_Temp, SETPOINT := TempSP)'), O('MOV', 'TIC.Y', 'AO_H1_Power')])]) },
    needs: { over: 'reach' },
    checks: {
      reach: h => { const t = h.until(() => near(h.sig('t1.temp'), 45, 1), 90); return fail(t >= 0, `Temperature only reached ${h.sig('t1.temp').toFixed(1)} °C`); },
      over: h => { let mx = 0; h.watch(() => { mx = Math.max(mx, h.sig('t1.temp')); }); h.run(150); return fail(mx <= 48, `Peaked at ${mx.toFixed(1)} °C`); },
      hold: h => { h.run(150); return fail(h.always(() => near(h.sig('t1.temp'), 45, 0.7), 30), `Wandered to ${h.sig('t1.temp').toFixed(2)} °C`); },
      step: h => { h.run(150); h.write('TempSP', 55); const t = h.until(() => near(h.sig('t1.temp'), 55, 1), 90); return fail(t >= 0, `Only reached ${h.sig('t1.temp').toFixed(1)} °C`); },
    },
  },
  F01: { minutes: 8,
    layout: { components: [C('s1', 'pushbutton', 'SW1', -1.4, -1, { color: 'white', latch: true }), C('s2', 'pushbutton', 'SW2', -0.8, -1, { color: 'white', latch: true }),
      C('hl', 'pilot', 'Hall', 0, -1, { color: 'amber' }), C('bl', 'pilot', 'Both', 0.6, -1, { color: 'green' }), C('al', 'pilot', 'Any', 1.2, -1, { color: 'blue' })] },
    sensors: [DI('I_SW1', 's1.pressed'), DI('I_SW2', 's2.pressed')],
    st: { starter: ST('(* Two-way switch *)\n\n'),
      solution: ST('Q_Hall := I_SW1 XOR I_SW2;\nQ_Both := I_SW1 AND I_SW2;\nQ_Any  := I_SW1 OR I_SW2;\n') },
    ld: { starter: LDU('', []),
      solution: LDU('', [
        R('XOR: exactly one switch on', [[NO('I_SW1'), NC('I_SW2')], [NC('I_SW1'), NO('I_SW2')]], [O('COIL', 'Q_Hall')]),
        R('AND: series', [[NO('I_SW1'), NO('I_SW2')]], [O('COIL', 'Q_Both')]),
        R('OR: parallel', [[NO('I_SW1')], [NO('I_SW2')]], [O('COIL', 'Q_Any')])]) },
    needs: { off: 'one' },
    checks: {
      off: h => { h.run(0.3); return fail(!h.out('Q_Hall') && !h.out('Q_Both') && !h.out('Q_Any'), 'A light is on with both switches off'); },
      one: h => { h.tap('SW2'); return fail(h.out('Q_Hall') && h.out('Q_Any') && !h.out('Q_Both'), 'Expected Hall + Any on, Both off'); },
      two: h => { h.tap('SW1').tap('SW2'); return fail(!h.out('Q_Hall') && h.out('Q_Any') && h.out('Q_Both'), 'Expected Hall off, Both + Any on'); },
      toggle: h => {
        let ok = true, last = !!h.run(0.2).out('Q_Hall');
        for (const s of ['SW1', 'SW2', 'SW2', 'SW1', 'SW2']) { h.tap(s); const v = !!h.out('Q_Hall'); if (v === last) ok = false; last = v; }
        return fail(ok, 'The Hall light did not change on one of the flips'); },
    },
  },
  F02: { minutes: 10,
    layout: { components: [C('st', 'pushbutton', 'Start', -1.6, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -1.0, -1.2, { color: 'red' }),
      C('jg', 'pushbutton', 'Jog', -0.4, -1.2, { color: 'black' }), C('m1', 'motor', 'M1', 1, 0.6, { amps: 6 })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), DI('I_Jog', 'jg.pressed')],
    st: { starter: ST('(* Jog and run *)\nVAR\n  Run : BOOL;\nEND_VAR\n\n'),
      solution: ST('VAR\n  Run : BOOL;\nEND_VAR\nRun := (I_Start OR Run) AND I_Stop;\nQ_M1_Run := Run OR (I_Jog AND I_Stop);\n') },
    ld: { starter: LDU('  Run : BOOL;', []),
      solution: LDU('  Run : BOOL;', [
        R('Run seal-in (Start only)', [[NO('I_Start'), NO('I_Stop')], [NO('Run'), NO('I_Stop')]], [O('COIL', 'Run')]),
        R('Motor: run, or jog while held', [[NO('Run')], [NO('I_Jog'), NO('I_Stop')]], [O('COIL', 'Q_M1_Run')])]) },
    needs: { stop: 'start', jogstop: 'jog' },
    checks: {
      jog: h => { h.press('Jog').run(0.6); if (!h.out('Q_M1_Run')) return 'M1 did not run while Jog was held'; h.release('Jog').run(0.4); return fail(!h.out('Q_M1_Run'), 'M1 kept running after Jog was released — the jog sealed in'); },
      start: h => { h.tap('Start'); return fail(h.always(() => h.out('Q_M1_Run'), 3), 'M1 stopped by itself'); },
      stop: h => { h.tap('Start').run(1).tap('Stop'); return fail(!h.out('Q_M1_Run'), 'M1 kept running'); },
      jogstop: h => { h.press('Stop').press('Jog').run(0.5); const on = h.out('Q_M1_Run'); h.release('Jog').release('Stop'); return fail(!on, 'M1 jogged with Stop pressed'); },
    },
  },
  F03: { minutes: 20, capstone: true,
    layout: { components: [C('st', 'pushbutton', 'Start', -1.8, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -1.2, -1.2, { color: 'red' }),
      C('jg', 'pushbutton', 'Jog', -0.6, -1.2, { color: 'black' }), C('rl', 'pilot', 'RunLamp', 0.1, -1.2, { color: 'green' }), C('fl', 'pilot', 'Fault', 0.7, -1.2, { color: 'red' }),
      C('m1', 'motor', 'M1', 1, 0.6, { amps: 10 })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), DI('I_Jog', 'jg.pressed'), DI('I_M1_Running', 'm1.running'), DI('I_M1_OL', 'm1.ol', 'NC', 'Overload relay (NC)')],
    st: { starter: ST('(* conveyor drive station *)\nVAR\n  Run : BOOL;\nEND_VAR\n\n'),
      solution: ST('VAR\n  Run : BOOL;\nEND_VAR\nRun := (I_Start OR Run) AND I_Stop AND I_M1_OL;\nQ_M1_Run := (Run OR I_Jog) AND I_Stop AND I_M1_OL;\nQ_RunLamp := I_M1_Running;\nQ_Fault := NOT I_M1_OL;\n') },
    ld: { starter: LDU('  Run : BOOL;', []),
      solution: LDU('  Run : BOOL;', [
        R('Run seal-in, dropped by Stop or overload', [[NO('I_Start')], [NO('Run')]], [O('COIL', 'Run')]),
        R('Motor: run or jog', [[NO('Run')], [NO('I_Jog')]], [O('COIL', 'Q_M1_Run')]),
        R('Running lamp from the aux contact', [[NO('I_M1_Running')]], [O('COIL', 'Q_RunLamp')]),
        R('Overload lamp', [[NC('I_M1_OL')]], [O('COIL', 'Q_Fault')])].map((r, i) => (i < 2 ? Object.assign(r, { post: [NO('I_Stop'), NO('I_M1_OL')] }) : r))) },
    needs: { stop: 'run' },
    checks: {
      run: h => { h.tap('Start').run(1.5); return fail(h.out('Q_M1_Run') && h.out('Q_RunLamp'), 'M1 or RunLamp not on'); },
      jog: h => { h.press('Jog').run(0.5); const a = h.out('Q_M1_Run'); h.release('Jog').run(0.3); return fail(a && !h.out('Q_M1_Run'), 'Jog did not work or it sealed in'); },
      stop: h => { h.tap('Start').run(1).tap('Stop'); return fail(!h.out('Q_M1_Run'), 'M1 kept running'); },
      ol: h => { h.tap('Start').run(1); h.fault('m1.jam').run(5); return fail(!h.out('Q_M1_Run') && h.out('Q_Fault'), 'Expected M1 off and Fault on after the overload tripped'); },
      norestart: h => {
        h.tap('Start').run(1); h.fault('m1.jam').run(5); h.fault('m1.jam', false); h.ctl('M1', 'reset').run(0.2);
        if (!h.always(() => !h.out('Q_M1_Run'), 3)) return 'M1 restarted by itself after the overload reset';
        if (h.out('Q_Fault')) return 'Fault lamp still on after reset';
        h.tap('Start').run(1); return fail(h.out('Q_M1_Run'), 'Start did not restart M1'); },
    },
  },
  K01: { minutes: 8,
    layout: { components: [C('lb', 'pushbutton', 'Lube', -1.2, -1.2, { color: 'blue' }), C('bz', 'pilot', 'Busy', -0.5, -1.2, { color: 'amber' }), C('lp', 'motor', 'LubePump', 1, 0.6, { amps: 1.5 })] },
    sensors: [DI('I_Lube', 'lb.pressed')],
    st: { starter: ST('(* Lubrication shot *)\nVAR\n  Shot : TP;\nEND_VAR\n\n'),
      solution: ST('VAR\n  Shot : TP;\nEND_VAR\nShot(IN := I_Lube, PT := T#2s);\nQ_LubePump_Run := Shot.Q;\nQ_Busy := Shot.Q;\n') },
    ld: { starter: LDU('  Shot : TP;', []),
      solution: LDU('  Shot : TP;', [R('2 s pulse per press', [[NO('I_Lube')]], [O('TP', 'Shot', 'T#2s')]), R('', [[NO('Shot.DN')]], [O('COIL', 'Q_LubePump_Run'), O('COIL', 'Q_Busy')])]) },
    needs: { hold: 'tap' },
    checks: {
      tap: h => { h.press('Lube').run(0.2); if (!h.out('Q_LubePump_Run')) return 'Pump did not start'; h.release('Lube'); const t = h.until(() => !h.out('Q_LubePump_Run'), 5); return fail(t > 0 && near(t + 0.2, 2, 0.2), t < 0 ? 'Pump never stopped' : `Shot lasted ${(t + 0.2).toFixed(2)} s`); },
      hold: h => { h.press('Lube').run(3); const on = h.out('Q_LubePump_Run'); h.release('Lube'); return fail(!on, 'Pump was still running 3 s into a held press'); },
      busy: h => { h.tap('Lube'); return fail(h.out('Q_Busy'), 'Busy off during the shot'); },
    },
  },
  K02: { minutes: 10,
    layout: { components: [C('sw', 'selector', 'Alarm', -1, -1, { positions: '2', labels: 'OFF,ON' }), C('bc', 'pilot', 'Beacon', -0.2, -1, { color: 'red' }), C('nm', 'pilot', 'Normal', 0.4, -1, { color: 'green' })] },
    sensors: [DI('I_Alarm_P1', 'sw.p1')],
    st: { starter: ST('(* Flasher *)\nVAR\n  TOn  : TON;\n  TOff : TON;\nEND_VAR\n\n'),
      solution: ST('VAR\n  TOn  : TON;\n  TOff : TON;\nEND_VAR\nTOn(IN := I_Alarm_P1 AND NOT TOff.Q, PT := T#500ms);\nTOff(IN := TOn.Q, PT := T#500ms);\nQ_Beacon := I_Alarm_P1 AND NOT TOn.Q;\nQ_Normal := NOT I_Alarm_P1;\n') },
    ld: { starter: LDU('  TOn  : TON;\n  TOff : TON;', []),
      solution: LDU('  TOn  : TON;\n  TOff : TON;', [
        R('On-time timer, reset by the off-time timer', [[NO('I_Alarm_P1'), NC('TOff.DN')]], [O('TON', 'TOn', 'T#500ms')]),
        R('Off-time timer', [[NO('TOn.DN')]], [O('TON', 'TOff', 'T#500ms')]),
        R('Beacon on during the on-time', [[NO('I_Alarm_P1'), NC('TOn.DN')]], [O('COIL', 'Q_Beacon')]),
        R('', [[NC('I_Alarm_P1')]], [O('COIL', 'Q_Normal')])]) },
    checks: {
      rate: h => { h.select('Alarm', 1); const n = edges(h, () => h.out('Q_Beacon'), 10); return fail(n >= 8 && n <= 11, `${n} flashes in 10 s`); },
      duty: h => { h.select('Alarm', 1); let on = 0, all = 0; h.watch(() => { all++; if (h.out('Q_Beacon')) on++; }); h.run(10); const d = on / all; return fail(d > 0.35 && d < 0.65, `On ${(d * 100).toFixed(0)} % of the time`); },
      off: h => { h.select('Alarm', 1).run(3).select('Alarm', 0); return fail(h.always(() => !h.out('Q_Beacon') && h.out('Q_Normal'), 3), 'Beacon lit or Normal off with the alarm OFF'); },
    },
  },
  K03: { minutes: 14,
    layout: { components: [C('in', 'pushbutton', 'In', -1.4, -1, { color: 'white' }), C('ou', 'pushbutton', 'Out', -0.8, -1, { color: 'white' }), C('fu', 'pilot', 'Full', 0, -1, { color: 'red' }), C('fr', 'pilot', 'Free', 0.6, -1, { color: 'green' })] },
    sensors: [DI('I_In', 'in.pressed'), DI('I_Out', 'ou.pressed')],
    st: { starter: ST('(* Car park *)\nVAR\n  Count : INT;\nEND_VAR\n\n'),
      solution: ST('VAR\n  Count : INT;\n  InEdge, OutEdge : R_TRIG;\nEND_VAR\nInEdge(CLK := I_In);\nOutEdge(CLK := I_Out);\nIF InEdge.Q THEN Count := Count + 1; END_IF;\nIF OutEdge.Q AND Count > 0 THEN Count := Count - 1; END_IF;\nQ_Full := Count >= 5;\nQ_Free := NOT Q_Full;\n') },
    ld: { starter: LDU('  Count : INT;', []),
      solution: LDU('  Count : INT;', [
        R('Car in', [[PE_('I_In')]], [O('ADD', 'Count', '1', 'Count')]),
        R('Car out (never below zero)', [[PE_('I_Out'), CMP('Count', '>', '0')]], [O('SUB', 'Count', '1', 'Count')]),
        R('Signs', [[CMP('Count', '>=', '5')]], [O('COIL', 'Q_Full'), O('NCOIL', 'Q_Free')])]) },
    needs: { zero: 'count' },
    checks: {
      count: h => { for (let i = 0; i < 4; i++) h.tap('In'); if (!h.out('Q_Free') || h.out('Q_Full')) return 'Expected Free after 4 cars'; h.tap('In'); return fail(h.out('Q_Full') && !h.out('Q_Free'), 'Not Full after 5 cars'); },
      hold: h => { h.press('In').run(3).release('In').run(0.2); return fail(h.tag('Count') === 1, `Count = ${h.tag('Count')} after one long press`); },
      out: h => { for (let i = 0; i < 5; i++) h.tap('In'); h.tap('Out'); return fail(h.out('Q_Free') && h.tag('Count') === 4, 'Not Free / Count ≠ 4 after one car left'); },
      zero: h => { for (let i = 0; i < 3; i++) h.tap('Out'); return fail(h.tag('Count') === 0, `Count = ${h.tag('Count')}`); },
    },
  },
  K04: { minutes: 25, capstone: true,
    layout: { components: [C('sw', 'selector', 'Run', -1.6, -1, { positions: '2', labels: 'OFF,ON' }), C('wk', 'pushbutton', 'Walk', -0.9, -1, { color: 'white' }),
      C('tl', 'stacklight', 'TL', 0, -1), C('wl', 'pilot', 'WalkLamp', 0.8, -1, { color: 'white' })] },
    sensors: [DI('I_Run_P1', 'sw.p1'), DI('I_Walk', 'wk.pressed')],
    st: { starter: ST('(* traffic light *)\nVAR\n  Step : INT;   (* 0 off, 1 green, 2 amber, 3 red *)\nEND_VAR\n\n'),
      solution: ST(`VAR
  Step : INT;   (* 0 off, 1 green, 2 amber, 3 red *)
  TG, TA, TR : TON;
  Req  : BOOL;
END_VAR
TG(IN := Step = 1, PT := T#5s);
TA(IN := Step = 2, PT := T#2s);
TR(IN := Step = 3, PT := T#5s);
IF I_Walk THEN Req := TRUE; END_IF;
IF NOT I_Run_P1 THEN Step := 0;
ELSIF Step = 0 THEN Step := 1;
ELSIF Step = 1 AND TG.Q THEN Step := 2;
ELSIF Step = 2 AND TA.Q THEN Step := 3;
ELSIF Step = 3 AND TR.Q THEN Step := 1; Req := FALSE;
END_IF;
Q_TL_Green := Step = 1;
Q_TL_Amber := Step = 2;
Q_TL_Red   := Step = 3 OR Step = 0;
Q_WalkLamp := Step = 3 AND Req;
`) },
    ld: { starter: LDU('  Step : INT;   (* 0 off, 1 green, 2 amber, 3 red *)', []),
      solution: LDU('  Step : INT;\n  TG   : TON;\n  TA   : TON;\n  TR   : TON;\n  Req  : BOOL;', [
        R('Phase timers', [[CMP('Step', '=', '1')]], [O('TON', 'TG', 'T#5s')]),
        R('', [[CMP('Step', '=', '2')]], [O('TON', 'TA', 'T#2s')]),
        R('', [[CMP('Step', '=', '3')]], [O('TON', 'TR', 'T#5s')]),
        R('Walk request', [[NO('I_Walk')]], [O('SET', 'Req')]),
        R('0 → 1', [[CMP('Step', '=', '0'), NO('I_Run_P1')]], [O('MOV', '1', 'Step')]),
        R('1 → 2', [[CMP('Step', '=', '1'), NO('TG.DN')]], [O('MOV', '2', 'Step')]),
        R('2 → 3', [[CMP('Step', '=', '2'), NO('TA.DN')]], [O('MOV', '3', 'Step')]),
        R('3 → 1, request served', [[CMP('Step', '=', '3'), NO('TR.DN')]], [O('MOV', '1', 'Step'), O('RST', 'Req')]),
        R('Run off → safe state', [[NC('I_Run_P1')]], [O('MOV', '0', 'Step')]),
        R('Lights', [[CMP('Step', '=', '1')]], [O('COIL', 'Q_TL_Green')]),
        R('', [[CMP('Step', '=', '2')]], [O('COIL', 'Q_TL_Amber')]),
        R('', [[CMP('Step', '=', '3')], [CMP('Step', '=', '0')]], [O('COIL', 'Q_TL_Red')]),
        R('', [[CMP('Step', '=', '3'), NO('Req')]], [O('COIL', 'Q_WalkLamp')])]) },
    checks: {
      off: h => fail(h.always(() => h.out('Q_TL_Red') && !h.out('Q_TL_Green') && !h.out('Q_TL_Amber'), 2), 'Expected red only with Run OFF'),
      seq: h => {
        h.select('Run', 1).run(0.2); if (!h.out('Q_TL_Green')) return 'Not green right after Run';
        const a = h.until(() => h.out('Q_TL_Amber'), 8); if (!near(a + 0.2, 5, 0.3)) return `Green lasted ${(a + 0.2).toFixed(1)} s`;
        const r = h.until(() => h.out('Q_TL_Red'), 5); if (!near(r, 2, 0.3)) return `Amber lasted ${r.toFixed(1)} s`;
        const g = h.until(() => h.out('Q_TL_Green'), 8); return fail(near(g, 5, 0.3), `Red lasted ${g.toFixed(1)} s`); },
      one: h => { h.select('Run', 1); return fail(h.always(() => [h.out('Q_TL_Green'), h.out('Q_TL_Amber'), h.out('Q_TL_Red')].filter(Boolean).length === 1, 25), 'Two colours were on together (or none)'); },
      walk: h => {
        h.select('Run', 1).run(1).tap('Walk'); if (h.until(() => h.out('Q_TL_Red'), 10) < 0) return 'Never reached red';
        h.run(0.3); if (!h.out('Q_WalkLamp')) return 'WalkLamp off during red after a request';
        h.until(() => h.out('Q_TL_Green'), 8); h.until(() => h.out('Q_TL_Red'), 10); h.run(0.3);
        return fail(!h.out('Q_WalkLamp'), 'WalkLamp lit again without a new request'); },
      stop: h => { h.select('Run', 1).run(3).select('Run', 0).run(0.3); return fail(h.out('Q_TL_Red') && !h.out('Q_TL_Green'), 'Not red after Run OFF'); },
    },
  },
  P01: { minutes: 18, tabs: ['trend'],
    layout: { components: [C('t1', 'tank', 'T1', 0.4, 0.4, { capacity: 400, level: 50 }), C('p1', 'pump', 'P1', -1.2, 0, { from: '@supply', to: 't1', flow: 400 }),
      C('p2', 'pump', 'P2', -1.2, 0.9, { from: '@supply', to: 't1', flow: 400 }), C('ov', 'valve', 'Out', 1.7, 0.4, { from: 't1', to: '@drain', flow: 200 }),
      C('sw', 'selector', 'Demand', -1.4, -1.2, { positions: '2', labels: 'OFF,ON' })] },
    sensors: [AI('AI_Level', 't1.level', 0, 100, { noise: 0.2 }), DI('I_Demand_P1', 'sw.p1')],
    st: { starter: ST('(* Duty / standby *)\nVAR\n  Fill  : BOOL;\n  Lead2 : BOOL;   (* TRUE = P2 leads *)\nEND_VAR\nQ_Out_Open := I_Demand_P1;   (* given *)\n\n'),
      solution: ST(`VAR
  Fill    : BOOL;
  Lead2   : BOOL;
  EndFill : F_TRIG;
END_VAR
Q_Out_Open := I_Demand_P1;
IF AI_Level <= 30.0 THEN Fill := TRUE; ELSIF AI_Level >= 70.0 THEN Fill := FALSE; END_IF;
EndFill(CLK := Fill);
IF EndFill.Q THEN Lead2 := NOT Lead2; END_IF;
Q_P1_Run := Fill AND (NOT Lead2 OR AI_Level < 15.0);
Q_P2_Run := Fill AND (Lead2 OR AI_Level < 15.0);
`) },
    ld: { starter: LDU('  Fill  : BOOL;\n  Lead2 : BOOL;   (* TRUE = P2 leads *)', [R('Given: outlet follows demand', [[NO('I_Demand_P1')]], [O('COIL', 'Q_Out_Open')])]),
      solution: LDU('  Fill  : BOOL;\n  Lead2 : BOOL;\n  Swap  : BOOL;', [
        R('Given: outlet follows demand', [[NO('I_Demand_P1')]], [O('COIL', 'Q_Out_Open')]),
        R('Start filling at 30 %', [[CMP('AI_Level', '<=', '30.0')]], [O('SET', 'Fill')]),
        R('Stop at 70 %', [[CMP('AI_Level', '>=', '70.0')]], [O('RST', 'Fill')]),
        R('End of a fill: one-shot', [[NE_('Fill')]], [O('COIL', 'Swap')]),
        R('Swap the lead pump', [[NO('Swap'), NC('Lead2')], [NC('Swap'), NO('Lead2')]], [O('COIL', 'Lead2')]),
        R('P1 leads, or assist', [[NO('Fill'), NC('Lead2')], [NO('Fill'), CMP('AI_Level', '<', '15.0')]], [O('COIL', 'Q_P1_Run')]),
        R('P2 leads, or assist', [[NO('Fill'), NO('Lead2')], [NO('Fill'), CMP('AI_Level', '<', '15.0')]], [O('COIL', 'Q_P2_Run')])]) },
    needs: { one: 'alt' },
    checks: {
      band: h => { h.select('Demand', 1); return fail(h.always(() => { const l = h.sig('t1.level'); return l > 25 && l < 75; }, 240), `Level left the band (${h.sig('t1.level').toFixed(1)} %)`); },
      alt: h => { h.select('Demand', 1); let a = 0, b = 0, la = false, lb = false; h.watch(() => { const x = !!h.out('Q_P1_Run'), y = !!h.out('Q_P2_Run'); if (x && !la) a++; if (y && !lb) b++; la = x; lb = y; }); h.run(300); return fail(a >= 1 && b >= 1 && Math.abs(a - b) <= 1, `P1 started ${a}×, P2 ${b}×`); },
      one: h => { h.select('Demand', 1); return fail(h.always(() => !(h.out('Q_P1_Run') && h.out('Q_P2_Run')) || h.sig('t1.level') < 16, 240), 'Both pumps ran above 15 %'); },
      assist: h => { h.ctl('T1', 'fill', 10).run(0.5); return fail(h.out('Q_P1_Run') && h.out('Q_P2_Run'), 'Not both pumps at 10 %'); },
    },
  },
  P02: { minutes: 14, tabs: ['trend'],
    layout: { components: [C('t1', 'tank', 'T1', 0.3, 0.4, { capacity: 200, level: 60, temp: 20 }), C('h1', 'heater', 'H1', 0.3, 1.1, { tank: 't1', rate: 1.2 }),
      C('dv', 'valve', 'Drain', 1.6, 0.6, { from: 't1', to: '@drain', flow: 60 }), C('sw', 'selector', 'Heat', -1.4, -1.2, { positions: '2', labels: 'OFF,ON' }),
      C('db', 'pushbutton', 'DrainBtn', -0.7, -1.2, { color: 'black' }), C('ll', 'pilot', 'LowLevel', 0, -1.2, { color: 'amber' })] },
    sensors: [AI('AI_Temp', 't1.temp', 0, 100), AI('AI_Level', 't1.level', 0, 100), DI('I_Heat_P1', 'sw.p1'), DI('I_DrainBtn', 'db.pressed')],
    st: { starter: ST('(* Temperature on/off *)\nVAR\n  Heating : BOOL;\nEND_VAR\nQ_Drain_Open := I_DrainBtn;   (* given *)\n\n'),
      solution: ST('VAR\n  Heating : BOOL;\nEND_VAR\nQ_Drain_Open := I_DrainBtn;\nIF AI_Temp <= 45.0 THEN Heating := TRUE; ELSIF AI_Temp >= 50.0 THEN Heating := FALSE; END_IF;\nQ_H1_On := Heating AND I_Heat_P1 AND AI_Level >= 25.0;\nQ_LowLevel := AI_Level < 25.0;\n') },
    ld: { starter: LDU('  Heating : BOOL;', [R('Given: drain while held', [[NO('I_DrainBtn')]], [O('COIL', 'Q_Drain_Open')])]),
      solution: LDU('  Heating : BOOL;', [
        R('Given: drain while held', [[NO('I_DrainBtn')]], [O('COIL', 'Q_Drain_Open')]),
        R('Heat at ≤ 45 °C', [[CMP('AI_Temp', '<=', '45.0')]], [O('SET', 'Heating')]),
        R('Stop at ≥ 50 °C', [[CMP('AI_Temp', '>=', '50.0')]], [O('RST', 'Heating')]),
        R('Heater with low-level interlock', [[NO('Heating'), NO('I_Heat_P1'), CMP('AI_Level', '>=', '25.0')]], [O('COIL', 'Q_H1_On')]),
        R('', [[CMP('AI_Level', '<', '25.0')]], [O('COIL', 'Q_LowLevel')])]) },
    needs: { off: 'warm', drain: 'warm' },
    checks: {
      warm: h => { h.select('Heat', 1); if (h.until(() => h.sig('t1.temp') >= 45, 90) < 0) return 'Never reached 45 °C'; return fail(h.always(() => { const t = h.sig('t1.temp'); return t > 42 && t < 53; }, 120), `Temperature left the band (${h.sig('t1.temp').toFixed(1)} °C)`); },
      off: h => { h.select('Heat', 1).run(3).select('Heat', 0).run(0.5); return fail(!h.out('Q_H1_On'), 'Heater still on'); },
      low: h => { h.select('Heat', 1).run(2); h.ctl('T1', 'fill', 20).run(0.5); return fail(!h.out('Q_H1_On') && h.out('Q_LowLevel'), 'Heater on (or no lamp) at 20 % level'); },
      drain: h => { h.select('Heat', 1).press('DrainBtn').run(150); return fail(!h.plant().faults['h1.burnt'], 'H1 burned out'); },
    },
  },
  P03: { minutes: 16, tabs: ['trend'],
    layout: { components: [C('t1', 'tank', 'T1', 0.3, 0.4, { capacity: 300, level: 50 }), C('fv', 'valve', 'Fill', -1, 0.4, { from: '@supply', to: 't1', flow: 200 }),
      C('p1', 'pump', 'P1', 1.6, 0.6, { from: 't1', to: '@drain', flow: 150 }), C('s1', 'selector', 'FillSel', -1.6, -1.2, { positions: '2', labels: 'OFF,ON' }),
      C('s2', 'selector', 'PumpSel', -0.9, -1.2, { positions: '2', labels: 'OFF,ON' }), C('ah', 'pilot', 'AlmH', -0.1, -1.2, { color: 'amber' }), C('al', 'pilot', 'AlmL', 0.5, -1.2, { color: 'amber' })] },
    sensors: [AI('AI_Level', 't1.level', 0, 100, { noise: 0.2 }), DI('I_Fill_P1', 's1.p1'), DI('I_Pump_P1', 's2.p1')],
    st: { starter: ST('(* Alarms and trips *)\nVAR\n  HiTrip : BOOL;\n  LoTrip : BOOL;\nEND_VAR\n\n'),
      solution: ST(`VAR
  HiTrip : BOOL;
  LoTrip : BOOL;
END_VAR
IF AI_Level >= 90.0 THEN HiTrip := TRUE; ELSIF AI_Level < 85.0 THEN HiTrip := FALSE; END_IF;
IF AI_Level <= 10.0 THEN LoTrip := TRUE; ELSIF AI_Level > 15.0 THEN LoTrip := FALSE; END_IF;
Q_Fill_Open := I_Fill_P1 AND NOT HiTrip;
Q_P1_Run    := I_Pump_P1 AND NOT LoTrip;
Q_AlmH := AI_Level >= 80.0;
Q_AlmL := AI_Level <= 20.0;
`) },
    ld: { starter: LDU('  HiTrip : BOOL;\n  LoTrip : BOOL;', []),
      solution: LDU('  HiTrip : BOOL;\n  LoTrip : BOOL;', [
        R('HH trip at 90 %', [[CMP('AI_Level', '>=', '90.0')]], [O('SET', 'HiTrip')]),
        R('… released below 85 %', [[CMP('AI_Level', '<', '85.0')]], [O('RST', 'HiTrip')]),
        R('LL trip at 10 %', [[CMP('AI_Level', '<=', '10.0')]], [O('SET', 'LoTrip')]),
        R('… released above 15 %', [[CMP('AI_Level', '>', '15.0')]], [O('RST', 'LoTrip')]),
        R('Inlet', [[NO('I_Fill_P1'), NC('HiTrip')]], [O('COIL', 'Q_Fill_Open')]),
        R('Pump', [[NO('I_Pump_P1'), NC('LoTrip')]], [O('COIL', 'Q_P1_Run')]),
        R('Alarms', [[CMP('AI_Level', '>=', '80.0')]], [O('COIL', 'Q_AlmH')]),
        R('', [[CMP('AI_Level', '<=', '20.0')]], [O('COIL', 'Q_AlmL')])]) },
    needs: { hyst: 'hh' },
    checks: {
      hh: h => { h.select('FillSel', 1); if (!h.always(() => h.sig('t1.level') < 93, 120)) return `Level reached ${h.sig('t1.level').toFixed(1)} %`; if (h.sig('t1.level') < 87) return `The tank only filled to ${h.sig('t1.level').toFixed(1)} %`; return fail(!h.out('Q_Fill_Open'), 'Fill is still open at the top'); },
      ll: h => { h.select('PumpSel', 1); if (!h.always(() => !h.sig('p1.dry') && h.sig('t1.level') > 6, 120)) return 'The pump ran the tank dry'; if (h.sig('t1.level') > 13) return `The pump only emptied the tank to ${h.sig('t1.level').toFixed(1)} %`; return fail(!h.out('Q_P1_Run'), 'P1 is still running at the bottom'); },
      alarm: h => { h.ctl('T1', 'fill', 84).run(0.5); if (!h.out('Q_AlmH') || h.out('Q_AlmL')) return 'Wrong lamps at 84 %'; h.ctl('T1', 'fill', 16).run(0.5); return fail(h.out('Q_AlmL') && !h.out('Q_AlmH'), 'Wrong lamps at 16 %'); },
      hyst: h => { h.select('FillSel', 1); let n = 0, last = true; h.watch(() => { const v = !!h.out('Q_Fill_Open'); if (v && !last) n++; last = v; }); h.select('PumpSel', 1).run(240); return fail(n <= 8, `Inlet re-opened ${n} times in 4 min`); },
    },
  },
  P04: { minutes: 30, capstone: true, tabs: ['trend'],
    layout: { components: [C('t1', 'tank', 'T1', 0.3, 0.4, { capacity: 200, level: 0, temp: 20 }), C('fv', 'valve', 'Fill', -1, 0.4, { from: '@supply', to: 't1', flow: 200 }),
      C('h1', 'heater', 'H1', 0.3, 1.1, { tank: 't1', rate: 2 }), C('mx', 'motor', 'Mix', 0.3, -0.4, { amps: 4, attach: 't1' }),
      C('p1', 'pump', 'P1', 1.6, 0.6, { from: 't1', to: '@drain', flow: 200 }),
      C('st', 'pushbutton', 'Start', -1.6, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -1.0, -1.2, { color: 'red' }), C('dn', 'pilot', 'Done', -0.3, -1.2, { color: 'green' })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), AI('AI_Level', 't1.level', 0, 100), AI('AI_Temp', 't1.temp', 0, 100)],
    st: { starter: ST('(* batch *)\nVAR\n  Step : INT;   (* 0 idle, 10 fill, 20 heat, 30 hold, 40 transfer *)\n  Done : BOOL;\nEND_VAR\n\n'),
      solution: ST(`VAR
  Step : INT;   (* 0 idle, 10 fill, 20 heat, 30 hold, 40 transfer *)
  Done : BOOL;
  Hold : TON;
END_VAR
Hold(IN := Step = 30, PT := T#10s);
IF NOT I_Stop THEN Step := 0;
ELSIF Step = 0 AND I_Start THEN Step := 10; Done := FALSE;
ELSIF Step = 10 AND AI_Level >= 60.0 THEN Step := 20;
ELSIF Step = 20 AND AI_Temp >= 50.0 THEN Step := 30;
ELSIF Step = 30 AND Hold.Q THEN Step := 40;
ELSIF Step = 40 AND AI_Level <= 5.0 THEN Step := 0; Done := TRUE;
END_IF;
Q_Fill_Open := Step = 10;
Q_Mix_Run   := Step = 20 OR Step = 30;
Q_H1_On     := (Step = 20 OR Step = 30) AND AI_Temp < 50.0 AND AI_Level >= 20.0;
Q_P1_Run    := Step = 40;
Q_Done      := Done;
`) },
    ld: { starter: LDU('  Step : INT;   (* 0 idle, 10 fill, 20 heat, 30 hold, 40 transfer *)\n  Done : BOOL;', []),
      solution: LDU('  Step : INT;\n  Done : BOOL;\n  Hold : TON;', [
        R('Hold timer', [[CMP('Step', '=', '30')]], [O('TON', 'Hold', 'T#10s')]),
        R('0 → 10 Start', [[CMP('Step', '=', '0'), NO('I_Start')]], [O('MOV', '10', 'Step'), O('RST', 'Done')]),
        R('10 → 20 full', [[CMP('Step', '=', '10'), CMP('AI_Level', '>=', '60.0')]], [O('MOV', '20', 'Step')]),
        R('20 → 30 hot', [[CMP('Step', '=', '20'), CMP('AI_Temp', '>=', '50.0')]], [O('MOV', '30', 'Step')]),
        R('30 → 40 held', [[CMP('Step', '=', '30'), NO('Hold.DN')]], [O('MOV', '40', 'Step')]),
        R('40 → 0 empty', [[CMP('Step', '=', '40'), CMP('AI_Level', '<=', '5.0')]], [O('MOV', '0', 'Step'), O('SET', 'Done')]),
        R('Stop aborts', [[NC('I_Stop')]], [O('MOV', '0', 'Step')]),
        R('Fill', [[CMP('Step', '=', '10')]], [O('COIL', 'Q_Fill_Open')]),
        R('Mixer', [[CMP('Step', '=', '20')], [CMP('Step', '=', '30')]], [O('COIL', 'Q_Mix_Run')]),
        R('Heater with interlocks', [[CMP('Step', '=', '20')], [CMP('Step', '=', '30')]], [O('COIL', 'Q_H1_On')]),
        R('Transfer', [[CMP('Step', '=', '40')]], [O('COIL', 'Q_P1_Run')]),
        R('', [[NO('Done')]], [O('COIL', 'Q_Done')])].map(r => (r.comment === 'Heater with interlocks' ? Object.assign(r, { post: [CMP('AI_Temp', '<', '50.0'), CMP('AI_Level', '>=', '20.0')] }) : r))) },
    needs: { stop: 'heat' },
    checks: {
      fill: h => { h.tap('Start'); if (!h.out('Q_Fill_Open')) return 'Fill did not open'; if (h.until(() => !h.out('Q_Fill_Open'), 60) < 0) return 'Fill never closed'; h.run(3); return fail(near(h.sig('t1.level'), 60, 4), `Filled to ${h.sig('t1.level').toFixed(1)} %`); },
      heat: h => { h.tap('Start'); let bad = false; h.watch(() => { if (h.out('Q_H1_On') && !h.out('Q_Mix_Run')) bad = true; }); if (h.until(() => h.out('Q_P1_Run'), 120) < 0) return 'Transfer never started'; if (bad) return 'Heater ran without the mixer'; return fail(h.sig('t1.temp') >= 48.5, `Transfer started at ${h.sig('t1.temp').toFixed(1)} °C`); },
      hold: h => { h.tap('Start'); if (h.until(() => h.sig('t1.temp') >= 50, 120) < 0) return 'Never reached 50 °C'; const t = h.until(() => h.out('Q_P1_Run'), 30); return fail(t >= 9.5, `Transfer started ${t.toFixed(1)} s after reaching 50 °C`); },
      done: h => { h.tap('Start'); if (h.until(() => h.out('Q_Done'), 200) < 0) return 'Done never lit'; return fail(h.sig('t1.level') <= 8 && !h.out('Q_P1_Run'), `Ended at ${h.sig('t1.level').toFixed(1)} % with the pump ${h.out('Q_P1_Run') ? 'on' : 'off'}`); },
      stop: h => { h.tap('Start'); h.until(() => h.out('Q_H1_On'), 60); h.run(2).tap('Stop').run(0.3); return fail(!h.out('Q_H1_On') && !h.out('Q_Mix_Run') && !h.out('Q_Fill_Open') && !h.out('Q_P1_Run'), 'Something kept running after Stop'); },
    },
  },
  D01: { minutes: 18,
    layout: { components: [C('cy', 'cylinder', 'Cyl', 0.4, 0.4, { stroke: 0.6 }), C('sw', 'selector', 'Cycle', -1.4, -1.2, { positions: '2', labels: 'OFF,ON' }),
      C('rs', 'pushbutton', 'Reset', -0.7, -1.2, { color: 'blue' }), C('fl', 'pilot', 'Fault', 0, -1.2, { color: 'red' })] },
    sensors: [DI('I_Cycle_P1', 'sw.p1'), DI('I_Reset', 'rs.pressed'), DI('I_Cyl_Ext', 'cy.ext'), DI('I_Cyl_Ret', 'cy.ret')],
    st: { starter: ST('(* Cylinder with motion timeout *)\nVAR\n  Step  : INT;   (* 0 idle, 10 extending, 20 dwell out, 30 retracting, 40 dwell in *)\n  Fault : BOOL;\nEND_VAR\n\n'),
      solution: ST(`VAR
  Step  : INT;   (* 0 idle, 10 extending, 20 dwell out, 30 retracting, 40 dwell in *)
  Fault : BOOL;
  Dwell : TON;
  Watch : TON;
END_VAR
IF I_Reset THEN Fault := FALSE; END_IF;
IF Fault OR NOT I_Cycle_P1 THEN Step := 0; END_IF;
CASE Step OF
  0:  IF I_Cycle_P1 AND NOT Fault AND I_Cyl_Ret THEN Step := 10; END_IF;
  10: IF I_Cyl_Ext THEN Step := 20; END_IF;
  20: IF Dwell.Q THEN Step := 30; END_IF;
  30: IF I_Cyl_Ret THEN Step := 40; END_IF;
  40: IF Dwell.Q THEN Step := 10; END_IF;
END_CASE;
Dwell(IN := Step = 20 OR Step = 40, PT := T#1s);
Watch(IN := Step = 10 OR Step = 30, PT := T#2s);
IF Watch.Q THEN Fault := TRUE; END_IF;
Q_Cyl_Ext := Step = 10 OR Step = 20;
Q_Fault := Fault;
`) },
    ld: { starter: LDU('  Step  : INT;   (* 0 idle, 10 extending, 20 dwell out, 30 retracting, 40 dwell in *)\n  Fault : BOOL;', []),
      solution: LDU('  Step  : INT;\n  Fault : BOOL;\n  Dwell : TON;\n  Watch : TON;', [
        R('Reset', [[NO('I_Reset')]], [O('RST', 'Fault')]),
        R('Fault or Cycle off → idle', [[NO('Fault')], [NC('I_Cycle_P1')]], [O('MOV', '0', 'Step')]),
        R('0 → 10 extend', [[CMP('Step', '=', '0'), NO('I_Cycle_P1'), NC('Fault'), NO('I_Cyl_Ret')]], [O('MOV', '10', 'Step')]),
        R('10 → 20 extended', [[CMP('Step', '=', '10'), NO('I_Cyl_Ext')]], [O('MOV', '20', 'Step')]),
        R('20 → 30 dwell done', [[CMP('Step', '=', '20'), NO('Dwell.DN')]], [O('MOV', '30', 'Step')]),
        R('30 → 40 retracted', [[CMP('Step', '=', '30'), NO('I_Cyl_Ret')]], [O('MOV', '40', 'Step')]),
        R('40 → 10 dwell done', [[CMP('Step', '=', '40'), NO('Dwell.DN')]], [O('MOV', '10', 'Step')]),
        R('Dwell timer', [[CMP('Step', '=', '20')], [CMP('Step', '=', '40')]], [O('TON', 'Dwell', 'T#1s')]),
        R('Motion watchdog', [[CMP('Step', '=', '10')], [CMP('Step', '=', '30')]], [O('TON', 'Watch', 'T#2s')]),
        R('', [[NO('Watch.DN')]], [O('SET', 'Fault')]),
        R('Solenoid', [[CMP('Step', '=', '10')], [CMP('Step', '=', '20')]], [O('COIL', 'Q_Cyl_Ext')]),
        R('', [[NO('Fault')]], [O('COIL', 'Q_Fault')])]) },
    needs: { stop: 'cycle' },
    checks: {
      cycle: h => { h.select('Cycle', 1); const n = edges(h, () => h.sig('cy.ext'), 20); return fail(n >= 5 && n <= 7, `${n} strokes in 20 s`); },
      dwell: h => { h.select('Cycle', 1); if (h.until(() => h.sig('cy.ext'), 3) < 0) return 'Never extended'; const t = h.until(() => !h.sig('cy.ext'), 4); return fail(t > 0.9 && t < 1.6, `Stayed extended ${t.toFixed(2)} s`); },
      timeout: h => { h.fault('cy.air'); h.select('Cycle', 1); const t = h.until(() => h.out('Q_Fault'), 5); if (t < 0) return 'No fault'; h.run(0.2); return fail(near(t, 2, 0.35) && !h.out('Q_Cyl_Ext'), t > 0 ? `Fault after ${t.toFixed(2)} s, solenoid ${h.out('Q_Cyl_Ext') ? 'on' : 'off'}` : ''); },
      latch: h => {
        h.fault('cy.air'); h.select('Cycle', 1).run(4); h.fault('cy.air', false);
        if (!h.always(() => h.out('Q_Fault') && !h.out('Q_Cyl_Ext'), 3)) return 'Fault cleared or motion resumed without Reset';
        h.tap('Reset'); return fail(h.until(() => h.sig('cy.ext'), 3) >= 0 && !h.out('Q_Fault'), 'No motion after Reset'); },
      stop: h => { h.select('Cycle', 1).run(0.4).select('Cycle', 0).run(1.5); return fail(!h.out('Q_Cyl_Ext') && h.sig('cy.ret'), 'Cylinder did not retract'); },
    },
  },
  D02: { minutes: 14,
    layout: { components: [C('m1', 'motor', 'M1', 1, 0.6, { amps: 15, vfd: true, ramp: 2 }), C('st', 'pushbutton', 'Start', -1.8, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -1.2, -1.2, { color: 'red' }),
      C('pt', 'pot', 'Speed', -0.5, -1.2, { min: 0, max: 100, unit: '%' }), C('as', 'pilot', 'AtSpeed', 0.3, -1.2, { color: 'green' })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), AI('AI_Speed', 'pt.value', 0, 100, { noise: 0 }), AI('AI_M1_Speed', 'm1.speed', -100, 100, { noise: 0.1 })],
    st: { starter: ST('(* VFD speed *)\nVAR\n  Run : BOOL;\nEND_VAR\n\n'),
      solution: ST('VAR\n  Run : BOOL;\nEND_VAR\nRun := (I_Start OR Run) AND I_Stop;\nQ_M1_Run := Run;\nIF Run THEN AO_M1_Speed := LIMIT(20.0, AI_Speed, 100.0); ELSE AO_M1_Speed := 0.0; END_IF;\nQ_AtSpeed := Run AND ABS(AI_M1_Speed - AO_M1_Speed) < 5.0;\n') },
    ld: { starter: LDU('  Run : BOOL;', []),
      solution: LDU('  Run : BOOL;\n  Err : REAL;', [
        R('Run seal-in', [[NO('I_Start'), NO('I_Stop')], [NO('Run'), NO('I_Stop')]], [O('COIL', 'Run'), O('COIL', 'Q_M1_Run')]),
        R('Reference from the pot', [[NO('Run')]], [O('MOV', 'AI_Speed', 'AO_M1_Speed')]),
        R('… clamped at 20 %', [[NO('Run'), CMP('AI_Speed', '<', '20.0')]], [O('MOV', '20.0', 'AO_M1_Speed')]),
        R('0 when stopped', [[NC('Run')]], [O('MOV', '0.0', 'AO_M1_Speed')]),
        R('Speed error', [], [O('SUB', 'AI_M1_Speed', 'AO_M1_Speed', 'Err')]),
        R('At speed within ±5 %', [[NO('Run'), CMP('Err', '<', '5.0'), CMP('Err', '>', '-5.0')]], [O('COIL', 'Q_AtSpeed')])]) },
    needs: { zero: 'ref' },
    checks: {
      ref: h => { h.pot('Speed', 60).tap('Start').run(0.5); return fail(h.out('Q_M1_Run') && near(h.out('AO_M1_Speed'), 60, 0.5), `Reference ${(+h.out('AO_M1_Speed')).toFixed(1)} %`); },
      min: h => { h.pot('Speed', 5).tap('Start').run(0.5); return fail(near(h.out('AO_M1_Speed'), 20, 0.5), `Reference ${(+h.out('AO_M1_Speed')).toFixed(1)} %`); },
      zero: h => { h.pot('Speed', 70).tap('Start').run(1).tap('Stop').run(0.3); return fail(!h.out('Q_M1_Run') && h.out('AO_M1_Speed') === 0, 'Drive still running or reference ≠ 0'); },
      at: h => {
        h.pot('Speed', 50).tap('Start').run(4); if (!h.out('Q_AtSpeed')) return 'AtSpeed off at steady speed';
        h.pot('Speed', 95).run(0.3); if (h.out('Q_AtSpeed')) return 'AtSpeed stayed on during a speed change';
        h.run(4); return fail(h.out('Q_AtSpeed'), 'AtSpeed off after reaching 95 %'); },
    },
  },
  D03: { minutes: 35, capstone: true,
    layout: { components: [C('c1', 'conveyor', 'C1', -1.8, 0.5, { length: 3.6, speed: 0.3, interval: 2.4, tallPct: 40, metalPct: 0 }),
      C('rej', 'cylinder', 'Rej', 0, 0, { conveyor: 'c1', pos: 2.6, mode: 'push', stroke: 0.4 }),
      C('st', 'pushbutton', 'Start', -1.6, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -1.0, -1.2, { color: 'red' }), C('dn', 'pilot', 'Done', -0.3, -1.2, { color: 'green' })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), PE('I_PE_Det', 'c1.part', 800), PE('I_Tall', 'c1.tall', 800), PE('I_PE_Rej', 'c1.part', 2650), PE('I_PE_End', 'c1.part', 3450),
      DI('I_Rej_Ext', 'rej.ext'), DI('I_Rej_Ret', 'rej.ret')],
    st: { starter: ST('(* sort and count *)\nVAR\n  Run  : BOOL;\n  Fifo : ARRAY[0..9] OF BOOL;\n  N    : INT;\nEND_VAR\n\n'),
      solution: ST(`VAR
  Run      : BOOL;
  Fifo     : ARRAY[0..9] OF BOOL;
  N        : INT;
  TallSeen : BOOL;
  DetOut   : F_TRIG;
  AtRej    : R_TRIG;
  St       : INT;     (* 0 conveying, 10 extend, 20 retract *)
  Batch    : CTU;
END_VAR
Run := (I_Start OR Run) AND I_Stop AND NOT Batch.Q;
Batch(CU := I_PE_End, R := I_Start, PV := 5);
IF I_PE_Det AND I_Tall THEN TallSeen := TRUE; END_IF;
DetOut(CLK := I_PE_Det);
IF DetOut.Q AND N <= 9 THEN Fifo[N] := TallSeen; N := N + 1; TallSeen := FALSE; END_IF;
AtRej(CLK := I_PE_Rej);
IF AtRej.Q AND N > 0 THEN
  IF BSR(Fifo, FALSE) THEN St := 10; END_IF;
  N := N - 1;
END_IF;
CASE St OF
  10: IF I_Rej_Ext THEN St := 20; END_IF;
  20: IF I_Rej_Ret THEN St := 0; END_IF;
END_CASE;
Q_C1_Run  := Run AND St = 0;
Q_Rej_Ext := St = 10;
Q_Done    := Batch.Q;
`) },
    ld: { starter: LDU('  Run  : BOOL;\n  Fifo : ARRAY[0..9] OF BOOL;\n  N    : INT;', []),
      solution: LDU('  Run      : BOOL;\n  Fifo     : ARRAY[0..9] OF BOOL;\n  N        : INT;\n  TallSeen : BOOL;\n  Reject   : BOOL;\n  St       : INT;\n  Batch    : CTU;', [
        R('New batch on Start', [[NO('I_Start')]], [O('RES', 'Batch')]),
        R('Belt seal-in, stops when the batch is done', [[NO('I_Start'), NO('I_Stop'), NC('Batch.DN')], [NO('Run'), NO('I_Stop'), NC('Batch.DN')]], [O('COIL', 'Run')]),
        R('Count short parts at the end', [[NO('I_PE_End')]], [O('CTU', 'Batch', '5')]),
        R('Remember tall while at the detector', [[NO('I_PE_Det'), NO('I_Tall')]], [O('SET', 'TallSeen')]),
        R('Part leaves the detector → FIFO', [[NE_('I_PE_Det'), CMP('N', '<=', '9')]], [O('ST', 'Fifo[N] := TallSeen'), O('ADD', 'N', '1', 'N'), O('RST', 'TallSeen')]),
        R('Part at the pusher ← FIFO', [[PE_('I_PE_Rej'), CMP('N', '>', '0')]], [O('MOV', 'Fifo[0]', 'Reject'), O('BSR', 'Fifo', 'FALSE'), O('SUB', 'N', '1', 'N')]),
        R('Tall → push', [[NO('Reject'), CMP('St', '=', '0')]], [O('MOV', '10', 'St'), O('RST', 'Reject')]),
        R('Extended → retract', [[CMP('St', '=', '10'), NO('I_Rej_Ext')]], [O('MOV', '20', 'St')]),
        R('Retracted → done', [[CMP('St', '=', '20'), NO('I_Rej_Ret')]], [O('MOV', '0', 'St')]),
        R('Belt', [[NO('Run'), CMP('St', '=', '0')]], [O('COIL', 'Q_C1_Run')]),
        R('', [[CMP('St', '=', '10')]], [O('COIL', 'Q_Rej_Ext')]),
        R('', [[NO('Batch.DN')]], [O('COIL', 'Q_Done')])]) },
    needs: { jam: 'tall' },
    checks: {
      tall: h => { h.tap('Start').run(80); const r = h.state('Rej').bin; return fail(r.n >= 2 && r.tall === r.n, `Reject bin: ${r.n} parts, ${r.tall} tall`); },
      short: h => { h.tap('Start').run(80); const e = h.state('C1').bin; return fail(e.n >= 3 && e.tall === 0, `End bin: ${e.n} parts, ${e.tall} tall`); },
      batch: h => {
        h.tap('Start'); const n0 = h.state('C1').bin.n; let n = 0, last = false; h.watch(() => { const v = !!h.tag('I_PE_End'); if (v && !last) n++; last = v; });
        if (h.until(() => h.out('Q_Done'), 150) < 0) return 'Done never lit'; h.run(1);
        return fail(n === 5 && !h.out('Q_C1_Run'), `${n} parts passed, belt ${h.out('Q_C1_Run') ? 'running' : 'stopped'}${n0 ? '' : ''}`); },
      restart: h => { h.tap('Start'); if (h.until(() => h.out('Q_Done'), 150) < 0) return 'Done never lit'; h.tap('Start').run(0.5); return fail(!h.out('Q_Done') && h.out('Q_C1_Run'), 'New batch did not start'); },
      jam: h => { h.tap('Start'); return fail(h.always(() => !h.state('C1').items.some(i => i.state === 'jam'), 80), 'A part jammed at the pusher'); },
    },
  },
  S01: { minutes: 16,
    layout: { components: [C('st', 'pushbutton', 'Start', -1.8, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -1.2, -1.2, { color: 'red' }), C('rs', 'pushbutton', 'Reset', -0.6, -1.2, { color: 'blue' }),
      C('fl', 'pilot', 'Fault', 0.1, -1.2, { color: 'red' }), C('m1', 'motor', 'M1', 1, 0.6, { amps: 8 })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), DI('I_Reset', 'rs.pressed'), DI('I_M1_Running', 'm1.running')],
    st: { starter: ST('(* Fail-to-start / fail-to-stop *)\nVAR\n  Run       : BOOL;\n  FailStart : BOOL;\n  FailStop  : BOOL;\nEND_VAR\n\n'),
      solution: ST(`VAR
  Run       : BOOL;
  FailStart : BOOL;
  FailStop  : BOOL;
  TStart    : TON;
  TStop     : TON;
END_VAR
IF I_Reset THEN FailStart := FALSE; FailStop := FALSE; END_IF;
Run := (I_Start OR Run) AND I_Stop AND NOT FailStart;
TStart(IN := Run AND NOT I_M1_Running, PT := T#2s);
TStop(IN := NOT Run AND I_M1_Running, PT := T#3s);
IF TStart.Q THEN FailStart := TRUE; Run := FALSE; END_IF;
IF TStop.Q THEN FailStop := TRUE; END_IF;
Q_M1_Run := Run;
Q_Fault := FailStart OR FailStop;
`) },
    ld: { starter: LDU('  Run       : BOOL;\n  FailStart : BOOL;\n  FailStop  : BOOL;', []),
      solution: LDU('  Run       : BOOL;\n  FailStart : BOOL;\n  FailStop  : BOOL;\n  TStart    : TON;\n  TStop     : TON;', [
        R('Reset faults', [[NO('I_Reset')]], [O('RST', 'FailStart'), O('RST', 'FailStop')]),
        R('Run seal-in, dropped by a fail-to-start', [[NO('I_Start'), NO('I_Stop'), NC('FailStart')], [NO('Run'), NO('I_Stop'), NC('FailStart')]], [O('COIL', 'Run')]),
        R('Commanded but not running', [[NO('Run'), NC('I_M1_Running')]], [O('TON', 'TStart', 'T#2s')]),
        R('Stopped but still running', [[NC('Run'), NO('I_M1_Running')]], [O('TON', 'TStop', 'T#3s')]),
        R('', [[NO('TStart.DN')]], [O('SET', 'FailStart'), O('RST', 'Run')]),
        R('', [[NO('TStop.DN')]], [O('SET', 'FailStop')]),
        R('Outputs', [[NO('Run')]], [O('COIL', 'Q_M1_Run')]),
        R('', [[NO('FailStart')], [NO('FailStop')]], [O('COIL', 'Q_Fault')])]) },
    checks: {
      run: h => { for (let i = 0; i < 2; i++) { h.tap('Start').run(3); if (!h.sig('m1.running')) return 'M1 did not run'; h.tap('Stop').run(4); } return fail(!h.out('Q_Fault'), 'False fault'); },
      fts: h => { h.sensorFault('I_M1_Running', 'stuck_off'); h.tap('Start'); const t = h.until(() => h.out('Q_Fault'), 5); if (t < 0) return 'No fault'; return fail(t + 0.5 > 1.6 && t + 0.5 < 2.6 && !h.out('Q_M1_Run'), `Fault after ${(t + 0.5).toFixed(1)} s, command ${h.out('Q_M1_Run') ? 'still on' : 'off'}`); },
      latch: h => {
        h.sensorFault('I_M1_Running', 'stuck_off'); h.tap('Start').run(3); h.sensorFault('I_M1_Running', 'none'); h.tap('Start').run(1);
        if (h.out('Q_M1_Run') || !h.out('Q_Fault')) return 'Start worked without Reset';
        h.tap('Reset').tap('Start').run(1.5); return fail(h.out('Q_M1_Run') && !h.out('Q_Fault'), 'Did not restart after Reset + Start'); },
      ftp: h => { h.tap('Start').run(2); h.sensorFault('I_M1_Running', 'stuck_on'); h.tap('Stop'); const t = h.until(() => h.out('Q_Fault'), 6); return fail(t > 2.3 && t < 3.6, t < 0 ? 'No fault' : `Fault after ${t.toFixed(1)} s`); },
    },
  },
  S02: { minutes: 14,
    layout: { components: [C('t1', 'pushbutton', 'LowOil', -1.8, -1.3, { color: 'amber', latch: true }), C('t2', 'pushbutton', 'HighTemp', -1.2, -1.3, { color: 'amber', latch: true }),
      C('t3', 'pushbutton', 'Vib', -0.6, -1.3, { color: 'amber', latch: true }), C('l1', 'pilot', 'OilFO', 0.1, -1.3, { color: 'red' }), C('l2', 'pilot', 'TempFO', 0.6, -1.3, { color: 'red' }),
      C('l3', 'pilot', 'VibFO', 1.1, -1.3, { color: 'red' }), C('st', 'pushbutton', 'Start', -1.8, -0.6, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -1.2, -0.6, { color: 'red' }),
      C('rs', 'pushbutton', 'Reset', -0.6, -0.6, { color: 'blue' }), C('m1', 'motor', 'M1', 1, 0.6, { amps: 20 })] },
    sensors: [DI('I_LowOil', 't1.pressed'), DI('I_HighTemp', 't2.pressed'), DI('I_Vib', 't3.pressed'), DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), DI('I_Reset', 'rs.pressed')],
    st: { starter: ST('(* First-out *)\nVAR\n  Run : BOOL;\n  FO1, FO2, FO3 : BOOL;   (* oil, temp, vibration *)\nEND_VAR\n\n'),
      solution: ST(`VAR
  Run : BOOL;
  FO1, FO2, FO3 : BOOL;   (* oil, temp, vibration *)
END_VAR
IF I_Reset THEN FO1 := FALSE; FO2 := FALSE; FO3 := FALSE; END_IF;
IF NOT (FO1 OR FO2 OR FO3) THEN
  FO1 := I_LowOil;
  FO2 := I_HighTemp AND NOT FO1;
  FO3 := I_Vib AND NOT FO1 AND NOT FO2;
END_IF;
Run := (I_Start OR Run) AND I_Stop AND NOT (I_LowOil OR I_HighTemp OR I_Vib);
Q_M1_Run := Run;
Q_OilFO := FO1;
Q_TempFO := FO2;
Q_VibFO := FO3;
`) },
    ld: { starter: LDU('  Run : BOOL;\n  FO1 : BOOL;\n  FO2 : BOOL;\n  FO3 : BOOL;', []),
      solution: LDU('  Run : BOOL;\n  FO1 : BOOL;\n  FO2 : BOOL;\n  FO3 : BOOL;', [
        R('Reset', [[NO('I_Reset')]], [O('RST', 'FO1'), O('RST', 'FO2'), O('RST', 'FO3')]),
        R('First-out: oil', [[NO('I_LowOil'), NC('FO2'), NC('FO3')]], [O('SET', 'FO1')]),
        R('First-out: temperature', [[NO('I_HighTemp'), NC('FO1'), NC('FO3')]], [O('SET', 'FO2')]),
        R('First-out: vibration', [[NO('I_Vib'), NC('FO1'), NC('FO2')]], [O('SET', 'FO3')]),
        R('Run, dropped by any trip', [[NO('I_Start')], [NO('Run')]], [O('COIL', 'Run'), O('COIL', 'Q_M1_Run')]),
        R('Lamps', [[NO('FO1')]], [O('COIL', 'Q_OilFO')]),
        R('', [[NO('FO2')]], [O('COIL', 'Q_TempFO')]),
        R('', [[NO('FO3')]], [O('COIL', 'Q_VibFO')])].map(r => (r.comment === 'Run, dropped by any trip' ? Object.assign(r, { post: [NO('I_Stop'), NC('I_LowOil'), NC('I_HighTemp'), NC('I_Vib')] }) : r))) },
    needs: { block: 'trip' },
    checks: {
      trip: h => { h.tap('Start').run(1); if (!h.out('Q_M1_Run')) return 'M1 did not start, so a trip has nothing to stop'; h.tap('Vib'); return fail(!h.out('Q_M1_Run'), 'M1 kept running'); },
      first: h => { h.tap('Start').run(1).tap('HighTemp').run(0.5).tap('LowOil').tap('Vib'); return fail(h.out('Q_TempFO') && !h.out('Q_OilFO') && !h.out('Q_VibFO'), 'Wrong first-out lamps'); },
      hold: h => { h.tap('LowOil').run(0.3).tap('LowOil'); return fail(h.always(() => h.out('Q_OilFO'), 2), 'OilFO went out without Reset'); },
      reset: h => { h.tap('LowOil').tap('LowOil').tap('Reset').run(0.3); if (h.out('Q_OilFO')) return 'OilFO still on'; h.tap('Vib'); return fail(h.out('Q_VibFO') && !h.out('Q_OilFO'), 'VibFO did not light'); },
      block: h => { h.tap('HighTemp').tap('Start'); return fail(!h.out('Q_M1_Run'), 'M1 started with a trip'); },
    },
  },
  S03: { minutes: 14,
    layout: { components: [C('v1', 'valve', 'V1', 0.4, 0.4, { from: '@supply', to: '@drain', flow: 100, travel: 1.5 }), C('sw', 'selector', 'Open', -1.6, -1.2, { positions: '2', labels: 'CLOSE,OPEN' }),
      C('rs', 'pushbutton', 'Reset', -0.9, -1.2, { color: 'blue' }), C('lo', 'pilot', 'Opened', -0.2, -1.2, { color: 'green' }), C('lc', 'pilot', 'Closed', 0.4, -1.2, { color: 'white' }),
      C('lf', 'pilot', 'ValveFault', 1.0, -1.2, { color: 'red' })] },
    sensors: [DI('I_Open_P1', 'sw.p1'), DI('I_Reset', 'rs.pressed'), DI('I_V1_ZSO', 'v1.zso'), DI('I_V1_ZSC', 'v1.zsc')],
    st: { starter: ST('(* Valve discrepancy *)\nVAR\n  Fault : BOOL;\nEND_VAR\n\n'),
      solution: ST('VAR\n  Fault : BOOL;\n  Disc  : TON;\nEND_VAR\nQ_V1_Open := I_Open_P1;\nDisc(IN := (I_Open_P1 AND NOT I_V1_ZSO) OR (NOT I_Open_P1 AND NOT I_V1_ZSC), PT := T#3s);\nIF Disc.Q THEN Fault := TRUE; ELSIF I_Reset THEN Fault := FALSE; END_IF;\nQ_ValveFault := Fault;\nQ_Opened := I_V1_ZSO;\nQ_Closed := I_V1_ZSC;\n') },
    ld: { starter: LDU('  Fault : BOOL;', []),
      solution: LDU('  Fault : BOOL;\n  Disc  : TON;', [
        R('Command', [[NO('I_Open_P1')]], [O('COIL', 'Q_V1_Open')]),
        R('Position disagrees with the command', [[NO('I_Open_P1'), NC('I_V1_ZSO')], [NC('I_Open_P1'), NC('I_V1_ZSC')]], [O('TON', 'Disc', 'T#3s')]),
        R('', [[NO('Disc.DN')]], [O('SET', 'Fault')]),
        R('Reset only when healthy', [[NO('I_Reset'), NC('Disc.DN')]], [O('RST', 'Fault')]),
        R('Lamps', [[NO('Fault')]], [O('COIL', 'Q_ValveFault')]),
        R('', [[NO('I_V1_ZSO')]], [O('COIL', 'Q_Opened')]),
        R('', [[NO('I_V1_ZSC')]], [O('COIL', 'Q_Closed')])]) },
    checks: {
      normal: h => { h.select('Open', 1); if (!h.always(() => !h.out('Q_ValveFault'), 5)) return 'Fault while opening'; if (!h.out('Q_Opened')) return 'Opened lamp off'; h.select('Open', 0); return fail(h.always(() => !h.out('Q_ValveFault'), 5) && h.out('Q_Closed'), 'Fault while closing or Closed lamp off'); },
      stuck: h => { h.sensorFault('I_V1_ZSO', 'stuck_off'); h.select('Open', 1); const t = h.until(() => h.out('Q_ValveFault'), 6); return fail(t > 2.6 && t < 3.6, t < 0 ? 'No fault' : `Fault after ${t.toFixed(1)} s`); },
      closed: h => { h.run(1); h.sensorFault('I_V1_ZSC', 'stuck_off'); return fail(h.until(() => h.out('Q_ValveFault'), 5) > 0, 'No fault'); },
      latch: h => {
        h.sensorFault('I_V1_ZSO', 'stuck_off'); h.select('Open', 1).run(4); h.tap('Reset').run(0.3); if (!h.out('Q_ValveFault')) return 'Reset cleared the fault although the valve still disagrees';
        h.sensorFault('I_V1_ZSO', 'none'); h.run(1); if (!h.out('Q_ValveFault')) return 'Fault cleared on its own'; h.tap('Reset'); return fail(!h.out('Q_ValveFault'), 'Reset did not clear'); },
    },
  },
  S04: { minutes: 30, capstone: true,
    layout: { components: [C('st', 'pushbutton', 'Start', -1.8, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -1.2, -1.2, { color: 'red' }), C('ak', 'pushbutton', 'Ack', -0.6, -1.2, { color: 'white' }),
      C('es', 'estop', 'ES1', 0.0, -1.2), C('rs', 'pushbutton', 'Reset', 0.6, -1.2, { color: 'blue' }), C('sl', 'stacklight', 'SL', 1.3, -1.2),
      C('sr', 'safetyrelay', 'SR1', -0.5, 0.2, { estop: 'es', reset: 'rs', mode: 'manual' }), C('m1', 'motor', 'M1', 1, 0.6, { amps: 12 })] },
    sensors: [DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), DI('I_Ack', 'ak.pressed'), DI('I_SR1_OK', 'sr.ok'), DI('I_SR1_Fault', 'sr.fault'), DI('I_M1_Running', 'm1.running')],
    st: { starter: ST('(* guarded machine *)\nVAR\n  Run       : BOOL;\n  FailStart : BOOL;\n  Horn      : BOOL;\nEND_VAR\n\n'),
      solution: ST(`VAR
  Run       : BOOL;
  FailStart : BOOL;
  Horn      : BOOL;
  TStart    : TON;
  NewFault  : R_TRIG;
END_VAR
IF I_Ack THEN Horn := FALSE; FailStart := FailStart AND Run; END_IF;
Run := (I_Start OR Run) AND I_Stop AND I_SR1_OK AND NOT FailStart;
TStart(IN := Run AND NOT I_M1_Running, PT := T#2s);
IF TStart.Q THEN FailStart := TRUE; Run := FALSE; END_IF;
NewFault(CLK := FailStart);
IF NewFault.Q THEN Horn := TRUE; END_IF;
Q_M1_Run   := Run;
Q_SL_Green := I_M1_Running;
Q_SL_Amber := NOT I_SR1_OK AND NOT I_SR1_Fault;
Q_SL_Red   := FailStart OR I_SR1_Fault;
Q_SL_Horn  := Horn;
`) },
    ld: { starter: LDU('  Run       : BOOL;\n  FailStart : BOOL;\n  Horn      : BOOL;', []),
      solution: LDU('  Run       : BOOL;\n  FailStart : BOOL;\n  Horn      : BOOL;\n  TStart    : TON;', [
        R('Acknowledge', [[NO('I_Ack')]], [O('RST', 'Horn')]),
        R('… and clear the fault when not commanded', [[NO('I_Ack'), NC('Run')]], [O('RST', 'FailStart')]),
        R('Run latch: safety circuit and fault in series', [[NO('I_Start')], [NO('Run')]], [O('COIL', 'Run')]),
        R('Fail-to-start timer', [[NO('Run'), NC('I_M1_Running')]], [O('TON', 'TStart', 'T#2s')]),
        R('', [[NO('TStart.DN')]], [O('SET', 'FailStart'), O('RST', 'Run')]),
        R('Horn on a new fault', [[PE_('FailStart')]], [O('SET', 'Horn')]),
        R('Outputs', [[NO('Run')]], [O('COIL', 'Q_M1_Run')]),
        R('', [[NO('I_M1_Running')]], [O('COIL', 'Q_SL_Green')]),
        R('', [[NC('I_SR1_OK'), NC('I_SR1_Fault')]], [O('COIL', 'Q_SL_Amber')]),
        R('', [[NO('FailStart')], [NO('I_SR1_Fault')]], [O('COIL', 'Q_SL_Red')]),
        R('', [[NO('Horn')]], [O('COIL', 'Q_SL_Horn')])].map(r => (r.comment.startsWith('Run latch') ? Object.assign(r, { post: [NO('I_Stop'), NO('I_SR1_OK'), NC('FailStart')] }) : r))) },
    checks: {
      run: h => { h.tap('Reset').tap('Start').run(1.5); return fail(h.sig('m1.running') && h.out('Q_SL_Green') && !h.out('Q_SL_Amber'), 'M1 not running / wrong lights'); },
      estop: h => {
        h.tap('Reset').tap('Start').run(1.5); h.estop('ES1', true).run(0.5); h.estop('ES1', false).run(0.3);
        if (!h.out('Q_SL_Amber')) return 'No amber while the safety relay needs a reset';
        h.tap('Reset'); return fail(h.always(() => !h.sig('m1.running'), 3), 'M1 restarted after the E-stop reset'); },
      fts: h => { h.tap('Reset'); h.sensorFault('I_M1_Running', 'stuck_off'); h.tap('Start').run(3); return fail(h.out('Q_SL_Red') && h.out('Q_SL_Horn') && !h.out('Q_M1_Run'), 'Expected red + horn and the command off'); },
      ack: h => { h.tap('Reset'); h.sensorFault('I_M1_Running', 'stuck_off'); h.tap('Start').run(3); h.sensorFault('I_M1_Running', 'none'); h.tap('Ack'); if (h.out('Q_SL_Horn')) return 'Horn still on'; if (h.out('Q_SL_Red')) return 'Red still on'; h.tap('Start').run(1.5); return fail(h.sig('m1.running'), 'M1 did not start after Ack'); },
      cross: h => { h.tap('Reset').run(0.2); h.fault('sr.weld'); h.estop('ES1', true).run(0.5); return fail(h.out('Q_SL_Red') && !h.out('Q_SL_Amber'), 'Expected red, no amber'); },
    },
  },
  X01: { minutes: 14,
    layout: { components: [C('m1', 'motor', 'M1', 1, 0.6, { amps: 10 })] },
    sensors: [DI('I_M1_Running', 'm1.running'), DI('I_M1_OL', 'm1.ol', 'NC')],
    st: { starter: ST('(* HMI command bits *)\nVAR\n  Run : BOOL;\nEND_VAR\n\n', VG('  HMI_Start : BOOL;\n  HMI_Stop  : BOOL;\n  Status    : INT;')),
      solution: ST('VAR\n  Run : BOOL;\nEND_VAR\nIF HMI_Start THEN Run := TRUE; HMI_Start := FALSE; END_IF;\nIF HMI_Stop OR NOT I_M1_OL THEN Run := FALSE; HMI_Stop := FALSE; END_IF;\nQ_M1_Run := Run;\nIF NOT I_M1_OL THEN Status := 2; ELSIF I_M1_Running THEN Status := 1; ELSE Status := 0; END_IF;\n', VG('  HMI_Start : BOOL;\n  HMI_Stop  : BOOL;\n  Status    : INT;')) },
    ld: { starter: LDU('  HMI_Start : BOOL;\n  HMI_Stop  : BOOL;\n  Status    : INT;\n  Run       : BOOL;', []),
      solution: LDU('  HMI_Start : BOOL;\n  HMI_Stop  : BOOL;\n  Status    : INT;\n  Run       : BOOL;', [
        R('HMI start: act, then clear the bit', [[NO('HMI_Start')]], [O('SET', 'Run'), O('RST', 'HMI_Start')]),
        R('HMI stop or overload', [[NO('HMI_Stop')], [NC('I_M1_OL')]], [O('RST', 'Run'), O('RST', 'HMI_Stop')]),
        R('', [[NO('Run')]], [O('COIL', 'Q_M1_Run')]),
        R('Status word: last rung wins', [], [O('MOV', '0', 'Status')]),
        R('', [[NO('I_M1_Running')]], [O('MOV', '1', 'Status')]),
        R('', [[NC('I_M1_OL')]], [O('MOV', '2', 'Status')])]) },
    checks: {
      start: h => { h.write('HMI_Start', true).run(0.5); return fail(h.out('Q_M1_Run') && h.tag('HMI_Start') === false, `M1 ${h.out('Q_M1_Run') ? 'on' : 'off'}, HMI_Start = ${h.tag('HMI_Start')}`); },
      stop: h => { h.write('HMI_Start', true).run(1).write('HMI_Stop', true).run(0.5); return fail(!h.out('Q_M1_Run') && h.tag('HMI_Stop') === false, 'M1 still on or HMI_Stop not cleared'); },
      status: h => { h.run(0.5); if (h.tag('Status') !== 0) return `Status ${h.tag('Status')} while stopped`; h.write('HMI_Start', true).run(1.5); return fail(h.tag('Status') === 1, `Status ${h.tag('Status')} while running`); },
      ol: h => {
        h.write('HMI_Start', true).run(1); h.fault('m1.jam').run(5); if (h.tag('Status') !== 2 || h.out('Q_M1_Run')) return `Status ${h.tag('Status')}, M1 ${h.out('Q_M1_Run') ? 'on' : 'off'}`;
        h.fault('m1.jam', false); h.ctl('M1', 'reset'); return fail(h.always(() => !h.out('Q_M1_Run'), 2), 'M1 restarted after the overload reset'); },
    },
  },
  X02: { minutes: 14,
    layout: { components: [C('md', 'selector', 'Mode', -1.8, -1.2, { positions: '2', labels: 'LOCAL,REMOTE' }), C('st', 'pushbutton', 'Start', -1.1, -1.2, { color: 'green' }),
      C('sp', 'pushbutton', 'Stop', -0.5, -1.2, { color: 'red' }), C('rl', 'pilot', 'RemoteLamp', 0.2, -1.2, { color: 'blue' }), C('p1', 'pump', 'P1', 1, 0.5, { from: '@supply', to: '@drain', flow: 100 })] },
    sensors: [DI('I_Mode_P1', 'md.p1'), DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC')],
    st: { starter: ST('(* Local / Remote *)\nVAR\n  Run : BOOL;\nEND_VAR\n\n', VG('  HMI_Start : BOOL;\n  HMI_Stop  : BOOL;')),
      solution: ST(`VAR
  Run : BOOL;
END_VAR
IF (I_Start AND NOT I_Mode_P1) OR (HMI_Start AND I_Mode_P1) THEN Run := TRUE; END_IF;
IF NOT I_Stop OR (HMI_Stop AND I_Mode_P1) THEN Run := FALSE; END_IF;
HMI_Start := FALSE;
HMI_Stop := FALSE;
Q_P1_Run := Run;
Q_RemoteLamp := I_Mode_P1;
`, VG('  HMI_Start : BOOL;\n  HMI_Stop  : BOOL;')) },
    ld: { starter: LDU('  HMI_Start : BOOL;\n  HMI_Stop  : BOOL;\n  Run       : BOOL;', []),
      solution: LDU('  HMI_Start : BOOL;\n  HMI_Stop  : BOOL;\n  Run       : BOOL;', [
        R('Start: panel in Local, HMI in Remote', [[NO('I_Start'), NC('I_Mode_P1')], [NO('HMI_Start'), NO('I_Mode_P1')]], [O('SET', 'Run')]),
        R('Stop: panel always, HMI in Remote', [[NC('I_Stop')], [NO('HMI_Stop'), NO('I_Mode_P1')]], [O('RST', 'Run')]),
        R('Clear HMI commands every scan', [], [O('RST', 'HMI_Start'), O('RST', 'HMI_Stop')]),
        R('', [[NO('Run')]], [O('COIL', 'Q_P1_Run')]),
        R('', [[NO('I_Mode_P1')]], [O('COIL', 'Q_RemoteLamp')])]) },
    needs: { stop: 'remote', stale: 'remote' },
    checks: {
      local: h => { h.tap('Start'); if (!h.out('Q_P1_Run')) return 'Panel Start did not work in Local'; h.write('HMI_Stop', true).run(0.3); if (!h.out('Q_P1_Run')) return 'HMI_Stop worked in Local'; h.tap('Stop').write('HMI_Start', true).run(0.5); return fail(!h.out('Q_P1_Run'), 'HMI_Start worked in Local'); },
      remote: h => { h.select('Mode', 1).tap('Start'); if (h.out('Q_P1_Run')) return 'Panel Start worked in Remote'; h.write('HMI_Start', true).run(0.5); if (!h.out('Q_P1_Run')) return 'HMI_Start did not work'; h.write('HMI_Stop', true).run(0.5); return fail(!h.out('Q_P1_Run'), 'HMI_Stop did not work'); },
      stop: h => { h.select('Mode', 1).write('HMI_Start', true).run(0.5).tap('Stop'); return fail(!h.out('Q_P1_Run'), 'Pump kept running'); },
      stale: h => { h.write('HMI_Start', true).run(1).select('Mode', 1); return fail(h.always(() => !h.out('Q_P1_Run'), 2), 'The stale HMI command started the pump'); },
      lamp: h => { h.run(0.2); if (h.out('Q_RemoteLamp')) return 'Lamp on in Local'; h.select('Mode', 1).run(0.2); return fail(h.out('Q_RemoteLamp'), 'Lamp off in Remote'); },
    },
  },
  X03: { minutes: 14, powerUpOK: true, tabs: ['trend'],
    layout: { components: [C('t1', 'tank', 'T1', 0.3, 0.4, { capacity: 300, level: 30 }), C('fv', 'valve', 'Fill', -1, 0.4, { from: '@supply', to: 't1', flow: 300 }),
      C('ov', 'valve', 'Out', 1.6, 0.4, { from: 't1', to: '@drain', flow: 150 }), C('sw', 'selector', 'Demand', -1.2, -1.2, { positions: '2', labels: 'OFF,ON' }), C('sl', 'pilot', 'SPLimit', -0.4, -1.2, { color: 'amber' })] },
    sensors: [AI('AI_Level', 't1.level', 0, 100, { noise: 0.2 }), DI('I_Demand_P1', 'sw.p1')],
    st: { starter: ST('(* HMI setpoint *)\nVAR\n  Filling : BOOL;\nEND_VAR\nQ_Out_Open := I_Demand_P1;   (* given *)\n\n', VG('  HMI_SP : REAL := 50.0;\n  SP     : REAL;')),
      solution: ST('VAR\n  Filling : BOOL;\nEND_VAR\nQ_Out_Open := I_Demand_P1;\nSP := LIMIT(20.0, HMI_SP, 80.0);\nQ_SPLimit := HMI_SP <> SP;\nIF AI_Level <= SP - 2.0 THEN Filling := TRUE; ELSIF AI_Level >= SP + 2.0 THEN Filling := FALSE; END_IF;\nQ_Fill_Open := Filling;\n', VG('  HMI_SP : REAL := 50.0;\n  SP     : REAL;')) },
    ld: { starter: LDU('  HMI_SP  : REAL := 50.0;\n  SP      : REAL;\n  Filling : BOOL;', [R('Given: outlet follows demand', [[NO('I_Demand_P1')]], [O('COIL', 'Q_Out_Open')])]),
      solution: LDU('  HMI_SP  : REAL := 50.0;\n  SP      : REAL;\n  Filling : BOOL;\n  Lo      : REAL;\n  Hi      : REAL;', [
        R('Given: outlet follows demand', [[NO('I_Demand_P1')]], [O('COIL', 'Q_Out_Open')]),
        R('Take the HMI value…', [], [O('MOV', 'HMI_SP', 'SP')]),
        R('… clamp low', [[CMP('HMI_SP', '<', '20.0')]], [O('MOV', '20.0', 'SP')]),
        R('… clamp high', [[CMP('HMI_SP', '>', '80.0')]], [O('MOV', '80.0', 'SP')]),
        R('Tell the HMI', [[CMP('HMI_SP', '<>', 'SP')]], [O('COIL', 'Q_SPLimit')]),
        R('Deadband ±2 %', [], [O('SUB', 'SP', '2.0', 'Lo'), O('ADD', 'SP', '2.0', 'Hi')]),
        R('', [[CMP('AI_Level', '<=', 'Lo')]], [O('SET', 'Filling')]),
        R('', [[CMP('AI_Level', '>=', 'Hi')]], [O('RST', 'Filling')]),
        R('', [[NO('Filling')]], [O('COIL', 'Q_Fill_Open')])]) },
    needs: { clamped: 'track' },
    checks: {
      track: h => { h.write('HMI_SP', 60).select('Demand', 1).run(90); return fail(h.always(() => { const l = h.sig('t1.level'); return l > 55 && l < 65; }, 120), `Level ${h.sig('t1.level').toFixed(1)} %`); },
      hi: h => { h.write('HMI_SP', 95).run(0.3); return fail(near(h.tag('SP'), 80, 0.01) && h.out('Q_SPLimit'), `SP = ${h.tag('SP')}`); },
      lo: h => { h.write('HMI_SP', 5).run(0.3); if (!near(h.tag('SP'), 20, 0.01) || !h.out('Q_SPLimit')) return `SP = ${h.tag('SP')}`; h.write('HMI_SP', 40).run(0.3); return fail(near(h.tag('SP'), 40, 0.01) && !h.out('Q_SPLimit'), 'SP not 40 or lamp still on'); },
      clamped: h => { h.write('HMI_SP', 150).run(120); return fail(h.sig('t1.level') < 86, `Level ${h.sig('t1.level').toFixed(1)} %`); },
    },
  },
  X04: { minutes: 30, capstone: true, tabs: ['trend'],
    layout: { components: [C('t1', 'tank', 'T1', 0.3, 0.4, { capacity: 300, level: 30 }), C('p1', 'pump', 'P1', -1.1, 0.5, { from: '@supply', to: 't1', flow: 300 }),
      C('ov', 'valve', 'Out', 1.6, 0.4, { from: 't1', to: '@drain', flow: 150 }), C('md', 'selector', 'Mode', -1.9, -1.2, { positions: '2', labels: 'LOCAL,REMOTE' }),
      C('st', 'pushbutton', 'Start', -1.2, -1.2, { color: 'green' }), C('sp', 'pushbutton', 'Stop', -0.6, -1.2, { color: 'red' }),
      C('dm', 'selector', 'Demand', 0.1, -1.2, { positions: '2', labels: 'OFF,ON' }), C('al', 'pilot', 'AutoLamp', 0.8, -1.2, { color: 'green' })] },
    sensors: [AI('AI_Level', 't1.level', 0, 100, { noise: 0.2 }), DI('I_Mode_P1', 'md.p1'), DI('I_Start', 'st.pressed'), DI('I_Stop', 'sp.pressed', 'NC'), DI('I_Demand_P1', 'dm.p1')],
    st: { starter: ST('(* remote pump station *)\nVAR\n  Auto    : BOOL;\n  Filling : BOOL;\nEND_VAR\nQ_Out_Open := I_Demand_P1;   (* given *)\n\n', VG('  HMI_Start : BOOL;\n  HMI_Stop  : BOOL;\n  HMI_SP    : REAL := 50.0;\n  SP        : REAL;\n  Status    : INT;')),
      solution: ST(`VAR
  Auto    : BOOL;
  Filling : BOOL;
END_VAR
Q_Out_Open := I_Demand_P1;
IF (I_Start AND NOT I_Mode_P1) OR (HMI_Start AND I_Mode_P1) THEN Auto := TRUE; END_IF;
IF NOT I_Stop OR (HMI_Stop AND I_Mode_P1) THEN Auto := FALSE; END_IF;
HMI_Start := FALSE;
HMI_Stop := FALSE;
SP := LIMIT(20.0, HMI_SP, 80.0);
IF AI_Level <= SP - 3.0 THEN Filling := TRUE; ELSIF AI_Level >= SP + 3.0 THEN Filling := FALSE; END_IF;
Q_P1_Run := Auto AND Filling;
Q_AutoLamp := Auto;
IF Q_P1_Run THEN Status := 2; ELSIF Auto THEN Status := 1; ELSE Status := 0; END_IF;
`, VG('  HMI_Start : BOOL;\n  HMI_Stop  : BOOL;\n  HMI_SP    : REAL := 50.0;\n  SP        : REAL;\n  Status    : INT;')) },
    ld: { starter: LDU('  HMI_Start : BOOL;\n  HMI_Stop  : BOOL;\n  HMI_SP    : REAL := 50.0;\n  SP        : REAL;\n  Status    : INT;\n  Auto      : BOOL;\n  Filling   : BOOL;', [R('Given: outlet follows demand', [[NO('I_Demand_P1')]], [O('COIL', 'Q_Out_Open')])]),
      solution: LDU('  HMI_Start : BOOL;\n  HMI_Stop  : BOOL;\n  HMI_SP    : REAL := 50.0;\n  SP        : REAL;\n  Status    : INT;\n  Auto      : BOOL;\n  Filling   : BOOL;\n  Lo        : REAL;\n  Hi        : REAL;', [
        R('Given: outlet follows demand', [[NO('I_Demand_P1')]], [O('COIL', 'Q_Out_Open')]),
        R('Enable: panel in Local, SCADA in Remote', [[NO('I_Start'), NC('I_Mode_P1')], [NO('HMI_Start'), NO('I_Mode_P1')]], [O('SET', 'Auto')]),
        R('Disable: panel Stop always, SCADA in Remote', [[NC('I_Stop')], [NO('HMI_Stop'), NO('I_Mode_P1')]], [O('RST', 'Auto')]),
        R('Clear SCADA commands', [], [O('RST', 'HMI_Start'), O('RST', 'HMI_Stop')]),
        R('Validated setpoint', [], [O('MOV', 'HMI_SP', 'SP')]),
        R('', [[CMP('HMI_SP', '<', '20.0')]], [O('MOV', '20.0', 'SP')]),
        R('', [[CMP('HMI_SP', '>', '80.0')]], [O('MOV', '80.0', 'SP')]),
        R('Deadband ±3 %', [], [O('SUB', 'SP', '3.0', 'Lo'), O('ADD', 'SP', '3.0', 'Hi')]),
        R('', [[CMP('AI_Level', '<=', 'Lo')]], [O('SET', 'Filling')]),
        R('', [[CMP('AI_Level', '>=', 'Hi')]], [O('RST', 'Filling')]),
        R('Pump', [[NO('Auto'), NO('Filling')]], [O('COIL', 'Q_P1_Run')]),
        R('', [[NO('Auto')]], [O('COIL', 'Q_AutoLamp')]),
        R('Status: last rung wins', [], [O('MOV', '0', 'Status')]),
        R('', [[NO('Auto')]], [O('MOV', '1', 'Status')]),
        R('', [[NO('Q_P1_Run')]], [O('MOV', '2', 'Status')])]) },
    needs: { stale: 'remote' },
    checks: {
      local: h => { h.tap('Start').select('Demand', 1).run(60); if (!h.out('Q_AutoLamp')) return 'Auto not enabled'; return fail(h.always(() => near(h.sig('t1.level'), 50, 6), 90), `Level ${h.sig('t1.level').toFixed(1)} %`); },
      remote: h => { h.select('Mode', 1).tap('Start').run(0.3); if (h.out('Q_AutoLamp')) return 'Panel Start worked in Remote'; h.write('HMI_Start', true).run(0.3); if (!h.out('Q_AutoLamp')) return 'HMI_Start did not enable Auto'; h.write('HMI_Stop', true).run(0.3); return fail(!h.out('Q_AutoLamp'), 'HMI_Stop did not disable Auto'); },
      stale: h => { h.write('HMI_Start', true).run(1).select('Mode', 1).run(1); if (h.out('Q_AutoLamp')) return 'Stale HMI_Start enabled Auto'; h.write('HMI_Start', true).run(0.5).tap('Stop'); return fail(!h.out('Q_AutoLamp') && !h.out('Q_P1_Run'), 'Panel Stop did not disable Auto'); },
      sp: h => { h.write('HMI_SP', 95).tap('Start').run(120); return fail(near(h.tag('SP'), 80, 0.01) && h.sig('t1.level') < 86, `SP ${h.tag('SP')}, level ${h.sig('t1.level').toFixed(1)} %`); },
      status: h => { h.run(0.3); if (h.tag('Status') !== 0) return `Status ${h.tag('Status')} when off`; h.tap('Start').run(0.5); if (h.tag('Status') !== 2) return `Status ${h.tag('Status')} while pumping`; h.until(() => !h.out('Q_P1_Run'), 60); h.run(0.3); return fail(h.tag('Status') === 1, `Status ${h.tag('Status')} while waiting`); },
    },
  },
};

module.exports = { MACHINES };
