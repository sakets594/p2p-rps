// 2D "tube" hands. Each finger is a 3-bone chain with real joint angles, drawn
// as thick round-capped strokes (round caps/joins = smooth joints by
// construction). Curling bends the bones toward the camera, so the projected
// finger shortens and folds over the palm like a real fist seen from the front.
// Same stage API as hands.js / hands3d.js. Colours come from CSS variables on the canvas (hands-tube.css).

import {burstAt, ringAt, screenFlash, shake, vibrate} from '../../fx.js';
import {paintText} from '../../juice.js';
import {callout} from './rules.js';

const BASE_Y = 140;
const OUTLINE = 6; // extra stroke width for the outline layer
const CURL = [1.5, 1.9, 1.2]; // per-joint bend at curl = 1 (radians)
const VIEW = {x: 70, y: 10, w: 380, h: 330}; // the stage's drawing space; the canvas fits it like an SVG viewBox ("meet")

const FINGERS = [
  {x: 62,  L: [40, 26, 20], w: 19},
  {x: 87,  L: [44, 28, 22], w: 19},
  {x: 112, L: [40, 26, 20], w: 19},
  {x: 137, L: [32, 20, 17], w: 18},
];
const THUMB = {x: 56, y: 178, L: [34, 30], w: 22};

// curl per finger, in-plane spread per finger (radians, + = clockwise), thumb fold 0..1
const POSES = {
  open:     {curl: [0, 0, 0, 0], spread: [-0.1, -0.03, 0.04, 0.12], thumb: 0},
  paper:    {curl: [0, 0, 0, 0], spread: [-0.1, -0.03, 0.04, 0.12], thumb: 0},
  rock:     {curl: [1, 1, 1, 1], spread: [0, 0, 0, 0],              thumb: 1},
  scissors: {curl: [0, 0, 1, 1], spread: [-0.2, 0.2, 0, 0],         thumb: 1},
};

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The hands are drawn on a canvas, not as SVG: they change shape every frame while they pump, and Firefox repaints a
// whole SVG on the CPU each time one of its paths changes, which stalled every round. A frame where nothing moved
// draws nothing.
class TubeHand {
  constructor(side) {
    this.side = side;
    this.cur = structuredClone(POSES.open);
    this.target = structuredClone(POSES.open);
    this.appear = 0;
    this.appearTarget = 0;
    this.resultScale = 1;
    this.result = null;
    this.dx = this.dy = this.rot = 0; // showdown offsets: toward the middle, down, lean
    this.box = {getBoundingClientRect: () => this.rect?.() ?? new DOMRect()}; // where bursts aim (js/fx.js reads the rect)
  }

  setPose(name) { this.target = structuredClone(POSES[name]); }

  step(dt) {
    const k = 1 - Math.exp(-dt * 13);
    const lerp = (a, b) => { const v = a + (b - a) * k; return Math.abs(b - v) > 1e-4 ? v : b; };
    this.cur.curl = this.cur.curl.map((v, i) => lerp(v, this.target.curl[i]));
    this.cur.spread = this.cur.spread.map((v, i) => lerp(v, this.target.spread[i]));
    this.cur.thumb = lerp(this.cur.thumb, this.target.thumb);
    const a = this.appear + (this.appearTarget - this.appear) * (1 - Math.exp(-dt * 10));
    this.appear = Math.abs(this.appearTarget - a) > 1e-4 ? a : this.appearTarget;
  }

  #fingerPoints(i) {
    const f = FINGERS[i];
    const c = this.cur.curl[i];
    const rot = this.cur.spread[i];
    let phi = 0, y = BASE_Y;
    const pts = [[f.x, y]];
    for (let k = 0; k < 3; k++) {
      phi += CURL[k] * c;
      y -= f.L[k] * Math.cos(phi);
      pts.push([f.x, y]);
    }
    // spread: rotate the whole chain about its base
    const cs = Math.cos(rot), sn = Math.sin(rot);
    return pts.map(([px, py]) => {
      const dx = px - f.x, dy = py - BASE_Y;
      return [f.x + dx * cs - dy * sn, BASE_Y + dx * sn + dy * cs];
    });
  }

  #thumbPoints() {
    const t = this.cur.thumb;
    const a1 = (-52 + (55 + 52) * t) * Math.PI / 180;
    const a2 = a1 + ((-10) + (40 + 10) * t) * Math.PI / 180;
    const p0 = [THUMB.x, THUMB.y];
    const p1 = [p0[0] + THUMB.L[0] * Math.sin(a1), p0[1] - THUMB.L[0] * Math.cos(a1)];
    const p2 = [p1[0] + THUMB.L[1] * Math.sin(a2), p1[1] - THUMB.L[1] * Math.cos(a2)];
    return [p0, p1, p2];
  }

  /** Everything that changes the picture, so an unchanged frame can be skipped. */
  key(lift) {
    const c = this.cur;
    return `${this.appear.toFixed(4)} ${this.resultScale} ${this.result} ${this.dx.toFixed(2)} ${this.dy.toFixed(2)} ${this.rot.toFixed(2)} ${lift.toFixed(2)} ${c.curl.map((v) => v.toFixed(4))} ${c.spread.map((v) => v.toFixed(4))} ${c.thumb.toFixed(4)}`;
  }

  /** Draw in the hand's own space, in the same layer order the SVG had: outlines, skin, fold details, front thumb, cuff. */
  draw(ctx, col) {
    const outline = this.result === 'win' ? col.win : col.outline;
    const line = (pts, color, width, alpha = 1) => {
      if (alpha <= 0) return;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    };
    ctx.lineCap = ctx.lineJoin = 'round';
    const fingers = FINGERS.map((_, i) => this.#fingerPoints(i));
    const thumb = this.#thumbPoints();
    const front = this.cur.thumb > 0.35;

    ctx.beginPath(); ctx.roundRect(50, 126, 100, 108, 32);
    ctx.fillStyle = outline; ctx.strokeStyle = outline; ctx.lineWidth = OUTLINE; ctx.fill(); ctx.stroke();
    if (!front) line(thumb, outline, THUMB.w + OUTLINE);
    fingers.forEach((pts, i) => line(pts, outline, FINGERS[i].w + OUTLINE));

    ctx.beginPath(); ctx.roundRect(50, 126, 100, 108, 32); ctx.fillStyle = col.skin; ctx.fill();
    if (!front) line(thumb, col.skin, THUMB.w);
    fingers.forEach((pts, i) => line(pts, col.skin, FINGERS[i].w));

    fingers.forEach((pts, i) => {
      const op = smooth(0.35, 0.8, this.cur.curl[i]);
      for (const [a, b] of [[1, 2], [2, 3]]) {
        line([pts[a], pts[b]], outline, FINGERS[i].w + OUTLINE * 0.7, op);
        line([pts[a], pts[b]], col.skin, FINGERS[i].w, op);
      }
    });
    ctx.globalAlpha = 1;

    if (front) { line(thumb, outline, THUMB.w + OUTLINE); line(thumb, col.skin, THUMB.w); }

    ctx.beginPath(); ctx.roundRect(46, 218, 108, 64, 16);
    ctx.fillStyle = this.side === 'me' ? col.me : col.them; ctx.fill();
    ctx.strokeStyle = col.outline; ctx.lineWidth = col.cuffWidth; ctx.stroke();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = {
  out: (k) => 1 - (1 - k) ** 3,
  in: (k) => k ** 3,
  back: (k) => { const c = 1.9; return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2; },
};
const tween = (ms, fn) => new Promise((res) => {
  const t0 = performance.now();
  const f = () => { const k = Math.min(1, (performance.now() - t0) / ms); fn(k); if (k < 1) requestAnimationFrame(f); else res(); };
  f();
});
const COUNT = ['ROCK', 'PAPER', 'SCISSORS'];
const CALL_COLOR = {win: '#ffd84a', lose: '#ff6b6b', draw: '#9fd0ff'};
const PUMP_S = 0.45;
const MIN_PUMPS = 3;

export class HandStageTube {
  constructor(container) {
    this.slow = 1;
    this.box = container;
    container.style.position = 'relative';
    this.call = document.createElement('canvas'); // the big words over the hands: ROCK, PAPER, SCISSORS, SHOOT! (drawn once each, so the slam only scales a picture)
    this.call.className = 'rps-call';
    this.call.setAttribute('aria-hidden', 'true');
    container.append(this.call);
    this.svg = document.createElement('canvas'); // named svg for the effects that aim at the stage
    this.svg.className = 'tube-stage';
    this.svg.setAttribute('role', 'img');
    this.svg.setAttribute('aria-label', 'Rock paper scissors hands');
    container.append(this.svg);
    this.ctx = this.svg.getContext('2d', {willReadFrequently: true});
    this.layer = document.createElement('canvas'); // a faded hand is drawn whole here first, so its strokes do not show through each other
    this.hands = {me: new TubeHand('me'), them: new TubeHand('them')};
    for (const [side, h] of Object.entries(this.hands)) h.rect = () => this.#handRect(side);
    this.colors = null;
    this.drawn = '';
    this.restyle = () => { this.colors = null; this.drawn = ''; };
    document.addEventListener('skinchange', this.restyle);
    this.resize = new ResizeObserver(() => this.#fit());
    this.resize.observe(this.svg);
    this.pumpT = 0;
    this.pumping = false;
    this.pending = null;
    this.last = performance.now();
    this.reset();
    const loop = () => { this.#tick(); this.raf = requestAnimationFrame(loop); };
    loop();
  }

  /** Stop drawing for good (the view is going away). */
  destroy() {
    cancelAnimationFrame(this.raf);
    this.resize.disconnect();
    document.removeEventListener('skinchange', this.restyle);
  }

  #fit() {
    const r = this.svg.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (w === this.svg.width && h === this.svg.height) return;
    this.svg.width = this.layer.width = w;
    this.svg.height = this.layer.height = h;
    this.drawn = '';
  }

  /** viewBox units -> canvas pixels, centred like an SVG with preserveAspectRatio="xMidYMid meet". */
  #view() {
    const {width: w, height: h} = this.svg;
    const k = Math.min(w / VIEW.w, h / VIEW.h);
    return {k, ox: (w - VIEW.w * k) / 2 - VIEW.x * k, oy: (h - VIEW.h * k) / 2 - VIEW.y * k};
  }

  /** Roughly where a hand's palm sits on screen, for bursts and rings. */
  #handRect(side) {
    const r = this.svg.getBoundingClientRect();
    const {k, ox, oy} = this.#view();
    const px = r.width / (this.svg.width || 1); // canvas pixels -> CSS pixels
    const h = this.hands[side];
    const cx = side === 'me' ? 190 + h.dx : 330 - h.dx, cy = 220 + h.dy;
    const w = 110 * k * px, hh = 160 * k * px;
    return new DOMRect(r.left + (ox + cx * k) * px - w / 2, r.top + (oy + cy * k) * px - hh / 2, w, hh);
  }

  #readColors() {
    const cs = getComputedStyle(this.svg);
    const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
    return {skin: v('--skin', '#f1c7a0'), outline: v('--outline', '#7a4a2a'), me: v('--me', '#4f46e5'), them: v('--them', '#e11d74'),
      win: v('--win', '#ffc21a'), cuffWidth: parseFloat(v('--cuff-width', '3')) || 3};
  }

  #draw(lift) {
    const key = `${this.svg.width}x${this.svg.height} ${this.hands.me.key(lift)} | ${this.hands.them.key(lift)}`;
    if (key === this.drawn) return;
    this.drawn = key;
    this.colors ??= this.#readColors();
    const {ctx, layer} = this;
    const {k, ox, oy} = this.#view();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.svg.width, this.svg.height);
    for (const [side, h] of Object.entries(this.hands)) {
      const alpha = Math.min(1, h.appear * 1.6) * (h.dim ?? 1);
      if (alpha <= 0.001) continue;
      const faded = alpha < 0.999;
      const g = faded ? layer.getContext('2d') : ctx;
      if (faded) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, layer.width, layer.height); }
      // The same transform the SVG used: translate, (mirror), lean about the wrist, scale about the wrist.
      const s = Math.max(0.001, h.appear) * h.resultScale;
      const y = 40 + 60 * (1 - h.appear) - lift + h.dy;
      g.setTransform(k, 0, 0, k, ox, oy);
      if (side === 'me') g.translate(90 + h.dx, y);
      else { g.translate(430 - h.dx, y); g.scale(-1, 1); }
      g.translate(100, 250); g.rotate((9 + h.rot) * Math.PI / 180); g.scale(s, s); g.translate(-100, -250);
      h.draw(g, this.colors);
      if (faded) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = alpha; ctx.drawImage(layer, 0, 0); ctx.globalAlpha = 1; }
    }
  }

  #tick() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000) / this.slow;
    this.last = now;
    if (this.pumping) this.pumpT += dt;
    const beat = Math.floor(this.pumpT / PUMP_S);
    if (this.pumping && beat !== this.lastBeat) { // the fists hit the bottom of a pump: say the next word
      this.lastBeat = beat;
      this.#callout(COUNT[beat % COUNT.length], '#ffffff', 0.9);
      if (!REDUCED) shake(this.box, 0.18);
    }
    if (this.pending && this.pumpT >= this.pending.until) {
      this.pumping = false;
      const {resolve} = this.pending;
      this.pending = null;
      resolve();
    }
    const phase = (this.pumpT % PUMP_S) / PUMP_S;
    const lift = this.pumping && !REDUCED ? 28 * (1 - Math.cos(phase * Math.PI * 2)) / 2 : 0;
    for (const h of Object.values(this.hands)) h.step(dt);
    this.#draw(lift);
  }

  /** Slam a word onto the stage. `size` scales the pop. */
  #callout(text, color, size = 1) {
    this.call.style.color = color;
    this.call.style.fontSize = text.length > 12 ? 'min(5.2vw, 23px)' : 'min(8vw, 38px)'; // long lines must still fit the column
    paintText(this.call, text);
    if (REDUCED || !this.call.animate) return;
    this.call.animate([
      {transform: `scale(${1 + 1.4 * size})`, opacity: 0, easing: 'cubic-bezier(.2,1.4,.4,1)'},
      {transform: 'scale(1)', opacity: 1, offset: 0.3},
      {transform: 'scale(1)', opacity: 1},
    ], {duration: 320});
  }

  setSlow(f) { this.slow = f; }
  #ms(n) { return n * this.slow; }

  reset() {
    this.epoch = (this.epoch ?? 0) + 1; // cancels any sequence still in flight
    this.pumping = false;
    this.pending = null;
    this.pumpT = 0;
    this.lastBeat = -1;
    this.call.getContext('2d').clearRect(0, 0, this.call.width, this.call.height);
    this.colors = null; // seat colours and skins may have changed since the last round
    for (const h of Object.values(this.hands)) {
      h.dx = h.dy = h.rot = 0;
      h.appearTarget = 0; h.appear = 0;
      h.cur = structuredClone(POSES.open); h.setPose('open');
      this.setResult(h, null);
    }
  }

  setResult(h, result) {
    h.resultScale = result === 'win' ? 1.1 : result === 'lose' ? 0.92 : 1;
    h.dim = result === 'lose' ? 0.55 : 1;
    h.result = result;
  }

  async lockIn(side) {
    const h = this.hands[side];
    const epoch = this.epoch;
    h.setPose('open');
    h.appearTarget = 1;
    await sleep(this.#ms(450));
    if (epoch !== this.epoch) return;
    h.setPose('rock');
    await sleep(this.#ms(400));
  }

  startShake() {
    if (this.pumping) return;
    this.pumpT = 0;
    this.lastBeat = -1;
    this.pumping = true;
  }

  async reveal({mine, theirs, outcome}) {
    if (!this.pumping && !this.pending) this.startShake();
    const epoch = this.epoch;
    const periods = REDUCED ? 1 : Math.max(MIN_PUMPS, Math.ceil(this.pumpT / PUMP_S));
    await new Promise((resolve) => { this.pending = {until: periods * PUMP_S, resolve}; });
    if (epoch !== this.epoch) return;
    await this.#showdown({mine, theirs, outcome}, epoch);
  }

  // SHOOT!: both hands wind back, slam together, freeze for a beat on impact, recoil, then the winner
  // swells and shines while the loser is knocked back.
  async #showdown({mine, theirs, outcome}, epoch) {
    const {me, them} = this.hands;
    const hands = [me, them];
    const live = () => epoch === this.epoch;
    this.#callout('SHOOT!', '#ffd84a', 1.3);
    this.#say('shoot');
    if (REDUCED) {
      me.setPose(mine); them.setPose(theirs);
      await sleep(350);
    } else {
      await tween(this.#ms(190), (k) => { const e = ease.out(k); for (const h of hands) { h.dx = -30 * e; h.dy = -14 * e; h.rot = -9 * e; } });
      if (!live()) return;
      me.setPose(mine); them.setPose(theirs); // the fists open as they come in
      await tween(this.#ms(110), (k) => { const e = ease.in(k); for (const h of hands) { h.dx = -30 + 52 * e; h.dy = -14 + 22 * e; h.rot = -9 + 9 * e; } });
      if (!live()) return;
      this.#impact(outcome, mine, theirs);
      await sleep(this.#ms(110)); // hit-stop: everything holds for a beat
      if (!live()) return;
      const knock = outcome === 'draw' ? 0 : 1;
      await tween(this.#ms(420), (k) => {
        const e = ease.back(k);
        for (const h of hands) { h.dx = 22 * (1 - e); h.dy = 8 * (1 - e); }
        const loser = outcome === 'win' ? them : outcome === 'lose' ? me : null;
        if (loser) { loser.dx = 22 * (1 - e) - 16 * knock * ease.out(k); loser.rot = -22 * ease.out(k); loser.dy = 8 * (1 - e) + 26 * ease.out(k); }
      });
      if (!live()) return;
    }
    this.setResult(me, outcome);
    this.setResult(them, {win: 'lose', lose: 'win', draw: 'draw'}[outcome]);
    this.#aftermath(outcome);
    await sleep(this.#ms(450));
  }

  /** Tell the screen around the hands what just happened (it listens for `rps:shoot` and `rps:clash`). */
  #say(name, detail) { this.box.dispatchEvent(new CustomEvent(`rps:${name}`, {detail, bubbles: true})); }

  #impact(outcome, mine, theirs) {
    this.#callout(callout(mine, theirs), CALL_COLOR[outcome], 1);
    this.#say('clash', outcome);
    screenFlash('#ffffff', 0.6, 240);
    ringAt(this.svg, '#ffffff', {count: 3, size: 0.22});
    burstAt(this.svg, 'bigBoom');
    shake(this.box, 1.2);
    vibrate('hit');
  }

  #aftermath(outcome) {
    const {me, them} = this.hands;
    if (outcome === 'draw') {
      ringAt(this.svg, '#9fd0ff', {count: 2, size: 0.4});
      return;
    }
    const [winner, loser] = outcome === 'win' ? [me, them] : [them, me];
    burstAt(winner.box, 'sparkle');
    burstAt(winner.box, 'sparkle');
    ringAt(winner.box, '#ffd84a', {count: 2, size: 0.5});
    burstAt(loser.box, 'smoke');
    if (outcome === 'win') { vibrate('good'); } else { vibrate('bad'); screenFlash('#ff2d2d', 0.3, 500); }
  }
}
