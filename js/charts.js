// Chart.js wrappers (Chart is loaded globally from vendor/chart.umd.min.js).
/* global Chart */

export const COLORS = { S: '#257de0', E: '#f2a600', I: '#ec4647', R: '#008a17' };
export const NAMES = { S: 'Healthy', E: 'Exposed', I: 'Infectious', R: 'Recovered' };
const TEXT = '#191919', TEXT2 = '#666666', GRID = '#ececec';
const PINNED = ['#555555', '#8a8a8a', '#b0b0b0'];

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

const toXY = (values, dtDays) => values.map((y, i) => ({ x: i * dtDays, y }));

// Live S/E/I/R lines.
export function makeLiveChart(canvas) {
  const chart = new Chart(canvas, {
    type: 'line',
    data: { datasets: ['S', 'E', 'I', 'R'].map(k => ({ key: k, label: NAMES[k], data: [], borderColor: COLORS[k], backgroundColor: COLORS[k] })) },
    options: baseOptions('People'),
  });
  return {
    update(series, dtDays) {
      for (const ds of chart.data.datasets) ds.data = toXY(series.map(c => c[ds.key]), dtDays);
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
    update({ key, band, dtDays, runs, live, pinned }) {
      const c = COLORS[key];
      const ds = [
        { label: '_p10', data: toXY(band[key].p10, dtDays), borderWidth: 0, borderColor: 'transparent', pointHoverRadius: 0, decimals: 1 },
        { label: '10–90 % of runs', data: toXY(band[key].p90, dtDays), borderWidth: 0, borderColor: c, backgroundColor: c + '33', fill: '-1', pointHoverRadius: 0, decimals: 1 },
        { label: `Middle of ${runs} runs`, data: toXY(band[key].p50, dtDays), borderColor: c, backgroundColor: c, decimals: 1 },
      ];
      if (live) ds.push({ label: 'What happened live', data: toXY(live.series.map(s => s[key]), live.dtDays), borderColor: TEXT, backgroundColor: TEXT, borderDash: [6, 4], borderWidth: 1.5 });
      pinned.forEach((p, i) => ds.push({
        label: p.label, data: toXY(p.band[key].p50, p.dtDays), borderColor: PINNED[i % PINNED.length],
        backgroundColor: PINNED[i % PINNED.length], borderDash: [2, 3], decimals: 1,
      }));
      chart.data.datasets = ds;
      chart.options.scales.y.title.text = `${NAMES[key]} people`;
      chart.update();
    },
  };
}
