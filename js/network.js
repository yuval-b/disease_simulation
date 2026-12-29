// Who-met-whom network with the transmission tree, drawn with D3 (global d3 from vendor/d3.min.js).
/* global d3 */
import { COLORS, NAMES } from './charts.js';
import { STATE_KEYS as KEYS, V } from './model.js';
import { ledPicture } from './leds.js';

const INK = '#e6eef3', SURFACE = '#111c26';

export function makeNetwork(container, tooltip) {
  const width = 640, height = 440;
  const svg = d3.select(container).append('svg')
    .attr('viewBox', `0 0 ${width} ${height}`).attr('role', 'img')
    .attr('aria-label', 'Contact network: circles are micro:bits, grey lines are time spent close together, light arrows show who infected whom');
  svg.append('defs').append('marker')
    .attr('id', 'arrow').attr('viewBox', '0 0 10 10').attr('refX', 23).attr('refY', 5)
    .attr('markerWidth', 7).attr('markerHeight', 7).attr('orient', 'auto-start-reverse')
    .append('path').attr('d', 'M0,0 L10,5 L0,10 z').attr('fill', INK);
  const gContacts = svg.append('g');
  const gTree = svg.append('g');
  const gNodes = svg.append('g');
  let sim, nodes = [], nodeSel, treeSel, run = null, contactInfo = new Map();

  // thresholds: the contact threshold in force during each window
  function setNetwork(session, thresholds) {
    // Count windows each pair spent within contact distance.
    const pairCount = new Map();
    const ids = new Set(session.startPresent || []);
    session.windows.forEach((w, i) => {
      (w.present || []).forEach(id => ids.add(id));
      for (const [a, b, rssi] of w.edges) {
        ids.add(a); ids.add(b);
        if (rssi >= thresholds[i]) pairCount.set(`${a}-${b}`, (pairCount.get(`${a}-${b}`) || 0) + 1);
      }
    });
    const old = new Map(nodes.map(n => [n.id, n]));
    nodes = [...ids].sort((a, b) => a - b).map(id => old.get(id) || { id });
    const links = [...pairCount].map(([k, count]) => { const [a, b] = k.split('-').map(Number); return { source: a, target: b, count }; });
    const maxCount = d3.max(links, l => l.count) || 1;
    const minutes = c => (c * session.windowSec) / 60;
    contactInfo = new Map(nodes.map(n => [n.id, { people: 0, minutes: 0 }]));
    for (const l of links) for (const id of [l.source, l.target]) { const ci = contactInfo.get(id); ci.people++; ci.minutes += minutes(l.count); }

    gContacts.selectAll('line').data(links).join('line')
      .attr('stroke', '#7f97a6').attr('stroke-opacity', l => 0.04 + 0.6 * (l.count / maxCount) ** 2) // faint for brief contacts, or 50 people become a solid blob
      .attr('stroke-width', l => 0.5 + 4 * Math.sqrt(l.count / maxCount));

    nodeSel = gNodes.selectAll('g.node').data(nodes, d => d.id).join(enter => {
      const g = enter.append('g').attr('class', 'node');
      g.append('rect').attr('x', -13).attr('y', -13).attr('width', 26).attr('height', 26);
      g.append('text').attr('text-anchor', 'middle').attr('dy', '0.35em').attr('font-size', 12).attr('font-weight', 700).attr('fill', '#0a1219');
      const badge = g.append('g').attr('class', 'mask').attr('transform', 'translate(5,-19)');
      badge.append('rect').attr('width', 15).attr('height', 15).attr('rx', 3);
      badge.append('g').html(ledPicture('mask')).select('svg').attr('width', 15).attr('height', 15); // CSS can't size an SVG inside an SVG
      return g;
    });
    nodeSel.select('text').text(d => d.id);
    nodeSel.on('mousemove', (ev, d) => showTip(ev, d)).on('mouseleave', () => { tooltip.hidden = true; })
      .call(d3.drag()
        .on('start', (ev, d) => { if (!ev.active) sim.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; })
        .on('drag', (ev, d) => { d.fx = ev.x; d.fy = ev.y; })
        .on('end', (ev, d) => { if (!ev.active) sim.alphaTarget(0); d.fx = null; d.fy = null; }));

    sim?.stop();
    sim = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links).id(d => d.id).distance(l => 40 + 280 * (1 - l.count / maxCount)).strength(l => 0.01 + 0.4 * (l.count / maxCount) ** 3))
      .force('charge', d3.forceManyBody().strength(-500))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('x', d3.forceX(width / 2).strength(0.04)).force('y', d3.forceY(height / 2).strength(0.06))
      .force('collide', d3.forceCollide(17))
      .on('tick', draw);
  }

  function draw() {
    for (const n of nodes) { n.x = Math.max(16, Math.min(width - 16, n.x)); n.y = Math.max(16, Math.min(height - 16, n.y)); }
    gContacts.selectAll('line').attr('x1', l => l.source.x).attr('y1', l => l.source.y).attr('x2', l => l.target.x).attr('y2', l => l.target.y);
    nodeSel?.attr('transform', d => `translate(${d.x},${d.y})`);
    const byId = new Map(nodes.map(n => [n.id, n]));
    treeSel?.attr('x1', t => byId.get(t.from)?.x).attr('y1', t => byId.get(t.from)?.y)
      .attr('x2', t => byId.get(t.to)?.x).attr('y2', t => byId.get(t.to)?.y);
  }

  // Colour nodes by state at `step` and draw transmissions that have happened by then.
  function setRun(newRun, step) {
    run = newRun;
    const status = run.statusHistory[Math.min(step, run.statusHistory.length - 1)];
    const masked = run.maskHistory[Math.min(step, run.maskHistory.length - 1)];
    nodeSel?.select('.mask').attr('display', d => masked[d.id] ? null : 'none');
    nodeSel?.select('rect')
      .attr('rx', d => status[d.id] === V ? 4 : 13) // vaccinated people are squares, everyone else circles
      .attr('fill', d => status[d.id] >= 0 ? COLORS[KEYS[status[d.id]]] : '#4a5c69')
      .attr('stroke', d => run.patientZero.includes(d.id) ? INK : SURFACE)
      .attr('stroke-width', d => run.patientZero.includes(d.id) ? 3 : 2);
    const visible = run.transmissions.filter(t => t.step < step);
    treeSel = gTree.selectAll('line').data(visible, t => `${t.from}-${t.to}`).join('line')
      .attr('stroke', INK).attr('stroke-width', 2).attr('marker-end', 'url(#arrow)');
    draw();
    currentStep = step;
  }
  let currentStep = 0;

  function showTip(ev, d) {
    const ci = contactInfo.get(d.id) || { people: 0, minutes: 0 };
    let html = `<b>micro:bit ${d.id}</b><br>Close to ${ci.people} people, ${ci.minutes.toFixed(1)} min in total`;
    if (run) {
      const status = run.statusHistory[Math.min(currentStep, run.statusHistory.length - 1)][d.id];
      if (status >= 0) html += `<br>Now: ${NAMES[KEYS[status]]}`;
      if (run.maskHistory[Math.min(currentStep, run.maskHistory.length - 1)][d.id]) html += ', wearing a mask';
      if (run.patientZero.includes(d.id)) html += '<br>Started infected (patient zero)';
      const t = run.transmissions.find(t => t.to === d.id && t.step < currentStep);
      if (t) html += `<br>Caught it from ${t.from}`;
      const n = run.transmissions.filter(t => t.from === d.id && t.step < currentStep).length;
      if (n) html += `<br>Passed it on to ${n}`;
    }
    tooltip.innerHTML = html;
    tooltip.hidden = false;
    const box = container.getBoundingClientRect();
    tooltip.style.left = `${ev.clientX - box.left + 14}px`;
    tooltip.style.top = `${ev.clientY - box.top + 14}px`;
  }

  return { setNetwork, setRun };
}
