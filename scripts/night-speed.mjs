// Nightly speed check, no AI involved: serves this folder, opens preview/speed.html in Firefox over WebDriver BiDi,
// measures every game on a normal screen and on a retina-size one, and writes a report you can open in a browser.
//   node scripts/night-speed.mjs [out-dir]          default test-results/night
//   GAMES=rps,tron   only these game ids        RUNS=3   runs per game (the middle one counts)
//   HEADLESS=0       show the Firefox window    FIREFOX=/path/to/firefox
//   JUDGE=change     judge only by change since last time, not by the fixed limits (a shared CI machine draws in
//                    software, so every game misses the limits there)        REGRESSION=3   points that count as worse
// Writes <out>/<date>/report.html and results.json, keeps <out>/latest.json for tomorrow's comparison, and exits 1 when
// a game is too slow or got slower than last time.
//
// Firefox runs headless by default, as the Firefox the game-check speed check drives does, so the numbers compare with
// that check's. A visible window would be throttled once it is covered or the screen locks at night.
// Needs a Firefox that starts cleanly from a script: one waiting to finish an update hangs at start (quit and reopen it).

import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, mkdtempSync} from 'node:fs';
import {join, extname, resolve, dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] ?? join(root, 'test-results/night'));
const RUNS = Number(process.env.RUNS ?? 3);
const GAMES = process.env.GAMES ?? '';
const firefox = [process.env.FIREFOX, '/Applications/Firefox.app/Contents/MacOS/firefox', '/usr/bin/firefox', '/snap/bin/firefox']
  .filter(Boolean).find((p) => existsSync(p));
if (!firefox) { console.error('No Firefox found. Set FIREFOX=/path/to/firefox.'); process.exit(2); }

// --- A static server for this folder -------------------------------------------------------------------------------
const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4'};
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = join(root, path.endsWith('/') ? path + 'index.html' : path);
  if (!file.startsWith(root) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store'});
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

// --- Firefox over WebDriver BiDi -----------------------------------------------------------------------------------
const profile = mkdtempSync(join(tmpdir(), 'night-speed-'));
writeFileSync(join(profile, 'user.js'), [
  'user_pref("browser.shell.checkDefaultBrowser", false);',
  'user_pref("browser.aboutwelcome.enabled", false);',
  'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
  'user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);',
  'user_pref("media.autoplay.default", 0);',
  'user_pref("media.volume_scale", "0.0");', // silent: the games make sound
].join('\n'));
const bidiPort = await new Promise((r) => { const probe = createServer().listen(0, '127.0.0.1', () => { const {port} = probe.address(); probe.close(() => r(port)); }); });
const ff = spawn(firefox, [...(process.env.HEADLESS === '0' ? [] : ['--headless']), '--no-remote', '--profile', profile,
  `--remote-debugging-port=${bidiPort}`, '--window-size=1440,900', 'about:blank'], {stdio: ['ignore', 'pipe', 'pipe']});
const wsUrl = await new Promise((res, rej) => {
  let b = '';
  const on = (d) => { b += d; const m = b.match(/WebDriver BiDi listening on (ws:\/\/\S+)/); if (m) res(m[1]); };
  ff.stderr.on('data', on); ff.stdout.on('data', on);
  setTimeout(() => rej(new Error('Firefox did not start WebDriver BiDi:\n' + b.slice(-800))), 30000);
});
const ws = new WebSocket(wsUrl.replace(/\/?$/, '') + '/session');
await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
let nextId = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id != null) { waiting.get(m.id)?.(m); waiting.delete(m.id); } });
const bidi = (method, params = {}) => new Promise((res, rej) => {
  const id = ++nextId;
  waiting.set(id, (m) => (m.type === 'error' ? rej(new Error(`${method}: ${m.error} ${m.message}`)) : res(m.result)));
  ws.send(JSON.stringify({id, method, params}));
});
await bidi('session.new', {capabilities: {}});
const {contexts} = await bidi('browsingContext.getTree', {});
const context = contexts[0].context;
const evaluate = async (expression) => {
  const r = await bidi('script.evaluate', {expression, target: {context}, awaitPromise: false});
  if (r.type === 'exception') throw new Error(r.exceptionDetails?.text ?? 'page error');
  return r.result?.value;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function measure(label, {width, height, zoom}) {
  await bidi('browsingContext.setViewport', {context, viewport: {width, height}});
  const q = new URLSearchParams({runs: String(RUNS), secs: '12', zoom: String(zoom)});
  if (GAMES) q.set('games', GAMES);
  await bidi('browsingContext.navigate', {context, url: `${base}preview/speed.html?${q}`, wait: 'complete'});
  const t0 = Date.now();
  for (let shown = ''; ;) {
    await wait(5000);
    const now = await evaluate('window.__speed?.done ? "done" : (window.__speed?.now ?? "")');
    if (now === 'done') break;
    if (now !== shown) { shown = now; console.log(`  ${label}: ${now}`); }
    if (Date.now() - t0 > 40 * 60_000) throw new Error(`${label}: speed page did not finish in 40 minutes`);
  }
  return JSON.parse(await evaluate('JSON.stringify(window.__speed)'));
}

const started = new Date();
const screens = {};
try {
  console.log(`night speed check at ${base} with ${firefox}`);
  screens.normal = await measure('normal screen', {width: 1440, height: 900, zoom: 1});
  screens.retina = await measure('retina screen', {width: 2880, height: 1800, zoom: 2});
} finally {
  ws.close(); ff.kill(); server.close();
  setTimeout(() => rmSync(profile, {recursive: true, force: true}), 1000);
}

// --- Compare with last time and write the report -------------------------------------------------------------------
const latestFile = join(out, 'latest.json');
const before = existsSync(latestFile) ? JSON.parse(readFileSync(latestFile, 'utf8')) : null;
const stamp = started.toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
const results = {when: started.toISOString(), firefox: process.env.HEADLESS === '0' ? 'window' : 'headless', runs: RUNS, screens};
const REGRESSION = Number(process.env.REGRESSION ?? 1); // late-frame points; run-to-run noise is about 1 here, more on CI
const BY_CHANGE = process.env.JUDGE === 'change';

const rows = [];
for (const [screen, data] of Object.entries(screens)) {
  for (const r of data.results) {
    const old = before?.screens?.[screen]?.results?.find((x) => x.game === r.game);
    const delta = old ? +(r.late - old.late).toFixed(1) : null;
    const worse = delta != null && delta > REGRESSION;
    rows.push({screen, ...r, delta, worse, verdict: worse ? 'bad' : BY_CHANGE ? 'ok' : r.status});
  }
}
const bad = rows.filter((r) => r.verdict === 'bad'), warn = rows.filter((r) => r.verdict === 'warn');

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const cell = (ms) => `<i class="${ms <= 21 ? 'a' : ms <= 35 ? 'b' : ms <= 68 ? 'c' : 'd'}" title="${ms} ms"></i>`;
const arrow = (d) => (d == null ? '<span class="m">new</span>' : d > REGRESSION ? `<b class="up">▲ ${d}</b>` : d < -REGRESSION ? `<b class="down">▼ ${-d}</b>` : `<span class="m">±${Math.abs(d)}</span>`);
const table = (screen) => rows.filter((r) => r.screen === screen).map((r) => `<tr class="${r.verdict}">
  <td>${esc(r.game)}</td><td class="n">${r.late}%</td><td>${arrow(r.delta)}</td><td class="n">${r.longest} ms</td>
  <td class="strip">${(r.perSecond ?? []).map(cell).join('')}</td><td><span class="chip ${r.verdict}">${{ok: 'fine', warn: 'freezes once', bad: BY_CHANGE ? 'slower' : 'too slow'}[r.verdict]}</span>${r.lighter ? ' <span class="m">switched to its lighter look</span>' : ''}</td></tr>`).join('');
const look = [...bad, ...warn].map((r) => {
  const worst = (r.perSecond ?? []).reduce((m, v, i, a) => (v > a[m] ? i : m), 0);
  const url = `preview/speed.html?games=${r.game}&runs=3${r.screen === 'retina' ? '&zoom=2' : ''}`;
  return `<li><b>${esc(r.game)}</b> on the ${r.screen} screen: ${r.late}% late frames${r.worse ? ` (up ${r.delta} points since last time)` : ''}, worst at second ${worst + 1} (${r.perSecond?.[worst]} ms).
    Same second every run means one event; spread over every second means a cost paid every frame. Re-measure with
    <code>${esc(url)}</code> and hide layers with <code>&amp;hide=</code> or <code>&amp;css=</code> (game-check skill, speed.md).</li>`;
}).join('');
const html = `<!doctype html><meta charset="utf-8"><title>Night speed ${stamp}</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;margin:32px auto;max-width:980px;padding:0 16px;color:#1d1b29;background:#fbfaf7}
h1{font-size:1.5rem;margin:0}.sub{color:#6b6880;margin:4px 0 24px}
.verdict{font-size:1.15rem;font-weight:700;padding:14px 18px;border-radius:12px;background:${bad.length ? '#fde2e2' : warn.length ? '#fff2cc' : '#dff5e6'}}
table{border-collapse:collapse;width:100%;margin:8px 0 28px}td,th{padding:6px 8px;border-bottom:1px solid #eae7df;text-align:left;vertical-align:middle}
th{font-size:.8rem;color:#6b6880;font-weight:600}.n{font-variant-numeric:tabular-nums;white-space:nowrap}.m{color:#8a879a;font-size:.85rem}
.strip{white-space:nowrap}.strip i{display:inline-block;width:14px;height:14px;margin-right:2px;border-radius:3px}
i.a{background:#5cc28a}i.b{background:#f2c94c}i.c{background:#f2994a}i.d{background:#e5484d}
.chip{font-size:.8rem;font-weight:700;padding:2px 8px;border-radius:999px}.chip.ok{background:#dff5e6;color:#17663a}.chip.warn{background:#fff2cc;color:#7a5b00}.chip.bad{background:#fde2e2;color:#9b1c1c}
.up{color:#c62828}.down{color:#17663a}code{font-size:.85em;background:#efece4;padding:1px 4px;border-radius:4px}li{margin-bottom:10px}
</style>
<h1>Night speed check</h1>
<p class="sub">${started.toLocaleString()} · Firefox ${results.firefox} · middle of ${RUNS} runs per game · compared with ${before ? new Date(before.when).toLocaleString() : 'nothing yet (first night)'}</p>
<p class="verdict">${bad.length ? `${bad.length} ${BY_CHANGE ? 'slower than last time' : 'too slow'}` : BY_CHANGE ? 'Nothing slower than last time' : 'Nothing too slow'}${warn.length ? `, ${warn.length} freeze once` : ''}, ${rows.length - bad.length - warn.length} fine.</p>
<p class="m">Each square is one second of play: green smooth, yellow one dropped frame, orange a visible stutter, red a freeze (hover for the worst frame in ms).
${BY_CHANGE ? `Judged only by change: more than ${REGRESSION} points worse than last time. The fixed limits do not apply on this machine.` : `Too slow = more than 2% late frames on a normal screen or 5% on retina, or more than ${REGRESSION} point worse than last time.`} Empty page here: ${screens.normal.idle?.late ?? '?'}% late.</p>
<h2>Normal screen (1440×900)</h2><table><tr><th>Game</th><th>Late frames</th><th>vs last</th><th>Longest</th><th>Each second</th><th></th></tr>${table('normal')}</table>
<h2>Retina size (2880×1800)</h2><table><tr><th>Game</th><th>Late frames</th><th>vs last</th><th>Longest</th><th>Each second</th><th></th></tr>${table('retina')}</table>
${look ? `<h2>What to look at</h2><ul>${look}</ul>` : ''}
<p class="m">Headless Firefox on ${process.env.GITHUB_ACTIONS ? 'a shared GitHub machine without a graphics card' : 'this machine'}. A phone, a real retina screen and other browsers were not measured.</p>`;

const dir = join(out, stamp);
mkdirSync(dir, {recursive: true});
writeFileSync(join(dir, 'results.json'), JSON.stringify(results, null, 1));
writeFileSync(join(dir, 'report.html'), html);
writeFileSync(latestFile, JSON.stringify(results));
writeFileSync(join(out, 'latest.html'), html);
console.log(`\n${bad.length} ${BY_CHANGE ? 'slower than last time' : 'too slow'}, ${warn.length} freeze once, ${rows.length - bad.length - warn.length} fine`);
for (const r of [...bad, ...warn]) console.log(`  ${r.verdict.toUpperCase().padEnd(4)} ${r.screen.padEnd(6)} ${r.game}: ${r.late}% late, longest ${r.longest} ms${r.worse ? `, up ${r.delta}` : ''}`);
console.log(`report: ${join(dir, 'report.html')}`);
process.exit(bad.length ? 1 : 0);
