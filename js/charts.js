// Chart.js wrappers (Chart is loaded globally from vendor/chart.umd.min.js).
/* global Chart */
import { STATE_KEYS } from './model.js';

// Same values as in css/style.css. Chosen to stay distinct for colour-blind viewers on the dark
// background when neighbours in this order (a red/green pair for I and R does not).
export const COLORS = { S: '#338ced', E: '#d28e05', I: '#e24d8b', R: '#0aac23', V: '#9887ef' };
export const NAMES = { S: 'Healthy', E: 'Exposed', I: 'Infectious', R: 'Recovered', V: 'Vaccinated' };
const TEXT = '#e6eef3', TEXT2 = '#93a7b5', GRID = '#1f2f3c';
const PINNED = ['#c3d0d9', '#93a7b5', '#6c8190'];

Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
Chart.defaults.color = TEXT2;

const baseOptions = (yTitle) => ({
  responsive: true,
  maintainAspectRatio: false,
  animation: false,
  interaction: { mode: 'index', intersect: false },
  scales: {
    x: { type: 'linear', title: { display: true, text: 'Day' }, grid: { color: GRID }, ticks: { precision: 0 } },
    y: { beginAtZero: true, title: { display: true, text: yTitle }, grid: { color: GRID }, ticks: { precision: 0 } },
  },
  plugins: {
    legend: { position: 'top', align: 'start', labels: { color: TEXT, boxWidth: 14, boxHeight: 3 } },
    tooltip: {
      callbacks: {
        title: items => `Day ${Number(items[0].parsed.x).toFixed(1)}`,
        label: item => `${item.dataset.label}: ${Number(item.parsed.y).toFixed(item.dataset.decimals ?? 0)}`,
      },
    },
  },
  elements: { point: { radius: 0, hoverRadius: 5 }, line: { borderWidth: 2, tension: 0 } },
});

const toXY = (values, days) => values.map((y, i) => ({ x: days[i], y }));

// Live lines, one per state. Vaccinated only appears once somebody is.
export function makeLiveChart(canvas) {
  const chart = new Chart(canvas, {
    type: 'line',
    data: { datasets: STATE_KEYS.map(k => ({ key: k, label: NAMES[k], data: [], borderColor: COLORS[k], backgroundColor: COLORS[k] })) },
    options: baseOptions('People'),
  });
  chart.options.plugins.legend.labels.filter = item => !chart.data.datasets[item.datasetIndex].hidden;
  return {
    update(series, days) {
      for (const ds of chart.data.datasets) {
        ds.data = toXY(series.map(c => c[ds.key]), days);
        ds.hidden = ds.key === 'V' && !series.some(c => c.V);
      }
      chart.update();
    },
  };
}

// Ensemble median + 10–90 % band for one compartment, plus the live game and pinned scenarios.
export function makeBandChart(canvas) {
  const opts = baseOptions('People');
  opts.plugins.legend.labels.filter = item => item.text !== '_p10';
  const chart = new Chart(canvas, { type: 'line', data: { datasets: [] }, options: opts });
  return {
    update({ key, band, days, runs, live, pinned, from, to }) {
      const c = COLORS[key];
      const ds = [
        { label: '_p10', data: toXY(band[key].p10, days), borderWidth: 0, borderColor: 'transparent', pointHoverRadius: 0, decimals: 1 },
        { label: '10–90 % of runs', data: toXY(band[key].p90, days), borderWidth: 0, borderColor: c, backgroundColor: c + '33', fill: '-1', pointHoverRadius: 0, decimals: 1 },
        { label: `Middle of ${runs} runs`, data: toXY(band[key].p50, days), borderColor: c, backgroundColor: c, decimals: 1 },
      ];
      if (live) ds.push({ label: 'What happened live', data: toXY(live.series.map(s => s[key]), live.days), borderColor: TEXT, backgroundColor: TEXT, borderDash: [6, 4], borderWidth: 1.5 });
      pinned.forEach((p, i) => ds.push({
        label: p.label, data: toXY(p.band[key].p50, p.days), borderColor: PINNED[i % PINNED.length],
        backgroundColor: PINNED[i % PINNED.length], borderDash: [2, 3], decimals: 1,
      }));
      chart.data.datasets = ds;
      chart.options.scales.y.title.text = `${NAMES[key]} people`;
      Object.assign(chart.options.scales.x, { min: from, max: to });
      chart.update();
    },
  };
}
