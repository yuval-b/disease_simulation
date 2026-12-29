// A pretend gateway with simulated students walking around a room.
// It speaks exactly the same serial lines as the real gateway, so the rest of the app can't tell.
import { WINDOW_SEC, SPEED } from './session.js';

const ROOM_W = 16, ROOM_H = 12; // metres

// Rough micro:bit signal strength at a distance (dBm), with body/orientation noise.
function rssiAt(d) {
  return -55 - 22 * Math.log10(Math.max(d, 0.3)) + gauss() * 4;
}
function gauss() {
  return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
}

export class DemoGateway {
  constructor(n = 20) {
    this.n = n;
    this.onLine = () => {};
    this.onClose = () => {};
    this.label = `demo (${n} simulated students)`;
    this.timers = [];
  }

  async connect() {
    this.walkers = Array.from({ length: this.n }, (_, k) => ({
      serial: (Math.random() * 2 ** 32 - 2 ** 31) | 0,
      id: 0,
      x: Math.random() * ROOM_W, y: Math.random() * ROOM_H,
      tx: 0, ty: 0, wait: 0,
      speed: 0.5 + Math.random() * 0.7,
      group: Math.floor(k / 4), // little friend groups who drift together
      reportPhase: Math.random() * WINDOW_SEC,
    }));
    this.walkers.forEach(w => this.pickTarget(w));
    setTimeout(() => this.onLine('G,READY,2'), 100);

    const every = (ms, fn) => this.timers.push(setInterval(fn, ms / SPEED));
    every(2000, () => this.walkers.filter(w => !w.id).forEach(w => this.onLine(`H,${w.serial}`)));
    every(200, () => this.move(0.2));
    // Each walker reports every WINDOW_SEC, at its own phase.
    this.clock = 0;
    every(250, () => {
      const prev = this.clock;
      this.clock += 0.25;
      for (const w of this.walkers) {
        if (!w.id) continue;
        const crossed = Math.floor((this.clock - w.reportPhase) / WINDOW_SEC) > Math.floor((prev - w.reportPhase) / WINDOW_SEC);
        if (crossed) this.report(w);
      }
    });
  }

  pickTarget(w) {
    const friends = this.walkers.filter(o => o !== w && o.group === w.group);
    if (friends.length && Math.random() < 0.5) {
      const f = friends[Math.floor(Math.random() * friends.length)];
      w.tx = clamp(f.x + gauss(), 0, ROOM_W); w.ty = clamp(f.y + gauss(), 0, ROOM_H);
    } else {
      w.tx = Math.random() * ROOM_W; w.ty = Math.random() * ROOM_H;
    }
  }

  move(dt) {
    for (const w of this.walkers) {
      if (w.wait > 0) { w.wait -= dt; continue; }
      const dx = w.tx - w.x, dy = w.ty - w.y, d = Math.hypot(dx, dy);
      if (d < 0.3) { w.wait = Math.random() * 15; this.pickTarget(w); continue; }
      const step = Math.min(d, w.speed * dt);
      w.x += (dx / d) * step; w.y += (dy / d) * step;
    }
  }

  report(w) {
    if (Math.random() < 0.05) return; // lost packet
    const pairs = [];
    for (const o of this.walkers) {
      if (o === w || !o.id) continue;
      const d = Math.hypot(o.x - w.x, o.y - w.y);
      const best = Math.max(rssiAt(d), rssiAt(d), rssiAt(d)); // strongest of a few beacons
      if (best >= -90) pairs.push(`${o.id}:${Math.round(best)}`);
    }
    this.onLine(['R', w.id, 0, ...pairs].join(','));
  }

  send(line) {
    const [cmd, a, b] = line.split(',');
    if (cmd === 'P') setTimeout(() => this.onLine('G,READY,2'), 50);
    if (cmd === 'A') { const w = this.walkers.find(w => w.serial === Number(a)); if (w) w.id = Number(b); }
    if (cmd === 'N') this.walkers.forEach(w => { w.id = 0; });
    return Promise.resolve();
  }

  async close() {
    this.timers.forEach(clearInterval);
    this.timers = [];
    this.onClose();
  }
}

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
