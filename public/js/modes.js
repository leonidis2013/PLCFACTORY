'use strict';
/* Learning modes: home screen (guided path, troubleshooting, sandbox, practice), mission panel and the build tab. */
const MODES = (() => {
  const ICON = {
    learn: '<svg viewBox="0 0 24 24"><path d="M3 7l9-4 9 4-9 4-9-4z"/><path d="M7 9v5c0 1.5 2.5 3 5 3s5-1.5 5-3V9"/><path d="M21 7v6"/></svg>',
    chal: '<svg viewBox="0 0 24 24"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4 2.5-2.5z"/></svg>',
    build: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M17.5 14v7M14 17.5h7"/></svg>',
    prac: '<svg viewBox="0 0 24 24"><path d="M4 20V10l5 3V10l5 3V6l6 4v10z"/><path d="M4 20h16"/></svg>',
  };
  let W = null;                  // last /api/workspaces
  let M = null;                  // last /api/mission
  let homeMode = null;
  const langSeg = (cur, key) => `<span class="seg" title="Programming language">${[['ST', 'Structured Text'], ['LD', 'Ladder']].map(([k, l]) => `<button data-${key}="${k}" class="${cur === k ? 'on' : ''}">${l}</button>`).join('')}</span>`;
  const fmtT = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  // ---------------------------------------------------------------- home
  async function openHome(mode) {
    W = await api('GET', '/api/workspaces');
    if (!W.ok) return;
    homeMode = mode || homeMode || ({ lesson: 'learn', challenge: 'chal', sandbox: 'build', practice: 'prac' }[S.info && S.info.kind] || 'learn');
    document.body.classList.add('home-open');
    renderHome();
    try { localStorage.setItem('plcf.seenHome', '1'); } catch (e) {}
  }
  function closeHome() { document.body.classList.remove('home-open'); }
  let homeCourse = 'plc';
  const DIFF_NOTE = {
    easy: 'Easy: hints and the reference solution any time, I/O forcing and simulator shortcuts (set a tank level, inject faults) allowed.',
    moderate: 'Moderate: each Check unlocks one hint, the reference solution unlocks after 3 Checks. Forcing and simulator shortcuts allowed.',
    realistic: 'Realistic: like a real commissioning job. No hints, no solution, no forcing and no simulator shortcuts — only the I/O list and the field devices. Passing earns a realistic ✓.' };
  const diffSeg = (cur, key) => `<span class="seg">${['easy', 'moderate', 'realistic'].map(d => `<button data-${key}="${d}" class="${cur === d ? 'on' : ''}">${d[0].toUpperCase() + d.slice(1)}</button>`).join('')}</span>`;
  async function setDiff(level) { const r = await api('POST', '/api/difficulty', { level }); if (!r.ok) { toast(r.msg || 'Needs the engineer role', true); return null; } toast(DIFF_NOTE[r.diff]); return r.diff; }
  function renderHome() {
    const L = W.lessons, C = W.challenges, done = L.filter(x => x.done).length, solved = C.filter(x => x.done).length;
    const next = L.find(x => !x.done) || L[L.length - 1];
    const card = (id, cls, title, text, meta, prog) => `<button class="mode-card ${cls}${homeMode === id ? ' on' : ''}" data-mode="${id}"><div class="ic">${ICON[id]}</div><b>${title}</b><span>${text}</span>${prog !== undefined ? `<div class="prog"><i style="width:${prog}%"></i></div>` : ''}<span class="meta">${meta}</span></button>`;
    let sec = '';
    if (homeMode === 'learn') {
      const courses = W.courses || [], mods = W.modules || [];
      if (!courses.find(c => c.id === homeCourse)) homeCourse = (courses[0] || {}).id;
      const byId = Object.fromEntries(L.map(x => [x.id, x]));
      const cprog = c => { const ls = mods.filter(m => m.course === c.id).flatMap(m => m.lessons); return [ls.filter(id => (byId[id] || {}).done).length, ls.length]; };
      const course = courses.find(c => c.id === homeCourse) || {};
      const item = x => `<button class="mitem${x.done ? ' done' : ''}${x.capstone ? ' cap' : ''}${W.current === x.ws ? ' cur' : ''}" data-ws="${x.ws}">
          <span class="num"><span>${x.capstone ? '★' : L.indexOf(x) + 1}</span></span><span class="tx"><b>${esc(x.title)}</b><small>${esc(x.summary)}</small>
          <span class="meta">${x.capstone ? '<span class="chipk cap">project</span>' : ''}<span class="chipk">${x.minutes} min</span>${x.grade ? `<span class="gradechip g${x.grade}">${x.grade} · ${x.score}</span>` : ''}${x.real ? '<span class="chipk real" title="Passed in Realistic mode">realistic ✓</span>' : ''}${x.done ? '<span class="chipk sandbox">passed</span>' : x.best ? `<span class="chipk">${x.best}/${x.objectives} objectives</span>` : x.started ? '<span class="chipk">started</span>' : ''}</span></span></button>`;
      sec = `<div class="hsec"><div class="row between"><div><h2>Courses</h2><p class="sub">${L.length} graded lessons in ${mods.length} modules, each with its own machine and an automatic grader that tests your program against the simulation. Every module ends with a project.</p></div>
          <span class="row wrap"><span class="small muted">Language</span>${langSeg(W.lang, 'hLang')}<span class="small muted">Difficulty</span>${diffSeg(W.diff, 'hdiff')}<button class="primary" data-ws="${next.ws}">${done ? 'Continue' : 'Start'}: ${esc(next.title)}</button></span></div>
        <p class="small muted diffnote">${DIFF_NOTE[W.diff] || ''}</p>
        <div class="courses">${courses.map(c => { const [a, b] = cprog(c); return `<button class="course${c.id === homeCourse ? ' on' : ''}" data-course="${c.id}"><b>${esc(c.title)}</b><small>${esc(c.blurb)}</small><div class="prog"><i style="width:${b ? a / b * 100 : 0}%"></i></div><span class="meta">${a} / ${b} passed</span></button>`; }).join('')}</div>` +
        mods.filter(m => m.course === course.id).map(m => { const ls = m.lessons.map(id => byId[id]).filter(Boolean), d = ls.filter(x => x.done).length;
          return `<div class="module"><div class="unit-h"><span>${esc(m.title)}</span><span class="small muted">${d} / ${ls.length}</span></div><div class="mlist">${ls.map(item).join('')}</div></div>`; }).join('') + '</div>';
    } else if (homeMode === 'chal') {
      sec = `<div class="hsec"><h2>Troubleshooting</h2><p class="sub">A working plant with something wrong — a failed sensor, a stuck valve, a bad setting or a programming error. Read the work order, investigate with trends, tags and the I/O view, repair it, then close the work order with the root cause. Faster, cleaner fixes score higher; replacing healthy parts costs points.</p>
        <div class="mlist">${C.map(x => `<button class="mitem${x.done ? ' done' : ''}${W.current === x.ws ? ' cur' : ''}" data-ws="${x.ws}"><span class="num"><span>${+x.id.slice(1)}</span></span>
          <span class="tx"><b>${esc(x.title)}</b><span class="meta"><span class="diff ${x.difficulty}">${x.difficulty}</span><span class="chipk">${esc((W.practice.find(p => p.id === x.plant) || {}).name || x.plant).split(':')[0]}</span>
          <span class="chipk">par ${fmtT(x.par)}</span>${x.best ? `<span class="score-b">best ${x.best}</span>` : x.started ? '<span class="chipk">in progress</span>' : ''}</span></span></button>`).join('')}</div></div>`;
    } else if (homeMode === 'build') {
      sec = `<div class="hsec"><h2>Your machines</h2><p class="sub">Assemble a machine from tanks, valves, pumps, heaters, motors, conveyors, cylinders and an operator panel, then program it in ST or ladder. Every part simulates real behaviour: flow, heat, overloads, jams.</p>
        <div class="newsb"><input id="nsName" placeholder="Machine name, e.g. Mixing skid" maxlength="48"><select id="nsTpl">${W.templates.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>${langSeg(W.lang, 'hLang')}<button class="primary" id="nsGo" ${can('engineer') ? '' : 'disabled'}>Create machine</button></div>
        <div class="mlist">${W.sandboxes.map(x => `<div class="sbrow"><button class="mitem${W.current === x.id ? ' cur' : ''}" data-ws="${x.id}"><span class="num">${SBX.glyph('conveyor')}</span><span class="tx"><b>${esc(x.name)}</b><small>${x.components} parts · ${x.updated ? 'edited ' + new Date(x.updated).toLocaleDateString() : ''}</small></span></button>
          <span class="acts"><button data-ren="${x.id}" ${can('engineer') ? '' : 'disabled'}>Rename</button><button data-delsb="${x.id}" class="danger" ${can('engineer') ? '' : 'disabled'}>Delete</button></span></div>`).join('') || '<p class="muted">No machines yet — create one above.</p>'}</div></div>`;
    } else {
      sec = `<div class="hsec"><h2>Practice plants</h2><p class="sub">Complete process models with example programs, HMIs and alarms. Change anything — programs, sensors, alarms, faults — and see what happens.</p>
        <div class="mlist">${W.practice.map(x => `<button class="mitem${W.current === x.id ? ' cur' : ''}" data-ws="${x.id}"><span class="num">${SBX.glyph({ tank: 'tank', conveyor: 'conveyor', vialfiller: 'pump', bioreactor: 'heater' }[x.id] || 'tank')}</span><span class="tx"><b>${esc(x.name)}</b><small>${esc(x.blurb)}</small></span></button>`).join('')}</div></div>`;
    }
    $('#home').innerHTML = `<div class="home">
      <div class="row between"><div><h1>What would you like to do?</h1><p class="lead">PLCFACTORY is a soft PLC wired to simulated equipment. Pick how you want to learn.</p></div>
        ${S.info ? `<button id="hClose">Back to ${esc(S.info.wsName)}</button>` : ''}</div>
      <div class="modes">
        ${card('learn', '', 'Learn', 'Step-by-step lessons from first contact to PID loops. Each one tells you exactly what it checks.', `${done} of ${L.length} lessons passed`, done / L.length * 100)}
        ${card('chal', 'm-chal', 'Troubleshoot', 'Find and fix faults in running plants against the clock.', `${solved} of ${C.length} work orders closed`, solved / C.length * 100)}
        ${card('build', 'm-build', 'Build', 'Design your own machine from parts, then program it.', `${W.sandboxes.length} machine${W.sandboxes.length === 1 ? '' : 's'}`)}
        ${card('prac', 'm-prac', 'Practice', 'Free play on four complete example plants.', `${W.practice.length} plants`)}
      </div>${sec}
      <p class="muted small" style="margin-top:30px">Progress is saved per user. <a href="#" id="hReset">Reset my progress</a></p></div>`;
    $$('#home [data-mode]').forEach(b => b.onclick = () => { homeMode = b.dataset.mode; renderHome(); });
    $$('#home [data-course]').forEach(b => b.onclick = () => { homeCourse = b.dataset.course; renderHome(); });
    $$('#home [data-hdiff]').forEach(b => b.onclick = async () => { const r = await setDiff(b.dataset.hdiff); if (r) { W.diff = r; renderHome(); } });
    $$('#home [data-ws]').forEach(b => b.onclick = () => go(b.dataset.ws));
    $$('#home [data-hLang]').forEach(b => b.onclick = async () => {
      const r = await api('POST', '/api/lang', { lang: b.dataset.hlang }); if (!r.ok) return toast(r.msg || 'Needs the engineer role', true);
      W.lang = r.lang; renderHome();
    });
    if ($('#hClose')) $('#hClose').onclick = closeHome;
    if ($('#nsGo')) $('#nsGo').onclick = async () => {
      const r = await api('POST', '/api/sandbox/new', { name: $('#nsName').value.trim() || 'My machine', template: $('#nsTpl').value, lang: W.lang });
      if (!r.ok) return toast(r.msg || 'Could not create', true);
      await entered('build');
    };
    $$('#home [data-delsb]').forEach(b => b.onclick = async () => {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Really?'; return; }
      await api('POST', '/api/sandbox/delete', { id: b.dataset.delsb });
      if (S.info.ws === b.dataset.delsb) await refreshProject(true);
      openHome('build');
    });
    $$('#home [data-ren]').forEach(b => b.onclick = async () => {
      const name = prompt('New name for this machine:'); if (!name) return;
      const r = await api('POST', '/api/sandbox/rename', { id: b.dataset.ren, name }); if (!r.ok) return toast(r.msg, true);
      if (S.info.ws === b.dataset.ren) await refreshProject();
      openHome('build');
    });
    $('#hReset').onclick = async e => {
      e.preventDefault();
      if (e.target.dataset.sure !== '1') { e.target.dataset.sure = '1'; e.target.textContent = 'Click again to erase all lesson and challenge progress'; return; }
      await api('POST', '/api/progress/reset', {}); openHome();
    };
  }
  async function go(ws) {
    if (S.info && S.info.ws === ws) { closeHome(); return setTab(defaultTab()); }
    if (!can('engineer')) return toast('Switching workspaces needs the engineer role', true);
    if (S.editorDirty) toast('Your unsaved editor changes were kept as a draft in the previous workspace.');
    const r = await api('POST', '/api/workspace', { id: ws });
    if (!r.ok) return toast(r.msg || 'Could not open', true);
    await entered();
  }
  async function entered(tab) {
    await refreshProject(true);
    closeHome();
    setTab(tab || defaultTab());
  }
  function defaultTab() { const k = S.info.kind; return k === 'lesson' || k === 'challenge' ? 'mission' : k === 'sandbox' ? 'build' : 'hmi'; }

  // ---------------------------------------------------------------- mission panel
  async function loadMission() { M = await api('GET', '/api/mission'); return M; }
  async function renderMission() {
    if (!S.info || (S.info.kind !== 'lesson' && S.info.kind !== 'challenge')) { $('#mission').innerHTML = ''; return; }
    await loadMission();
    if (!M.ok) return;
    if (M.kind === 'lesson') renderLesson(); else renderChallenge();
  }
  const objList = (objs, results) => `<ul class="objs">${objs.map(o => { const r = results && results.find(x => x.id === o.id); return `<li class="${r ? (r.pass ? 'pass' : 'fail') : ''}"><span class="st"></span><span>${esc(o.text)}${r && !r.pass && r.msg ? `<span class="why">${esc(r.msg)}</span>` : ''}</span></li>`; }).join('')}</ul>`;
  const hintList = h => h.length ? `<ul class="hints">${h.map((x, i) => `<li><b>Hint ${i + 1}</b>${esc(x).replace(/`([^`]+)`/g, '<code>$1</code>')}</li>`).join('')}</ul>` : '';
  function gradeCard(m) {
    const q = m.quality;
    if (!q) return '';
    const P = q.parts, bar = (pts, of) => `<span class="gbar"><i style="width:${Math.round(pts / of * 100)}%"></i></span><span class="gpts"><b>${pts}</b> / ${of}</span>`;
    const checks = P.robustness.checks.length ? `<ul class="gchecks">${P.robustness.checks.map(c => `<li class="${c.pass ? 'pass' : 'fail'}"><span class="st"></span><span><b>${esc(c.text)}</b> <span class="muted small">(${c.weight} pts)</span><span class="why">${esc(c.msg)}</span></span></li>`).join('')}</ul>`
      : '<p class="muted small" style="margin:4px 0">Robustness is tested once every objective passes.</p>';
    return `<div class="card grade"><div class="gtop">
        <div class="gletter g${q.grade || 'X'}">${q.grade || '—'}</div>
        <div class="grow"><h3 style="margin:0">${q.passed ? `Grade ${q.grade} · ${q.score} / 100` : `Not passed yet · ${q.score} / 100`}</h3>
          <div class="small muted">${m.bestGrade ? `Best so far: ${m.bestGrade} (${m.bestScore})` : 'Your best grade is kept.'} Correctness 60 · robustness 25 · simplicity 15.</div></div></div>
      ${q.notDriven && q.notDriven.length ? `<div class="note warn" style="margin-top:10px">Your program never writes <b>${q.notDriven.map(esc).join(', ')}</b> — no coil, set/reset or assignment drives ${q.notDriven.length > 1 ? 'these outputs' : 'this output'}.</div>` : ''}
      <div class="gparts"><div><span>Correctness</span>${bar(P.correctness.pts, P.correctness.of)}<small>${esc(P.correctness.detail)}</small></div>
        <div><span>Robustness</span>${bar(P.robustness.pts, P.robustness.of)}</div>
        <div><span>Simplicity</span>${bar(P.simplicity.pts, P.simplicity.of)}<small>${q.passed ? '' : 'scored once every objective passes'}</small></div></div>
      <details ${q.passed && q.score < 100 ? 'open' : ''}><summary class="small">How it was graded</summary>
        <h4>Robustness</h4>${checks}
        <h4>Simplicity</h4><ul class="gnotes">${P.simplicity.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></details></div>`;
  }
  const ioRows = (list, h) => list.length ? `<tr class="g"><th colspan="2">${h}</th></tr>${list.map(v => `<tr class="${v.unused ? 'off' : ''}"><td><code>${esc(v.tag)}</code><small>${esc(v.type || '')}</small></td><td>${esc(v.text)}${v.unused ? ' <i>(not needed in this lesson)</i>' : ''}${v.named ? `${v.text ? '. ' : ''}<b class="keep">The check reads this tag, so keep the name</b>` : ''}</td></tr>`).join('')}` : '';
  const mark = x => (!x ? '' : x.pass ? 'pass' : x.waits ? 'wait' : 'fail');
  const story = (r, open) => r && r.story ? `<details class="story" ${open ? 'open' : ''}><summary>What the check did</summary><ol>${r.story.map(e => `<li class="${e.who}"><span class="tm">${e.t === null ? '' : e.t.toFixed(1) + ' s'}</span><span>${esc(e.text)}</span></li>`).join('')}</ol></details>` : '';
  /** programs as pictures: ladder rungs or Structured Text, read only */
  function programHtml(u) {
    return [['Data types', u.types], ['Globals', u.globals]].filter(x => (x[1] || '').trim()).map(([n, t]) => `<h4>${n}</h4><pre>${esc(t.trim())}</pre>`).join('') +
      u.pous.map(p => `<h4>${esc(p.name)}</h4>${p.lang === 'LD' ? LDE.figure(p.rungs || []) : `<pre>${esc((p.src || '').trim())}</pre>`}`).join('');
  }
  function gradeHtml(m, passed) {
    const list = [['Works at a faster and a slower scan time (10 and 100 ms)', 10], ['Survives two minutes of random button presses without damage', 10], [m.powerUpOK ? 'Power-up (this machine may start on its own)' : 'Nothing moves at power-up until someone acts', 5], ['No bigger than it has to be, with no unused tags', 15]];
    return passed && m.quality ? gradeCard(m) : `<div class="card"><h3 style="margin:0">After you pass: the grade</h3><p class="muted small" style="margin:4px 0 6px">Meeting every rule passes the lesson and gives 60 points. The rest comes from these. They never stop you from passing.</p>
      <ul class="gnotes">${list.map(([t, p]) => `<li>${t} <span class="muted">(${p} points)</span></li>`).join('')}</ul></div>`;
  }
  const STEPS = ['Idea', 'Job', 'Build', 'Test'];
  let page = null;             // phones show one part of a lesson at a time: { id, n }
  function pageOf(m) { if (!page || page.id !== m.id) { let n = 0; try { n = +(JSON.parse(localStorage.getItem('plcf.page') || '{}')[m.id]) || 0; } catch (e) {} page = { id: m.id, n: n || (m.results ? 4 : 1) }; } return page.n; }
  function toPage(n, keep) {
    page = { id: M.id, n };
    try { const o = JSON.parse(localStorage.getItem('plcf.page') || '{}'); o[M.id] = n; localStorage.setItem('plcf.page', JSON.stringify(o)); } catch (e) {}
    const el = $('#mission .lesson'); if (!el) return; el.dataset.p = n;
    $$('#mission [data-pg]').forEach(b => { const on = +b.dataset.pg === n; b.classList.toggle('on', on); b.setAttribute('aria-current', on ? 'step' : 'false'); });
    if (!keep && document.documentElement.classList.contains('phone')) window.scrollTo(0, 0);
  }
  /** "on the I/O tab" becomes a link that goes there, to the right sensor if one is named */
  const TABS = { 'I/O': 'io', Tags: 'tags', Trend: 'trend', HMI: 'hmi' };
  function tabLinks(h) {
    const tag = (/<code>(A?I_\w+)<\/code>/.exec(h) || [, ''])[1];
    return h.replace(/(?:<b>)?\b(I\/O|Tags|Trend|HMI)(?:<\/b>)? tab\b/g, (x, n) => `<button class="tlink" data-tab="${TABS[n]}" data-tag="${n === 'I/O' ? tag : ''}">${n} tab</button>`);
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('.tlink'); if (!b) return;
    if ($(`#tabs [data-t="${b.dataset.tab}"]`).classList.contains('lt-hide')) { S.allTabs = true; applyTabs(); }
    setTab(b.dataset.tab);
    if (b.dataset.tag) setTimeout(() => { const c = [...$$('.sensor')].find(x => [...x.querySelectorAll('input')].some(i => i.value === b.dataset.tag)); if (c) { c.scrollIntoView({ block: 'center' }); c.animate([{ boxShadow: '0 0 0 3px var(--accent)' }, { boxShadow: '0 0 0 0 transparent' }], 1800); } }, 150);
  });
  function renderLesson() {
    const m = M, eng = can('engineer'), ld = m.lang === 'LD', res = id => (m.results || []).find(r => r.id === id);
    const passed = m.rules.filter(r => (res(r.id) || {}).pass).length, all = !!m.results && passed === m.rules.length, firstBad = m.rules.find(r => mark(res(r.id)) === 'fail');
    const h = (n, t, extra = '') => `<div class="lsec"><span class="n">${n}</span><h3>${t}</h3>${extra}</div>`;
    $('#mission').innerHTML = `<div class="mission lesson" data-p="${pageOf(m)}">
      <div class="lsteps" role="group" aria-label="Parts of this lesson">${STEPS.map((t, i) => `<button data-pg="${i + 1}"><i>${i + 1}</i>${t}</button>`).join('')}</div>
      <div data-s="1"><div class="mhead"><span class="chipk lesson">Lesson ${m.index} of ${m.total}</span><span class="crumb">${esc(m.unit)} · about ${m.minutes} min</span>${m.capstone ? '<span class="chipk cap">project</span>' : ''}${m.real ? '<span class="chipk real">realistic ✓</span>' : ''}${m.done ? '<span class="chipk sandbox">passed</span>' : ''}</div>
      <h2>${esc(m.title)}</h2><p class="goal">${m.goal}</p>
      <div class="lopts"><span class="row"><span class="small muted">Language</span>${langSeg(m.lang, 'mlang')}</span><span class="row"><span class="small muted">Difficulty</span>${diffSeg(m.allow.diff, 'mdiff')}</span></div></div>
      ${all ? `<div data-s="4"><div class="done-banner"><span class="big">✓</span><div><b>Every rule is met. Lesson passed.</b><div class="small muted">${m.solutionViewed ? 'You looked at the reference solution. Try the next one without it.' : m.hints.length ? `Passed with ${m.hints.length} hint${m.hints.length > 1 ? 's' : ''}.` : 'Passed without hints.'}</div></div><span class="grow"></span>${m.next ? '<button class="primary" id="mNext">Next lesson →</button>' : '<b>That was the last one.</b>'}</div>
        <div class="card recap"><h3>What to take away</h3><ul>${m.recap.map(x => `<li>${x}</li>`).join('')}</ul><button id="mSol2">Compare with the reference program</button></div></div>` : ''}

      <details class="card prose" data-s="1" ${(m.done || m.results) && !document.documentElement.classList.contains('phone') ? '' : 'open'}><summary>${h(1, 'The idea')}</summary>${m.idea.map(p => `<p>${p}</p>`).join('')}
        <div class="exbox"><div class="exh"><b>Example from another machine.</b> ${m.ex.what}</div>${m.ex.st ? `<pre>${esc(m.ex.st)}</pre>` : ''}${m.ex.rungs ? LDE.figure(m.ex.rungs) : ''}<p class="muted small">The tags in this example don't exist in your lesson. Use the pattern, with the tags from the list below.</p></div></details>

      <div class="card" data-s="2">${h(2, 'The job')}
        <p class="muted small" style="margin:2px 0 4px">Your program passes when all of these are true. Nothing else is tested.</p>
        <ol class="jobs">${m.rules.map(r => `<li class="${mark(res(r.id))}">${r.text}</li>`).join('')}</ol>
        ${m.given ? `<div class="given"><b>Already done for you.</b> ${m.given}</div>` : ''}
        <details class="iod" ${m.done ? '' : 'open'}><summary>Tags you work with</summary><table class="io">${ioRows(m.io.inputs, 'Inputs: read these')}${ioRows(m.io.outputs, 'Outputs: write these')}${ioRows(m.io.vars.filter(v => !v.missing), 'Already declared for you')}${ioRows(m.io.vars.filter(v => v.missing), 'You declare these')}</table>
          <p class="muted small">You can add more tags of your own at any time.</p></details></div>

      <div class="card" data-s="3">${h(3, 'Build it', '<button id="mProg">Open the program</button>')}
        <ol class="steps">${m.steps.map(x => `<li>${x}</li>`).join('')}</ol>
        <div class="stuck">${m.allow.diff === 'realistic' ? '<span class="small muted">Realistic mode: no hints and no solution.</span>' : `<span class="small muted">Stuck?</span><button id="mHint" ${m.hints.length >= m.allow.hints ? 'disabled' : ''}>${m.hints.length ? 'Another hint' : 'Show a hint'} (${m.hints.length}/${m.hintCount})</button><button id="mSol" class="ghost" ${eng && m.allow.solution ? '' : 'disabled'}>Reference program</button>
          ${m.allow.diff === 'moderate' ? `<span class="small muted">${m.allow.hints > m.hints.length ? 'A hint is available.' : m.hints.length < m.hintCount ? 'Each check unlocks one hint.' : ''} ${m.allow.solution ? '' : `The reference program unlocks after 3 checks (${m.allow.checks}/3).`}</span>` : ''}`}</div>${hintsHtml(m.hints)}</div>

      <div class="card" id="mTest" data-s="4">${h(4, 'Try it, then check it', '<button id="mPlant" class="plant-go">Go to the machine</button>')}
        <p class="muted small" style="margin:2px 0 6px">Press <b>Download</b> in the Program tab first. Then test each rule by hand on the live machine. The check runs the same rules on a copy of it.${m.allow.sim === false ? ' In Realistic mode you can\'t set levels or cause faults yourself, but the check does.' : ''}</p>
        <ol class="tests">${m.rules.map(r => { const x = res(r.id); return `<li class="${mark(x)}"><span class="st"></span><div class="tb"><div class="rt">${r.text}</div>
          ${x && !x.pass ? `<div class="why">${x.waits ? '' : '<b>What went wrong:</b> '}${esc(x.msg)}</div>` : ''}${story(x, x && !x.pass && r === firstBad)}
          <dl><dt>Try</dt><dd>${tabLinks(r.how)}</dd><dt>You should see</dt><dd>${r.see}</dd></dl></div></li>`; }).join('')}</ol>
        <div class="mbar"><button class="primary" id="mCheck" ${eng ? '' : 'disabled'}>Check my program</button><span class="small muted">${m.results ? `Last check: ${passed} of ${m.rules.length} rules met.` : 'Not checked yet.'}</span></div></div>
      <div class="pnext">${[[1, 'The job'], [2, 'Build it']].map(([n, t]) => `<button class="primary" data-s="${n}" data-to="${n + 1}">Next: ${t} →</button>`).join('')}<button class="primary" data-s="3" id="mProg2">Open the program →</button></div>
      <div data-s="4">${gradeHtml(m, all)}</div>
      <div class="row between lnav" data-s="4">${m.prev ? '<button id="mPrev" class="ghost">← Previous</button>' : '<span></span>'}<span class="row"><button id="mAll" class="ghost">All lessons</button><button id="mAgain" class="ghost" ${eng ? '' : 'disabled'}>Start this lesson over</button></span>${m.next ? '<button id="mNext2" class="ghost">Next →</button>' : '<span></span>'}</div>
    </div>`;
    toPage(pageOf(m), true);
    $$('#mission [data-pg]').forEach(b => b.onclick = () => toPage(+b.dataset.pg)); $$('#mission [data-to]').forEach(b => b.onclick = () => toPage(+b.dataset.to));
    $('#mProg2').onclick = () => setTab('program');
    $('#mCheck').onclick = async e => {
      if (S.editorDirty) toast('Your editor has changes that are not downloaded. The check uses what is in the PLC.');
      e.target.disabled = true; e.target.textContent = 'Checking…';
      const r = await api('POST', '/api/grade', {});
      if (!r.ok) { toast(r.msg, true); e.target.disabled = false; e.target.textContent = 'Check my program'; return; }
      toast(r.done ? `Passed. Grade ${r.quality.grade} (${r.quality.score}/100)` : `${r.passed} of ${r.total} rules met`, !r.done);
      await renderMission();
      const el = r.done ? $('#mission .done-banner') : $('#mission .tests li.fail'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    $('#mProg').onclick = () => setTab('program');
    $('#mPlant').onclick = () => { if (matchMedia('(min-width:1150px)').matches) { const el = $('#sbPanel'); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.animate([{ boxShadow: '0 0 0 3px var(--accent)' }, { boxShadow: '0 0 0 0 transparent' }], 1200); } else setTab('plant'); };
    if ($('#mHint')) $('#mHint').onclick = async () => { const r = await api('POST', '/api/hint', {}); if (!r.ok) toast(r.msg, true); renderMission(); };
    $$('#mission [data-mdiff]').forEach(b => b.onclick = async () => { if (await setDiff(b.dataset.mdiff)) renderMission(); });
    $$('#mission [data-mlang]').forEach(b => b.onclick = () => {
      const lang = b.dataset.mlang; if (lang === m.lang) return;
      const name = lang === 'LD' ? 'Ladder Diagram' : 'Structured Text';
      ask(`Do this lesson in ${name}?`, `The lesson program is replaced by the ${name} starting point and downloaded. Your current ${ld ? 'ladder' : 'ST'} code for this lesson is discarded. New lessons will also start in ${name}.`, `Switch to ${name}`, async () => {
        const r = await api('POST', '/api/lang', { lang, lesson: true });
        if (r.ok === false && !r.lang) return toast(r.msg || 'Could not switch', true);
        await refreshProject(true); renderMission(); toast(`Lesson now in ${name}`);
      });
    });
    const showSolution = async () => {
      const r = await api('POST', '/api/solution', {}); if (!r.ok) return toast(r.msg, true);
      modal(`<h3>Reference program</h3><p class="muted small">One good way to do it. Yours can look different and still pass.</p><div class="prose solview">${programHtml(r.units)}</div>
        <div class="row" style="justify-content:flex-end;margin-top:10px"><button id="xLoad">Load it into the editor</button><button id="xNo" class="primary">Close</button></div>`);
      $('#xNo').onclick = closeModal;
      $('#xLoad').onclick = () => { closeModal(); S.units = canonUnits(r.units); S.cur = S.units.pous[0].id; edited(); setTab('program'); toast('Loaded into the editor. Undo brings your program back. Press Download to try it.'); };
      if (!m.done) renderMission();
    };
    if ($('#mSol2')) $('#mSol2').onclick = showSolution;
    if ($('#mSol')) $('#mSol').onclick = () => (m.done || m.solutionViewed ? showSolution() : ask('Show the reference program?', 'Your progress will note that you looked. A hint might be enough.', 'Show it', showSolution));
    $('#mAgain').onclick = () => ask('Start this lesson over?', 'Your program for this lesson is replaced by the starting point, and the machine goes back to its initial state. Your grade and progress are kept.', 'Start over', async () => { await api('POST', '/api/reset-project', { part: 'all' }); await refreshProject(true); renderMission(); });
    if ($('#mNext')) $('#mNext').onclick = () => go(m.next);
    if ($('#mNext2')) $('#mNext2').onclick = () => go(m.next);
    if ($('#mPrev')) $('#mPrev').onclick = () => go(m.prev);
    $('#mAll').onclick = () => openHome('learn');
  }
  const hintsHtml = h => h.length ? `<ul class="hints">${h.map((x, i) => `<li><b>Hint ${i + 1}</b>${x}</li>`).join('')}</ul>` : '';
  function ask(title, text, yes, fn) {
    modal(`<h3>${title}</h3><p class="muted">${text}</p><div class="row" style="justify-content:flex-end"><button id="xNo">Cancel</button><button id="xYes" class="primary">${yes}</button></div>`);
    $('#xNo').onclick = closeModal; $('#xYes').onclick = () => { closeModal(); fn(); };
  }
  function renderChallenge() {
    const m = M, eng = can('engineer');
    const sensors = S.info.project.sensors.map(s => ['s:' + s.tag, s.tag, s.desc || (s.type === 'analog' ? 'transmitter' : 'sensor')]);
    const acts = S.info.plant.actuators.map(([n, , , d]) => ['a:' + n, n, d]);
    const rep = new Set(m.replaced);
    const b = m.breakdown;
    $('#mission').innerHTML = `<div class="mission">
      <div class="mhead"><span class="chipk challenge">Work order ${esc(m.id)}</span><span class="diff ${m.difficulty}">${m.difficulty}</span><span class="crumb">par ${fmtT(m.par)}</span><span class="grow"></span>
        <span class="timer${m.elapsed > m.par ? ' over' : ''}" id="mTimer">${fmtT(m.elapsed)}</span></div>
      <h2>${esc(m.title)}</h2>
      <div class="ticket">${m.ticket}</div>
      ${m.done ? `<div class="done-banner"><span class="big">${m.score}</span><div><b>Work order closed.</b><div class="small">Root cause: ${esc((m.causes.find(c => c.id === m.rootCause) || {}).text || m.rootCause)}${b && !b.causeOk ? ' — you picked a different cause' : ''}</div><div class="small muted">Best score: ${m.best}</div></div></div>
        <div class="card"><h3>Score</h3><table class="breakdown"><tr><td>Base</td><td>${b.base}</td></tr><tr><td>Time (${fmtT(b.elapsed)} vs par ${fmtT(m.par)})</td><td>${b.time}</td></tr><tr><td>Hints</td><td>${b.hints}</td></tr>
          <tr><td>Healthy parts replaced (${b.unneeded})</td><td>${b.parts}</td></tr><tr><td>Production stops (PLC to STOP)</td><td>${b.stops || 0}</td></tr><tr><td>Root cause</td><td>${b.cause}</td></tr><tr><td>Rejected attempts</td><td>${b.retries}</td></tr><tr class="tot"><td>Total</td><td>${m.score}</td></tr></table>
          <div class="mbar"><button id="mRestart">Try again</button><button id="mAll" class="primary">More work orders</button></div></div>` : ''}
      <div class="card"><h3>Acceptance tests</h3>${objList(m.objectives, m.results)}</div>
      ${m.done ? '' : `<details class="card"><summary>Rules on the plant floor</summary><ul class="rules">
        <li><b class="y">Online, while running:</b> monitor tags, trends and the ladder; edit program logic and do a normal (warm) download — an online edit; add new variables; change tag names, signal format/scaling and transmitter range in the I/O tab; operate the HMI and panel.</li>
        <li><b class="n">Needs the PLC in STOP:</b> a full (cold) download, changing data types (UDTs), and changing the type or size of an existing variable. Stopping the PLC stops production and costs 75 points.</li>
        <li><b class="n">Needs a lockout (LOTO):</b> replacing or repairing devices, rewiring (NO/NC, what a sensor is wired to), moving a sensor, adjusting switch setpoints, adding or removing field devices, clearing jams. While locked out every output is de-energised.</li>
        <li><b class="n">Before closing:</b> remove your lock, remove all forces, and leave the PLC in RUN. Simulation controls (fault injection, plant reset) are not available.</li></ul></details>
      <div class="card"><div class="row between"><h3 style="margin:0">Lockout / tagout</h3>
          <button id="mLoto" class="${m.loto ? 'primary' : 'danger'}" ${eng ? '' : 'disabled'}>${m.loto ? 'Remove lock — return to service' : 'Lock out machine'}</button></div>
        <p class="muted small" style="margin:6px 0 0">${m.loto ? '🔒 Locked out: all outputs are de-energised. You can replace devices and change field wiring now.' : 'Isolate energy before hands-on work. The PLC keeps scanning, but every output is held off while the lock is on.'}${m.stops ? ` · Production stops so far: ${m.stops}` : ''}</p></div>
      <div class="card"><h3>Maintenance</h3><p class="muted small" style="margin:0 0 6px">Replace a field device or repair an actuator (needs the lockout). A replacement fixes a hardware failure — but replacing healthy parts costs points. Configuration and program problems are fixed in the I/O and Program tabs.</p>
        <details><summary class="small">Sensors (${sensors.length})</summary><div class="maint">${sensors.map(([k, n, d]) => `<div class="mi${rep.has(k) ? ' rep' : ''}"><span>${esc(n)}<small>${esc(d)}</small></span><button data-rep="${esc(k)}" ${rep.has(k) || !eng || !m.loto ? 'disabled' : ''} title="${m.loto ? '' : 'Lock out the machine first'}">${rep.has(k) ? 'Replaced' : 'Replace'}</button></div>`).join('')}</div></details>
        <details><summary class="small">Actuators (${acts.length})</summary><div class="maint">${acts.map(([k, n, d]) => `<div class="mi${rep.has(k) ? ' rep' : ''}"><span>${esc(n)}<small>${esc(d)}</small></span><button data-rep="${esc(k)}" ${rep.has(k) || !eng || !m.loto ? 'disabled' : ''} title="${m.loto ? '' : 'Lock out the machine first'}">${rep.has(k) ? 'Repaired' : 'Repair'}</button></div>`).join('')}</div></details></div>
      <div class="card"><div class="row between"><h3 style="margin:0">Hints</h3><button id="mHint" ${m.hints.length >= m.hintCount ? 'disabled' : ''}>Hint (−100 points) ${m.hints.length}/${m.hintCount}</button></div>${hintList(m.hints)}</div>
      <div class="card"><h3>Close the work order</h3><p class="muted small" style="margin:0 0 8px">The acceptance tests run against your current plant, I/O configuration and the program in the PLC. A rejected attempt costs 50 points.</p>
        <div class="row"><select id="mCause" style="flex:1;min-width:220px"><option value="">Root cause…</option>${m.causes.map(c => `<option value="${c.id}">${esc(c.text)}</option>`).join('')}</select>
          <button class="primary" id="mSubmit" ${eng ? '' : 'disabled'}>Submit</button></div></div>
      <div class="row between"><button id="mRestart" class="ghost">Restart this work order</button><button id="mAll" class="ghost">All work orders</button></div>`}
    </div>`;
    $$('#mission [data-rep]').forEach(bt => bt.onclick = async () => {
      if (bt.dataset.sure !== '1') { bt.dataset.sure = '1'; bt.textContent = 'Confirm'; return; }
      const r = await api('POST', '/api/challenge/replace', { what: bt.dataset.rep }); if (!r.ok) return toast(r.msg, true);
      toast('Done — the part was swapped'); renderMission();
    });
    if ($('#mHint')) $('#mHint').onclick = async () => { await api('POST', '/api/hint', {}); renderMission(); };
    if ($('#mLoto')) $('#mLoto').onclick = async () => {
      const r = await api('POST', '/api/challenge/loto', { on: !m.loto }); if (!r.ok) return toast(r.msg, true);
      toast(r.loto ? 'Locked out — outputs de-energised' : 'Lock removed — machine back in service'); renderMission();
    };
    if ($('#mSubmit')) $('#mSubmit').onclick = async e => {
      const cause = $('#mCause').value; if (!cause) return toast('Pick the root cause first', true);
      if (S.editorDirty) toast('Your editor has changes that are not downloaded — testing what is in the PLC.');
      e.target.disabled = true; e.target.textContent = 'Testing…';
      const r = await api('POST', '/api/challenge/submit', { cause });
      if (!r.ok) { toast(r.msg, true); e.target.disabled = false; e.target.textContent = 'Submit'; return; } else toast(r.pass ? `Work order closed — ${r.score} points` : 'Rejected: the acceptance tests still fail', !r.pass);
      renderMission();
    };
    const restart = async () => {
      modal(`<h3>Restart this work order?</h3><p class="muted">The plant, program and I/O go back to the reported state and the clock restarts.</p><div class="row" style="justify-content:flex-end"><button id="xNo">Cancel</button><button id="xYes" class="danger">Restart</button></div>`);
      $('#xNo').onclick = closeModal;
      $('#xYes').onclick = async () => { closeModal(); await api('POST', '/api/reset-project', { part: 'all' }); await refreshProject(true); renderMission(); };
    };
    $$('#mRestart').forEach(x => x.onclick = restart);
    $$('#mAll').forEach(x => x.onclick = () => openHome('chal'));
  }
  function tick() {
    if (!M || M.kind !== 'challenge' || M.done) return;
    const el = $('#mTimer'); if (!el) return;
    const s = Math.round((Date.now() - M.startedAt) / 1000);
    const t = fmtT(s); if (el.textContent !== t) { el.textContent = t; el.classList.toggle('over', s > M.par); }
  }

  // ---------------------------------------------------------------- build tab
  let cat = null;
  let buildView = 'machine';
  async function renderBuild() {
    if (!S.info || S.info.kind !== 'sandbox') return;
    if (!cat) { const r = await api('GET', '/api/catalog'); if (r.ok) cat = r; }
    let bm = $('#buildMachine');
    if (!bm) {
      $('#build').innerHTML = `<div class="buildsw seg"><button data-bsw="machine" class="on">Machine</button><button data-bsw="net">Network &amp; racks</button></div><div id="buildMachine"></div><div id="buildNet" hidden></div>`;
      bm = $('#buildMachine');
      $$('#build [data-bsw]').forEach(b => b.onclick = () => { buildView = b.dataset.bsw; $$('#build [data-bsw]').forEach(x => x.classList.toggle('on', x === b)); $('#buildMachine').hidden = buildView !== 'machine'; $('#buildNet').hidden = buildView !== 'net'; renderBuild(); });
    }
    if (buildView === 'net') { NET.mount($('#buildNet'), { ws: S.info.ws, network: S.info.project.network, editable: can('engineer'), api, toast }); return; }
    SBX.Builder.mount(bm, { ws: S.info.ws, layout: S.info.project.layout, sensors: S.info.project.sensors, cat, editable: can('engineer'), api, toast,
      onApplied: () => refreshProject() });
  }
  function onProject(wsChanged) {
    document.body.dataset.kind = S.info.kind;
    $('#wsBtn').innerHTML = `<span class="chipk ${S.info.kind}">${{ lesson: 'Lesson', challenge: 'Challenge', sandbox: 'My machine', practice: 'Practice' }[S.info.kind]}</span><span class="nm">${esc(S.info.wsName)}</span>`;
    if (wsChanged) { S.allTabs = false; SCROLL = {}; }
    applyTabs();
    const tab = document.body.dataset.tab;
    if ((tab === 'mission' && !['lesson', 'challenge'].includes(S.info.kind)) || (tab === 'build' && S.info.kind !== 'sandbox')) setTab(defaultTab());
    else if (tab === 'mission' && wsChanged) renderMission();
    if (S.info.kind === 'sandbox' && cat) SBX.Builder.sync({ ws: S.info.ws, layout: S.info.project.layout, sensors: S.info.project.sensors, editable: can('engineer'), cat });
  }
  /* Lessons only show the tabs they need; "More" reveals the rest for this visit */
  function applyTabs() {
    const want = S.info.tabs, all = !want || S.allTabs;
    let hid = 0;
    $$('#tabs button[data-t]').forEach(b => { const h = !all && !want.includes(b.dataset.t); b.classList.toggle('lt-hide', h); if (h && !['build', 'plant', 'mission'].includes(b.dataset.t) && !b.hidden) hid++; });
    const m = $('#moreTabs');
    m.hidden = !want; m.textContent = S.allTabs ? 'Fewer ▴' : `More (${hid}) ▾`;
    m.onclick = () => { S.allTabs = !S.allTabs; applyTabs(); if (!S.allTabs && $(`#tabs [data-t="${document.body.dataset.tab}"]`).classList.contains('lt-hide')) setTab('mission'); };
    const cur = $(`#tabs [data-t="${document.body.dataset.tab}"]`);
    if (cur && cur.classList.contains('lt-hide')) setTab('mission');
  }
  /** the current lesson, loaded if needed (for the strip on phones) */
  async function lesson() { if (S.info.kind !== 'lesson') return null; if (!M || 'lesson-' + M.id !== S.info.ws) await loadMission(); return M && M.kind === 'lesson' ? M : null; }
  return { lesson, toPage, tabLinks, current: () => M, applyTabs, openHome, closeHome, renderMission, renderBuild, onProject, tick, defaultTab };
})();
