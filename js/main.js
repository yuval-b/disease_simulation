// Wires the three tabs together.
import { DEFAULT_PARAMS, runSimulation } from './model.js';
import { runEnsemble } from './replay.js';
import { SerialGateway, serialSupported, parseLine } from './serial.js';
import { DemoGateway } from './demo.js';
import { DeviceRegistry, listSessions, saveSession, deleteSession, downloadJson, validSession, SPEED } from './session.js';
import { LiveGame } from './live.js';
import { makeLiveChart, makeBandChart, NAMES } from './charts.js';
import { makeNetwork } from './network.js';

const $ = sel => document.querySelector(sel);
const KEYS = ['S', 'E', 'I', 'R'];
const PARAMS_KEY = 'outbreak.params';

// ---------------- App state ----------------
const registry = new DeviceRegistry();
let gateway = null;
let liveParams = { ...DEFAULT_PARAMS, ...JSON.parse(localStorage.getItem(PARAMS_KEY) || '{}') };
let game = null;          // current LiveGame
let gameFinished = false;
let displayMode = 0;      // 0 show, 1 symptoms only, 2 hidden
let screensOn = false;    // are the micro:bits showing disease states?

// ---------------- Tabs ----------------
document.querySelectorAll('nav [data-tab]').forEach(btn => btn.addEventListener('click', () => showTab(btn.dataset.tab)));
function showTab(name) {
  document.querySelectorAll('nav [data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== `tab-${name}`; });
  if (name === 'whatif') refreshSessionList();
}

// ---------------- Parameter forms ----------------
const PARAM_FIELDS = [
  { key: 'model', label: 'Can people catch it again?', term: 'SEIR: immune for good · SEIRS: immunity wears off' },
  { key: 'pContact', label: 'Chance of catching it per day near an infectious person', term: 'transmission probability per contact-day', min: 0, max: 1, step: 0.01 },
  { key: 'latentDays', label: 'Days before you can spread it', term: 'latent period, E → I (average)', min: 0, max: 10, step: 0.5 },
  { key: 'infectiousDays', label: 'Days you can spread it', term: 'infectious period, I → R (average)', min: 0.5, max: 15, step: 0.5 },
  { key: 'immunityDays', label: 'Days immunity lasts', term: 'immune period, R → S (average, SEIRS only)', min: 0.5, max: 30, step: 0.5, seirsOnly: true },
  { key: 'threshold', label: 'How close counts as contact', term: 'signal strength threshold in dBm: higher number = must be closer', min: -95, max: -40, step: 1 },
  { key: 'secondsPerDay', label: 'Real seconds per simulated day', term: 'time scale', min: 5, max: 300, step: 5 },
  { key: 'initialInfected', label: 'People infected at the start', term: 'initial cases, chosen at random', min: 1, max: 10, step: 1 },
];

function buildParamsForm(container, getParams, onChange) {
  container.innerHTML = '<div class="params"></div>';
  const wrap = container.firstChild;
  const rows = {};
  for (const f of PARAM_FIELDS) {
    const div = document.createElement('div');
    div.className = 'param';
    const id = `${container.id}-${f.key}`;
    if (f.key === 'model') {
      div.innerHTML = `<label for="${id}">${f.label}<span class="term">${f.term}</span></label>
        <div class="ctl"><select id="${id}"><option value="SEIR">No, immune for good (SEIR)</option><option value="SEIRS">Yes, immunity wears off (SEIRS)</option></select></div>`;
      div.querySelector('select').addEventListener('change', e => { getParams().model = e.target.value; onChange(); refresh(); });
    } else {
      div.innerHTML = `<label for="${id}">${f.label}<span class="term">${f.term}</span></label>
        <div class="ctl"><input type="range" min="${f.min}" max="${f.max}" step="${f.step}" aria-label="${f.label}">
        <input id="${id}" type="number" min="${f.min}" max="${f.max}" step="${f.step}"></div>`;
      const [range, num] = div.querySelectorAll('input');
      const set = v => {
        if (!Number.isFinite(v)) return;
        getParams()[f.key] = v;
        range.value = v; num.value = v;
        onChange();
      };
      range.addEventListener('input', () => set(Number(range.value)));
      num.addEventListener('change', () => set(Number(num.value)));
    }
    rows[f.key] = div;
    wrap.appendChild(div);
  }
  function refresh() {
    const p = getParams();
    for (const f of PARAM_FIELDS) {
      const div = rows[f.key];
      if (f.key === 'model') div.querySelector('select').value = p.model;
      else div.querySelectorAll('input').forEach(i => { i.value = p[f.key]; });
      div.classList.toggle('disabled', !!f.seirsOnly && p.model !== 'SEIRS');
    }
  }
  function setDisabled(disabled) {
    container.querySelectorAll('input, select').forEach(el => { el.disabled = disabled; });
  }
  refresh();
  return { refresh, setDisabled };
}

const liveForm = buildParamsForm($('#params-live'), () => liveParams, () => localStorage.setItem(PARAMS_KEY, JSON.stringify(liveParams)));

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
  }
}

// Tell the micro:bits what to show.
function sendState() {
  if (!gateway) return;
  const digits = screensOn && game ? game.stateDigits() : '';
  gateway.send(`S,${displayMode},${screensOn ? 1 : 0},${digits}`);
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
  $('#btn-cal-use').disabled = !!game?.running;
}
$('#cal-a').addEventListener('change', renderCalibration);
$('#cal-b').addEventListener('change', renderCalibration);
$('#btn-cal-use').addEventListener('click', () => {
  if (calSuggestion === null) return;
  liveParams.threshold = calSuggestion;
  localStorage.setItem(PARAMS_KEY, JSON.stringify(liveParams));
  liveForm.refresh();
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
  liveMessage(null);
  liveForm.setDisabled(true);
  renderLive();
  sendState();
  updateLiveButtons();
});

$('#btn-pause').addEventListener('click', () => { game?.pause(); updateLiveButtons(); });

$('#btn-stop').addEventListener('click', () => {
  if (!game) return;
  game.pause();
  gameFinished = true;
  const d = new Date(game.startedAt);
  const session = game.toSession(`Game ${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  const err = saveSession(session);
  lastSavedSession = session;
  liveMessage(err || 'Saved. Open the "What if…?" tab to replay this game with different settings.');
  liveForm.setDisabled(false);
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
  $('#btn-stop').disabled = !game || gameFinished;
}

function liveMessage(text) {
  $('#live-msg').hidden = !text;
  $('#live-msg').textContent = text || '';
}

function renderLive() {
  const c = game ? game.series.at(-1) : { S: registry.activeIds().length, E: 0, I: 0, R: 0 };
  const total = c.S + c.E + c.I + c.R || 1;
  const sub = { S: 'Susceptible: can catch it', E: 'Exposed: caught it, not spreading yet', I: 'Infectious: can spread it', R: 'Recovered: immune' };
  $('#live-tiles').innerHTML = KEYS.map(k => `<div class="tile ${k}"><div class="lab">${NAMES[k]}</div>
    <div class="num">${c[k]}</div><div class="sub">${Math.round((100 * c[k]) / total)}% · ${sub[k]}</div></div>`).join('');
  $('#clock').textContent = `Day ${(game ? game.day : 0).toFixed(1)}`;
  if (game) liveChart.update(game.series, game.dtDays);

  const ids = game ? [...game.state.status.keys()].filter(id => game.state.status[id] >= 0) : registry.activeIds();
  $('#live-grid').innerHTML = ids.map(id => {
    const s = game ? game.state.status[id] : -1;
    const cls = s >= 0 ? `st-${KEYS[s]}` : 'st-none';
    const p0 = game?.patientZero.includes(id) ? 'p0' : '';
    return `<div class="dev ${cls} ${p0}" title="micro:bit ${id}${s >= 0 ? ': ' + NAMES[KEYS[s]] : ''}">${id}</div>`;
  }).join('') || '<p class="muted">No micro:bits active.</p>';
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
let current = null;         // loaded session
let replayParams = null;
let ensemble = null;
let liveRun = null;
let simRun = null;
let plotKey = 'I';
let pinned = [];
const replayForm = buildParamsForm($('#params-replay'), () => replayParams || liveParams, () => {});

function refreshSessionList() {
  const sessions = listSessions();
  if (lastSavedSession && !sessions.some(s => s.id === lastSavedSession.id)) sessions.unshift(lastSavedSession);
  if (current && !sessions.some(s => s.id === current.id)) sessions.unshift(current);
  const sel = $('#session-select');
  sel.innerHTML = sessions.length ? sessions.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('') : '<option value="">No saved games yet</option>';
  sel._sessions = sessions;
  if (current) sel.value = current.id;
  else if (sessions.length) loadSession(sessions[0]);
  else renderEmptyWhatIf();
}

function renderEmptyWhatIf() {
  $('#session-info').textContent = 'Play a live game (or a demo) and press Stop & save, or open a saved file.';
  $('#replay-tiles').innerHTML = '';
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
    s.name = s.name || file.name;
    loadSession(s);
    refreshSessionList();
  } catch (err) {
    alert(`Could not open that file: ${err.message}`);
  }
  e.target.value = '';
});

$('#btn-download').addEventListener('click', () => { if (current) downloadJson(current, `${current.name.replace(/[^\w-]+/g, '_')}.json`); });
$('#btn-delete').addEventListener('click', () => {
  if (!current || !confirm(`Delete "${current.name}" from this browser? (Downloaded files are not affected.)`)) return;
  deleteSession(current.id);
  if (lastSavedSession?.id === current.id) lastSavedSession = null;
  current = null;
  refreshSessionList();
});

function loadSession(s) {
  current = s;
  replayParams = { ...DEFAULT_PARAMS, ...s.params };
  pinned = [];
  $('#btn-unpin').hidden = true;
  replayForm.refresh();
  const pop = new Set(s.startPresent);
  s.windows.forEach(w => w.present.forEach(id => pop.add(id)));
  const minutes = (s.windows.length * s.windowSec) / 60;
  $('#session-info').textContent = `${pop.size} micro:bits · ${minutes.toFixed(1)} minutes recorded · started with ${s.patientZero?.length ? 'patient zero ' + s.patientZero.join(', ') : 'no infections'}`;
  // Re-create exactly what happened live (same seed and settings).
  liveRun = runSimulation(s, s.params, { seed: s.seed });
  liveRun.dtDays = s.windowSec / s.params.secondsPerDay;
  runReplay();
}

$('#btn-reset-params').addEventListener('click', () => {
  if (!current) return;
  replayParams = { ...DEFAULT_PARAMS, ...current.params };
  replayForm.refresh();
  runReplay();
});
$('#btn-run').addEventListener('click', runReplay);

function runReplay() {
  if (!current) return;
  const runs = Math.min(1000, Math.max(1, Number($('#runs').value) || 200));
  ensemble = runEnsemble(current, replayParams, {
    runs,
    firstSeed: Math.floor(Math.random() * 1e9),
    patientZero: $('#keep-p0').checked ? current.patientZero : null,
  });
  ensemble.runs = runs;
  ensemble.dtDays = current.windowSec / replayParams.secondsPerDay;
  simRun = ensemble.example;
  renderReplayTiles();
  renderBand();
  network.setNetwork(current, replayParams.threshold);
  setupNetSlider();
}

function renderReplayTiles() {
  const st = ensemble.stats;
  const r = v => (Number.isNaN(v) ? '–' : Math.round(v));
  const r1 = v => (Number.isNaN(v) ? '–' : v.toFixed(1));
  const liveStats = (() => {
    let peak = 0, peakStep = 0;
    liveRun.series.forEach((c, i) => { if (c.I > peak) { peak = c.I; peakStep = i; } });
    const fromP0 = liveRun.transmissions.filter(t => liveRun.patientZero.includes(t.from)).length / Math.max(1, liveRun.patientZero.length);
    return { infected: liveRun.state.infectedAt.filter(v => v >= 0).length, peak, peakDay: peakStep * liveRun.dtDays, fromP0: +fromP0.toFixed(1) };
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

function renderBand() {
  if (!ensemble) return;
  bandChart.update({ key: plotKey, band: ensemble.band, dtDays: ensemble.dtDays, runs: ensemble.runs, live: liveRun, pinned });
  // Table view: one row per simulated day.
  const b = ensemble.band[plotKey];
  const stepsPerDay = Math.max(1, Math.round(1 / ensemble.dtDays));
  let rows = '';
  for (let i = 0; i < b.p50.length; i += stepsPerDay) {
    const live = liveRun.series[Math.round((i * ensemble.dtDays) / liveRun.dtDays)];
    rows += `<tr><td>${(i * ensemble.dtDays).toFixed(0)}</td><td>${b.p10[i].toFixed(1)}</td><td>${b.p50[i].toFixed(1)}</td><td>${b.p90[i].toFixed(1)}</td><td>${live ? live[plotKey] : ''}</td></tr>`;
  }
  $('#band-table').innerHTML = `<table><thead><tr><th>Day</th><th>10%</th><th>Middle</th><th>90%</th><th>Live</th></tr></thead><tbody>${rows}</tbody></table>`;
}

$('#btn-pin').addEventListener('click', () => {
  if (!ensemble) return;
  const p = replayParams;
  const label = `Kept: ${p.model}, ${Math.round(p.pContact * 100)}%/day, ${p.latentDays}+${p.infectiousDays} d, ${p.threshold} dBm`;
  pinned.push({ label, band: ensemble.band, dtDays: ensemble.dtDays });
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
  const dt = run === liveRun ? liveRun.dtDays : ensemble.dtDays;
  $('#net-day').textContent = `Day ${(step * dt).toFixed(1)}`;
}
$('#net-step').addEventListener('input', updateNet);
$('#net-run').addEventListener('change', () => { $('#btn-reroll').hidden = $('#net-run').value !== 'sim'; setupNetSlider(); });
$('#btn-reroll').addEventListener('click', () => {
  simRun = runSimulation(current, replayParams, {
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
