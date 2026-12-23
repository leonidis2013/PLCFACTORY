'use strict';
/* Phone + touch layer: bottom navigation, on-screen-keyboard helpers (symbols + tag completion), stream recovery.
   html.phone / html.touch are kept up to date by theme.js. Desktop never sees any of this. */
const MOBILE = (() => {
  const root = document.documentElement, is = c => root.classList.contains(c);
  const IC = {
    mission: '<path d="M3 2v12M3 2.5h9l-2 3 2 3H3"/>', build: '<path d="M2 14h12M4 14V8h3v6M9 14V4h3v10"/>', plant: '<path d="M2 13.5V7l4 2V7l4 2V3.5h3.5v10z"/>',
    program: '<path d="M3 2v12M13 2v12M3 6h3M10 6h3M6 4v4M10 4v4M3 11h10"/>', hmi: '<rect x="1.5" y="2.5" width="13" height="9" rx="1"/><path d="M5.5 14h5M8 11.5V14"/>',
    io: '<rect x="2" y="3" width="4" height="10"/><rect x="7" y="3" width="3" height="10"/><rect x="11" y="3" width="3" height="10"/>', alarms: '<path d="M8 2l6.5 11.5h-13zM8 6.5v3.2M8 11.5v.1"/>',
    trend: '<path d="M1.5 13.5h13M2.5 11l3.5-4 3 2.5 4.5-6"/>', tags: '<path d="M2.5 2.5h6l5 5-6 6-5-5z"/><circle cx="5.5" cy="5.5" r="1"/>', learn: '<path d="M2 3h5l1 1 1-1h5v10H9l-1 1-1-1H2zM8 4v10"/>',
    settings: '<path d="M2 4h7M12 4h2M2 8h2M7 8h7M2 12h6M11 12h3"/><circle cx="10.5" cy="4" r="1.5"/><circle cx="5.5" cy="8" r="1.5"/><circle cx="9.5" cy="12" r="1.5"/>', more: '<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>',
  };
  const svg = k => `<svg viewBox="0 0 16 16">${IC[k] || ''}</svg>`;
  const nav = document.createElement('nav'); nav.id = 'mnav'; nav.setAttribute('aria-label', 'Sections'); document.body.appendChild(nav);
  const tabBtn = t => document.querySelector(`#tabs [data-t="${t}"]`);
  const label = t => { const k = document.body.dataset.kind; return t === 'mission' ? (k === 'lesson' ? 'Lesson' : 'Job') : t === 'plant' && (k === 'lesson' || k === 'sandbox') ? 'Machine' : tabBtn(t).firstChild.textContent.trim(); };
  const exists = t => { const b = tabBtn(t), k = document.body.dataset.kind; return b && !b.hidden && (t !== 'mission' || k === 'lesson' || k === 'challenge') && (t !== 'build' || k === 'sandbox'); };
  const extra = t => tabBtn(t).classList.contains('lt-hide');
  const ORDER = ['mission', 'build', 'plant', 'program', 'hmi', 'tags', 'alarms', 'io', 'trend', 'learn', 'settings'];
  const main = () => { const o = document.body.dataset.kind === 'lesson' ? ['mission', 'program', 'plant'].concat(ORDER.slice(4)) : ORDER; return o.filter(t => exists(t) && !extra(t)).slice(0, 4); };
  let key = '';
  function draw() {
    const tab = document.body.dataset.tab, m = main(), n = document.getElementById('almBadge').textContent, k = [tab, m, n].join('|');
    if (k === key) return; key = k;
    const badge = `<span class="badge">${n}</span>`;
    nav.innerHTML = m.map(t => `<button data-go="${t}" class="${t === tab ? 'on' : ''}">${svg(t)}${label(t)}${t === 'alarms' ? badge : ''}</button>`).join('') +
      `<button data-go="more" class="${m.includes(tab) ? '' : 'on'}">${svg('more')}${m.includes(tab) ? 'More' : label(tab)}${m.includes('alarms') ? '' : badge}</button>`;
    nav.querySelectorAll('button').forEach(b => b.onclick = () => (b.dataset.go === 'more' ? more() : setTab(b.dataset.go)));
  }
  function more() {
    const m = main(), rest = ORDER.filter(t => exists(t) && !m.includes(t)), n = document.getElementById('almBadge').textContent;
    modal(`<div class="mtabs">${rest.map(t => `<button data-go="${t}" class="${extra(t) ? 'extra' : ''}${document.body.dataset.tab === t ? ' on' : ''}">${svg(t)}${label(t)}${t === 'alarms' ? `<span class="badge">${n}</span>` : ''}</button>`).join('')}</div>
      ${rest.some(extra) ? '<p class="small muted">Dashed: not needed for this lesson.</p>' : ''}
      <div class="menu"><button id="moHome">Lessons, work orders and machines</button><button id="moProj">Project: export, import, reset</button><button id="moTheme">Theme: ${esc(PLCF_THEME.get())}</button>${S.me && S.me.noAuth ? '' : '<button id="moUser">Account</button>'}</div>
      <div class="row" style="justify-content:flex-end"><button id="moClose">Close</button></div>`);
    $$('.mtabs [data-go]').forEach(b => b.onclick = () => { const t = b.dataset.go; closeModal(); if (extra(t)) { S.allTabs = true; MODES.applyTabs(); } setTab(t); });
    $('#moHome').onclick = () => { closeModal(); MODES.openHome(); };
    $('#moProj').onclick = () => { closeModal(); $('#menuBtn').click(); };
    $('#moTheme').onclick = e => { $('#themeBtn').click(); e.target.textContent = 'Theme: ' + PLCF_THEME.get(); };
    if ($('#moUser')) $('#moUser').onclick = () => { closeModal(); $('#userBtn').click(); };
    $('#moClose').onclick = closeModal;
  }

  // ---------- lessons: the current step or rule stays on screen while you program or run the machine ----------
  const coach = document.createElement('div'); coach.id = 'coach'; coach.hidden = true; document.getElementById('layout').before(coach);
  const at = {}; let ckey = '', small = false;
  async function strip() {
    const tab = document.body.dataset.tab, L = S.info && S.info.kind === 'lesson' && is('phone') && !['mission', 'learn', 'settings', 'alarms'].includes(tab) ? await MODES.lesson() : null;
    if (!L) { coach.hidden = true; ckey = ''; return; }
    const build = tab === 'program', list = build ? L.steps : L.rules, id = L.id + (build ? 's' : 'r'), i = Math.min(at[id] || 0, list.length - 1), last = i === list.length - 1;
    const bad = r => { const x = (L.results || []).find(y => y.id === r.id); return x ? (x.pass ? ' ok' : ' no') : ''; };
    const k = [id, i, L.lang, small, JSON.stringify((L.results || []).map(r => r.pass))].join(); if (k === ckey && !coach.hidden) return; ckey = k;
    coach.hidden = false; coach.classList.toggle('small', small);
    coach.innerHTML = `<button data-c="-1" aria-label="Previous" ${i ? '' : 'disabled'}>‹</button><div class="ct" data-c="0"><b class="${build ? '' : bad(list[i])}">${build ? 'Step' : 'Rule'} ${i + 1} of ${list.length}</b>
      <span>${build ? list[i] : `${MODES.tabLinks(list[i].how)} <i>You should see: ${list[i].see}</i>`}</span></div><button data-c="1" class="${last ? 'end' : ''}">${last ? (build ? 'Try it' : 'Check') : '›'}</button>`;
    coach.querySelectorAll('[data-c]').forEach(b => b.onclick = e => {
      const d = +b.dataset.c; if (e.target.closest('.tlink')) return;
      if (!d) small = !small;
      else if (d > 0 && last) { if (build) setTab('plant'); else { MODES.toPage(4, true); setTab('mission'); } return; }
      else at[id] = i + d;
      strip();
    });
  }
  // live values of the lesson's tags, next to the buttons that change them
  const watch = document.createElement('div'); watch.id = 'watch'; watch.hidden = true; document.getElementById('sbPanel').after(watch);
  let wkey = '';
  function values() {
    const L = S.info && S.info.kind === 'lesson' && document.body.dataset.tab === 'plant' ? MODES.current() : null;
    if (!L || L.kind !== 'lesson') { watch.hidden = true; wkey = ''; return; }
    const v = L.io.inputs.concat(L.io.outputs, L.io.vars).filter(t => !t.unused && ['BOOL', 'INT', 'REAL'].includes(t.type)), k = L.id + v.map(t => t.tag);
    if (k !== wkey) { wkey = k; watch.innerHTML = '<div class="ttl">Live tags</div><div class="wv">' + v.map(t => `<div data-w="${esc(t.tag)}"><span>${esc(t.tag)}</span><b></b></div>`).join('') + '</div>'; }
    watch.hidden = false;
    watch.querySelectorAll('[data-w]').forEach(e => { const x = App.val(e.dataset.w), t = x === undefined ? 'not in PLC' : typeof x === 'boolean' ? (x ? 'TRUE' : 'FALSE') : String(Number.isInteger(x) ? x : (+x).toFixed(1)), b = e.lastChild; if (b.textContent !== t) b.textContent = t; e.classList.toggle('on', x === true); });
  }
  const calm = () => { const s = S.snap, m = document.querySelector('#statusbar .sb-min'); return !!s && s.plc === 'RUN' && !/active/.test(document.getElementById('sbForce').textContent) && (!m || m.hidden); };
  setInterval(() => { if (!is('phone')) return; draw(); if (!S.info) return; strip(); values(); root.classList.toggle('calm', calm()); }, 250);
  new MutationObserver(() => draw()).observe(document.body, { attributes: true, attributeFilter: ['data-tab', 'data-kind'] });
  document.addEventListener('click', e => { if (document.body.classList.contains('pmore') && !e.target.closest('#tab-program>.toolbar,#unitHead,#declBox,#modal')) document.body.classList.remove('pmore'); });

  // ---------- on-screen keyboard: keep bars above it ----------
  const vv = window.visualViewport;
  function kb() {
    let h = 0;
    if (vv && is('touch') && Math.abs(vv.scale - 1) < 0.05) h = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    if (h < 80) h = 0;
    root.style.setProperty('--kb', h + 'px'); root.classList.toggle('kbopen', h > 0);
  }
  if (vv) { vv.addEventListener('resize', kb); vv.addEventListener('scroll', kb); }

  // ---------- symbol keys + tag completion ----------
  const bar = document.createElement('div'); bar.id = 'keybar'; document.body.appendChild(bar);
  const KEYS = [':=', ';', '(', ')', '.', ',', '=', '<>', '<', '>', '+', '-', '*', '/', '_', '#', ':', '[', ']'];
  const SNIP = { 'IF…': ['IF ', ' THEN\n  \nEND_IF;'], 'ELSE': ['ELSE\n  ', ''], 'CASE…': ['CASE ', ' OF\n  0: ;\nEND_CASE;'], 'AND': [' AND ', ''], 'OR': [' OR ', ''], 'NOT': ['NOT ', ''], 'TRUE': ['TRUE', ''], 'FALSE': ['FALSE', ''], '(* *)': ['(* ', ' *)'] };
  let fld = null;
  const isSt = e => e.id === 'code' || e.id === 'declCode';
  const wants = e => e && !e.readOnly && !e.disabled && (e.id === 'code' || e.id === 'declCode' || (e.tagName === 'INPUT' && e.list));
  function insert(el, a, b = '', back = 0) {
    el.focus();
    const s = el.selectionStart - back; el.setSelectionRange(s, el.selectionEnd);
    // execCommand keeps the phone's own undo working; setRangeText is the fallback
    if (!document.execCommand('insertText', false, a + b)) { el.setRangeText(a + b, el.selectionStart, el.selectionEnd, 'end'); el.dispatchEvent(new Event('input')); }
    if (b) el.setSelectionRange(s + a.length, s + a.length);
    fill();
  }
  function word() {
    if (!isSt(fld)) return fld.value.trim();
    const m = /[A-Za-z_][\w.]*$/.exec(fld.value.slice(0, fld.selectionStart)); return m ? m[0] : '';
  }
  function matches(w) {
    const all = [...new Set(isSt(fld) ? ldTagNames() : [...fld.list.options].map(o => o.value))], W = w.toUpperCase();
    if (!W) return isSt(fld) ? [] : all.slice(0, 40);
    const a = all.filter(n => n.toUpperCase().startsWith(W)), b = all.filter(n => !n.toUpperCase().startsWith(W) && n.toUpperCase().includes(W));
    return a.concat(b).filter(n => n !== w).slice(0, 14);
  }
  function fill() {
    if (!fld) return;
    const isCode = isSt(fld), w = word();
    bar.innerHTML = '<button class="done" data-x="done">Done</button>' + matches(w).map(n => `<button class="tagk2" data-tag="${esc(n)}">${esc(n)}</button>`).join('') +
      (isCode ? '<button data-x="tab" title="Indent">⇥</button><button data-x="left" title="Cursor left">◀</button><button data-x="right" title="Cursor right">▶</button>' + KEYS.map(k => `<button data-k="${esc(k)}">${esc(k)}</button>`).join('') + Object.keys(SNIP).map(k => `<button data-s="${k}">${k}</button>`).join('') : '');
    bar.scrollLeft = 0;
  }
  const hide = () => { fld = null; bar.classList.remove('show'); };
  bar.addEventListener('mousedown', e => e.preventDefault());      // keep the keyboard open
  bar.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || !fld) return;
    const d = b.dataset, f = fld;
    if (d.x === 'done') { f.blur(); return; }
    if (d.x === 'tab') return insert(f, '  ');
    if (d.x === 'left' || d.x === 'right') { const p = Math.max(0, f.selectionStart + (d.x === 'left' ? -1 : 1)); f.focus(); f.setSelectionRange(p, p); return fill(); }
    if (d.k) return insert(f, d.k);
    if (d.s) return insert(f, ...SNIP[d.s]);
    if (d.tag) {
      if (isSt(f)) return insert(f, d.tag, '', word().length);
      f.value = d.tag; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true }));
      if (f.isConnected) f.blur(); else hide();
    }
  });
  document.addEventListener('focusin', e => { if (is('touch') && wants(e.target)) { fld = e.target; fill(); bar.classList.add('show'); } });
  document.addEventListener('focusout', () => setTimeout(() => { if (fld && document.activeElement !== fld) hide(); }, 0));
  document.addEventListener('input', e => { if (e.target === fld) fill(); });

  // ---------- phones suspend background pages: reopen the live stream on return ----------
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.es && Date.now() - (S.lastMsg || 0) > 2500) { connect(); refreshProject(); } });

  const hint = document.getElementById('glHint'); if (hint && is('touch')) hint.textContent = 'drag: rotate · pinch: zoom · two fingers: pan';
  return { draw };
})();
