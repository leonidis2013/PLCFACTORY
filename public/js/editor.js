'use strict';
/* Editor tools: undo/redo for the whole project, find & cross-reference, Add-On Instructions, minor-fault details. */
const EDT = (() => {
  const strip = s => String(s || '').replace(/\s+/g, '');
  const allUnits = () => [...(S.units.aois || []), ...S.units.pous];
  const aoiOf = id => (S.units.aois || []).find(a => a.id === id);

  // ---------- declarations in the editor text ----------
  const noComments = s => String(s || '').replace(/\(\*[\s\S]*?\*\)|\/\/[^\n]*/g, m => m.replace(/[^\n]/g, ' '));
  const declText = u => (u.lang === 'LD' ? u.decl : u.src) || '';
  /** [{ name, type, dir: in|out|io|local }] from the VAR blocks of a text */
  function parseDecl(text) {
    const out = [], re = /\b(VAR(?:_GLOBAL|_INPUT|_OUTPUT|_IN_OUT)?)\b(?:\s+(?:RETAIN|PERSISTENT|CONSTANT)\b)?([\s\S]*?)\bEND_VAR\b/gi, src = noComments(text);
    for (let m; (m = re.exec(src));) {
      const dir = { VAR_INPUT: 'in', VAR_OUTPUT: 'out', VAR_IN_OUT: 'io' }[m[1].toUpperCase()] || 'local';
      for (const part of m[2].split(';')) {
        const d = /^\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*:\s*([A-Za-z_]\w*(?:\s*\[[^\]]*\]\s*OF\s*\w+)?)/i.exec(part);
        if (d) for (const n of d[1].split(',')) out.push({ name: n.trim(), type: d[2].trim(), dir });
      }
    }
    return out;
  }
  const params = name => { const a = (S.units.aois || []).find(x => x.name.toUpperCase() === String(name || '').toUpperCase()); return a ? parseDecl(declText(a)).filter(p => p.dir !== 'local') : []; };

  // ---------- live values as the open program or instruction sees them ----------
  function val(name) {
    const u = curPou(); if (!u) return App.val(name);
    if (aoiOf(u.id)) return S.aoiMon ? App.val(`${S.aoiMon}.${name}`) : undefined;
    const v = App.val(`Program:${strip(u.name)}.${name}`);
    return v === undefined ? App.val(name) : v;
  }
  function instances(name) { const t = (S.info.types || []).find(x => x.kind === 'aoi' && x.name.toUpperCase() === name.toUpperCase()); return t ? t.inst : []; }

  // ---------- undo / redo ----------
  let stack = [], at = -1, timer = null;
  const shot = () => JSON.stringify({ u: S.units, cur: S.cur });
  const body = s => s && s.slice(0, s.lastIndexOf(',"cur"'));
  function push() { clearTimeout(timer); timer = null; if (!S.units) return; const s = shot(); if (body(stack[at]) === body(s)) return; stack.length = at + 1; stack.push(s); if (stack.length > 200) stack.shift(); at = stack.length - 1; buttons(); }
  function note() { clearTimeout(timer); timer = setTimeout(push, 350); }
  function reset() { clearTimeout(timer); timer = null; stack = S.units ? [shot()] : []; at = stack.length - 1; buttons(); }
  function buttons() { const u = $('#undoBtn'), r = $('#redoBtn'); if (u) u.disabled = !can('engineer') || at <= 0; if (r) r.disabled = !can('engineer') || at >= stack.length - 1; }
  function step(d) {
    if (!can('engineer')) return;
    if (timer) push();
    if (at + d < 0 || at + d >= stack.length) return;
    const before = unitText(), was = S.cur;
    // go to where the change happened, so it is visible
    const from = JSON.parse(stack[at]).u; at += d;
    const o = JSON.parse(stack[at]); S.units = o.u;
    const find = (a, b) => a.types !== b.types ? 'types' : a.globals !== b.globals ? 'globals' : null;
    const lst = u => [...(u.aois || []), ...u.pous], ch = find(from, o.u) || (lst(o.u).find(p => JSON.stringify(p) !== JSON.stringify(lst(from).find(q => q.id === p.id))) || {}).id;
    S.cur = ch || o.cur;
    edited(true, true); showErr({ ok: true }); renderProgram(); buttons();
    if (S.cur === was && !$('#stEditor').hidden) {
      const now = code.value; let i = 0; while (i < now.length && now[i] === before[i]) i++;
      if (document.activeElement === code) code.setSelectionRange(i, i);
      code.scrollTop = Math.max(0, (now.slice(0, i).split('\n').length - 8) * 20);
    }
  }
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || document.body.dataset.tab !== 'program' || !$('#modal').hidden) return;
    const k = e.key.toLowerCase(), t = e.target;
    if (k === 'f' && e.shiftKey) { e.preventDefault(); find(selected()); return; }
    if (t.tagName === 'INPUT' && !t.closest('#ldEditor')) return;
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); step(-1); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); step(1); }
  });

  // ---------- where is a tag used? ----------
  const WR = { COIL: 'a', NCOIL: 'a', SET: 'a', RST: 'a', TON: 'a', TOF: 'a', TP: 'a', RTO: 'a', CTU: 'a', CTD: 'a', RES: 'a', MOV: 'b', ADD: 'c', SUB: 'c', MUL: 'c', DIV: 'c', BSL: 'a', BSR: 'a', ONS: 'a' };
  const NAMES = { NO: 'XIC', NC: 'XIO', P: 'OSR', N: 'OSF', COIL: 'OTE', NCOIL: 'OTE (negated)', SET: 'OTL', RST: 'OTU' };
  /** every tag path in a piece of ST: [{ name, line, how }] — how: write, read, declare, call */
  function scanSt(text) {
    const src = noComments(text).replace(/'(?:\$.|[^'\n])*'/g, m => ' '.repeat(m.length)), out = [];
    const re = /\n|[()]|\bEND_VAR\b|\bVAR(?:_GLOBAL|_INPUT|_OUTPUT|_IN_OUT)?\b|\bT(?:IME)?#[\w.]+|\d+#\w+|\d[\w.]*|S:(?:FS|V|MINOR)\b|[A-Za-z_]\w*(?:\s*\[[^\]]*\])?(?:\.[A-Za-z_0-9]\w*(?:\[[^\]]*\])?)*/gi;
    let line = 1, depth = 0, decl = false, afterColon = false;
    const stack2 = [];
    for (let m; (m = re.exec(src));) {
      const t = m[0];
      if (t === '\n') { line++; continue; }
      if (t === '(') { depth++; continue; } if (t === ')') { depth = Math.max(0, depth - 1); stack2.length = Math.min(stack2.length, depth); continue; }
      if (/^END_VAR$/i.test(t)) { decl = false; continue; } if (/^VAR(_|$)/i.test(t)) { decl = true; continue; }
      if (/^\d|^T(IME)?#|^S:/i.test(t)) continue;
      const rest = src.slice(re.lastIndex, re.lastIndex + 40), prev = src.slice(Math.max(0, m.index - 6), m.index);
      if (decl) { if (/^\s*(,|:(?!=))/.test(rest)) out.push({ name: t, line, how: 'declare' }); continue; }
      if (depth && /^\s*(:=|=>)/.test(rest)) continue;                         // a parameter name
      let how = 'read';
      if (/^\s*:=/.test(rest)) how = 'write'; else if (/=>\s*$/.test(prev)) how = 'write';
      else if (/^\s*\(/.test(rest)) { stack2[depth] = t.toUpperCase(); how = 'call'; }
      else if (depth && /^(BSL|BSR|FB_RESET)$/.test(stack2[depth - 1] || '') && /\(\s*$/.test(prev)) how = 'write';
      out.push({ name: t, line, how });
      const ix = /\[([^\]]*)\]/g; for (let q; (q = ix.exec(t));) for (const w of q[1].match(/[A-Za-z_]\w*(?:\.\w+)*/g) || []) out.push({ name: w, line, how: 'read' });
    }
    return out;
  }
  const hit = (name, q, part) => { const a = strip(name).toUpperCase(); return part ? a.includes(q) : a === q || a.startsWith(q + '.') || a.startsWith(q + '['); };
  function uses(query, part) {
    let q = strip(query).toUpperCase(), only = null; if (!q) return [];
    const pm = /^PROGRAM:([^.]+)\.(.+)$/.exec(q); if (pm) { only = pm[1]; q = pm[2]; }
    const out = [], full = strip(query).toUpperCase();
    const lineOf = (txt, n) => (txt.split('\n')[n - 1] || '').trim().slice(0, 90);
    const st = (id, title, txt, extra = {}) => { for (const u of scanSt(txt)) if (hit(u.name, q, part)) out.push(Object.assign({ id, title, line: u.line, how: u.how, name: u.name, text: lineOf(txt, u.line) }, extra)); };
    if (!only) { st('types', 'Data types', S.units.types || ''); st('globals', 'Globals', S.units.globals || ''); }
    for (const u of allUnits()) {
      if (only && strip(u.name).toUpperCase() !== only) continue;
      if (u.lang !== 'LD') { st(u.id, u.name, u.src || ''); continue; }
      st(u.id, u.name, u.decl || '', { decl: true });
      (u.rungs || []).forEach((rg, r) => {
        const add = (el, sel) => {
          const ins = el.t === 'AOI' ? el.b : NAMES[el.t] || el.t, put = (v, how) => { if (v && hit(v, q, part)) out.push({ id: u.id, title: u.name, rung: r + 1, sel, how, name: v, text: `${ins}${rg.comment ? ' · ' + rg.comment : ''}` }); };
          if (el.t === 'ST') { for (const x of scanSt(el.a)) put(x.name, x.how); return; }
          for (const k of ['a', 'b', 'c']) { if (el.t === 'AOI' && k !== 'a') continue; const v = String(el[k] || '').trim(); if (!v) continue; if (WR[el.t] === k || el.t === 'AOI') put(v, el.t === 'AOI' ? 'call' : 'write'); else for (const x of scanSt(v)) put(x.name, 'read'); }
          if (el.args) { const P = params(el.b); for (const k in el.args) { const p = P.find(y => y.name.toUpperCase() === k.toUpperCase()); for (const x of scanSt(el.args[k])) put(x.name, p && p.dir !== 'in' ? 'write' : 'read'); } }
        };
        (rg.rows || []).forEach((row, j) => row.forEach((el, i) => add(el, `${r}:${j}:${i}`)));
        (rg.post || []).forEach((el, i) => add(el, `${r}:p:${i}`)); (rg.outs || []).forEach((el, i) => add(el, `${r}:o:${i}`));
      });
    }
    const P = S.info.project, ext = (v, title, tab, text, how) => { if (v && (hit(v, full, part) || (only === null && hit(String(v).replace(/^Program:[^.]+\./i, ''), q, part)))) out.push({ tab, title, how, name: v, text }); };
    for (const w of P.hmi || []) for (const k of ['tag', 'tag2']) ext(w[k], 'HMI', 'hmi', `${w.type}${w.label ? ' · ' + w.label : ''}`, ['button', 'switch', 'setpoint'].includes(w.type) ? 'write' : 'read');
    for (const a of P.alarms || []) ext(a.tag, 'Alarms', 'alarms', a.msg, 'read');
    for (const p of P.pens || []) ext(p.tag, 'Trend', 'trend', 'pen', 'read');
    return out;
  }
  function go(u) {
    closeModal();
    if (u.tab) return setTab(u.tab);
    S.cur = u.id; if (document.body.dataset.tab !== 'program') setTab('program'); else renderProgram();
    if (u.sel) LDE.select(u.sel); else if (u.decl) { $('#declBox').open = true; const t = $('#declCode'); selLine(t, u.line); } else gotoLine(u.line);
  }
  function selLine(t, n) { const l = t.value.split('\n'); let p = 0; for (let i = 0; i < n - 1; i++) p += l[i].length + 1; t.focus(); t.setSelectionRange(p, p + (l[n - 1] || '').length); t.scrollIntoView({ block: 'center' }); }
  function selected() {
    if (!$('#stEditor').hidden) { const v = code.value, a = code.selectionStart, b = code.selectionEnd; if (a !== b) return v.slice(a, b).split('\n')[0].trim(); const l = /[\w.\[\]]*$/.exec(v.slice(0, a))[0], r = /^[\w.\[\]]*/.exec(v.slice(a))[0]; return /^[A-Za-z_]/.test(l + r) ? l + r : ''; }
    return LDE.selectedTag ? LDE.selectedTag() : '';
  }
  function find(q = '') {
    if (!S.units) return;
    const names = [...new Set([...App.tagNames(), ...App.fbNames(), ...ldTagNames()])];
    modal(`<h3>Find a tag</h3><div class="row"><input id="fxQ" class="grow" list="fxDL" placeholder="Tag name" value="${esc(q)}" autocapitalize="off" autocomplete="off" spellcheck="false"><button id="fxX">Close</button></div>
      <datalist id="fxDL">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <label class="row small" style="margin:8px 0"><input type="checkbox" id="fxP"> Match part of a name</label><div id="fxR" class="fxr"></div>`);
    const run = () => {
      const s = $('#fxQ').value.trim(), r = uses(s, $('#fxP').checked), w = r.filter(x => x.how === 'write' && !x.tab), coils = new Set(w.map(x => x.name.toUpperCase()));
      const H = { write: 'writes', read: 'reads', declare: 'declared', call: 'runs' };
      const warn = !$('#fxP').checked && w.length > 1 && coils.size === 1 ? `<div class="fxw">Written in ${w.length} places. The last one to run each scan wins.</div>` : '';
      $('#fxR').innerHTML = !s ? '<p class="muted small">Shows every place a tag is declared, read or written: programs, instructions, HMI, alarms and trends.</p>' : !r.length ? '<p class="muted">Not used anywhere.</p>' :
        warn + `<div class="small muted" style="margin-bottom:4px">${r.length} place${r.length > 1 ? 's' : ''}</div>` + r.map((x, i) => `<button class="fxi" data-i="${i}"><span class="how ${x.how}">${H[x.how]}</span><span class="wh">${esc(x.title)}${x.rung ? ` · rung ${x.rung}` : x.line ? ` · line ${x.line}` : ''}</span><span class="tx">${esc(x.name.toUpperCase() !== s.toUpperCase() ? x.name + ' · ' : '')}${esc(x.text)}</span></button>`).join('');
      $$('#fxR [data-i]').forEach(b => b.onclick = () => go(r[+b.dataset.i]));
    };
    $('#fxQ').oninput = debounce(run, 150); $('#fxQ').onchange = run; $('#fxP').onchange = run; $('#fxX').onclick = closeModal;
    run(); if (!document.documentElement.classList.contains('phone') || !q) $('#fxQ').focus();
  }

  // ---------- Add-On Instructions ----------
  const HEAD = 'VAR_INPUT\n  Start : BOOL;\n  Stop : BOOL;\nEND_VAR\nVAR_OUTPUT\n  Run : BOOL;\nEND_VAR\nVAR\n  (* local tags *)\nEND_VAR\n';
  function addAoi() {
    modal(`<h3>New Add-On Instruction</h3><p class="muted small">Your own reusable block, like an AOI in Studio 5000. Write the logic once, then use it for every motor, valve or station. Each use has its own instance tag.</p>
      <form id="naF" class="menu"><label class="f">Name<input id="naName" maxlength="32" value="Motor_AOI" required autocapitalize="off" spellcheck="false"></label>
      <label class="f">Logic in<select id="naLang"><option value="LD">Ladder Diagram (LD)</option><option value="ST">Structured Text (ST)</option></select></label><p id="naErr" class="warn small"></p>
      <div class="row" style="justify-content:flex-end"><button type="button" id="naNo">Cancel</button><button class="primary" type="submit">Add</button></div></form>`);
    $('#naNo').onclick = closeModal;
    $('#naF').onsubmit = e => {
      e.preventDefault();
      const name = $('#naName').value.trim(), N = name.toUpperCase();
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(name)) { $('#naErr').textContent = 'Use letters, digits and _ (start with a letter).'; return; }
      if ((S.units.aois || []).some(a => a.name.toUpperCase() === N) || S.meta.fbTypes[N] || (S.info.types || []).some(t => t.kind !== 'aoi' && t.name.toUpperCase() === N) || isDeclared(name)) { $('#naErr').textContent = `${name} is already used.`; return; }
      const id = 'x' + Date.now().toString(36), lang = $('#naLang').value;
      (S.units.aois = S.units.aois || []).push(lang === 'LD' ? { id, name, lang, decl: HEAD, rungs: [{ comment: 'Seal-in', rows: [[{ t: 'NO', a: 'Start' }], [{ t: 'NO', a: 'Run' }]], post: [{ t: 'NC', a: 'Stop' }], outs: [{ t: 'COIL', a: 'Run' }] }] }
        : { id, name, lang, src: HEAD + '\nRun := (Start OR Run) AND NOT Stop;\n' });
      S.cur = id; closeModal(); edited(); renderProgram();
    };
  }
  /** change an instruction's name everywhere it is used */
  function rename(a, to) {
    const from = a.name; if (from === to) return true;
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(to) || (S.units.aois || []).some(x => x !== a && x.name.toUpperCase() === to.toUpperCase()) || S.meta.fbTypes[to.toUpperCase()]) { toast(`${to || 'An empty name'} can't be used`, true); return false; }
    const re = new RegExp(`(?<![\\w.])${from}(?!\\w)`, 'gi'), f = s => String(s || '').replace(re, to);
    S.units.globals = f(S.units.globals);
    for (const u of allUnits()) { if (u.src) u.src = f(u.src); if (u.decl) u.decl = f(u.decl); for (const r of u.rungs || []) for (const o of r.outs || []) { if (o.t === 'AOI' && o.b.toUpperCase() === from.toUpperCase()) o.b = to; if (o.t === 'ST') o.a = f(o.a); } }
    a.name = to; return true;
  }
  function usage(a) {
    const ps = parseDecl(declText(a)).filter(p => p.dir !== 'local');
    return `${a.name}(MyInstance${ps.map(p => ', ' + p.name).join('')});`;
  }

  // ---------- minor faults ----------
  function minorDialog() {
    const m = S.snap && S.snap.minor; if (!m) return;
    modal(`<h3>Minor fault</h3><p><b>${esc(m.code)}</b> · ${esc(m.unit)} · ${m.count} time${m.count > 1 ? 's' : ''}<br>${esc(m.msg)}</p>
      <p class="muted small">A minor fault doesn't stop the PLC. It sets <code>S:MINOR</code> for that scan. An overflow also sets <code>S:V</code>. The stored value is wrong, so fix the cause: a larger data type, a limit, or a check for zero.</p>
      <div class="row" style="justify-content:flex-end"><button id="mfX">Close</button>${can('engineer') ? '<button id="mfC">Clear</button>' : ''}<button id="mfG" class="primary">Go to it</button></div>`);
    $('#mfX').onclick = closeModal;
    if ($('#mfC')) $('#mfC').onclick = async () => { closeModal(); await api('POST', '/api/minor/clear'); };
    $('#mfG').onclick = () => { closeModal(); const u = allUnits().find(x => x.name === m.unit); if (!u) return; S.cur = u.id; setTab('program'); if (u.lang !== 'LD') gotoLine(m.line); };
  }
  $('#undoBtn').onclick = () => step(-1); $('#redoBtn').onclick = () => step(1); $('#findBtn').onclick = () => find(selected());
  $('#sbMinor').onclick = minorDialog;
  return { parseDecl, params, declText, aoiOf, val, instances, note, push, reset, step, find, uses, scanSt, addAoi, rename, usage, buttons, strip };
})();
