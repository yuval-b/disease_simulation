// SEIR / SEIRS engine on a recorded contact network.
// Pure functions, no DOM: the live session and every replay use exactly this code.
//
// A session is a list of "windows" (one per report period, default 5 s of real time):
//   { present: [ids heard in this window], edges: [[a, b, rssi], ...] }
// Two people are "in contact" during a window if their strongest RSSI >= params.threshold.
// Nothing carries over between windows: everyone in contact gets a fresh chance of infection
// in every window, whether or not they moved. Over a full day that adds up to params.pContact.
//
// A session can also have "events": things the teacher did part-way through. Each has a type and
// a time, either `step` (just before that window) or `day`:
//   { type: 'params', changes: { pContact: 0.3 } }                    change settings from here on
//   { type: 'vaccinate' | 'mask' | 'unmask' | 'infect', ids: [3, 7] } or `n: 5` for 5 random people.
// With both, anyone in `ids` it can't apply to is replaced by a random person, to reach n in total.

export const S = 0, E = 1, I = 2, R = 3, V = 4; // V = vaccinated
export const STATE_KEYS = ['S', 'E', 'I', 'R', 'V'];
export const MAX_ID = 64; // device ids are 1..63
const NOT_IN_GAME = -1;

export const DEFAULT_PARAMS = {
  model: 'SEIR',        // 'SEIR' or 'SEIRS'
  pContact: 0.5,        // chance of catching it per day of close contact with one infectious person
  latentDays: 2,        // mean time Exposed before becoming Infectious
  infectiousDays: 3,    // mean time Infectious before Recovering
  immunityDays: 5,      // mean time Recovered before becoming Susceptible again (SEIRS only)
  secondsPerDay: 60,    // real seconds per simulated day
  threshold: -65,       // RSSI (dBm) needed to count as a close contact
  initialInfected: 1,
  maskReduction: 0.5,   // how much one mask cuts the chance of transmission (0 = useless, 1 = perfect)
};

// Small, fast, seedable random number generator (mulberry32).
export function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Probability of leaving a state with the given mean duration during dt (exponential durations).
function leaveProb(meanDays, dtDays) {
  return meanDays > 0 ? 1 - Math.exp(-dtDays / meanDays) : 1;
}

export function createState() {
  return {
    status: new Int8Array(MAX_ID).fill(NOT_IN_GAME),
    infector: new Int8Array(MAX_ID).fill(-1), // 0 = started infected, -1 = never infected
    infectedAt: new Int32Array(MAX_ID).fill(-1),
    masked: new Uint8Array(MAX_ID),
    infections: 0, // total infections including re-infections (SEIRS)
    seeded: 0,     // how many of those were started by the teacher rather than caught
    step: 0,
  };
}

export function addPeople(state, ids) {
  for (const id of ids) if (id > 0 && id < MAX_ID && state.status[id] === NOT_IN_GAME) state.status[id] = S;
}

export function population(state) {
  const ids = [];
  for (let id = 1; id < MAX_ID; id++) if (state.status[id] !== NOT_IN_GAME) ids.push(id);
  return ids;
}

// Infect `n` random susceptible people (or the given ids). They start Infectious.
export function seedInfections(state, rng, n, ids = null) {
  const chosen = ids || pickRandom(population(state).filter(id => state.status[id] === S), n, rng);
  for (const id of chosen) {
    if (state.status[id] === NOT_IN_GAME) addPeople(state, [id]);
    state.status[id] = I;
    state.infector[id] = 0;
    state.infectedAt[id] = state.step;
    state.infections++;
    state.seeded++;
  }
  return chosen;
}

function pickRandom(ids, n, rng) {
  const pool = [...ids], chosen = [];
  for (let k = 0; k < n && pool.length; k++) chosen.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  return chosen;
}

// Who an intervention can still make a difference to.
const CAN_APPLY = {
  vaccinate: (state, id) => state.status[id] === S,
  infect: (state, id) => state.status[id] === S,
  mask: (state, id) => !state.masked[id],
  unmask: (state, id) => state.masked[id] === 1,
};

// Vaccinate, mask, unmask or infect people. Anyone it can't apply to is never chosen.
// Returns the ids it was applied to.
export function applyIntervention(state, event, rng) {
  const canApply = id => CAN_APPLY[event.type](state, id);
  const ids = (event.ids || []).filter(canApply);
  if (event.n > ids.length) {
    const others = population(state).filter(id => canApply(id) && !ids.includes(id));
    ids.push(...pickRandom(others, event.n - ids.length, rng));
  }
  if (event.type === 'infect') seedInfections(state, rng, ids.length, ids);
  else if (event.type === 'vaccinate') for (const id of ids) state.status[id] = V;
  else for (const id of ids) state.masked[id] = event.type === 'mask' ? 1 : 0;
  return ids;
}

// Advance the model by one window.
export function stepWindow(state, window, params, dtDays, rng) {
  addPeople(state, window.present || []);
  const st = state.status;

  // Who was infectious near each susceptible person this window?
  const infectiousNear = new Map();
  for (const [a, b, rssi] of window.edges || []) {
    if (rssi < params.threshold) continue;
    addPeople(state, [a, b]);
    if (st[a] === S && st[b] === I) pushTo(infectiousNear, a, b);
    if (st[b] === S && st[a] === I) pushTo(infectiousNear, b, a);
  }

  const next = Int8Array.from(st);
  const pE = leaveProb(params.latentDays, dtDays);
  const pI = leaveProb(params.infectiousDays, dtDays);
  const pR = leaveProb(params.immunityDays, dtDays);
  for (let id = 1; id < MAX_ID; id++) {
    const s = st[id];
    if (s === S) {
      const near = infectiousNear.get(id);
      if (!near) continue;
      // Chance of catching it from each infectious neighbour during this window.
      const chances = near.map(other => {
        const masks = state.masked[id] + state.masked[other];
        const p = masks ? params.pContact * Math.pow(1 - params.maskReduction, masks) : params.pContact;
        return 1 - Math.pow(1 - p, dtDays);
      });
      const pInfect = 1 - chances.reduce((escape, c) => escape * (1 - c), 1);
      if (rng() < pInfect) {
        next[id] = E;
        state.infector[id] = near[pickWeighted(chances, rng())];
        state.infectedAt[id] = state.step;
        state.infections++;
      }
    } else if (s === E) {
      if (rng() < pE) next[id] = I;
    } else if (s === I) {
      if (rng() < pI) next[id] = R;
    } else if (s === R && params.model === 'SEIRS') {
      if (rng() < pR) next[id] = S;
    }
  }
  state.status = next;
  state.step++;
}

// Index into `weights`, chosen in proportion to them; u is uniform in [0, 1).
function pickWeighted(weights, u) {
  let left = u * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length - 1; i++) {
    if (left < weights[i]) return i;
    left -= weights[i];
  }
  return weights.length - 1;
}

function pushTo(map, key, value) {
  const list = map.get(key);
  if (list) { if (!list.includes(value)) list.push(value); } else map.set(key, [value]);
}

export function counts(state) {
  const c = { S: 0, E: 0, I: 0, R: 0, V: 0 };
  for (const id of population(state)) c[STATE_KEYS[state.status[id]]]++;
  return c;
}

// Run the whole model over a recorded session.
//   session: { windowSec, startPresent: [ids], windows: [...], events: [...] }
//   opts:    { seed, patientZero: [ids] | null, events: [...] (instead of the session's own) }
// Returns { series: [{S,E,I,R,V}], days: [day of each entry], statusHistory, maskHistory, thresholds, transmissions, patientZero }
// Entry i of series, days, statusHistory and maskHistory is the moment just before window i.
export function runSimulation(session, params, opts = {}) {
  const rng = makeRng(opts.seed ?? 1);
  const now = { ...params }; // the settings in force; 'params' events change them
  let pending = opts.events ?? session.events ?? [];
  const state = createState();
  addPeople(state, session.startPresent || []);
  const patientZero = seedInfections(state, rng, params.initialInfected, opts.patientZero || null);
  const series = [], days = [], statusHistory = [], maskHistory = [], thresholds = [];
  let day = 0;
  for (let i = 0; i <= session.windows.length; i++) {
    const isDue = ev => (ev.step !== undefined ? ev.step <= i : ev.day <= day + 1e-9);
    for (const ev of pending.filter(isDue)) {
      if (ev.type === 'params') Object.assign(now, ev.changes);
      else applyIntervention(state, ev, rng);
    }
    pending = pending.filter(ev => !isDue(ev));
    series.push(counts(state));
    days.push(day);
    statusHistory.push(Int8Array.from(state.status));
    maskHistory.push(Uint8Array.from(state.masked));
    if (i === session.windows.length) break;
    const dtDays = session.windowSec / now.secondsPerDay;
    thresholds.push(now.threshold);
    stepWindow(state, session.windows[i], now, dtDays, rng);
    day += dtDays;
  }
  return { series, days, statusHistory, maskHistory, thresholds, transmissions: transmissionsOf(state), patientZero, state };
}

// [{ from, to, step }] for everyone infected by another person.
export function transmissionsOf(state) {
  const out = [];
  for (let id = 1; id < MAX_ID; id++) {
    if (state.infector[id] > 0) out.push({ from: state.infector[id], to: id, step: state.infectedAt[id] });
  }
  return out;
}

// Ever infected (anyone with an infection time). In SEIRS a person can be infected
// more than once; this counts people, using their latest infection.
export function everInfected(state) {
  let n = 0;
  for (let id = 1; id < MAX_ID; id++) if (state.infectedAt[id] >= 0) n++;
  return n;
}
