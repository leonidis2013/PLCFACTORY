'use strict';
/* PLCFACTORY Ladder Diagram editor + online power-flow view.
   Rung = { comment, rows:[[contact…]…] (parallel branches of series contacts), outs:[output…] } */
const LDE = (() => {
  const IN = [['NO', 'XIC  Examine if closed (NO)  —] [—'], ['NC', 'XIO  Examine if open (NC)  —]/[—'], ['P', 'OSR  Rising edge  —]P[—'], ['N', 'OSF  Falling edge  —]N[—'], ['ONS', 'One-shot  —[ONS]—  (storage bit)'], ['CMP', 'Compare  A ? B']];
  const OUT = [['COIL', 'OTE  Output energize  —( )—'], ['NCOIL', 'OTE/  Negated output  —(/)—'], ['SET', 'OTL  Output latch  —(L)—'], ['RST', 'OTU  Output unlatch  —(U)—'],
    ['TON', 'TON on-delay timer'], ['TOF', 'TOF off-delay timer'], ['RTO', 'RTO retentive timer'], ['TP', 'TP pulse timer'], ['CTU', 'CTU up counter'], ['CTD', 'CTD down counter'], ['RES', 'RES reset timer/counter'],
    ['MOV', 'MOV move'], ['ADD', 'ADD'], ['SUB', 'SUB'], ['MUL', 'MUL'], ['DIV', 'DIV'], ['BSL', 'BSL shift register left'], ['BSR', 'BSR shift register right'], ['ST', 'ST statement']];
  const OPS = ['=', '<>', '>', '>=', '<', '<='];
  const FIELDS = {
    NO: [['a', 'Tag']], NC: [['a', 'Tag']], P: [['a', 'Tag']], N: [['a', 'Tag']], ONS: [['a', 'Storage bit (a BOOL used only here)']], CMP: [['a', 'A'], ['op', 'Compare'], ['b', 'B']],
    COIL: [['a', 'Tag']], NCOIL: [['a', 'Tag']], SET: [['a', 'Tag']], RST: [['a', 'Tag']],
    TON: [['a', 'Timer (TON variable)'], ['b', 'Preset PT']], TOF: [['a', 'Timer (TOF variable)'], ['b', 'Preset PT']], TP: [['a', 'Timer (TP variable)'], ['b', 'Preset PT']], RTO: [['a', 'Timer (RTO variable)'], ['b', 'Preset PT']],
    CTU: [['a', 'Counter (CTU variable)'], ['b', 'Preset PV']], CTD: [['a', 'Counter (CTD variable)'], ['b', 'Preset PV']], RES: [['a', 'Timer/counter to reset']],
    MOV: [['a', 'Source'], ['b', 'Destination']], ADD: [['a', 'A'], ['b', 'B'], ['c', 'Dest = A + B']], SUB: [['a', 'A'], ['b', 'B'], ['c', 'Dest = A − B']],
    MUL: [['a', 'A'], ['b', 'B'], ['c', 'Dest = A × B']], DIV: [['a', 'A'], ['b', 'B'], ['c', 'Dest = A ÷ B']],
    BSL: [['a', 'Array'], ['b', 'Value shifted in (bit / record)']], BSR: [['a', 'Array'], ['b', 'Value shifted in (bit / record)']], ST: [['a', 'ST statement']],
  };
  const debounce2 = (fn, ms) => { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; };
  const isBox = t => !['NO', 'NC', 'P', 'N', 'ONS', 'COIL', 'NCOIL', 'SET', 'RST'].includes(t);
  let host, pou, opts, sel = null, shown = null, errRung = 0;

  const lval = n => (opts && opts.val ? opts.val(n) : App.val(n));
  const isTmr = t => ['TON', 'TOF', 'TP', 'RTO'].includes(t);
  /** operands of an instruction: [key, label]; an AOI's come from its parameters (key 'args.Name') */
  const fieldsOf = el => el.t === 'AOI' ? [['a', 'Instance']].concat(opts.params(el.b).map(p => ['args.' + p.name, `${p.name} : ${p.type}${p.dir === 'out' ? ' → out' : p.dir === 'io' ? ' ⇄ InOut' : ''}`])) : FIELDS[el.t] || [];
  const gv = (el, k) => (k.startsWith('args.') ? (el.args || {})[k.slice(5)] : el[k]);
  const sv = (el, k, v) => { if (k.startsWith('args.')) { (el.args = el.args || {})[k.slice(5)] = v; if (!v) delete el.args[k.slice(5)]; } else el[k] = v; };
  const truthy = v => v === true || (typeof v === 'number' && v !== 0);
  function value(expr) {
    if (expr === undefined || expr === null || expr === '') return undefined;
    const s = String(expr).trim();
    if (/^[+-]?\d+(\.\d+)?$/.test(s)) return parseFloat(s);
    if (/^TRUE$/i.test(s)) return true; if (/^FALSE$/i.test(s)) return false;
    const m = /^T#(\d+(?:\.\d+)?)(ms|s|m)$/i.exec(s);
    if (m) return parseFloat(m[1]) * ({ ms: 1, s: 1000, m: 60000 }[m[2].toLowerCase()]);
    return lval(s);
  }
  function contactState(el) {
    const v = value(el.a);
    switch (el.t) {
      case 'NO': return v === undefined ? null : truthy(v);
      case 'NC': return v === undefined ? null : !truthy(v);
      case 'P': case 'N': return v === undefined ? null : truthy(v);       // show the variable; edge lasts one scan
      case 'CMP': {
        const a = value(el.a), b = value(el.b);
        if (a === undefined || b === undefined) return null;
        const x = +a, y = +b;
        return { '=': x === y, '<>': x !== y, '>': x > y, '>=': x >= y, '<': x < y, '<=': x <= y }[el.op];
      }
    }
    return null;
  }
  const esc2 = s => esc(s == null ? '' : s);

  function sym(el) {
    const t = el.t;
    const w = (inner, wide) => `<svg viewBox="0 0 ${wide || 64} 30" class="sym"><line x1="0" y1="15" x2="${(wide || 64)}" y2="15" class="wire"/>${inner}</svg>`;
    switch (t) {
      case 'NO': return w('<rect x="22" y="3" width="20" height="24" class="gap"/><line x1="24" y1="4" x2="24" y2="26" class="bar"/><line x1="40" y1="4" x2="40" y2="26" class="bar"/>');
      case 'NC': return w('<rect x="22" y="3" width="20" height="24" class="gap"/><line x1="24" y1="4" x2="24" y2="26" class="bar"/><line x1="40" y1="4" x2="40" y2="26" class="bar"/><line x1="27" y1="26" x2="37" y2="4" class="bar"/>');
      case 'ONS': return w('<rect x="14" y="5" width="36" height="20" rx="2" class="gap" style="stroke:var(--text);stroke-width:1.5"/><text x="32" y="19.5" class="lt" style="font-size:10px">ONS</text>');
      case 'P': case 'N': return w(`<rect x="22" y="3" width="20" height="24" class="gap"/><line x1="24" y1="4" x2="24" y2="26" class="bar"/><line x1="40" y1="4" x2="40" y2="26" class="bar"/><text x="32" y="20" class="lt">${t}</text>`);
      case 'COIL': case 'NCOIL': case 'SET': case 'RST': {
        const l = { COIL: '', NCOIL: '/', SET: 'L', RST: 'U' }[t];
        return w(`<rect x="18" y="3" width="28" height="24" class="gap"/><path d="M25 4 Q18 15 25 26 M39 4 Q46 15 39 26" class="bar" fill="none"/><text x="32" y="20" class="lt">${l}</text>`);
      }
    }
    return '';
  }
  const shown1 = v => v === undefined ? '' : typeof v === 'boolean' ? (v ? '1' : '0') : typeof v === 'string' ? v : (+v).toFixed(Number.isInteger(+v) ? 0 : 2);
  const fmtv = v => v === undefined ? '—' : typeof v === 'string' ? v : typeof v === 'boolean' ? (v ? '1' : '0') : (+v).toFixed(Number.isInteger(+v) ? 0 : 2);
  const opVal = x => { const t = String(x || '').trim(); if (!t) return undefined; if (/^-?\d+(\.\d+)?$/.test(t)) return +t; return lval(t); };
  function liveText(el) {
    if (!el.a) return '—';
    if (isTmr(el.t)) { const et = lval(el.a + '.ET'), q = lval(el.a + '.Q'); return et === undefined ? 'not in PLC yet' : `Accum ${(et / 1000).toFixed(1)} s · DN ${q ? 1 : 0}`; }
    if (['CTU', 'CTD'].includes(el.t)) { const cv = lval(el.a + '.CV'), pv = lval(el.a + '.PV'), q = lval(el.a + '.Q'); return cv === undefined ? 'not in PLC yet' : `Accum ${cv} / ${pv !== undefined ? pv : el.b} · DN ${q ? 1 : 0}`; }
    if (el.t === 'CMP') return `${fmtv(opVal(el.a))} ${el.op || '='} ${fmtv(opVal(el.b))}`;
    return '';
  }
  const LOGIX = { NO: 'XIC — Examine If Closed', NC: 'XIO — Examine If Open', P: 'OSR — rising edge', N: 'OSF — falling edge', ONS: 'ONS — One Shot', COIL: 'OTE — Output Energize', NCOIL: 'OTE (negated)', SET: 'OTL — Output Latch', RST: 'OTU — Output Unlatch' };
  const BOXN = { TON: 'Timer On Delay', TOF: 'Timer Off Delay', RTO: 'Retentive Timer On', TP: 'Pulse Timer', CTU: 'Count Up', CTD: 'Count Down', RES: 'Reset', MOV: 'Move', ADD: 'Add', SUB: 'Subtract', MUL: 'Multiply', DIV: 'Divide', BSL: 'Bit Shift Left', BSR: 'Bit Shift Right', CMP: 'Compare', ST: 'Structured Text' };
  let still = false;         // drawing a picture of a rung, not a live one
  function boxHtml(el) {
    const f = fieldsOf(el);
    let rows = '';
    if (el.t === 'CMP') rows = `<div class="bx-l">${esc2(el.a || '?')}</div><div class="bx-op">${esc2(el.op || '=')}</div><div class="bx-l">${esc2(el.b || '?')}</div>`;
    else rows = f.map(([k, lab]) => `<div class="bx-r"><span>${esc2(lab.split(' ')[0])}</span><b>${esc2(gv(el, k) || (el.t === 'AOI' && k !== 'a' ? '–' : '?'))}</b></div>`).join('');
    // live row is always present so it starts updating as soon as the instance exists in the PLC
    const live = !still && (isTmr(el.t) || ['CTU', 'CTD', 'CMP'].includes(el.t)) ? `<div class="bx-live">${liveText(el)}</div>` : '';
    const bits = isTmr(el.t) || ['CTU', 'CTD'].includes(el.t) ? '<div class="bx-bits"><span class="en">EN</span><span class="dn">DN</span></div>' : '';
    return `<div class="bx"><div class="bx-t"><b>${el.t === 'AOI' ? esc2(el.b) : el.t}</b><small>${el.t === 'AOI' ? 'Add-On' : BOXN[el.t] || ''}</small></div>${rows}${live}${bits}</div>`;
  }
  function elHtml(el, r, row, i, kind) {
    const id = `${r}:${row}:${i}`;
    const selc = (sel === id ? ' sel' : '') + (String(el.a || '').trim() ? '' : ' todo');
    if (isBox(el.t)) return `<div class="el box ${el.t}${selc}" data-id="${id}" data-k="${kind}" title="${String(el.a || '').trim() ? '' : 'Needs a tag'}">${boxHtml(el)}</div>`;
    return `<div class="el ${el.t}${selc}" data-id="${id}" data-k="${kind}" title="${String(el.a || '').trim() ? LOGIX[el.t] || '' : 'Needs a tag'}"><div class="op">${esc2(el.a || '???')}</div>${sym(el)}<div class="lv"></div></div>`;
  }

  /** read-only drawing of rungs with the editor's own symbols (lesson examples, reference programs) */
  function figure(rungs) {
    const s0 = sel, o0 = opts; sel = null; still = true; opts = Object.assign({ params: () => [] }, opts);
    try {
      return `<div class="ldfig">${rungs.map(rg => { const rows = rg.rows || [], outs = rg.outs || [];
        return `<div class="rung">${rg.comment ? `<div class="rhead"><span class="rc">${esc2(rg.comment)}</span></div>` : ''}<div class="rbody"><div class="rail"></div>
          <div class="rin${rows.length > 1 ? ' par' : ''}">${rows.map(row => `<div class="lrow">${row.map(e => elHtml(e, 'f', 0, 0, 'in')).join('<span class="wseg"></span>')}<span class="wseg fill"></span></div>`).join('') || '<div class="lrow"><span class="wseg fill"></span></div>'}</div>
          ${(rg.post || []).length ? `<div class="rpost lrow">${rg.post.map(e => '<span class="wseg"></span>' + elHtml(e, 'f', 0, 0, 'in')).join('')}</div>` : ''}<span class="wseg mid"></span>
          <div class="rout${outs.length > 1 ? ' par' : ''}">${outs.map(e => `<div class="lrow o">${elHtml(e, 'f', 0, 0, 'out')}<span class="wseg fill"></span></div>`).join('')}</div><div class="rail r"></div></div></div>`; }).join('')}</div>`;
    } finally { sel = s0; still = false; opts = o0; }
  }

  function render() {
    if (!host) return;
    const ed = opts.editable;
    const rungs = pou.rungs || (pou.rungs = []);
    const sx = [...host.querySelectorAll('.rbody')].map(b => b.scrollLeft);     // phones scroll each rung sideways
    host.innerHTML = `<datalist id="ldTags">${opts.tagNames().map(n => `<option value="${esc2(n)}">`).join('')}</datalist>` +
      rungs.map((rg, r) => `<div class="rung${errRung === r + 1 ? ' err' : ''}" data-r="${r}">
        <div class="rhead"><span class="rn">${String(r + 1).padStart(3, '0')}</span>
          ${ed ? `<input class="rc" data-r="${r}" value="${esc2(rg.comment)}" placeholder="Rung comment…">` : `<span class="rc">${esc2(rg.comment)}</span>`}
          ${ed ? `<button class="rmore" data-a="tools" title="Move, copy or delete this rung" aria-label="Move, copy or delete this rung">⋯</button><span class="rtools"><button data-a="up" title="Move up">↑</button><button data-a="down" title="Move down">↓</button><button data-a="dup" title="Duplicate">⧉</button><button data-a="del" title="Delete rung" class="danger">✕</button></span>` : ''}
        </div>
        <div class="rbody">
          <div class="rail"></div>
          <div class="rin${(rg.rows || []).length > 1 ? ' par' : ''}">
            ${(rg.rows || []).map((row, j) => `<div class="lrow" data-row="${j}">${row.map((el, i) => elHtml(el, r, j, i, 'in')).join('<span class="wseg"></span>')}
              <span class="wseg fill"></span>${ed ? `<button class="add" data-a="addc" data-row="${j}" title="Add contact">＋</button>${(rg.rows.length > 1) ? `<button class="add" data-a="delrow" data-row="${j}" title="Remove branch">−</button>` : ''}` : ''}</div>`).join('') || '<div class="lrow"><span class="wseg fill"></span></div>'}
            ${ed ? `<button class="addb" data-a="addrow">＋ branch</button>` : ''}
          </div>
          ${((rg.post || []).length || (ed && (rg.rows || []).length > 1)) ? `<div class="rpost lrow">${(rg.post || []).map((el, i) => '<span class="wseg"></span>' + elHtml(el, r, 'p', i, 'in')).join('')}${ed ? `<button class="add" data-a="addpost" title="Add a contact in series after the branches">＋</button>` : ''}</div>` : ''}
          <span class="wseg mid"></span>
          <div class="rout${(rg.outs || []).length > 1 ? ' par' : ''}">
            ${(rg.outs || []).map((el, i) => `<div class="lrow o">${elHtml(el, r, 'o', i, 'out')}<span class="wseg fill"></span></div>`).join('')}
            ${ed ? `<button class="addb" data-a="addout">＋ output</button>` : ''}
          </div>
          <div class="rail r"></div>
        </div>
        ${sel && sel.startsWith(r + ':') ? propsHtml(r) : ''}
      </div>`).join('') +
      (ed ? `<div class="row" style="margin:8px 0"><button data-a="addrung" class="primary">＋ Rung</button><span class="muted small">Click or tap an element to edit it. Branches are OR'ed; contacts in a branch are AND'ed.</span></div>` : '');
    host.querySelectorAll('.rbody').forEach((b, i) => { if (sx[i]) b.scrollLeft = sx[i]; });
    if (sel !== shown) { shown = sel; if (sel && phone()) reveal(); }
    bind();
    update();
  }
  function getElSafe() { try { const g = sel && getEl(sel); return !!(g && g.list && g.list[g.i]); } catch (e) { return false; } }
  function getEl(id) {
    const [r, row, i] = id.split(':');
    const rg = pou.rungs[+r];
    if (!rg) return null;
    if (row === 'p') return { list: rg.post || (rg.post = []), i: +i, kind: 'in', rg, post: true };
    return row === 'o' ? { list: rg.outs, i: +i, kind: 'out', rg } : { list: rg.rows[+row], i: +i, kind: 'in', rg, row: +row };
  }
  function propsHtml(r) {
    const g = getEl(sel); if (!g) return '';
    const el = g.list[g.i]; if (!el) return '';
    const types = g.kind === 'in' ? IN : OUT.concat((opts.aois ? opts.aois() : []).map(n => ['AOI:' + n, `${n} (Add-On Instruction)`])), tv = el.t === 'AOI' ? 'AOI:' + el.b : el.t;
    if (!types.some(x => x[0] === tv)) types.push([tv, `${el.b || el.t} (missing)`]);
    const fields = fieldsOf(el).map(([k, lab]) => k === 'op'
      ? `<label>${lab}<select data-f="op">${OPS.map(o => `<option ${el.op === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`
      : `<label>${lab}<input data-f="${k}" list="ldTags" value="${esc2(gv(el, k))}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>`).join('');
    return `<div class="ldprops">${phone() ? pickHtml(g, el, types, tv) : ''}<label class="insel">Instruction<select data-f="t">${types.map(([v, l]) => `<option value="${v}" ${tv === v ? 'selected' : ''}>${esc2(l)}</option>`).join('')}</select></label>
      ${fields}${newTagHtml(el)}<div class="row"><button data-p="left" title="Move left/up">◀</button><button data-p="right" title="Move right/down">▶</button><button data-p="del" class="danger">Delete</button>${String(el.a || '').trim() && opts.find ? '<button data-p="xref" title="Every place this tag is used">Where used</button>' : ''}<button data-p="close">Done</button></div></div>`;
  }
  /* ---- phones: choose instruction and tag by tapping instead of typing ---- */
  const phone = () => document.documentElement.classList.contains('phone');
  const SHORT = { NO: '] [ XIC', NC: ']/[ XIO', P: 'OSR ↑', N: 'OSF ↓', COIL: '( ) OTE', NCOIL: '(/) OTE', SET: '(L) OTL', RST: '(U) OTU' };
  const BITS = ['NO', 'NC', 'P', 'N', 'ONS', 'COIL', 'NCOIL', 'SET', 'RST'], FBT = ['TON', 'TOF', 'TP', 'RTO', 'CTU', 'CTD'];
  let field = null;            // operand the next tapped tag goes into
  /** tags that fit an operand, the likely ones first */
  function fitting(g, el, k) {
    const type = n => (S.info.tags.find(t => t.name.toUpperCase() === n.toUpperCase()) || {}).type, out = g.kind === 'out', want = BITS.includes(el.t) ? 'bit' : FBT.includes(el.t) || el.t === 'RES' ? 'fb' : 'num';
    const seen = new Set(), list = [];
    const add = (n, ty) => { const N = n.toUpperCase(); if (seen.has(N) || /^(FirstScan|ScanCount|S:.*)$/i.test(n)) return; seen.add(N); list.push([n, ty]); };
    const all = opts.tagNames().map(n => [n, type(n)]).concat((opts.drafts ? opts.drafts() : []).map(([n, t]) => [n, t]));
    const isFb = t => FBT.includes(t);
    if (want === 'fb') { if (k !== 'a') return []; all.filter(([, t]) => (el.t === 'RES' ? isFb(t) : t === el.t)).forEach(x => add(...x)); return list; }
    if (want === 'bit') { all.filter(([n, t]) => t === 'BOOL' && !n.includes('.') && !(out && /^I_/.test(n))).forEach(x => add(...x)); if (!out) all.filter(([, t]) => isFb(t)).forEach(([n]) => add(n + '.DN', 'BOOL')); }
    else all.filter(([n, t]) => ['INT', 'DINT', 'SINT', 'REAL'].includes(t) && !n.includes('.') && !((el.t === 'MOV' ? k === 'b' : k === 'c') && /^AI_/.test(n))).forEach(x => add(...x));
    const rank = n => (/^Q_|^AO_/.test(n) ? (out ? 0 : 2) : /^I_|^AI_/.test(n) ? 0 : 1);
    return list.map((x, i) => [x, rank(x[0]), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(x => x[0]);
  }
  function pickHtml(g, el, types, tv) {
    const F = fieldsOf(el).map(x => x[0]).filter(k => k !== 'op');
    if (!F.includes(field)) field = F.find(k => !String(gv(el, k) || '').trim()) || F[0];
    const tags = el.t === 'ST' ? [] : fitting(g, el, field), cur = String(gv(el, field) || '').toUpperCase(), lab = (fieldsOf(el).find(x => x[0] === field) || [, ''])[1];
    return `<div class="pick ins" role="group" aria-label="Instruction">${types.map(([v, l]) => `<button data-ins="${esc2(v)}" class="${v === tv ? 'on' : ''}" title="${esc2(l)}">${esc2(SHORT[v] || v.replace('AOI:', ''))}</button>`).join('')}</div>
      <div class="insname">${esc2(LOGIX[el.t] || BOXN[el.t] || el.b || el.t)}</div>
      ${tags.length ? `<div class="pickh">${F.length > 1 ? `Tap a tag for “${esc2(lab.replace(/ \(.*/, ''))}”` : 'Tap a tag'}</div><div class="pick tags" role="group" aria-label="Tags">${tags.map(([n]) => `<button data-tg="${esc2(n)}" class="${n.toUpperCase() === cur ? 'on' : ''}">${esc2(n)}</button>`).join('')}</div>` : ''}`;
  }
  /** after a tag is chosen, go to the next empty instruction of the rung */
  function nextEmpty(id) {
    const r = id.split(':')[0], rg = pou.rungs[+r], ids = [];
    (rg.rows || []).forEach((row, j) => row.forEach((e, i) => ids.push([`${r}:${j}:${i}`, e]))); (rg.post || []).forEach((e, i) => ids.push([`${r}:p:${i}`, e])); (rg.outs || []).forEach((e, i) => ids.push([`${r}:o:${i}`, e]));
    const f = ids.find(([, e]) => !String(e.a || '').trim()); return f ? f[0] : id;
  }
  /** keep the selected instruction in view above the sheet */
  function reveal() {
    const e = host.querySelector('.el.sel'), sh = host.querySelector('.ldprops'); if (!e || !sh) return;
    e.scrollIntoView({ block: 'nearest', inline: 'center' });
    const top = document.querySelector('header').getBoundingClientRect().bottom, bot = sh.getBoundingClientRect().top, r = e.closest('.rbody').getBoundingClientRect();
    window.scrollBy(0, (r.height < bot - top ? (r.top + r.bottom) / 2 : (e.getBoundingClientRect().top + e.getBoundingClientRect().bottom) / 2) - (top + bot) / 2);
  }
  /* Undeclared operands get a "create tag" form right in the instruction editor */
  const TYPES = ['BOOL', 'INT', 'DINT', 'REAL', 'STRING', 'TIME', 'TON', 'TOF', 'RTO', 'TP', 'CTU', 'CTD', 'R_TRIG', 'F_TRIG'];
  function guessType(el, k) {
    if (el.t === 'AOI') return k === 'a' ? el.b : (opts.params(el.b).find(p => 'args.' + p.name === k) || {}).type || 'BOOL';
    if ((isTmr(el.t) || ['CTU', 'CTD'].includes(el.t)) && k === 'a') return el.t;
    if (['NO', 'NC', 'P', 'N', 'ONS', 'COIL', 'NCOIL', 'SET', 'RST'].includes(el.t)) return 'BOOL';
    if (el.t === 'CMP' || el.t === 'MOV' || ['ADD', 'SUB', 'MUL', 'DIV'].includes(el.t)) return /\./.test(String(el.a) + String(el.b)) ? 'REAL' : 'INT';
    return 'BOOL';
  }
  function missing(el) {
    if (!opts.isDeclared || el.t === 'ST') return [];
    return fieldsOf(el).filter(([k]) => k !== 'op' && (el.t !== 'RES' || k === 'a') && !((isTmr(el.t) || ['CTU', 'CTD'].includes(el.t)) && k === 'b'))
      .map(([k]) => [k, String(gv(el, k) || '').trim()])
      .filter(([, v]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(v) && !/^(TRUE|FALSE)$/i.test(v) && !opts.isDeclared(v));
  }
  function newTagHtml(el) {
    const m = missing(el); if (!opts.editable || !m.length) return '';
    return m.map(([k, v]) => `<div class="newtag"><span>⚠ <b>${esc2(v)}</b> isn't declared yet.</span>
      <select data-nt-type="${k}">${[...new Set(TYPES.concat(guessType(el, k)))].map(t => `<option ${t === guessType(el, k) ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <button class="primary" data-nt="${k}">Create tag</button><span class="muted small">adds it to ${esc2(opts.where || 'Globals')}</span></div>`).join('');
  }
  function changed() { opts.onChange(); render(); }
  function bind() {
    const ed = opts.editable;
    host.querySelectorAll('.el').forEach(e => e.onclick = ev => { if (!ed) return; ev.stopPropagation(); sel = sel === e.dataset.id ? null : e.dataset.id; field = null; render(); const f = host.querySelector('.ldprops input'); if (f && !f.value && !document.documentElement.classList.contains('phone')) f.focus(); });
    if (!ed) return;
    host.querySelectorAll('.rc').forEach(i => i.oninput = () => { pou.rungs[+i.dataset.r].comment = i.value; opts.onChange(); });
    host.querySelectorAll('[data-a]').forEach(b => b.onclick = ev => {
      ev.stopPropagation();
      const rEl = b.closest('.rung'), r = rEl ? +rEl.dataset.r : -1, rg = pou.rungs[r], a = b.dataset.a;
      if (a === 'tools') { rEl.classList.toggle('tools'); return; }
      field = null;
      if (a === 'addrung') { pou.rungs.push({ comment: '', rows: [[{ t: 'NO', a: '' }]], outs: [{ t: 'COIL', a: '' }] }); sel = `${pou.rungs.length - 1}:0:0`; }
      else if (a === 'up' && r > 0) { [pou.rungs[r - 1], pou.rungs[r]] = [pou.rungs[r], pou.rungs[r - 1]]; sel = null; }
      else if (a === 'down' && r < pou.rungs.length - 1) { [pou.rungs[r + 1], pou.rungs[r]] = [pou.rungs[r], pou.rungs[r + 1]]; sel = null; }
      else if (a === 'dup') { pou.rungs.splice(r + 1, 0, JSON.parse(JSON.stringify(rg))); sel = null; }
      else if (a === 'del') { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Delete?'; return; } pou.rungs.splice(r, 1); sel = null; }
      else if (a === 'addc') { const row = +b.dataset.row; rg.rows[row].push({ t: 'NO', a: '' }); sel = `${r}:${row}:${rg.rows[row].length - 1}`; }
      else if (a === 'delrow') { rg.rows.splice(+b.dataset.row, 1); sel = null; }
      else if (a === 'addpost') { (rg.post = rg.post || []).push({ t: 'NO', a: '' }); sel = `${r}:p:${rg.post.length - 1}`; }
      else if (a === 'addrow') { rg.rows.push([{ t: 'NO', a: '' }]); sel = `${r}:${rg.rows.length - 1}:0`; }
      else if (a === 'addout') { rg.outs.push({ t: 'COIL', a: '' }); sel = `${r}:o:${rg.outs.length - 1}`; }
      changed();
    });
    const pp = host.querySelector('.ldprops');
    if (pp) {
      const g = getEl(sel), el = g.list[g.i];
      pp.onclick = e => e.stopPropagation();
      pp.querySelectorAll('[data-ins]').forEach(b => b.onclick = () => { const s = pp.querySelector('select[data-f="t"]'); field = null; s.value = b.dataset.ins; s.onchange(); });
      pp.querySelectorAll('[data-tg]').forEach(b => b.onclick = () => {
        sv(el, field, b.dataset.tg);
        const F = fieldsOf(el).map(x => x[0]).filter(k => k !== 'op'), empty = F.find(k => !String(gv(el, k) || '').trim());
        if (empty) field = empty; else { sel = nextEmpty(sel); if (getEl(sel).list[getEl(sel).i] !== el) field = null; }
        changed();
      });
      if (phone()) pp.querySelectorAll('input[data-f]').forEach(i => i.addEventListener('focus', () => { field = i.dataset.f; }));
      const on = pp.querySelector('.ins .on'); if (on) on.parentElement.scrollLeft = Math.max(0, on.offsetLeft - 80);
      pp.querySelectorAll('[data-f]').forEach(i => {
        const f = i.dataset.f;
        const apply = () => {
          if (f === 't') { if (i.value.startsWith('AOI:')) { el.t = 'AOI'; el.b = i.value.slice(4); el.a = ''; el.args = {}; delete el.c; } else { if (el.t === 'AOI') { delete el.args; el.a = ''; el.b = ''; } el.t = i.value; } } else sv(el, f, i.value);
          if (f === 't') { if (el.t === 'CMP' && !el.op) el.op = '='; if (isTmr(el.t) && !el.b) el.b = 'T#1s'; if (['CTU', 'CTD'].includes(el.t) && !el.b) el.b = '10'; changed(); }
          else opts.onChange();
        };
        i.onchange = apply; if (i.tagName === 'INPUT') i.oninput = () => { sv(el, f, i.value); opts.onChange(); const op = f === 'a' && host.querySelector(`.el[data-id="${sel}"] .op`); if (op) op.textContent = i.value || '???'; const e = host.querySelector(`.el[data-id="${sel}"]`); if (e && f === 'a') e.classList.toggle('todo', !i.value.trim()); };
        if (i.tagName === 'INPUT') i.onkeydown = e => { if (e.key === 'Enter') { sel = null; changed(); } };
      });
      // refresh only the "create tag" strip — a full re-render here would swallow the click that caused the blur
      const refreshNew = () => {
        pp.querySelectorAll('.newtag').forEach(n => n.remove());
        const html = newTagHtml(el); if (!html) return;
        pp.querySelector('.row:last-child').insertAdjacentHTML('beforebegin', html);
        pp.querySelectorAll('[data-nt]').forEach(b => b.onclick = ev => {
          ev.stopPropagation();
          const k = b.dataset.nt, ty = pp.querySelector(`[data-nt-type="${k}"]`).value;
          opts.declare(String(gv(el, k)).trim(), ty); refreshNew();
        });
      };
      refreshNew();
      pp.querySelectorAll('input[data-f]').forEach(i => i.addEventListener('input', debounce2(refreshNew, 500)));
      pp.querySelectorAll('[data-p]').forEach(b => b.onclick = () => {
        const p = b.dataset.p;
        if (p === 'xref') return opts.find(String(el.a).trim());
        if (p === 'close') sel = null;
        else if (p === 'del') {
          g.list.splice(g.i, 1);
          if (g.kind === 'in' && !g.post && !g.list.length && g.rg.rows.length > 1) g.rg.rows.splice(g.row, 1);
          sel = null;
        } else {
          const j = g.i + (p === 'left' ? -1 : 1);
          if (j >= 0 && j < g.list.length) { [g.list[j], g.list[g.i]] = [g.list[g.i], g.list[j]]; const parts = sel.split(':'); parts[2] = j; sel = parts.join(':'); }
        }
        changed();
      });
    }
  }
  // live power flow (called every frame while visible)
  function update() {
    if (!host || !pou) return;
    const online = !!(S.snap && S.snap.plc === 'RUN');
    host.classList.toggle('online', online);
    host.querySelectorAll('.rung').forEach(rEl => {
      const rg = pou.rungs[+rEl.dataset.r]; if (!rg) return;
      let rungPw = !(rg.rows || []).some(row => row.length);   // empty logic = always true
      rEl.querySelectorAll('.rin .lrow').forEach((rowEl, j) => {
        const row = (rg.rows || [])[j] || [];
        let pw = true;
        rowEl.querySelectorAll('.el').forEach((e, i) => {
          const el = row[i]; if (!el) return;
          const st = contactState(el);
          e.classList.toggle('on', st === true);
          e.classList.toggle('pw', pw && st === true);
          const lv = e.querySelector('.lv');
          if (lv) { const v = value(el.a); lv.textContent = shown1(v); }
          const bl = e.querySelector('.bx-live'); if (bl) { const t = liveText(el); if (bl.textContent !== t) bl.textContent = t; }
          if (el.t === 'P' || el.t === 'N' || el.t === 'ONS') pw = false; else pw = pw && st === true;
        });
        // edges are TRUE for one scan only: trust the generated result instead
        if (row.some(el => el.t === 'P' || el.t === 'N' || el.t === 'ONS')) pw = false;
        rowEl.classList.toggle('pw', pw && row.length > 0);
        if (pw && row.length) rungPw = true;
      });
      // series contacts after the branches
      const post = rg.post || [];
      if (post.length) {
        let pw = rungPw;
        rEl.querySelectorAll('.rpost .el').forEach((e, i) => {
          const el = post[i]; if (!el) return;
          const st = contactState(el);
          e.classList.toggle('on', st === true); e.classList.toggle('pw', pw && st === true);
          const lv = e.querySelector('.lv'); if (lv) { const v = value(el.a); lv.textContent = shown1(v); }
          const bl = e.querySelector('.bx-live'); if (bl) { const t = liveText(el); if (bl.textContent !== t) bl.textContent = t; }
          pw = pw && st === true && el.t !== 'P' && el.t !== 'N' && el.t !== 'ONS';
        });
        rEl.querySelector('.rpost').classList.toggle('pw', rungPw);
        rungPw = pw;
      }
      // outputs: coils show their own tag state, boxes show rung power
      rEl.querySelectorAll('.rout .el').forEach((e, i) => {
        const el = (rg.outs || [])[i]; if (!el) return;
        let st = rungPw;
        if (['COIL', 'SET', 'RST', 'NCOIL'].includes(el.t)) { const v = value(el.a); if (v !== undefined) st = el.t === 'RST' ? !truthy(v) : el.t === 'NCOIL' ? !truthy(v) : truthy(v); }
        e.classList.toggle('on', !!st);
        e.classList.toggle('pw', rungPw);
        const lv = e.querySelector('.lv'); if (lv) { const v = value(el.a); lv.textContent = shown1(v); }
        if (isBox(el.t)) { const bl = e.querySelector('.bx-live'); if (bl) { const t = liveText(el); if (bl.textContent !== t) bl.textContent = t; } }
      });
      rEl.classList.toggle('pw', rungPw);
    });
  }
  function mount(h, p, o) { const same = pou && p && pou.id === p.id; host = h; pou = p; opts = o; if (!same || !getElSafe()) sel = null; errRung = 0; render(); }
  function showError(rung, quiet) {
    errRung = rung || 0;
    if (quiet) { if (host) host.querySelectorAll('.rung').forEach(r => r.classList.toggle('err', +r.dataset.r + 1 === errRung)); return; }   // no re-render: keep focus while typing
    render(); const e = host && host.querySelector('.rung.err'); if (e) e.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  function rerender() { render(); }
  function select(id) { sel = id; shown = null; render(); const e = host && host.querySelector('.el.sel'); if (e) e.scrollIntoView({ block: 'center', inline: 'center' }); }
  function selectedTag() { const g = sel && getEl(sel), el = g && g.list[g.i]; return el ? String(el.a || '') : ''; }
  document.addEventListener('click', e => { if (sel && host && !e.target.closest('.ldprops') && !e.target.closest('.el') && host.contains(e.target)) { sel = null; render(); } });
  return { figure, mount, update, showError, rerender, select, selectedTag };
})();
