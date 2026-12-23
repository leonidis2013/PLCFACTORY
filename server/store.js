'use strict';
/*
 * Safe JSON files. Writes go to a temporary file that is renamed into place, so a crash or power loss can't leave half a file.
 * The previous good version is kept as <file>.bak. A file that can't be read is set aside as <file>.damaged-<time>, never overwritten.
 */
const fs = require('fs');

function parse(f) { return JSON.parse(fs.readFileSync(f, 'utf8')); }

/** opts.mode: file permissions. opts.mirror: make .bak a copy of the new version instead of the previous one
    (accounts: an older backup could bring back a deleted user or an old password). */
function writeJson(file, obj, opts = {}) {
  const s = JSON.stringify(obj, null, 1), o = opts.mode ? { mode: opts.mode } : {}, tmp = file + '.tmp', bak = file + '.bak';
  fs.writeFileSync(tmp, s, o);
  if (!opts.mirror && fs.existsSync(file)) { fs.copyFileSync(file, bak + '.tmp'); fs.renameSync(bak + '.tmp', bak); }
  fs.renameSync(tmp, file);
  if (opts.mirror) { fs.writeFileSync(tmp, s, o); fs.renameSync(tmp, bak); }
}

/** → { data, state }: state is 'ok', 'missing' (never existed), 'restored' (from .bak) or 'damaged' (nothing readable). */
function readJson(file, log = () => {}, check = () => true) {
  const good = f => { const d = parse(f); if (d === null || typeof d !== 'object' || !check(d)) throw new Error('unexpected contents'); return d; };
  const has = fs.existsSync(file), bak = file + '.bak';
  if (has) { try { return { data: good(file), state: 'ok' }; } catch (e) { log(`DAMAGED FILE ${file}: ${e.message}`); } }
  if (!has && !fs.existsSync(bak)) return { data: null, state: 'missing' };
  let aside = '';
  if (has) { aside = `${file}.damaged-${Date.now()}`; try { fs.copyFileSync(file, aside); } catch { aside = ''; } }
  try {
    const data = good(bak);
    fs.copyFileSync(bak, file + '.tmp'); fs.renameSync(file + '.tmp', file);
    log(`Restored ${file} from its backup${aside ? ` (damaged copy kept as ${aside})` : ''}`);
    return { data, state: 'restored' };
  } catch { log(`No usable backup for ${file}${aside ? ` — damaged copy kept as ${aside}` : ''}`); }
  return { data: null, state: 'damaged' };
}

function remove(file) { fs.unlinkSync(file); try { fs.unlinkSync(file + '.bak'); } catch {} }

module.exports = { readJson, writeJson, remove };
