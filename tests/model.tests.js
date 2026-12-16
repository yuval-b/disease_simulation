// Engine tests. Open tests/index.html in a browser (served over http) to run them.
import { DEFAULT_PARAMS, runSimulation, makeRng, createState, addPeople, stepWindow, I, R } from '../js/model.js';
import { runEnsemble } from '../js/replay.js';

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
};

function assert(cond, msg) { if (!cond) throw new Error(msg); }
