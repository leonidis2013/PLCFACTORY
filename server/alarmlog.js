'use strict';
/* Alarm history on disk (DATA_DIR/alarm-history.jsonl): one line per event, newest 5000 kept. */
const fs = require('fs');
const KEEP = 5000;
class AlarmLog {
  constructor(file, log) {
    this.file = file; this.log = log; this.rows = [];
    try { for (const l of fs.readFileSync(file, 'utf8').split('\n')) if (l) { try { this.rows.push(JSON.parse(l)); } catch { /* a half-written last line */ } } } catch { /* first start */ }
    this.trim(KEEP);
    this.pending = []; this.timer = null;
  }
  trim(n) { if (this.rows.length <= n) return; this.rows = this.rows.slice(-KEEP); this.rewrite(); }
  rewrite() { try { fs.writeFileSync(this.file + '.tmp', this.rows.map(r => JSON.stringify(r) + '\n').join('')); fs.renameSync(this.file + '.tmp', this.file); } catch (e) { this.log('Could not save the alarm history: ' + e.message); } }
  add(row) {
    this.rows.push(row); this.pending.push(row);
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 1000);
  }
  flush() {
    clearTimeout(this.timer); this.timer = null;
    if (!this.pending.length) return;
    const s = this.pending.map(r => JSON.stringify(r) + '\n').join(''); this.pending = [];
    if (this.rows.length > KEEP * 1.2) return this.trim(KEEP);
    try { fs.appendFileSync(this.file, s); } catch (e) { this.log('Could not save the alarm history: ' + e.message); }
  }
  list({ ws, q, limit = 300 } = {}) {
    const Q = String(q || '').toUpperCase(), out = [];
    for (let i = this.rows.length - 1; i >= 0 && out.length < limit; i--) { const r = this.rows[i]; if ((!ws || r.ws === ws) && (!Q || `${r.msg} ${r.tag} ${r.type} ${r.user || ''}`.toUpperCase().includes(Q))) out.push(r); }
    return out;
  }
  clear(ws) { this.rows = ws ? this.rows.filter(r => r.ws !== ws) : []; this.pending = []; this.rewrite(); }
}
module.exports = { AlarmLog };
