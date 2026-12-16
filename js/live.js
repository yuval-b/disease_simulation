// The live game: every window, turn recorded contacts into one model step and tell the micro:bits.
import { makeRng, createState, addPeople, seedInfections, stepWindow, counts, MAX_ID } from './model.js';
import { Recorder, WINDOW_SEC, SPEED } from './session.js';

export class LiveGame {
  constructor({ params, startPresent, onTick }) {
    this.params = { ...params };
    this.seed = Math.floor(Math.random() * 2 ** 31);
    this.rng = makeRng(this.seed);
    this.state = createState();
    this.startPresent = [...startPresent];
    // Same order of operations as runSimulation(), so a replay with this seed reproduces the game exactly.
    addPeople(this.state, this.startPresent);
    this.patientZero = seedInfections(this.state, this.rng, this.params.initialInfected);
    this.recorder = new Recorder();
    this.series = [counts(this.state)];
    this.onTick = onTick;
    this.running = false;
    this.startedAt = new Date().toISOString();
  }

  get dtDays() { return WINDOW_SEC / this.params.secondsPerDay; }
  get day() { return (this.series.length - 1) * this.dtDays; }

  start() {
    if (this.running) return;
    this.recorder.reset(); // contacts heard while paused don't count
    this.timer = setInterval(() => this.tick(), (WINDOW_SEC * 1000) / SPEED);
    this.running = true;
  }

  pause() {
    clearInterval(this.timer);
    this.running = false;
  }

  addReport(id, pairs) {
    if (this.running) this.recorder.addReport(id, pairs);
  }

  tick() {
    const w = this.recorder.closeWindow();
    stepWindow(this.state, w, this.params, this.dtDays, this.rng);
    this.series.push(counts(this.state));
    this.onTick?.(this);
  }

  // One digit (0-3) per device id from 1 up to the highest id in the game.
  stateDigits() {
    let last = 0;
    for (let id = 1; id < MAX_ID; id++) if (this.state.status[id] >= 0) last = id;
    let s = '';
    for (let id = 1; id <= last; id++) s += Math.max(0, this.state.status[id]);
    return s;
  }

  toSession(name) {
    return {
      version: 1,
      id: `s${Date.now()}`,
      name,
      createdAt: this.startedAt,
      windowSec: WINDOW_SEC,
      startPresent: this.startPresent,
      windows: this.recorder.windows,
      params: this.params,
      seed: this.seed,
      patientZero: this.patientZero,
    };
  }
}
