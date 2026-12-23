'use strict';
/* Trend tab: live 10 Hz view up to 2 minutes, stored 1 s history up to 8 hours, scroll back, two cursors, CSV. */
const TREND = (() => {
  const T = { win: 60, end: null, cur: null, on: false, data: null, frozen: null, key: '', at: 0, busy: false, near: 0 };
  const cv = $('#trend'), K = p => String(p.tag || '').replace(/\s+/g, '').toUpperCase();
  const live = () => T.end === null;
  const now = () => (S.hist.t.length ? S.hist.t[S.hist.t.length - 1] : Date.now());
  const span = () => { const to = live() ? now() : T.end; return [to - T.win * 1000, to]; };
  const useHist = () => T.win <= 120 && (live() || T.frozen);

  function pens() {
    S.pens = JSON.parse(JSON.stringify(S.info.project.pens || []));
    const save = debounce(() => { S.info.project.pens = S.pens; api('PUT', '/api/pens', { pens: S.pens }); T.key = ''; }, 500);
    const opts = '<datalist id="penDL">' + App.tagNames().map(n => `<option value="${esc(n)}">`).join('') +
      S.info.tags.filter(t => t.kind === 'FB').map(t => (t.type === 'PID' ? ['Y', 'P', 'I', 'D', 'E'] : ['CTU', 'CTD', 'CTUD'].includes(t.type) ? ['ACC'] : ['TON', 'TOF', 'TP', 'RTO'].includes(t.type) ? ['ACC', 'DN'] : ['Q']).map(m => `<option value="${esc(t.name)}.${m}">`).join('')).join('') + '</datalist>';
    const draw = () => {
      $('#penList').innerHTML = opts + S.pens.map((p, i) => `<div class="pen" data-i="${i}"><span class="sw" style="background:${PEN_COLORS[i]}"></span>
        <input list="penDL" data-k="tag" value="${esc(p.tag)}" placeholder="Tag"><input type="number" step="any" data-k="min" value="${p.min}" title="scale min"><input type="number" step="any" data-k="max" value="${p.max}" title="scale max">
        <span class="small" data-pv="${i}">—</span><button data-del="${i}" title="Remove pen">✕</button></div>`).join('');
      $$('#penList [data-k]').forEach(inp => inp.oninput = () => { const p = S.pens[+inp.closest('.pen').dataset.i]; p[inp.dataset.k] = inp.dataset.k === 'tag' ? inp.value : parseFloat(inp.value); save(); });
      $$('#penList [data-del]').forEach(b => b.onclick = () => { S.pens.splice(+b.dataset.del, 1); save(); draw(); });
    };
    draw();
    $('#penAddBtn').onclick = () => { if (S.pens.length >= 6) return toast('Maximum 6 pens'); S.pens.push({ tag: '', min: 0, max: 100 }); save(); draw(); };
    $('#penAutoBtn').onclick = () => {
      S.pens.forEach((p, i) => {
        const s = series(i); if (!s) return; const [a, b] = span(); let lo = Infinity, hi = -Infinity;
        for (let k = 0; k < s.t.length; k++) if (s.t[k] >= a && s.t[k] <= b) { if (s.lo[k] !== null && s.lo[k] < lo) lo = s.lo[k]; if (s.hi[k] !== null && s.hi[k] > hi) hi = s.hi[k]; }
        if (lo > hi) return; const m = (hi - lo) * 0.08 || Math.abs(hi) * 0.1 || 1, r = x => +x.toPrecision(3); p.min = lo >= 0 && lo - m < 0 ? 0 : r(lo - m); p.max = r(hi + m);
      });
      save(); draw();
    };
    T.key = ''; state();
  }
  /** the points of pen i: { t, lo, hi } */
  function series(i) {
    const k = K(S.pens[i]);
    if (useHist()) { const h = T.frozen || S.hist, a = h.v[alias(k)]; return a ? { t: h.t, lo: a, hi: a } : null; }
    const d = T.data, a = d && d.v[k]; if (!a) return null;
    return a._s || Object.defineProperty(a, '_s', { value: { t: d.t, lo: a.filter((_, j) => !(j & 1)), hi: a.filter((_, j) => j & 1) } })._s;
  }
  function alias(k) { const h = (T.frozen || S.hist).v; if (k in h) return k; const sk = k.replace(/^PROGRAM:[^.]+\./, ''); if (sk !== k && sk in h) return sk; const d = k.lastIndexOf('.'); if (d < 0) return k; const b = k.slice(0, d + 1); return (({ DN: ['Q', 'QU'], ACC: ['ET', 'CV'], PRE: ['PT', 'PV'], EN: ['IN'] })[k.slice(d + 1)] || []).map(m => b + m).find(x => x in h) || k; }
  async function fetchLong() {
    const [a, b] = span(), key = [T.win, live() ? 'live' : T.end, S.info.ws, S.pens.map(K).join()].join('|'), every = Math.max(1500, T.win * 1000 / 600);
    if (T.busy || (key === T.key && (!live() || Date.now() - T.at < every))) return;
    T.busy = true; T.key = key; T.at = Date.now();
    try { const r = await api('GET', `/api/trend?tags=${encodeURIComponent(S.pens.map(K).filter(Boolean).join())}&from=${Math.round(a - 2000)}&to=${Math.round(b)}&steps=${Math.max(200, cv.clientWidth)}`); if (r.ok) T.data = r; } catch (e) { T.key = ''; } finally { T.busy = false; }
  }
  const valAt = (s, t) => { if (!s || !s.t.length) return undefined; let a = 0, b = s.t.length - 1; while (a < b) { const m = (a + b) >> 1; if (s.t[m] < t) a = m + 1; else b = m; } if (a > 0 && Math.abs(s.t[a - 1] - t) < Math.abs(s.t[a] - t)) a--; const gap = Math.max(2500, 2.5 * T.win * 10); return Math.abs(s.t[a] - t) > gap || s.hi[a] === null ? undefined : s.hi[a]; };
  const two = n => String(n).padStart(2, '0'), clock = (t, sec) => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}${sec ? ':' + two(d.getSeconds()) : ''}`; };
  const durT = ms => { const s = Math.abs(ms) / 1000; return s < 60 ? s.toFixed(1) + ' s' : s < 3600 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min`; };
  const box = () => ({ W: cv.clientWidth, H: cv.clientHeight, L: 8, R: cv.clientWidth - 8, T: 6, B: cv.clientHeight - 18 });

  function draw() {
    if (!useHist()) fetchLong();
    const { W, H, L, R, T: top, B } = box(); if (!W || !H) return;
    const dpr = Math.min(devicePixelRatio || 1, 2); if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d'), tc = S.trendCol || { grid: '#e4e7eb', text: '#8b949e' }, [t0, t1] = span(), x = t => L + (R - L) * (t - t0) / (t1 - t0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    g.strokeStyle = tc.grid; g.fillStyle = tc.text; g.lineWidth = 1; g.font = '11px "JetBrains Mono", monospace'; g.textAlign = 'center';
    for (let i = 0; i <= 4; i++) { const y = top + (B - top) * i / 4; g.beginPath(); g.moveTo(L, y); g.lineTo(R, y); g.stroke(); }
    const steps = [5, 10, 20, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200], st = (steps.find(s => T.win / s <= Math.max(3, W / 95)) || 7200) * 1000, off = new Date().getTimezoneOffset() * 60000;
    for (let t = Math.ceil((t0 - off) / st) * st + off; t <= t1; t += st) { const X = x(t); g.beginPath(); g.moveTo(X, top); g.lineTo(X, B); g.stroke(); if (X > 26 && X < W - 26) g.fillText(clock(t, st < 60000), X, H - 4); }
    S.pens.forEach((p, i) => {
      const s = series(i); if (!s) return; const lo = +p.min || 0, hi = Number.isFinite(+p.max) && +p.max !== lo ? +p.max : lo + 1, y = v => B - (B - top) * clamp((v - lo) / (hi - lo), -0.02, 1.02);
      g.strokeStyle = PEN_COLORS[i]; g.lineWidth = 1.6; g.lineJoin = 'round'; g.beginPath(); let up = false, last = 0;
      const gap = Math.max(3000, T.win * 8);
      for (let k = 0; k < s.t.length; k++) {
        const t = s.t[k]; if (t < t0 || t > t1) { up = false; continue; } if (s.lo[k] === null || s.lo[k] === undefined) { up = false; continue; }
        if (up && t - last > gap) up = false; last = t;
        const X = x(t); if (up) g.lineTo(X, y(s.lo[k])); else g.moveTo(X, y(s.lo[k])); up = true;
        if (s.hi[k] !== s.lo[k]) g.lineTo(X, y(s.hi[k]));
      }
      g.stroke();
    });
    if (T.on && T.cur) T.cur.forEach((t, i) => { const X = x(t); if (X < L - 1 || X > R + 1) return; g.strokeStyle = tc.text; g.setLineDash([4, 3]); g.lineWidth = 1.4; g.beginPath(); g.moveTo(X, top); g.lineTo(X, B); g.stroke(); g.setLineDash([]); g.fillStyle = tc.text; const bx = clamp(X, L + 9, R - 9); g.fillRect(bx - 9, top, 18, 16); g.fillStyle = tc.bg || '#fff'; g.font = '700 11px sans-serif'; g.fillText('AB'[i], bx, top + 12); });
  }
  function readout() {
    const el = $('#trRead'); if (!T.on || !T.cur) { if (!el.hidden) el.hidden = true; return; }
    const [a, b] = T.cur, f = v => (v === undefined ? '—' : fmt(v)), h = `<table class="tt trt"><tr><th></th><th>A<div>${clock(a, 1)}</div></th><th>B<div>${clock(b, 1)}</div></th><th>B − A<div>${durT(b - a)}</div></th></tr>` +
      S.pens.map((p, i) => { if (!p.tag) return ''; const s = series(i), x = valAt(s, a), y = valAt(s, b); return `<tr><td class="nm"><span class="sw" style="background:${PEN_COLORS[i]}"></span>${esc(p.tag)}</td><td>${f(x)}</td><td>${f(y)}</td><td>${x === undefined || y === undefined ? '—' : f(y - x)}</td></tr>`; }).join('') + '</table>';
    if (el._h !== h) { el._h = h; el.innerHTML = h; } el.hidden = false;
  }
  function state() {
    $('#trPause').textContent = live() ? 'Pause' : 'Go live'; $('#trPause').classList.toggle('primary', !live());
    $('#trCur').classList.toggle('on', T.on); $('#trWin').value = String(T.win);
    const old = T.data && T.data.oldest, [a] = span();
    $('#trInfo').textContent = live() ? (T.win > 120 && old && old > a ? `History so far starts at ${clock(old, 1)}` : 'Live') : `Until ${clock(T.end, 1)}${T.data && old && T.end <= old ? ' · nothing recorded this far back' : ''}`;
  }
  const freeze = () => { const f = { t: S.hist.t.slice(), v: {} }; T.frozen = null; for (const p of S.pens) { const k = alias(K(p)); if (S.hist.v[k]) f.v[k] = S.hist.v[k].slice(); } T.frozen = f; };
  function stopAt(end) {
    if (live()) freeze();
    const n = now(); T.end = Math.min(end, n);
    if (T.frozen && T.end < n - 300 && T.end - T.win * 1000 < T.frozen.t[0] - 500) T.frozen = null;      // scrolled past the 10 Hz data: use the 1 s history
    T.key = ''; state();
  }
  function goLive() { T.end = null; T.frozen = null; T.key = ''; state(); }
  $('#trPause').onclick = () => (live() ? stopAt(now()) : goLive());
  $('#trBack').onclick = () => stopAt((live() ? now() : T.end) - T.win * 500);
  $('#trFwd').onclick = () => { if (live()) return; const e = T.end + T.win * 500; e >= now() ? goLive() : stopAt(e); };
  $('#trWin').onchange = e => { T.win = +e.target.value; if (!live()) { T.frozen = null; } T.key = ''; T.data = null; if (T.cur) { const [a, b] = span(); T.cur = [a + (b - a) * 0.3, a + (b - a) * 0.7]; } state(); };
  $('#trCur').onclick = () => { T.on = !T.on; if (T.on) { if (live()) stopAt(now()); const [a, b] = span(); T.cur = [a + (b - a) * 0.3, a + (b - a) * 0.7]; toast('Drag the A and B lines'); } state(); };
  // drag: cursors when they are on, otherwise scroll through time
  let drag = null;
  const tAt = e => { const r = cv.getBoundingClientRect(), { L, R } = box(), [a, b] = span(); return a + (b - a) * clamp((e.clientX - r.left - L) / (R - L), 0, 1); };
  cv.addEventListener('pointerdown', e => { if (drag) return; const t = tAt(e); if (T.on) { const i = Math.abs(T.cur[0] - t) <= Math.abs(T.cur[1] - t) ? 0 : 1; drag = { i, id: e.pointerId }; T.cur[i] = t; } else drag = { x: e.clientX, end: live() ? now() : T.end, id: e.pointerId, moved: false }; try { cv.setPointerCapture(e.pointerId); } catch (x) {} });
  cv.addEventListener('pointermove', e => { if (!drag || e.pointerId !== drag.id) return; if (drag.i !== undefined) { T.cur[drag.i] = tAt(e); return; } const dx = e.clientX - drag.x; if (!drag.moved && Math.abs(dx) < 6) return; drag.moved = true; stopAt(drag.end - dx * T.win * 1000 / (cv.clientWidth - 16)); });
  const up = e => { if (drag && e.pointerId === drag.id) drag = null; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  $('#trCsv').onclick = async () => {
    const ps = S.pens.map((p, i) => [p, i]).filter(([p]) => p.tag); if (!ps.length) return toast('Add a pen first', true);
    const [a, b] = span(); let rows = [], head;
    if (useHist()) { const ss = ps.map(([, i]) => series(i)), t = (T.frozen || S.hist).t; head = ps.map(([p]) => p.tag); for (let k = 0; k < t.length; k++) if (t[k] >= a && t[k] <= b) rows.push([t[k], ...ss.map(s => (s ? s.lo[k] : null))]); }
    else { const r = await api('GET', `/api/trend?tags=${encodeURIComponent(ps.map(([p]) => K(p)).join())}&from=${Math.round(a)}&to=${Math.round(b)}&steps=30000`); head = ps.map(([p]) => p.tag); rows = r.t.map((t, k) => [t, ...ps.map(([p]) => (r.v[K(p)] || [])[k * 2])]); }
    if (!rows.length) return toast('No data in this window', true);
    saveCsv(`trend-${S.info.ws}`, [['Time', ...head], ...rows.map(r => [stamp(r[0]), ...r.slice(1)])]); toast(`${rows.length} rows exported`);
  };
  function tick() {
    draw(); readout();
    const n = performance.now(); if (n - T.near > 500) { T.near = n; state(); }
    S.pens.forEach((p, i) => { const el = document.querySelector(`[data-pv="${i}"]`); if (el) el.textContent = fmt(App.val(p.tag)); });
  }
  return { pens, tick, reset() { goLive(); T.data = null; T.on = false; T.cur = null; }, T };
})();
const renderPens = TREND.pens, updateTrendTab = TREND.tick;

function stamp(t) { const d = new Date(t), p = (n, w = 2) => String(n).padStart(w, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`; }
function saveCsv(name, rows) {
  // text starting with = + - @ would run as a formula when the file is opened in a spreadsheet
  const cell = v => { if (v === null || v === undefined) return ''; if (typeof v === 'number') return String(v); let s = String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = `${name}-${stamp(Date.now()).slice(0, 19).replace(/[: ]/g, '-')}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
