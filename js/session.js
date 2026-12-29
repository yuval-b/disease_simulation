// Devices, number assignment, contact recording and saved sessions.

export const WINDOW_SEC = 5; // must match REPORT_MS in microbit/player/main.ts
// ?speed=10 in the URL makes the live clock (and demo walkers) run 10x faster - for testing only.
export const SPEED = Math.max(1, Number(new URLSearchParams(location.search).get('speed')) || 1);

const ID_MAP_KEY = 'outbreak.idMap';
const SESSIONS_KEY = 'outbreak.sessions';

// ---- Devices ----
export class DeviceRegistry {
  constructor() {
    this.useDemo(false);
  }

  // Demo walkers get throwaway numbers that are never saved, so real micro:bits keep theirs.
  useDemo(demo) {
    this.persist = !demo;
    this.idMap = demo ? {} : JSON.parse(localStorage.getItem(ID_MAP_KEY) || '{}'); // serial -> id
    this.devices = new Map(); // id -> { id, lastSeen, neighbours }
    this.latestRssi = new Map(); // "a>b" -> { rssi, t }: a heard b
  }

  idFor(serial) {
    if (this.idMap[serial]) return this.idMap[serial];
    const used = new Set(Object.values(this.idMap));
    let id = 1;
    while (used.has(id) && id < 63) id++;
    if (used.has(id)) return 0; // full
    this.idMap[serial] = id;
    if (this.persist) localStorage.setItem(ID_MAP_KEY, JSON.stringify(this.idMap));
    return id;
  }

  forgetAllNumbers() {
    this.idMap = {};
    if (this.persist) localStorage.removeItem(ID_MAP_KEY);
    this.devices.clear();
  }

  report(id, pairs, now = Date.now()) {
    let d = this.devices.get(id);
    if (!d) { d = { id }; this.devices.set(id, d); }
    d.lastSeen = now;
    d.neighbours = pairs.length;
    for (const [n, rssi] of pairs) this.latestRssi.set(`${id}>${n}`, { rssi, t: now });
  }

  // Devices heard from in the last `ms` milliseconds.
  activeIds(ms = 15000 / SPEED, now = Date.now()) {
    return [...this.devices.values()].filter(d => now - d.lastSeen < ms).map(d => d.id).sort((a, b) => a - b);
  }

  sorted() {
    return [...this.devices.values()].sort((a, b) => a.id - b.id);
  }
}

// ---- Recording contacts into windows ----
export class Recorder {
  constructor() {
    this.windows = [];
    this.reset();
  }
  reset() {
    this.present = new Set();
    this.edges = new Map(); // "a-b" (a<b) -> strongest rssi either way
  }
  addReport(id, pairs) {
    this.present.add(id);
    for (const [n, rssi] of pairs) {
      if (n === id) continue;
      const key = id < n ? `${id}-${n}` : `${n}-${id}`;
      const old = this.edges.get(key);
      if (old === undefined || rssi > old) this.edges.set(key, rssi);
    }
  }
  closeWindow() {
    const w = {
      present: [...this.present].sort((a, b) => a - b),
      edges: [...this.edges].map(([k, rssi]) => { const [a, b] = k.split('-').map(Number); return [a, b, rssi]; }),
    };
    this.windows.push(w);
    this.reset();
    return w;
  }
}

// ---- Saved sessions (localStorage + JSON files) ----
export function listSessions() {
  return JSON.parse(localStorage.getItem(SESSIONS_KEY) || '[]');
}

// Returns false if the browser's storage is full. Never deletes older sessions to make room.
export function saveSession(session) {
  const all = listSessions();
  const at = all.findIndex(s => s.id === session.id);
  if (at >= 0) all[at] = session; else all.unshift(session);
  try {
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(all));
    return true;
  } catch (e) {
    return false;
  }
}

export function deleteSession(id) {
  localStorage.setItem(SESSIONS_KEY, JSON.stringify(listSessions().filter(s => s.id !== id)));
}

export function downloadSession(session) {
  const filename = `${session.name.replace(/[^\w-]+/g, '_')}.json`;
  const blob = new Blob([JSON.stringify(session)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Sessions published with the app: ?sim=best_school opens sessions/best_school.json.
export async function fetchSharedSession(name) {
  const res = await fetch(`sessions/${encodeURIComponent(name)}.json`);
  if (!res.ok) throw new Error(`there is no shared simulation called "${name}"`);
  return res.json();
}

export function validSession(s) {
  return s && Array.isArray(s.windows) && typeof s.windowSec === 'number' && s.params;
}
