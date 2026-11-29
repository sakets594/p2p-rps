// Runs every functional check at the same time and prints one line each: unit tests, smoke, the real-room layout
// check, live P2P, sound, and layout shifts on a laptop and a phone. They do not depend on each other. The speed
// check is left out on purpose: it measures frame times, and other checks sharing the machine would make it read slow.
//   node scripts/check-all.mjs [base-url]      default http://localhost:8000/ (start the site first: npm run serve)
// Each check's full output goes to test-results/check-all/<name>.log. Exits 1 if any check failed.

import {spawn} from 'node:child_process';
import {createWriteStream, mkdirSync} from 'node:fs';
import {join} from 'node:path';

const base = process.argv[2] ?? 'http://localhost:8000/';
const out = 'test-results/check-all';
mkdirSync(out, {recursive: true});
const CHECKS = [
  ['unit tests', 'node', ['--test']],
  ['smoke', 'node', ['scripts/smoke.mjs']],
  ['room layout', 'node', ['scripts/room-check.mjs', base, 'test-results/room-check']],
  ['live p2p', 'node', ['scripts/live-p2p.mjs', base]],
  ['sound', 'node', ['scripts/sound-check.mjs', base]],
  ['shifts laptop', 'node', ['scripts/shift-check.mjs', base]],
  ['shifts phone', 'node', ['scripts/shift-check.mjs', base], {PHONE: '1'}],
];

const t0 = Date.now();
const results = await Promise.all(CHECKS.map(([name, cmd, args, env]) => new Promise((done) => {
  const log = join(out, `${name.replace(/\W+/g, '-')}.log`);
  const file = createWriteStream(log);
  const p = spawn(cmd, args, {env: {...process.env, ...env}, stdio: ['ignore', 'pipe', 'pipe']});
  let tail = '';
  const keep = (d) => { file.write(d); tail = (tail + d).slice(-400); };
  p.stdout.on('data', keep); p.stderr.on('data', keep);
  p.on('close', (code) => { file.end(); done({name, code, log, last: tail.trim().split('\n').pop()}); });
})));
for (const r of results) console.log(`${r.code ? 'FAIL' : 'PASS'}  ${r.name.padEnd(14)} ${r.last}${r.code ? `\n      see ${r.log}` : ''}`);
console.log(`\n${results.filter((r) => r.code).length} failed of ${results.length}, ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(results.some((r) => r.code) ? 1 : 0);
