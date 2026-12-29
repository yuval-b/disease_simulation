// Many stochastic runs on one recorded network, summarised as median + 10–90 % band.
import { runSimulation, population, everInfected, STATE_KEYS } from './model.js';

export function quantile(sorted, q) {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

// Summary numbers for a single run.
export function runStats(run) {
  const pop = population(run.state).length;
  let peakI = 0, peakStep = 0;
  run.series.forEach((c, i) => { if (c.I > peakI) { peakI = c.I; peakStep = i; } });

  // How many people the starting case(s) passed it on to: the classroom version of R0.
  const fromPatientZero = run.patientZero.length
    ? run.transmissions.filter(t => run.patientZero.includes(t.from)).length / run.patientZero.length
    : NaN;

  return {
    population: pop,
    everInfected: everInfected(run.state),
    totalInfections: run.state.infections,
    peakI,
    peakDay: run.days[peakStep],
    fromPatientZero,
  };
}

// opts: { runs, firstSeed, patientZero: [ids] | null, events }
export function runEnsemble(session, params, opts = {}) {
  const runs = opts.runs ?? 200;
  const firstSeed = opts.firstSeed ?? 1;
  const results = [];
  for (let k = 0; k < runs; k++) {
    const run = runSimulation(session, params, { seed: firstSeed + k, patientZero: opts.patientZero || null, events: opts.events });
    results.push({ run, stats: runStats(run) });
  }

  const steps = session.windows.length + 1;
  const band = {};
  for (const key of STATE_KEYS) {
    band[key] = { p10: [], p50: [], p90: [] };
    for (let i = 0; i < steps; i++) {
      const vals = results.map(r => r.run.series[i][key]).sort((a, b) => a - b);
      band[key].p10.push(quantile(vals, 0.1));
      band[key].p50.push(quantile(vals, 0.5));
      band[key].p90.push(quantile(vals, 0.9));
    }
  }

  const summarise = f => {
    const vals = results.map(r => r.stats[f]).filter(v => !Number.isNaN(v)).sort((a, b) => a - b);
    return { p10: quantile(vals, 0.1), p50: quantile(vals, 0.5), p90: quantile(vals, 0.9) };
  };
  return {
    band,
    days: results[0]?.run.days,
    stats: {
      everInfected: summarise('everInfected'),
      totalInfections: summarise('totalInfections'),
      peakI: summarise('peakI'),
      peakDay: summarise('peakDay'),
      fromPatientZero: summarise('fromPatientZero'),
      population: results[0]?.stats.population ?? 0,
      // Share of runs where the outbreak fizzled out (nobody caught it from anyone else).
      fizzled: results.filter(r => r.run.state.infections === r.run.state.seeded).length / runs,
    },
    example: results[0]?.run,
  };
}
