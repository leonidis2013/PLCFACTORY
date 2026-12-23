'use strict';
// Damaged files, runaway programs, RETAIN across restarts, sign-in throttling and forwarded addresses — against a real server process.
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plcf-')), PORT = 8190 + Math.floor(Math.random() * 500);
let bad = 0, child = null, out = '';
const ok = (n, c, x) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' → ' + JSON.stringify(x)}`); if (!c) bad++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
function rq(method, p, body, opt = {}) {
  return new Promise((res, rej) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path: p, timeout: 6000, headers: Object.assign({ 'Content-Type': 'application/json' }, opt.ck ? { Cookie: opt.ck } : {}, opt.h || {}) }, m => {
      if (opt.stream) return res(m);
      let s = ''; m.on('data', d => { s += d; }); m.on('end', () => { let j = null; try { j = JSON.parse(s); } catch {} res({ code: m.statusCode, j, text: s, cookie: String((m.headers['set-cookie'] || [''])[0]).split(';')[0] }); });
    });
    r.on('timeout', () => r.destroy(new Error('timeout'))); r.on('error', rej); r.end(body ? JSON.stringify(body) : undefined);
  });
}
async function start(dir, env = {}) {
  out = ''; child = spawn(process.execPath, [path.join(__dirname, '../server/index.js')], { env: Object.assign({}, process.env, { DATA_DIR: dir, PORT, MODBUS: 'off' }, env) });
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  for (let i = 0; i < 60; i++) { try { await rq('GET', '/healthz'); return; } catch { await wait(100); } } throw new Error('server did not start: ' + out);
}
const stop = sig => new Promise(r => { child.once('exit', r); child.kill(sig || 'SIGTERM'); });
async function snap(ck) { const m = await rq('GET', '/api/stream', null, { stream: true, ck }); return new Promise(r => { let s = ''; m.on('data', d => { s += d; const q = /data: (.*)\n\n/.exec(s); if (q) { m.destroy(); r(JSON.parse(q[1])); } }); }); }
const half = f => fs.writeFileSync(f, fs.readFileSync(f, 'utf8').slice(0, Math.floor(fs.statSync(f).size / 2)));
const prog = (g, src) => ({ types: '', globals: g, pous: [{ id: 'm', name: 'Main', lang: 'ST', src }] });
const login = (u, p, ip) => rq('POST', '/api/login', { username: u, password: p }, ip ? { h: { 'X-Forwarded-For': ip } } : {});

(async () => {
  // ---- PLC: retain, runaway, damaged project
  const a = path.join(root, 'a'), off = { AUTH: 'off' }; fs.mkdirSync(a); await start(a, off);
  await rq('POST', '/api/sandbox/new', { name: 'rig', template: 'line', lang: 'ST' });
  const G = 'VAR_GLOBAL RETAIN Hours : DINT; Tot : CTU; Hist : ARRAY[1..3] OF REAL; END_VAR VAR_GLOBAL Plain : DINT; END_VAR';
  await rq('POST', '/api/download', prog(G, 'Tot(CU := FALSE, PV := 5);'));
  for (const [t, v] of [['Hours', 1234], ['Plain', 7], ['Hist[2]', 4.5]]) await rq('POST', '/api/write', { tag: t, value: v });
  await stop(); await start(a, off); let s = await snap();
  ok('RETAIN survives a normal restart, ordinary variables do not', s.tags.HOURS === 1234 && s.tags['HIST[2]'] === 4.5 && s.tags.PLAIN === 0, s.tags);
  await rq('POST', '/api/write', { tag: 'Hours', value: 2000 }); await wait(6000); await stop('SIGKILL'); await start(a, off); s = await snap();
  ok('RETAIN survives a power cut (saved within 5 s)', s.tags.HOURS === 2000, s.tags);
  await rq('POST', '/api/workspace', { id: 'tank' }); await rq('POST', '/api/workspace', { id: 'sb-rig' }); s = await snap();
  ok('RETAIN survives switching machines', s.tags.HOURS === 2000, s.tags);
  const ex = await rq('GET', '/api/export'); ok('export does not carry retained values', !ex.j.retain, ex.j.retain);
  await rq('POST', '/api/download', Object.assign({ cold: true }, prog(G, ';'))); await wait(150); s = await snap(); ok('cold download resets RETAIN', s.tags.HOURS === 0, s.tags);
  const L = '1 TO 90000 DO ';
  for (const [n, src] of [['FOR', `FOR i:=${L}FOR j:=${L}FOR k:=${L}n:=n+1; END_FOR; END_FOR; END_FOR;`], ['WHILE', 'FOR i:=' + L + 'j:=0; WHILE j<90000 DO j:=j+1; END_WHILE; END_FOR;'], ['REPEAT', 'FOR i:=' + L + 'j:=0; REPEAT j:=j+1; UNTIL j>90000 END_REPEAT; END_FOR;']]) {
    await rq('POST', '/api/download', prog('', 'VAR i,j,k,n : DINT; END_VAR ' + src)); await rq('POST', '/api/mode', { mode: 'RUN' }); await wait(600);
    const t = Date.now(); s = await snap(); ok(`runaway ${n}: PLC faults on the watchdog, app stays up`, s.plc === 'FAULT' && /Watchdog/.test(s.fault) && Date.now() - t < 1500, [s.plc, s.fault]);
  }
  await wait(500); await stop(); const pf = path.join(a, 'projects/sb-rig.json'); half(pf); await start(a, off);
  let p = await rq('GET', '/api/project'); ok('damaged machine file: restored from backup', p.j.project.layout.components.length === 5 && fs.readdirSync(path.dirname(pf)).some(f => f.includes('.damaged-')), p.j.project.layout);
  await stop(); half(pf); fs.writeFileSync(pf + '.bak', ''); const n0 = fs.readdirSync(path.dirname(pf)).length; await start(a, off);
  ok('no backup either: the damaged file is kept aside', fs.readdirSync(path.dirname(pf)).length > n0, fs.readdirSync(path.dirname(pf))); await stop();

  // ---- sign-in
  const b = path.join(root, 'b'), env = { ADMIN_USER: 'boss', ADMIN_PASSWORD: 'longpassword1', TRUST_PROXY: 'true' }; fs.mkdirSync(b); await start(b, env);
  ok('sign-in page can load its stylesheets', (await rq('GET', '/css/mobile.css')).code === 200);
  const boss = (await login('boss', 'longpassword1', '198.51.100.7')).cookie;
  const seen = async h => (await rq('GET', '/api/settings', null, { ck: boss, h })).j.diag.clientIp;
  ok('typed-in X-Forwarded-For is ignored', await seen({ 'X-Forwarded-For': '192.168.1.9, 203.0.113.9' }) === '203.0.113.9');
  ok('chained own proxies are skipped', await seen({ 'X-Forwarded-For': '203.0.113.9, 172.18.0.2' }) === '203.0.113.9');
  ok('fake CF-Connecting-IP is ignored', await seen({ 'X-Forwarded-For': '203.0.113.9', 'CF-Connecting-IP': '192.168.1.9' }) === '203.0.113.9');
  ok('real Cloudflare visitor address is used', await seen({ 'X-Forwarded-For': '203.0.113.9, 162.158.10.1', 'CF-Connecting-IP': '203.0.113.9' }) === '203.0.113.9');
  let c = []; for (let i = 0; i < 6; i++) c.push((await login('boss', 'x', `10.9.9.${i}, 203.0.113.50`)).code);
  ok('5 failures lock that address out, whatever it claims', c[5] === 429, c);
  ok('…but not the real user elsewhere', (await login('boss', 'longpassword1', '198.51.100.8')).code === 200);
  for (let i = 0; i < 60; i++) await login('boss', 'x', `203.0.113.${100 + i}`);
  ok('attack from many addresses: strangers blocked', (await login('boss', 'longpassword1', '192.0.2.44')).code === 429);
  ok('…signed-in address and LAN still work', (await login('boss', 'longpassword1', '198.51.100.7')).code === 200 && (await login('boss', 'longpassword1', '192.168.1.20')).code === 200);
  await rq('POST', '/api/users', { username: 'kid', password: 'kidpassword1', role: 'viewer' }, { ck: boss });
  const live = async ck => { const m = await rq('GET', '/api/stream', null, { stream: true, ck }); let ended = false; m.on('data', () => {}); m.on('end', () => { ended = true; }); return () => ended; };
  const k1 = await live((await login('kid', 'kidpassword1')).cookie), mine = await live(boss); await rq('POST', '/api/users/delete', { username: 'kid' }, { ck: boss }); await wait(300);
  ok('deleting a user closes their live view, not mine', k1() && !mine(), [k1(), mine()]);
  const o = (await login('boss', 'longpassword1')).cookie, k2 = await live(o); await rq('POST', '/api/logout', {}, { ck: o }); await wait(300); ok('signing out closes the live view', k2() && !mine());
  await stop(); const uf = path.join(b, 'users.json'), noenv = { TRUST_PROXY: 'true' }; half(uf); await start(b, noenv);
  ok('damaged user list: restored, sign-in works', (await login('boss', 'longpassword1')).code === 200 && !(await rq('GET', '/api/setup')).j.setup);
  await stop(); half(uf); fs.writeFileSync(uf + '.bak', '['); await start(b, noenv);
  ok('no backup either: setup does not reopen', !(await rq('GET', '/api/setup')).j.setup && (await login('boss', 'longpassword1')).code === 401 && /USER LIST DAMAGED/.test(out));
  await new Promise(r => spawn(process.execPath, [path.join(__dirname, '../server/auth-cli.js'), 'add', 'fix', 'longpassword2', 'admin'], { env: Object.assign({}, process.env, { DATA_DIR: b }) }).on('exit', r));
  ok('recovery tool lets you back in without a restart', (await login('fix', 'longpassword2')).code === 200); await stop();
})().catch(e => { console.log('FAIL', e.stack, out.slice(-500)); bad++; }).finally(() => { if (child && child.exitCode === null) child.kill('SIGKILL'); fs.rmSync(root, { recursive: true, force: true }); process.exit(bad ? 1 : 0); });
