// Wires the three tabs together.
import { DEFAULT_PARAMS, STATE_KEYS as KEYS, runSimulation, population } from './model.js';
import { runEnsemble } from './replay.js';
import { SerialGateway, serialSupported, parseLine } from './serial.js';
import { DemoGateway } from './demo.js';
import { DeviceRegistry, listSessions, saveSession, deleteSession, downloadSession, fetchSharedSession, validSession, SPEED } from './session.js';
import { LiveGame } from './live.js';
import { makeLiveChart, makeBandChart, NAMES } from './charts.js';
import { makeNetwork } from './network.js';
import { ledPicture } from './leds.js';

const $ = sel => document.querySelector(sel);
const PARAMS_KEY = 'outbreak.params';

// ---------------- App state ----------------
const registry = new DeviceRegistry();
let gateway = null;
let gatewayVersion = 1;   // version 1 gateways don't know about masks and vaccination
let liveParams = { ...DEFAULT_PARAMS, ...JSON.parse(localStorage.getItem(PARAMS_KEY) || '{}') };
let game = null;          // current LiveGame
let gameFinished = false;
let displayMode = 0;      // 0 show, 1 symptoms only, 2 hidden
let screensOn = false;    // are the micro:bits showing disease states?
const picked = new Set(); // ids chosen for the next intervention
let current = null;       // the simulation open in "What if…?"

$('#logo').innerHTML = ledPicture('I');

// ---------------- Tabs ----------------
document.querySelectorAll('nav [data-tab]').forEach(btn => btn.addEventListener('click', () => showTab(btn.dataset.tab)));
function showTab(name) {
  document.querySelectorAll('nav [data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== `tab-${name}`; });
  if (name === 'whatif') refreshSessionList();
}

// ---------------- Parameter forms ----------------
// `short` is the name used in logs and chart labels. `startOnly` settings can't change during a game.
const PARAM_FIELDS = [
  { key: 'model', short: 'Model', label: 'Can people catch it again?', term: 'SEIR: immune for good · SEIRS: immunity wears off' },
  { key: 'pContact', short: 'Chance of catching it', label: 'Chance of catching it per day near an infectious person', term: 'transmission probability per contact-day', min: 0, max: 1, step: 0.01 },
  { key: 'latentDays', short: 'Days before spreading', label: 'Days before you can spread it', term: 'latent period, E → I (average)', min: 0, max: 10, step: 0.5 },
  { key: 'infectiousDays', short: 'Days infectious', label: 'Days you can spread it', term: 'infectious period, I → R (average)', min: 0.5, max: 15, step: 0.5 },
  { key: 'immunityDays', short: 'Days immune', label: 'Days immunity lasts', term: 'immune period, R → S (average, SEIRS only)', min: 0.5, max: 30, step: 0.5, seirsOnly: true },
  { key: 'maskReduction', short: 'Mask effect', label: 'How much a mask cuts the chance', term: '0 = useless, 1 = perfect. Counts twice if both people wear one', min: 0, max: 1, step: 0.05 },
  { key: 'threshold', short: 'Contact threshold', label: 'How close counts as contact', term: 'signal strength threshold in dBm: higher number = must be closer', min: -95, max: -40, step: 1 },
  { key: 'secondsPerDay', short: 'Seconds per day', label: 'Real seconds per simulated day', term: 'time scale', min: 5, max: 300, step: 5 },
  { key: 'initialInfected', short: 'Infected at the start', label: 'People infected at the start', term: 'initial cases, chosen at random', min: 1, max: 10, step: 1, startOnly: true },
];

// get() returns the settings to show; set(key, value) is called when one is changed.
// reference(key), if given, returns { text, changed }: the live game's value and whether this form differs.
// reset(key) is called when that reference is clicked.
function buildParamsForm(container, { fields = PARAM_FIELDS, get, set, reference, reset }) {
  container.innerHTML = '<div class="params"></div>';
  const wrap = container.firstChild;
  const rows = {};
  for (const f of fields) {
    const div = document.createElement('div');
    div.className = 'param';
    const id = `${container.id}-${f.key}`;
    if (f.key === 'model') {
      div.innerHTML = `<label for="${id}">${f.label}<span class="term">${f.term}</span></label>
        <div class="ctl"><select id="${id}"><option value="SEIR">No, immune for good (SEIR)</option><option value="SEIRS">Yes, immunity wears off (SEIRS)</option></select></div>`;
      div.querySelector('select').addEventListener('change', e => set('model', e.target.value));
    } else {
      div.innerHTML = `<label for="${id}">${f.label}<span class="term">${f.term}</span></label>
        <div class="ctl"><input type="range" min="${f.min}" max="${f.max}" step="${f.step}" aria-label="${f.label}">
        <input id="${id}" type="number" min="${f.min}" max="${f.max}" step="${f.step}"></div>`;
      const [range, num] = div.querySelectorAll('input');
      range.addEventListener('input', () => set(f.key, Number(range.value)));
      num.addEventListener('change', () => {
        if (num.value === '') return refresh();
        set(f.key, Math.min(f.max, Math.max(f.min, Number(num.value))));
      });
    }
    if (reference) {
      const btn = document.createElement('button');
      btn.className = 'live-ref';
      btn.title = 'Use the live value';
      btn.addEventListener('click', () => reset(f.key));
      div.appendChild(btn);
    }
    rows[f.key] = div;
    wrap.appendChild(div);
  }
  function refresh() {
    const p = get();
    for (const f of fields) {
      const div = rows[f.key];
      div.querySelectorAll('input, select').forEach(i => { i.value = p[f.key]; });
      div.classList.toggle('disabled', !!f.seirsOnly && p.model !== 'SEIRS');
      if (reference) {
        const ref = reference(f.key);
        div.classList.toggle('changed', ref.changed);
        div.querySelector('.live-ref').textContent = ref.text;
      }
    }
  }
  function lockStartOnly(locked) {
    for (const f of fields) if (f.startOnly) rows[f.key].querySelectorAll('input').forEach(el => { el.disabled = locked; });
  }
  refresh();
  return { refresh, lockStartOnly };
}

// The live settings appear on both the Setup and Live tabs.
const gameOn = () => game && !gameFinished;
const setupForm = buildParamsForm($('#params-setup'), { get: () => liveParams, set: setLiveParam });
const liveForm = buildParamsForm($('#params-live'), { fields: PARAM_FIELDS.filter(f => !f.startOnly), get: () => liveParams, set: setLiveParam });

function setLiveParam(key, value) {
  liveParams[key] = value;
  localStorage.setItem(PARAMS_KEY, JSON.stringify(liveParams));
  setupForm.refresh();
  liveForm.refresh();
  if (gameOn()) { game.changeParam(key, value); renderLive(); }
}

// ---------------- Describing changes and interventions ----------------
const DONE = { vaccinate: 'Vaccinated', mask: 'Masks on', unmask: 'Masks off', infect: 'Infected' };
const describeIntervention = ev => {
  const healthy = ev.type === 'vaccinate' || ev.type === 'infect' ? 'healthy ' : '';
  return `${DONE[ev.type]}: ${ev.ids ? ev.ids.join(', ') : `${ev.n} random ${healthy}${ev.n === 1 ? 'person' : 'people'}`}`;
};

// One line per change: [{ day, text }], in the order they happened.
function describeEvents(events, startParams, days) {
  const now = { ...startParams };
  const lines = [];
  for (const ev of events) {
    const day = days[ev.step];
    if (ev.type !== 'params') { lines.push({ day, text: describeIntervention(ev) }); continue; }
    for (const [key, value] of Object.entries(ev.changes)) {
      if (now[key] === value) continue;
      lines.push({ day, text: `${PARAM_FIELDS.find(f => f.key === key).short}: ${now[key]} → ${value}` });
      now[key] = value;
    }
  }
  return lines;
}

// ---------------- Connection ----------------
if (!serialSupported()) { $('#serial-warning').hidden = false; $('#btn-connect').disabled = true; }

$('#btn-connect').addEventListener('click', () => connect(new SerialGateway()));
$('#btn-demo').addEventListener('click', () => connect(new DemoGateway(Math.min(60, Math.max(2, Number($('#demo-n').value) || 20)))));
$('#btn-disconnect').addEventListener('click', disconnect);

async function connect(gw) {
  if (gateway) await disconnect();
  gw.onLine = handleLine;
  gw.onClose = () => { if (gateway === gw) setDisconnected(); };
  registry.useDemo(gw instanceof DemoGateway);
  gatewayVersion = 1; // until it says otherwise
  try {
    await gw.connect();
  } catch (e) {
    if (e.name !== 'NotFoundError') alert(`Could not connect: ${e.message}`);
    return;
  }
  gateway = gw;
  $('#conn-pill').textContent = `Connected: ${gw.label}`;
  $('#conn-pill').className = 'pill on';
  $('#btn-disconnect').hidden = false;
  sendState();
}

async function disconnect() {
  const gw = gateway;
  gateway = null;
  await gw?.close();
  setDisconnected();
}

function setDisconnected() {
  gateway = null;
  $('#conn-pill').textContent = 'Not connected';
  $('#conn-pill').className = 'pill off';
  $('#btn-disconnect').hidden = true;
  $('#gateway-old').hidden = true;
  if (game?.running) liveMessage('The gateway disconnected. Contacts are not being recorded: reconnect, or press Stop & save.');
}

function handleLine(line) {
  const m = parseLine(line);
  if (m.type === 'hello') {
    const id = registry.idFor(m.serial);
    if (id) gateway?.send(`A,${m.serial},${id}`);
  } else if (m.type === 'report') {
    registry.report(m.id, m.pairs);
    game?.addReport(m.id, m.pairs);
  } else if (m.type === 'ready') {
    gatewayVersion = m.version;
    $('#gateway-old').hidden = gatewayVersion >= 2;
    sendState();
  }
}

// Tell the micro:bits what to show.
function sendState() {
  if (!gateway) return;
  const { states, flags } = screensOn && game ? game.screenDigits() : { states: '', flags: '' };
  gateway.send(`S,${displayMode},${screensOn ? 1 : 0},${states}${gatewayVersion >= 2 ? `,${flags}` : ''}`);
}

$('#btn-renumber').addEventListener('click', () => {
  if (game?.running) return alert('Stop the game before re-numbering.');
  if (!confirm('Every micro:bit will forget its number and get a new one. Continue?')) return;
  registry.forgetAllNumbers();
  gateway?.send('N');
  renderSetup();
});

// ---------------- Setup tab rendering ----------------
function renderSetup() {
  const now = Date.now();
  const devs = registry.sorted();
  const active = registry.activeIds();
  $('#dev-count').textContent = devs.length ? `(${active.length} active of ${devs.length})` : '';
  $('#dev-grid').innerHTML = devs.length ? devs.map(d => {
    const ago = Math.round((now - d.lastSeen) / 1000);
    const silent = !active.includes(d.id);
    return `<div class="dev ${silent ? 'silent' : ''}" title="Last heard ${ago}s ago"><b>${d.id}</b><small>${silent ? `silent ${ago}s` : `hears ${d.neighbours}`}</small></div>`;
  }).join('') : '<p class="muted">No micro:bits yet.</p>';

  // Calibration selects
  for (const sel of [$('#cal-a'), $('#cal-b')]) {
    const keep = sel.value;
    const opts = devs.map(d => `<option value="${d.id}">${d.id}</option>`).join('');
    if (sel.dataset.opts !== opts) { sel.innerHTML = opts; sel.dataset.opts = opts; }
    if (keep && devs.some(d => String(d.id) === keep)) sel.value = keep;
  }
  if (devs.length > 1 && $('#cal-a').value === $('#cal-b').value) $('#cal-b').selectedIndex = 1;
  renderCalibration();
}

let calSuggestion = null;
function renderCalibration() {
  const a = $('#cal-a').value, b = $('#cal-b').value;
  calSuggestion = null;
  if (!a || !b || a === b) { $('#cal-readout').textContent = '–'; $('#btn-cal-use').disabled = true; return; }
  const fresh = r => r && Date.now() - r.t < 12000 / SPEED ? r.rssi : null;
  const ab = fresh(registry.latestRssi.get(`${a}>${b}`)), ba = fresh(registry.latestRssi.get(`${b}>${a}`));
  const vals = [ab, ba].filter(v => v !== null);
  if (!vals.length) { $('#cal-readout').textContent = `${a} and ${b} can't hear each other`; $('#btn-cal-use').disabled = true; return; }
  calSuggestion = Math.round(vals.reduce((x, y) => x + y, 0) / vals.length);
  $('#cal-readout').textContent = `${calSuggestion} dBm`;
  $('#cal-readout').title = `${a} hears ${b}: ${ab ?? '–'} · ${b} hears ${a}: ${ba ?? '–'}`;
  $('#btn-cal-use').disabled = false;
}
$('#cal-a').addEventListener('change', renderCalibration);
$('#cal-b').addEventListener('change', renderCalibration);
$('#btn-cal-use').addEventListener('click', () => {
  if (calSuggestion !== null) setLiveParam('threshold', calSuggestion);
});

// ---------------- Live tab ----------------
const liveChart = makeLiveChart($('#live-chart'));

$('#btn-start').addEventListener('click', () => {
  if (game && !gameFinished) { // resume
    game.start();
    updateLiveButtons();
    return;
  }
  if (!gateway) return liveMessage('Connect the gateway (or start demo mode) on the Setup tab first.');
  const present = registry.activeIds();
  if (present.length < 2) return liveMessage('At least 2 micro:bits need to be switched on and numbered. Check the Setup tab.');
  if (game && gameFinished && !confirm('Start a new outbreak? (The last one is saved.)')) return;
  game = new LiveGame({ params: liveParams, startPresent: present, onTick: () => { renderLive(); sendState(); } });
  gameFinished = false;
  screensOn = true;
  game.start();
  picked.clear();
  $('#intervention-result').textContent = '';
  liveMessage(null);
  setupForm.lockStartOnly(true);
  renderLive();
  sendState();
  updateLiveButtons();
});

$('#btn-pause').addEventListener('click', () => { game?.pause(); updateLiveButtons(); });

$('#btn-stop').addEventListener('click', () => {
  if (!game) return;
  game.pause();
  gameFinished = true;
  const session = game.toSession($('#sim-name').value.trim() || 'Untitled simulation');
  lastSavedSession = session;
  current = null; // so that "What if…?" opens this game
  if (saveSession(session)) {
    liveMessage(`Saved as "${session.name}". Open the "What if…?" tab to replay it with different settings.`);
  } else {
    downloadSession(session);
    liveMessage(`This browser's storage is full, so "${session.name}" was downloaded as a file instead. You can still open "What if…?" now. To make room, delete old simulations there.`);
  }
  setupForm.lockStartOnly(false);
  renderLive();
  updateLiveButtons();
});
let lastSavedSession = null;

document.querySelectorAll('#mode-seg button').forEach(btn => btn.addEventListener('click', () => setMode(Number(btn.dataset.mode))));
function setMode(mode) {
  displayMode = mode;
  document.querySelectorAll('#mode-seg button').forEach(b => b.setAttribute('aria-checked', Number(b.dataset.mode) === mode));
  sendState();
}
$('#btn-reveal').addEventListener('click', () => { if (game) screensOn = true; setMode(0); });
$('#btn-clear').addEventListener('click', () => { screensOn = false; sendState(); });

function updateLiveButtons() {
  const running = !!game?.running;
  $('#btn-start').disabled = running;
  $('#btn-start').textContent = game && !gameFinished && !running ? '▶ Resume' : '▶ Start outbreak';
  $('#btn-pause').disabled = !running;
  $('#btn-stop').disabled = !gameOn();
  document.querySelectorAll('#interventions button').forEach(b => { b.disabled = !gameOn(); });
}

$('#live-grid').addEventListener('click', e => {
  const id = Number(e.target.closest('[data-id]')?.dataset.id);
  if (!id || !gameOn()) return;
  if (!picked.delete(id)) picked.add(id);
  renderLive();
});
$('#btn-unpick').addEventListener('click', () => { picked.clear(); renderLive(); });

const NOBODY = {
  vaccinate: 'Nobody was vaccinated: there are no healthy people left.',
  infect: 'Nobody was infected: only healthy, unvaccinated people can be.',
  mask: 'They already have masks on.',
  unmask: 'They have no masks to take off.',
};
$('#interventions').addEventListener('click', e => {
  const type = e.target.closest('button')?.dataset.do;
  if (!type || !gameOn()) return;
  const who = picked.size ? { ids: [...picked].sort((a, b) => a - b) } : { n: Math.max(1, Math.floor(Number($('#who-n').value)) || 1) };
  if (type === 'vaccinate' && who.ids) who.n = who.ids.length; // doses for infected people go to healthy people instead
  const ids = game.intervene(type, who);
  const skipped = who.ids?.filter(id => !ids.includes(id)) || [];
  const instead = who.ids ? ids.filter(id => !who.ids.includes(id)) : [];
  let note = '';
  if (ids.length < who.n && (type === 'vaccinate' || type === 'infect')) note = `. Only ${ids.length} healthy ${ids.length === 1 ? 'person was' : 'people were'} left.`;
  else if (instead.length) note = `. ${instead.join(', ')} instead of ${skipped.join(', ')}, who ${skipped.length === 1 ? 'was' : 'were'} not healthy.`;
  else if (skipped.length) note = `. Skipped ${skipped.join(', ')}.`;
  $('#intervention-result').textContent = ids.length ? describeIntervention({ type, ids }) + note : NOBODY[type];
  picked.clear();
  renderLive();
  sendState();
});

function liveMessage(text) {
  $('#live-msg').hidden = !text;
  $('#live-msg').textContent = text || '';
}

function renderLive() {
  const c = game ? game.series.at(-1) : { S: registry.activeIds().length, E: 0, I: 0, R: 0, V: 0 };
  const total = KEYS.reduce((sum, k) => sum + c[k], 0) || 1;
  const sub = {
    S: 'Susceptible: can catch it', E: 'Exposed: caught it, not spreading yet', I: 'Infectious: can spread it',
    R: 'Recovered: immune', V: 'Protected for the rest of the game',
  };
  $('#live-tiles').innerHTML = KEYS.filter(k => k !== 'V' || c.V).map(k => `<div class="tile ${k}">${ledPicture(k)}<div class="lab">${NAMES[k]}</div>
    <div class="num">${c[k]}</div><div class="sub">${Math.round((100 * c[k]) / total)}% · ${sub[k]}</div></div>`).join('');
  $('#clock').textContent = `Day ${(game ? game.day : 0).toFixed(1)}`;
  $('#died-out').hidden = !gameOn() || c.E + c.I > 0;
  if (game) liveChart.update(game.series, game.days);

  // Who was in contact during the last window, using the same rule as the model.
  const edges = game?.recorder.windows.at(-1)?.edges || [];
  const close = edges.filter(([, , rssi]) => rssi >= game.params.threshold);
  const weak = edges.filter(([, , rssi]) => rssi < game.params.threshold).map(([, , rssi]) => rssi);
  $('#contact-summary').textContent = !game?.recorder.windows.length ? ''
    : `Last 5 seconds: ${close.length} ${close.length === 1 ? 'pair' : 'pairs'} close enough, ${weak.length} too far apart.`
      + (weak.length ? ` The strongest "too far" signal was ${Math.max(...weak)} dBm; it needs ${game.params.threshold}.` : '');

  const ids = game ? population(game.state) : registry.activeIds();
  $('#live-grid').innerHTML = ids.map(id => {
    const k = game ? KEYS[game.state.status[id]] : null;
    const masked = game?.state.masked[id];
    const heard = edges.filter(([a, b]) => a === id || b === id).map(([a, b, rssi]) => `${a === id ? b : a} (${rssi} dBm)`);
    const near = close.filter(([a, b]) => a === id || b === id).length;
    const cls = `${k ? `st-${k}` : 'st-none'} ${game?.patientZero.includes(id) ? 'p0' : ''} ${picked.has(id) ? 'picked' : ''}`;
    const title = `micro:bit ${id}${k ? `: ${NAMES[k]}${masked ? ', wearing a mask' : ''}` : ''}${heard.length ? `\nHears ${heard.join(', ')}` : ''}`;
    return `<button class="dev ${cls}" data-id="${id}" aria-pressed="${picked.has(id)}" title="${title}">${id}${game ? `<small>${near}</small>` : ''}${k === 'V' ? ledPicture('V') : ''}${masked ? ledPicture('mask') : ''}</button>`;
  }).join('') || '<p class="muted">No micro:bits active.</p>';

  $('#who-random').hidden = picked.size > 0;
  $('#who-picked').hidden = !picked.size;
  $('#who-ids').textContent = [...picked].sort((a, b) => a - b).join(', ');

  const log = game ? describeEvents(game.events, game.startParams, game.days) : [];
  $('#event-log').innerHTML = log.reverse().map(l => `<li><b>Day ${l.day.toFixed(1)}</b> ${l.text}</li>`).join('') || '<li class="muted">Nothing yet.</li>';
}

setInterval(() => {
  renderSetup();
  if (!game) renderLive();
}, 1000);
renderSetup();
renderLive();
updateLiveButtons();

// ---------------- What-if tab ----------------
const bandChart = makeBandChart($('#band-chart'));
const network = makeNetwork($('#net'), $('#net-tip'));
let ensemble = null;
let liveRun = null;
let simRun = null;
let plotKey = 'I';
let pinned = [];
let view = null;            // days shown on the chart: { from, to }, 'all', or null for the length of the live game
// A what-if starts as a copy of the live game, including anything changed part-way through.
let liveSettings = liveParams; // what the live game started with
let overrides = {};            // settings changed here. They hold for the whole replay
let scenario = [];             // interventions: { event, on, added (here, rather than live) }

const liveChanges = key => (current?.events || []).filter(ev => ev.type === 'params' && key in ev.changes);
const replayForm = buildParamsForm($('#params-replay'), {
  get: replayParams,
  set(key, value) {
    if (value === liveSettings[key] && !liveChanges(key).length) delete overrides[key];
    else overrides[key] = value;
    replayForm.refresh();
  },
  reset(key) { delete overrides[key]; replayForm.refresh(); },
  reference(key) {
    if (!current) return { text: '', changed: false };
    let text = `Live: ${liveSettings[key]}`, last = liveSettings[key];
    for (const ev of liveChanges(key)) {
      if (ev.changes[key] !== last) text += `, then ${ev.changes[key]} from day ${liveRun.days[ev.step].toFixed(1)}`;
      last = ev.changes[key];
    }
    return { text, changed: key in overrides };
  },
});

function replayParams() { return { ...liveSettings, ...overrides }; }

// The live game's events, minus changes to settings that are overridden here, plus the chosen interventions.
function replayEvents() {
  const paramEvents = (current.events || []).filter(ev => ev.type === 'params')
    .map(ev => ({ ...ev, changes: Object.fromEntries(Object.entries(ev.changes).filter(([key]) => !(key in overrides))) }));
  // Somebody vaccinated live may already be infected in a simulated run. Setting n as well as ids
  // gives their dose to a random healthy person, so the same number of people are protected.
  const interventions = scenario.filter(s => s.on)
    .map(({ event }) => (event.type === 'vaccinate' && event.ids ? { ...event, n: event.ids.length } : event));
  return [...paramEvents, ...interventions];
}

function resetToLive() {
  overrides = {};
  scenario = (current.events || []).filter(ev => ev.type !== 'params').map(event => ({ event, on: true, added: false }));
  replayForm.refresh();
  renderScenario();
}

function renderScenario() {
  $('#scenario').innerHTML = scenario.map((s, i) => {
    const text = `<b>Day ${(s.event.day ?? liveRun.days[s.event.step]).toFixed(1)}</b> ${escapeHtml(describeIntervention(s.event))}`;
    return s.added ? `<li>${text} <button data-remove="${i}">Remove</button></li>`
      : `<li><label class="check"><input type="checkbox" data-toggle="${i}" ${s.on ? 'checked' : ''}><span>${text} <span class="muted">(live)</span></span></label></li>`;
  }).join('') || '<li class="muted">None in the live game. Add one below.</li>';
  const live = scenario.filter(s => !s.added);
  $('#btn-toggle-all').hidden = !live.length;
  $('#btn-toggle-all').textContent = live.some(s => s.on) ? 'Unselect all live' : 'Select all live';
}
$('#scenario').addEventListener('change', e => { scenario[e.target.dataset.toggle].on = e.target.checked; renderScenario(); });
$('#btn-toggle-all').addEventListener('click', () => {
  const live = scenario.filter(s => !s.added);
  const on = !live.some(s => s.on);
  live.forEach(s => { s.on = on; });
  renderScenario();
});
$('#scenario').addEventListener('click', e => {
  if (!e.target.dataset.remove) return;
  scenario.splice(Number(e.target.dataset.remove), 1);
  renderScenario();
});
$('#btn-add').addEventListener('click', () => {
  if (!current) return;
  const n = Math.max(1, Math.floor(Number($('#add-n').value)) || 1);
  const day = Math.min(ensemble.days.at(-1), Math.max(0, Number($('#add-day').value) || 0));
  scenario.push({ event: { type: $('#add-type').value, n, day }, on: true, added: true });
  renderScenario();
});

function refreshSessionList() {
  const sessions = listSessions();
  if (lastSavedSession && !sessions.some(s => s.id === lastSavedSession.id)) sessions.unshift(lastSavedSession);
  if (current && !sessions.some(s => s.id === current.id)) sessions.unshift(current);
  const sel = $('#session-select');
  sel.innerHTML = sessions.length ? sessions.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}${s.createdAt ? ` · ${escapeHtml(formatDate(s.createdAt))}` : ''}</option>`).join('') : '<option value="">No saved simulations yet</option>';
  sel._sessions = sessions;
  if (current) sel.value = current.id;
  else if (sessions.length) loadSession(sessions[0]);
  else renderEmptyWhatIf();
}

function formatDate(iso) {
  return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

function renderEmptyWhatIf() {
  $('#session-info').textContent = 'Play a live game (or a demo) and press Stop & save, or open a saved file.';
  $('#replay-tiles').innerHTML = '';
  $('#session-name').value = '';
  $('#scenario').innerHTML = '';
  $('#btn-toggle-all').hidden = true;
}

$('#session-select').addEventListener('change', e => {
  const s = e.target._sessions?.find(s => s.id === e.target.value);
  if (s) loadSession(s);
});

$('#session-file').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const s = JSON.parse(await file.text());
    if (!validSession(s)) throw new Error('not a micro:bit Outbreak session');
    s.id = s.id || `f${Date.now()}`;
    s.name = s.name || file.name.replace(/\.json$/, '');
    loadSession(s);
    refreshSessionList();
  } catch (err) {
    alert(`Could not open that file: ${err.message}`);
  }
  e.target.value = '';
});

$('#btn-download').addEventListener('click', () => { if (current) downloadSession(current); });
$('#btn-rename').addEventListener('click', () => {
  const name = $('#session-name').value.trim();
  if (!current || !name) return;
  current.name = name;
  if (!saveSession(current)) alert('Browser storage is full, so the new name was not saved. Download this simulation to keep it.');
  refreshSessionList();
});
$('#btn-delete').addEventListener('click', () => {
  if (!current || !confirm(`Delete "${current.name}" from this browser? (Downloaded files are not affected.)`)) return;
  deleteSession(current.id);
  if (lastSavedSession?.id === current.id) lastSavedSession = null;
  current = null;
  refreshSessionList();
});

function loadSession(s) {
  current = s;
  liveSettings = { ...DEFAULT_PARAMS, ...s.params };
  pinned = [];
  view = null;
  $('#btn-unpin').hidden = true;
  $('#session-name').value = s.name;
  const pop = new Set(s.startPresent);
  s.windows.forEach(w => w.present.forEach(id => pop.add(id)));
  const minutes = (s.windows.length * s.windowSec) / 60;
  $('#session-info').textContent = `${pop.size} micro:bits · ${minutes.toFixed(1)} minutes recorded · started with ${s.patientZero?.length ? 'patient zero ' + s.patientZero.join(', ') : 'no infections'}`;
  // Re-create exactly what happened live (same seed and settings).
  liveRun = runSimulation(s, liveSettings, { seed: s.seed });
  resetToLive();
  runReplay();
}

$('#btn-reset-params').addEventListener('click', () => {
  if (!current) return;
  resetToLive();
  runReplay();
});
$('#btn-run').addEventListener('click', runReplay);

function runReplay() {
  if (!current) return;
  const runs = Math.min(1000, Math.max(1, Number($('#runs').value) || 200));
  ensemble = runEnsemble(current, replayParams(), {
    runs,
    events: replayEvents(),
    firstSeed: Math.floor(Math.random() * 1e9),
    patientZero: $('#keep-p0').checked ? current.patientZero : null,
  });
  ensemble.runs = runs;
  ensemble.label = scenarioLabel();
  simRun = ensemble.example;
  renderReplayTiles();
  renderBand();
  network.setNetwork(current, simRun.thresholds);
  setupNetSlider();
}

// How this what-if differs from the live game, for the chart legend.
function scenarioLabel() {
  const parts = Object.entries(overrides).map(([key, value]) => `${PARAM_FIELDS.find(f => f.key === key).short} ${value}`);
  for (const { event, on, added } of scenario) {
    if (added) parts.push(`${describeIntervention(event)} (day ${event.day})`);
    else if (!on) parts.push(`without "${describeIntervention(event)}"`);
  }
  return parts.join(', ') || 'live settings';
}

function renderReplayTiles() {
  const st = ensemble.stats;
  const r = v => (Number.isNaN(v) ? '–' : Math.round(v));
  const r1 = v => (Number.isNaN(v) ? '–' : v.toFixed(1));
  const liveStats = (() => {
    let peak = 0, peakStep = 0;
    liveRun.series.forEach((c, i) => { if (c.I > peak) { peak = c.I; peakStep = i; } });
    const fromP0 = liveRun.transmissions.filter(t => liveRun.patientZero.includes(t.from)).length / Math.max(1, liveRun.patientZero.length);
    return { infected: liveRun.state.infectedAt.filter(v => v >= 0).length, peak, peakDay: liveRun.days[peakStep], fromP0: +fromP0.toFixed(1) };
  })();
  const range = (o, f) => `${f(o.p10)}–${f(o.p90)} in most runs`;
  $('#replay-tiles').innerHTML = `
    <div class="tile R"><div class="lab">People infected</div><div class="num">${r(st.everInfected.p50)} <small class="muted">of ${st.population}</small></div>
      <div class="sub">${range(st.everInfected, r)} · live: ${liveStats.infected}</div></div>
    <div class="tile I"><div class="lab">Most infectious at once</div><div class="num">${r(st.peakI.p50)}</div>
      <div class="sub">${range(st.peakI, r)} · live: ${liveStats.peak}</div></div>
    <div class="tile E"><div class="lab">Peak on day</div><div class="num">${r1(st.peakDay.p50)}</div>
      <div class="sub">${range(st.peakDay, r1)} · live: ${liveStats.peakDay.toFixed(1)}</div></div>
    <div class="tile S"><div class="lab">Patient zero passed it to</div><div class="num">${r1(st.fromPatientZero.p50)}</div>
      <div class="sub">${range(st.fromPatientZero, r1)} · live: ${liveStats.fromP0} · fizzled out in ${Math.round(st.fizzled * 100)}% of runs</div></div>`;
}

document.querySelectorAll('#key-seg button').forEach(btn => btn.addEventListener('click', () => {
  plotKey = btn.dataset.key;
  document.querySelectorAll('#key-seg button').forEach(b => b.setAttribute('aria-checked', b === btn));
  renderBand();
}));

// Which days the chart and table show. Changing "Real seconds per simulated day" can make the
// simulated runs last more days than the live game, so by default the chart ends where the live game did.
function viewRange() {
  const last = Math.max(...[ensemble, liveRun, ...pinned].map(r => r.days.at(-1)));
  if (view === 'all') return { from: 0, to: last, last };
  return { ...(view || { from: 0, to: liveRun.days.at(-1) }), last };
}
for (const input of [$('#view-from'), $('#view-to')]) input.addEventListener('change', () => {
  if (!ensemble) return;
  const from = Math.max(0, Number($('#view-from').value)), to = Number($('#view-to').value);
  if (to > from) view = { from, to };
  renderBand(); // also puts the old values back if these made no sense
});
$('#btn-view-all').addEventListener('click', () => { view = 'all'; renderBand(); });

function renderBand() {
  if (!ensemble) return;
  const anyVaccinated = ensemble.band.V.p90.some(v => v > 0) || liveRun.series.some(c => c.V > 0);
  $('#key-seg [data-key="V"]').hidden = !anyVaccinated;
  if (plotKey === 'V' && !anyVaccinated) return $('#key-seg [data-key="I"]').click();
  const { from, to, last } = viewRange();
  bandChart.update({ key: plotKey, band: ensemble.band, days: ensemble.days, runs: ensemble.runs, live: liveRun, pinned, from, to });
  $('#view-from').value = +from.toFixed(1);
  $('#view-to').value = +to.toFixed(1);
  const zoomed = from > 0 || to < last - 1e-6;
  $('#btn-view-all').hidden = !zoomed;
  $('#view-note').hidden = !zoomed;
  $('#view-note').textContent = `The simulated runs last ${ensemble.days.at(-1).toFixed(1)} days. The figures above cover all of them, not just the days shown.`;

  // Table view: one row per simulated day.
  const b = ensemble.band[plotKey];
  const stepOfDay = (days, day) => days.findIndex(d => d >= day - 1e-6);
  let rows = '';
  for (let day = Math.ceil(from); day <= Math.min(to, ensemble.days.at(-1)) + 1e-6; day++) {
    const i = stepOfDay(ensemble.days, day);
    const live = liveRun.series[stepOfDay(liveRun.days, day)];
    rows += `<tr><td>${day}</td><td>${b.p10[i].toFixed(1)}</td><td>${b.p50[i].toFixed(1)}</td><td>${b.p90[i].toFixed(1)}</td><td>${live ? live[plotKey] : ''}</td></tr>`;
  }
  $('#band-table').innerHTML = `<table><thead><tr><th>Day</th><th>10%</th><th>Middle</th><th>90%</th><th>Live</th></tr></thead><tbody>${rows}</tbody></table>`;
}

$('#btn-pin').addEventListener('click', () => {
  if (!ensemble) return;
  pinned.push({ label: `Kept: ${ensemble.label}`, band: ensemble.band, days: ensemble.days });
  if (pinned.length > 3) pinned.shift();
  $('#btn-unpin').hidden = false;
  renderBand();
});
$('#btn-unpin').addEventListener('click', () => { pinned = []; $('#btn-unpin').hidden = true; renderBand(); });

// Network slider / playback
function netRun() { return $('#net-run').value === 'live' ? liveRun : simRun; }
function setupNetSlider() {
  const run = netRun();
  const slider = $('#net-step');
  slider.max = run.statusHistory.length - 1;
  slider.value = slider.max;
  updateNet();
}
function updateNet() {
  const run = netRun();
  const step = Number($('#net-step').value);
  network.setRun(run, step);
  $('#net-day').textContent = `Day ${run.days[step].toFixed(1)}`;
}
$('#net-step').addEventListener('input', updateNet);
$('#net-run').addEventListener('change', () => { $('#btn-reroll').hidden = $('#net-run').value !== 'sim'; setupNetSlider(); });
$('#btn-reroll').addEventListener('click', () => {
  simRun = runSimulation(current, replayParams(), {
    events: replayEvents(),
    seed: Math.floor(Math.random() * 1e9),
    patientZero: $('#keep-p0').checked ? current.patientZero : null,
  });
  setupNetSlider();
});
let playTimer = null;
$('#btn-play').addEventListener('click', () => {
  if (playTimer) { clearInterval(playTimer); playTimer = null; $('#btn-play').textContent = '▶'; return; }
  const slider = $('#net-step');
  if (Number(slider.value) >= Number(slider.max)) slider.value = 0;
  $('#btn-play').textContent = '❚❚';
  playTimer = setInterval(() => {
    if (Number(slider.value) >= Number(slider.max)) { $('#btn-play').click(); return; }
    slider.value = Number(slider.value) + 1;
    updateNet();
  }, 120);
});

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// ---------------- Shared simulations: ?sim=name ----------------
const shared = new URLSearchParams(location.search).get('sim');
if (shared) {
  fetchSharedSession(shared).then(s => {
    if (!validSession(s)) throw new Error('that file is not a micro:bit Outbreak session');
    loadSession(s);
    showTab('whatif');
  }).catch(e => alert(`Could not open the shared simulation: ${e.message}`));
}
