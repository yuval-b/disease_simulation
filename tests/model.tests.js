// Engine tests. Open tests/index.html in a browser (served over http) to run them.
import { DEFAULT_PARAMS, runSimulation, makeRng, createState, addPeople, stepWindow, I, R, V } from '../js/model.js';
import { runEnsemble } from '../js/replay.js';
import { LiveGame } from '../js/live.js';

const ids = n => Array.from({ length: n }, (_, k) => k + 1);

// Everyone within contact of everyone, every window.
function completeSession(n, windows, rssi = -50) {
  const edges = [];
  for (let a = 1; a <= n; a++) for (let b = a + 1; b <= n; b++) edges.push([a, b, rssi]);
  return { windowSec: 5, startPresent: ids(n), windows: Array.from({ length: windows }, () => ({ present: ids(n), edges })) };
}

const P = (over = {}) => ({ ...DEFAULT_PARAMS, ...over });

export const tests = {
  'no spread when pContact = 0'() {
    const run = runSimulation(completeSession(10, 100), P({ pContact: 0 }), { seed: 3 });
    const last = run.series.at(-1);
    assert(last.E === 0 && last.I + last.R === 1, `expected only patient zero ever infected, got ${JSON.stringify(last)}`);
  },

  'same seed gives identical runs'() {
    const s = completeSession(15, 80);
    const a = runSimulation(s, P(), { seed: 42 }), b = runSimulation(s, P(), { seed: 42 });
    assert(JSON.stringify(a.series) === JSON.stringify(b.series), 'series differ');
    const c = runSimulation(s, P(), { seed: 43 });
    assert(JSON.stringify(a.series) !== JSON.stringify(c.series), 'different seeds gave the same run (very unlikely)');
  },

  'complete graph with high pContact infects everyone'() {
    const run = runSimulation(completeSession(20, 200), P({ pContact: 0.99, infectiousDays: 10 }), { seed: 7 });
    const last = run.series.at(-1);
    assert(last.S === 0, `expected no susceptibles left, got ${JSON.stringify(last)}`);
  },

  'contacts below the threshold do not count'() {
    const run = runSimulation(completeSession(10, 100, -80), P({ pContact: 0.99, threshold: -65 }), { seed: 1 });
    assert(run.series.at(-1).S === 9, 'weak-signal contacts caused infections');
  },

  'SEIR never returns people to S, SEIRS does'() {
    const s = completeSession(20, 400);
    const seir = runSimulation(s, P({ model: 'SEIR', pContact: 0.9 }), { seed: 5 });
    for (let i = 1; i < seir.series.length; i++) assert(seir.series[i].S <= seir.series[i - 1].S, 'S increased under SEIR');
    const seirs = runSimulation(s, P({ model: 'SEIRS', pContact: 0.9, immunityDays: 1 }), { seed: 5 });
    let rose = false;
    for (let i = 1; i < seirs.series.length; i++) if (seirs.series[i].S > seirs.series[i - 1].S) rose = true;
    assert(rose, 'S never increased under SEIRS');
  },

  'population size stays constant'() {
    const run = runSimulation(completeSession(12, 150), P({ model: 'SEIRS' }), { seed: 9 });
    for (const c of run.series) assert(c.S + c.E + c.I + c.R === 12, `population changed: ${JSON.stringify(c)}`);
  },

  'mean infectious duration matches the parameter'() {
    // 2000 isolated infectious people, no contacts: average time until recovery should be ~infectiousDays.
    const params = P({ infectiousDays: 3 });
    const dtDays = 5 / 60;
    const rng = makeRng(11);
    const n = 60; // ids are limited to 1..63, so repeat batches
    let total = 0, count = 0;
    for (let batch = 0; batch < 40; batch++) {
      const state = createState();
      addPeople(state, ids(n));
      for (let id = 1; id <= n; id++) state.status[id] = I;
      const recoveredAt = new Array(n + 1).fill(-1);
      for (let step = 1; step < 2000; step++) {
        stepWindow(state, { present: [], edges: [] }, params, dtDays, rng);
        for (let id = 1; id <= n; id++) if (recoveredAt[id] < 0 && state.status[id] === R) recoveredAt[id] = step;
      }
      for (let id = 1; id <= n; id++) { total += recoveredAt[id] * dtDays; count++; }
    }
    const mean = total / count;
    // Discrete steps add about half a step on average; allow 5 %.
    assert(Math.abs(mean - 3) < 0.15, `mean infectious period ${mean.toFixed(3)} days, expected ~3`);
  },

  'people who join mid-session are added as susceptible'() {
    const s = completeSession(5, 10);
    s.windows[5] = { present: [1, 2, 3, 4, 5, 9], edges: s.windows[5].edges };
    const run = runSimulation(s, P({ pContact: 0 }), { seed: 1 });
    assert(run.series[5].S + run.series[5].I === 5 && run.series[6].S + run.series[6].I === 6, 'late joiner not added at the right window');
  },

  'fixed patient zero is used'() {
    const run = runSimulation(completeSession(10, 5), P(), { seed: 1, patientZero: [7] });
    assert(run.patientZero[0] === 7 && run.statusHistory[0][7] === I, 'patient zero not respected');
  },

  'ensemble band is ordered p10 <= p50 <= p90'() {
    const ens = runEnsemble(completeSession(15, 60), P(), { runs: 50 });
    for (let i = 0; i < ens.band.I.p50.length; i++) {
      assert(ens.band.I.p10[i] <= ens.band.I.p50[i] && ens.band.I.p50[i] <= ens.band.I.p90[i], `band out of order at ${i}`);
    }
    assert(ens.stats.population === 15, 'wrong population');
  },

  'two people who never move get a fresh chance of infection every day'() {
    // Same two people, same signal, all the time. Patient zero never recovers.
    const params = P({ pContact: 0.3, latentDays: 1000, infectiousDays: 1e9 });
    const s = completeSession(2, 60); // 5 days of 12 windows
    const runs = 4000;
    const infectedBy = [0, 0, 0, 0, 0, 0];
    for (let k = 0; k < runs; k++) {
      const { series } = runSimulation(s, params, { seed: k });
      for (let day = 1; day <= 5; day++) if (series[day * 12].S === 0) infectedBy[day]++;
    }
    for (let day = 1; day <= 5; day++) {
      const expected = 1 - 0.7 ** day, got = infectedBy[day] / runs;
      assert(Math.abs(got - expected) < 0.03, `by day ${day}: ${got.toFixed(3)} infected, expected ${expected.toFixed(3)}`);
    }
  },

  'vaccinated people never catch it'() {
    const s = completeSession(20, 300);
    s.events = [{ step: 0, type: 'vaccinate', ids: [2, 3, 4, 5] }];
    const run = runSimulation(s, P({ model: 'SEIRS', pContact: 0.99, infectiousDays: 10 }), { seed: 2, patientZero: [1] });
    for (const status of run.statusHistory) for (const id of [2, 3, 4, 5]) assert(status[id] === V, `${id} lost its protection`);
    assert(run.series.at(-1).S < 16, 'nobody else was infected, so this test shows nothing');
  },

  'vaccinating skips people who are already infected'() {
    const s = completeSession(5, 5);
    s.events = [{ step: 0, type: 'vaccinate', ids: [1, 2] }];
    const run = runSimulation(s, P({ pContact: 0 }), { seed: 1, patientZero: [1] });
    assert(run.statusHistory[0][1] === I && run.statusHistory[0][2] === V, 'wrong people vaccinated');
  },

  'random vaccination only picks healthy people'() {
    const s = completeSession(20, 40);
    s.events = [{ step: 20, type: 'vaccinate', n: 5 }];
    for (let seed = 0; seed < 100; seed++) {
      const { statusHistory, series } = runSimulation(s, P(), { seed });
      const before = runSimulation(s, P(), { seed, events: [] }); // identical up to the vaccination
      const got = ids(20).filter(id => statusHistory[20][id] === V);
      assert(got.length === Math.min(5, before.series[20].S), `seed ${seed}: ${got.length} vaccinated`);
      assert(got.every(id => before.statusHistory[20][id] === 0), `seed ${seed}: vaccinated somebody who was not healthy`);
    }
  },

  'with ids and n, doses for infected people go to healthy people instead'() {
    const s = completeSession(10, 2);
    s.events = [{ step: 0, type: 'vaccinate', ids: [1, 2, 3], n: 3 }];
    const run = runSimulation(s, P({ pContact: 0 }), { seed: 1, patientZero: [1] });
    const status = run.statusHistory[0];
    assert(status[1] === I && status[2] === V && status[3] === V && run.series[0].V === 3, 'expected 2, 3 and one other healthy person');
  },

  'one mask cuts transmission by maskReduction, two masks cut it twice'() {
    const params = P({ pContact: 0.4, latentDays: 1000, infectiousDays: 1e9, maskReduction: 0.5 });
    const infectedInADay = masked => {
      const s = completeSession(2, 12);
      s.events = masked.length ? [{ step: 0, type: 'mask', ids: masked }] : [];
      let n = 0;
      for (let k = 0; k < 6000; k++) if (runSimulation(s, params, { seed: k, patientZero: [1] }).series[12].S === 0) n++;
      return n / 6000;
    };
    for (const [masked, expected] of [[[], 0.4], [[1], 0.2], [[2], 0.2], [[1, 2], 0.1]]) {
      const got = infectedInADay(masked);
      assert(Math.abs(got - expected) < 0.025, `masks on [${masked}]: ${got.toFixed(3)} infected, expected ${expected}`);
    }
  },

  'mask history follows masks going on and off'() {
    const s = completeSession(5, 20);
    s.events = [{ step: 5, type: 'mask', ids: [2, 3] }, { step: 12, type: 'unmask', ids: [3] }];
    const { maskHistory } = runSimulation(s, P(), { seed: 1 });
    const wearing = step => ids(5).filter(id => maskHistory[step][id]).join();
    assert(wearing(4) === '' && wearing(5) === '2,3' && wearing(12) === '2' && wearing(20) === '2', 'wrong people masked');
  },

  're-seeding restarts an outbreak that died out'() {
    const s = completeSession(10, 400);
    s.events = [{ step: 200, type: 'params', changes: { pContact: 0.9 } }, { step: 200, type: 'infect', n: 2 }];
    const run = runSimulation(s, P({ pContact: 0 }), { seed: 4 });
    assert(run.series[199].E + run.series[199].I === 0, 'the outbreak had not died out');
    assert(run.series[200].I === 2, 'expected 2 new cases');
    assert(run.series.at(-1).S < 7, 'the new cases did not spread');
  },

  'settings changed part-way apply only from then on'() {
    const s = completeSession(20, 100);
    s.events = [{ step: 50, type: 'params', changes: { pContact: 0.9, secondsPerDay: 30 } }];
    const run = runSimulation(s, P({ pContact: 0, infectiousDays: 1000 }), { seed: 6 });
    assert(run.series[50].S === 19 && run.series.at(-1).S < 19, 'pContact changed at the wrong time');
    const day = 50 * 5 / 60 + 50 * 5 / 30;
    assert(Math.abs(run.days.at(-1) - day) < 1e-6, `ended on day ${run.days.at(-1)}, expected ${day}`);
  },

  'events can be timed by day'() {
    const s = completeSession(10, 60);
    const run = runSimulation(s, P({ pContact: 0 }), { seed: 1, events: [{ day: 2, type: 'vaccinate', n: 3 }] });
    assert(run.series[23].V === 0 && run.series[24].V === 3, 'vaccinated on the wrong day');
  },

  'a live game with changes is replayed exactly'() {
    const n = 25, edges = completeSession(n, 1).windows[0].edges;
    const game = new LiveGame({ params: P({ model: 'SEIRS', pContact: 0.4 }), startPresent: ids(n) });
    for (let i = 0; i < 200; i++) {
      if (i === 20) game.changeParam('pContact', 0.8);
      if (i === 30) game.intervene('vaccinate', { n: 5 });
      if (i === 40) { game.intervene('mask', { n: 10 }); game.changeParam('secondsPerDay', 45); }
      if (i === 90) game.intervene('unmask', { n: 4 });
      if (i === 120) game.intervene('infect', { n: 3 });
      game.recorder.addReport(1, []);
      for (const [a, b, rssi] of edges) if ((a * b + i) % 3 === 0) game.recorder.addReport(a, [[b, rssi]]);
      game.tick();
    }
    const saved = JSON.parse(JSON.stringify(game.toSession('test')));
    const replay = runSimulation(saved, saved.params, { seed: saved.seed });
    assert(JSON.stringify(replay.series) === JSON.stringify(game.series), 'the replay differs from the live game');
    assert(JSON.stringify(replay.days) === JSON.stringify(game.days), 'the days differ');
  },
};

function assert(cond, msg) { if (!cond) throw new Error(msg); }
