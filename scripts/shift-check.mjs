// Layout-shift check: bots play every game on preview/game-demo.html while Chrome reports each layout shift, that is
// any element that moved because something else changed size: text growing a line, a panel appearing in the flow, a
// number getting wider. Transform and opacity animations do not count, so a game that animates properly scores 0.
//   node scripts/shift-check.mjs [base-url]      default http://localhost:8000/
//   ONLY=battleship,hangman   only these game ids;  SECS=30   seconds of play per game;  PHONE=1   a 390x844 phone
// Prints, per game, the shift score (the sum Chrome uses for CLS; under 0.05 is steady) and the elements that moved
// most, each with how often and how far. Only Alice's screen counts: the demo page stacks both screens on a phone, so
// Bob's would move whenever Alice's grows. Fails (exit 1) on a score above 0.1 or a page error.

import {existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {GAMES} from '../js/games.js';

const base = (process.argv[2] ?? 'http://localhost:8000/').replace(/\/?$/, '/');
const secs = Number(process.env.SECS ?? 30);
const ids = process.env.ONLY?.split(',').map((s) => s.trim()) ?? GAMES.filter((g) => g.status === 'ready').map((g) => g.id);
const chrome = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .filter(Boolean).find((p) => existsSync(p));
if (!chrome) { console.error('No Chrome found. Set CHROME=/path/to/chrome.'); process.exit(2); }

const child = spawn(chrome, ['--headless=new', '--mute-audio', '--no-first-run',
  `--user-data-dir=${join(process.env.TMPDIR ?? '/tmp', `shift-check-${process.pid}`)}`, '--remote-debugging-port=0', '--window-size=1280,900', 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
const wsUrl = await new Promise((res, rej) => {
  let b = '';
  child.stderr.on('data', (d) => { b += d; const m = b.match(/listening on (ws:\/\/\S+)/); if (m) res(m[1]); });
  setTimeout(() => rej(new Error('Chrome DevTools did not start')), 20000);
});
const port = new URL(wsUrl).port;
const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const waiting = new Map();
let errors = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
  else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.split('\n')[0]);
});
const cdp = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({id: n, method, params})); });
const ev = async (x) => (await cdp('Runtime.evaluate', {expression: x, returnByValue: true, awaitPromise: true})).result?.result?.value;
await cdp('Runtime.enable'); await cdp('Page.enable'); await cdp('Emulation.setFocusEmulationEnabled', {enabled: true});
if (process.env.PHONE) {
  await cdp('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 3, mobile: true});
  // The demo page puts both screens side by side, which squeezes each to half a phone. Bob's screen still plays (the
  // bots need it) but off to the side, so Alice's gets the whole width, as on a real phone.
  await cdp('Page.addScriptToEvaluateOnNewDocument', {source: `addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend',
    '<style>#row { padding: 0 !important; } .col[data-seat="1"] { position: absolute; left: 2000px; top: 0; width: 390px; } .col[data-seat="0"] { width: 100%; }</style>'))`});
}
// Collect every shift with a readable name for each element that moved: its class path inside the game.
await cdp('Page.addScriptToEvaluateOnNewDocument', {source: `(() => {
  window.__shift = {score: 0, n: 0, moved: {}};
  const name = (el) => { const parts = []; for (let e = el; e && e !== document.body && parts.length < 3; e = e.parentElement) {
    const c = (e.className?.baseVal ?? e.className ?? '').toString().trim().split(/\\s+/)[0]; parts.unshift(c ? e.tagName.toLowerCase() + '.' + c : e.tagName.toLowerCase()); } return parts.join(' > '); };
  new PerformanceObserver((list) => { for (const s of list.getEntries()) {
    const mine = (s.sources ?? []).filter((src) => src.node?.nodeType === 1 && src.node.closest('.col[data-seat="0"]') && !src.node.matches('.col'));
    if (!mine.length) continue;
    __shift.score += s.value * mine.length / s.sources.length; __shift.n++;
    for (const src of mine) {
      const k = name(src.node), p = src.previousRect, c = src.currentRect;
      const d = Math.round(Math.max(Math.abs(c.x - p.x), Math.abs(c.y - p.y), Math.abs(c.width - p.width), Math.abs(c.height - p.height)));
      const m = __shift.moved[k] ??= {times: 0, px: 0, score: 0};
      m.times++; m.px = Math.max(m.px, d); m.score += s.value / (s.sources.length || 1);
    }
  } }).observe({type: 'layout-shift', buffered: false});
})()`});

let failed = 0, warned = 0;
console.log(`layout-shift check, ${secs} s of bot play per game${process.env.PHONE ? ' on a phone' : ''} at ${base}`);
for (const g of ids) {
  errors = [];
  await cdp('Page.navigate', {url: `${base}preview/game-demo.html?game=${g}`});
  for (let i = 0; i < 60 && !(await ev('!!window.__demo?.run')); i++) await new Promise((r) => setTimeout(r, 100));
  if (!(await ev('!!window.__demo?.run'))) { failed++; console.log(`FAIL  ${g}: no bot in preview/demo-bots.js`); continue; }
  await new Promise((r) => setTimeout(r, 1500)); // the page settling in is not the game's doing
  await ev('__shift.score = 0, __shift.n = 0, __shift.moved = {}, __demo.run().catch(() => {}), 1');
  await new Promise((r) => setTimeout(r, secs * 1000));
  const s = JSON.parse(await ev('JSON.stringify(__shift)'));
  const top = Object.entries(s.moved).sort((a, b) => b[1].score - a[1].score).slice(0, 5);
  const bad = [s.score > 0.1 && `shift score ${s.score.toFixed(3)}`, errors.length && `page errors: ${[...new Set(errors)].join('; ')}`].filter(Boolean);
  const warn = [!bad.length && s.score > 0.05 && `shift score ${s.score.toFixed(3)}`].filter(Boolean);
  failed += bad.length ? 1 : 0; warned += warn.length ? 1 : 0;
  console.log(`${bad.length ? 'FAIL' : warn.length ? 'WARN' : 'PASS'}  ${g.padEnd(15)} score ${s.score.toFixed(3)}  ${s.n} shifts${[...bad, ...warn].map((x) => `\n      ${x}`).join('')}`);
  if (s.score > 0.01) for (const [k, m] of top) console.log(`      moved ${String(m.times).padStart(3)}x, up to ${String(m.px).padStart(3)} px  ${k}`);
}
console.log(`\n${failed ? `${failed} failed` : 'all passed'}${warned ? `, ${warned} warnings` : ''}`);
child.kill();
process.exit(failed ? 1 : 0);
