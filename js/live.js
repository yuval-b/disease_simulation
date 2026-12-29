// The live game: every window, turn recorded contacts into one model step and tell the micro:bits.
import { makeRng, createState, addPeople, seedInfections, applyIntervention, stepWindow, counts, population, V } from './model.js';
import { Recorder, WINDOW_SEC, SPEED } from './session.js';

export class LiveGame {
  constructor({ params, startPresent, onTick }) {
    this.startParams = { ...params };
    this.params = { ...params }; // the settings in force now; changeParam() edits them
    this.events = [];            // everything the teacher changed, so replays can repeat it
    this.seed = Math.floor(Math.random() * 2 ** 31);
    this.rng = makeRng(this.seed);
    this.state = createState();
    this.startPresent = [...startPresent];
    // Same order of operations as runSimulation(), so a replay with this seed reproduces the game exactly.
    addPeople(this.state, this.startPresent);
    this.patientZero = seedInfections(this.state, this.rng, this.params.initialInfected);
    this.recorder = new Recorder();
    this.series = [counts(this.state)];
    this.days = [0];
    this.onTick = onTick;
    this.running = false;
    this.startedAt = new Date().toISOString();
  }

  get day() { return this.days.at(-1); }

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
    const dtDays = WINDOW_SEC / this.params.secondsPerDay;
    stepWindow(this.state, w, this.params, dtDays, this.rng);
    this.series.push(counts(this.state));
    this.days.push(this.day + dtDays);
    this.onTick?.(this);
  }

  // Change a disease setting from the next window on.
  changeParam(key, value) {
    this.params[key] = value;
    // Dragging a slider calls this many times, so keep one event per window.
    let ev = this.events.find(e => e.type === 'params' && e.step === this.state.step);
    if (!ev) this.events.push(ev = { step: this.state.step, type: 'params', changes: {} });
    ev.changes[key] = value;
  }

  // who: { ids: [...] } or { n: how many random people }. Returns the ids it was applied to.
  // Uses Math.random, not this.rng: the event stores who was picked, so a replay needs no random draw.
  intervene(type, who) {
    const ids = applyIntervention(this.state, { type, ...who }, Math.random).sort((a, b) => a - b);
    if (ids.length) {
      this.events.push({ step: this.state.step, type, ids });
      this.series[this.series.length - 1] = counts(this.state);
    }
    return ids;
  }

  // What the micro:bits show, one digit per device id from 1 up to the highest id in the game.
  // states: 0 S, 1 E, 2 I, 3 R (vaccinated is sent as S). flags: 1 = vaccinated, 2 = mask, 3 = both.
  screenDigits() {
    let states = '', flags = '';
    const last = population(this.state).at(-1) || 0;
    for (let id = 1; id <= last; id++) {
      const s = this.state.status[id];
      states += s === V ? 0 : Math.max(0, s);
      flags += (s === V ? 1 : 0) + 2 * this.state.masked[id];
    }
    return { states, flags };
  }

  toSession(name) {
    return {
      version: 2,
      id: `s${Date.now()}`,
      name,
      createdAt: this.startedAt,
      windowSec: WINDOW_SEC,
      startPresent: this.startPresent,
      windows: this.recorder.windows,
      params: this.startParams,
      events: this.events,
      seed: this.seed,
      patientZero: this.patientZero,
    };
  }
}
