'use strict';
/* Ready-made HMI screens for the lessons that are about an operator screen (800 × 480) */
const w = (type, x, y, wd, h, o) => Object.assign({ id: `l${x}_${y}`, type, x, y, w: wd, h }, o);
const title = label => w('label', 20, 12, 760, 44, { label, size: 24 });
const startStop = (x, y) => [w('button', x, y, 200, 80, { tag: 'HMI_Start', label: 'START', color: 'green' }), w('button', x, y + 100, 200, 80, { tag: 'HMI_Stop', label: 'STOP', color: 'red' })];
const SCREENS = {
  X01: [title('MOTOR M1'), ...startStop(40, 90), w('motor', 320, 90, 180, 180, { tag: 'I_M1_Running', label: 'M1 (feedback)' }),
    w('value', 560, 90, 200, 80, { tag: 'Status', label: 'Status', dec: 0 }), w('label', 560, 185, 220, 90, { label: '0 stopped · 1 running · 2 overload', size: 15 })],
  X03: [title('TANK T1'), w('bar', 40, 80, 120, 360, { tag: 'AI_Level', label: 'Level', min: 0, max: 100, unit: '%', vert: true, color: 'blue' }),
    w('setpoint', 220, 90, 220, 90, { tag: 'HMI_SP', label: 'Setpoint (tap to type)', unit: '%', dec: 0 }), w('value', 220, 210, 220, 80, { tag: 'SP', label: 'SP in use', unit: '%', dec: 0 }),
    w('lamp', 220, 320, 220, 60, { tag: 'Q_SPLimit', label: 'Setpoint limited', color: 'amber' }), w('valve', 520, 90, 200, 160, { tag: 'Q_Fill_Open', label: 'Fill' })],
  X02: [title('PUMP P1 — CONTROL ROOM'), ...startStop(40, 90), w('motor', 320, 90, 180, 180, { tag: 'Q_P1_Run', label: 'P1' }), w('lamp', 560, 90, 200, 60, { tag: 'I_Mode_P1', label: 'Remote', color: 'blue' })],
  X04: [title('REMOTE PUMP STATION'), w('bar', 40, 80, 120, 360, { tag: 'AI_Level', label: 'Level', min: 0, max: 100, unit: '%', vert: true, color: 'blue' }),
    w('setpoint', 200, 90, 200, 80, { tag: 'HMI_SP', label: 'Setpoint (tap to type)', unit: '%', dec: 0 }), w('value', 200, 190, 200, 80, { tag: 'SP', label: 'SP in use', unit: '%', dec: 0 }),
    w('value', 200, 290, 200, 80, { tag: 'Status', label: 'Status', dec: 0 }), w('label', 200, 385, 240, 60, { label: '0 off · 1 waiting · 2 pumping', size: 14 }),
    ...startStop(560, 90), w('lamp', 560, 290, 200, 50, { tag: 'Q_AutoLamp', label: 'Auto', color: 'green' }), w('lamp', 560, 350, 200, 50, { tag: 'I_Mode_P1', label: 'Remote', color: 'blue' }), w('motor', 430, 90, 110, 120, { tag: 'Q_P1_Run', label: 'P1' })],
};
module.exports = { SCREENS };
