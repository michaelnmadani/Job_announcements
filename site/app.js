/* Jobs dashboard: ABS employment change vs restructuring announcements. No dependencies. */
(async function () {
  const [emp, ann] = await Promise.all(['data/employment.json', 'data/announcements.json']
    .map(u => fetch(u, { cache: 'no-cache' }).then(r => r.json())));

  const REGIONS = ['AUS', 'NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT', 'ACT'];
  const IND = ann.industries, IND_KEYS = Object.keys(IND);
  const state = { region: 'AUS', period: 12, metric: 'jobs', group: 'industry', national: false, off: new Set(), pinned: null };
  const SHORT = { finance: 'Finance', resources: 'Mining & energy', tech: 'Tech & media', manufacturing: 'Manufacturing', retail: 'Retail', public: 'Public sector', health: 'Health', transport: 'Transport', other: 'Other' };
  let lastGroup = null;
  const $ = id => document.getElementById(id);
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, text) => {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (text != null) n.textContent = text;
    return n;
  };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = n => Math.round(n).toLocaleString('en-AU');
  const signed = (k, d = 1) => (k > 0 ? '+' : k < 0 ? '−' : '') + Math.abs(k).toFixed(d);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mlabel = (m, long) => MON[+m.slice(5) - 1] + (long ? ' ' + m.slice(0, 4) : ' ' + m.slice(2, 4));
  const nextMonth = m => { let y = +m.slice(0, 4), mo = +m.slice(5); mo++; if (mo > 12) { mo = 1; y++; } return y + '-' + String(mo).padStart(2, '0'); };
  const css = v => getComputedStyle(document.querySelector('.viz-root')).getPropertyValue(v).trim();
  const safeUrl = u => /^https:\/\//.test(u) ? u : '#';

  // ----- month axis: from first announcement / ABS month to the current month
  const lastEvent = ann.events.length ? ann.events[ann.events.length - 1].month : emp.latest_month;
  const endMonth = [emp.latest_month, lastEvent, new Date().toISOString().slice(0, 7)].sort().pop();
  const firstEvent = ann.events.length ? ann.events[0].month : emp.latest_month;
  const allMonths = [];
  for (let m = firstEvent; m <= endMonth; m = nextMonth(m)) allMonths.push(m);

  // ----- controls
  function seg(id, options, key) {
    const box = $(id);
    options.forEach(([val, label]) => {
      const b = document.createElement('button');
      b.textContent = label; b.type = 'button';
      b.setAttribute('aria-pressed', state[key] === val);
      b.onclick = () => { state[key] = val; [...box.children].forEach(c => c.setAttribute('aria-pressed', c === b)); state.pinned = null; render(); };
      box.appendChild(b);
    });
  }
  seg('periods', [[12, '12 months'], [24, '24 months'], [999, 'All']], 'period');
  seg('groups', [['industry', 'Industry'], ['company', 'Company']], 'group');
  seg('metrics', [['jobs', 'Jobs affected'], ['count', 'Number of announcements']], 'metric');
  $('stamp').innerHTML = `ABS data to ${mlabel(emp.latest_month, true)} · announcements updated ${new Date(ann.updated).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })} · ${fmt(ann.article_count)} articles scanned`;

  // ----- tooltip
  const tip = $('tip');
  function showTip(html, evt) {
    tip.innerHTML = html; tip.hidden = false;
    const r = tip.getBoundingClientRect(), pad = 14;
    let x = evt.clientX + pad, y = evt.clientY + pad;
    if (x + r.width > innerWidth - 8) x = evt.clientX - r.width - pad;
    if (y + r.height > innerHeight - 8) y = Math.max(8, innerHeight - r.height - 8);
    tip.style.left = Math.max(8, x) + 'px'; tip.style.top = y + 'px';
  }
  const hideTip = () => { tip.hidden = true; };
  const stateText = e => e.states.length ? 'Places named: ' + e.states.join(', ') : 'National';
  const figText = e => e.jobs ? `${fmt(e.jobs)} jobs` : (e.jobs_note && e.jobs_note !== 'not reported' ? `Job figure: ${esc(e.jobs_note)}` : 'No job figure reported');
  function eventCard(e, full) {
    const pubs = [...new Set(e.sources.map(s => s.publisher))];
    return `<h3>${esc(e.company)}</h3>
      <div class="meta"><span class="sw" style="background:var(--${e.industry})"></span>${esc(IND[e.industry])} · ${mlabel(e.month, true)} · ${esc(stateText(e))}</div>
      <div class="fig">${figText(e)}${e.jobs && e.jobs_note ? ` <span class="src-meta">(${esc(e.jobs_note)})</span>` : ''}</div>
      <div>${esc(e.summary)}</div>
      ${e.themes.length ? `<div class="chips">${e.themes.map(t => `<span class="chip">${esc(t)}</span>`).join('')}</div>` : ''}
      ${full ? '' : `<div class="hint">${e.sources.length} source${e.sources.length > 1 ? 's' : ''}: ${esc(pubs.slice(0, 4).join(', '))}${pubs.length > 4 ? '…' : ''} · click to pin and open</div>`}`;
  }
  const jobsOf = e => e.jobs ? fmt(e.jobs) + ' jobs' : 'no figure';
  function groupCard(g) {
    const ms = g.members.slice().sort((a, b) => (b.jobs || 0) - (a.jobs || 0));
    const nf = ms.filter(e => !e.jobs).length;
    return `<h3>${esc(IND[g.industry])}</h3>
      <div class="meta"><span class="sw" style="background:var(--${g.industry})"></span>${mlabel(g.month, true)} · ${ms.length} announcement${ms.length > 1 ? 's' : ''}</div>
      <div class="fig">${g.jobs ? fmt(g.jobs) + ' jobs reported' : 'No job figures reported'}${nf && g.jobs ? ` <span class="src-meta">(${nf} more with no figure)</span>` : ''}</div>
      <ul class="tiplist">${ms.slice(0, 6).map(e => `<li><span>${esc(e.company)}</span><span>${jobsOf(e)}</span></li>`).join('')}</ul>
      ${ms.length > 6 ? `<div class="src-meta">and ${ms.length - 6} more</div>` : ''}
      <div class="hint">Click to list the companies</div>`;
  }
  function pinGroup(g) {
    lastGroup = g; state.pinned = g.id;
    const d = $('detail'), ms = g.members.slice().sort((a, b) => (b.jobs || 0) - (a.jobs || 0));
    document.querySelectorAll('.blk').forEach(b => b.classList.toggle('on', b.dataset.id === g.id));
    d.innerHTML = `<button class="close" type="button">Close</button>
      <h3>${esc(IND[g.industry])}, ${mlabel(g.month, true)}</h3>
      <div class="meta"><span class="sw" style="background:var(--${g.industry})"></span>${ms.length} announcement${ms.length > 1 ? 's' : ''} · ${g.jobs ? fmt(g.jobs) + ' jobs reported' : 'no job figures reported'}. Select a company for its summary and sources.</div>
      <ul class="members">${ms.map(e => `<li><button type="button" data-id="${e.id}"><div class="top"><span>${esc(e.company)}</span><span>${jobsOf(e)}</span></div>
        <div class="src-meta">${esc(stateText(e))} · ${e.sources.length} source${e.sources.length > 1 ? 's' : ''}</div>
        ${e.themes.length ? `<div class="chips">${e.themes.map(t => `<span class="chip">${esc(t)}</span>`).join('')}</div>` : ''}</button></li>`).join('')}</ul>`;
    d.hidden = false;
    d.querySelector('.close').onclick = () => pin(null);
    d.querySelectorAll('.members button').forEach(b => b.onclick = () => pin(ms.find(e => e.id === b.dataset.id), g));
    d.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function pin(e, from) {
    if (e && e.members) return pinGroup(e);
    state.pinned = e ? e.id : null;
    const d = $('detail');
    document.querySelectorAll('.blk').forEach(b => b.classList.toggle('on', !!e && b.dataset.id === e.id));
    if (!e) { d.hidden = true; return; }
    const L = e.links || {}, names = { website: 'Company website', asx: 'ASX announcements', linkedin: 'LinkedIn', x: 'X', newsroom: 'Newsroom' };
    const links = Object.keys(L).map(k => `<a href="${safeUrl(L[k])}" target="_blank" rel="noopener">${names[k] || esc(k)}</a>`).join('');
    d.innerHTML = `<button class="close" type="button">Close</button>${from ? `<button class="back" type="button">← ${esc(IND[from.industry])}, ${mlabel(from.month, true)}</button>` : ''}<div class="cols"><div>${eventCard(e, true)}
      <p class="src-meta">Summary method: ${esc(e.summary_method)}. First reported ${esc(e.date)}; latest ${esc(e.last_reported)}.</p>
      ${links ? `<p class="links"><b>Official channels:</b><br>${links}</p>` : ''}</div>
      <div><b>Sources (${e.sources.length})</b><ol>${e.sources.slice().sort((a, b) => a.date < b.date ? -1 : 1).map(s =>
        `<li><a href="${safeUrl(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a><br><span class="src-meta">${esc(s.publisher)} · ${esc(s.type)} · ${esc(s.date)}</span></li>`).join('')}</ol></div></div>`;
    d.hidden = false;
    d.querySelector('.close').onclick = () => pin(null);
    if (from) d.querySelector('.back').onclick = () => pinGroup(from);
  }

  // ----- data for current view
  function view() {
    const months = state.period >= allMonths.length ? allMonths : allMonths.slice(-state.period);
    const inRegion = e => state.region === 'AUS' || e.states.includes(state.region) || (state.national && !e.states.length);
    const inWindow = ann.events.filter(e => e.month >= months[0] && e.month <= months[months.length - 1]);
    const regional = inWindow.filter(inRegion);
    const events = regional.filter(e => !state.off.has(e.industry));
    const hiddenNational = state.region === 'AUS' || state.national ? 0 : inWindow.filter(e => !e.states.length).length;
    const series = Object.fromEntries(emp.regions[state.region].series.map(s => [s.month, s]));
    return { months, events, regional, hiddenNational, series };
  }

  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v))), f = v / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }
  const lum = hex => { const c = hex.replace('#', ''); const [r, g, b] = [0, 2, 4].map(i => parseInt(c.substr(i, 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4)); return .2126 * r + .7152 * g + .0722 * b; };

  function render() {
    const v = view(), { months, events, series } = v;
    const reg = emp.regions[state.region];

    // tiles
    const latest = reg.series[reg.series.length - 1], yr = reg.series.slice(-12).reduce((a, s) => a + s.change, 0);
    const jobs = events.reduce((a, e) => a + (e.jobs || 0), 0), noFig = events.filter(e => !e.jobs).length;
    const span = months.length + ' months';
    $('tiles').innerHTML = [
      ['Employment change, ' + mlabel(latest.month, true), signed(latest.change) + 'k', reg.name + ', ' + reg.basis],
      ['Employment change, past 12 months', signed(yr, 0) + 'k', fmt(latest.employed) + 'k employed'],
      ['Unemployment rate', latest.unemployment_rate == null ? 'n/a' : latest.unemployment_rate.toFixed(1) + '%', mlabel(latest.month, true)],
      ['Announced job cuts, ' + span, fmt(jobs), 'reported figures only'],
      ['Announcements, ' + span, fmt(events.length), noFig + ' with no counted figure'],
    ].map(t => `<div class="tile"><div class="k">${t[0]}</div><div class="v">${t[1]}</div><div class="d">${t[2]}</div></div>`).join('');

    // shared geometry
    const avail = $('scroll').clientWidth, ML = 52, MR = 12;
    const colW = Math.max(74, (avail - ML - MR) / months.length);
    const W = ML + MR + colW * months.length, bw = Math.min(colW - 10, 96);
    const cx = i => ML + colW * i + colW / 2;
    $('charts').style.width = W + 'px';
    $('charts').style.setProperty('--avail', avail + 'px');

    // ---------- chart 1: employment change
    $('t1').textContent = `Monthly change in employed people, ${reg.name}`;
    $('s1').textContent = `Thousands of people, ${reg.basis}. Source: ABS Labour Force.`;
    $('legend1').innerHTML = `<span class="item"><span class="sw" style="background:var(--gain)"></span>Jobs gained</span><span class="item"><span class="sw" style="background:var(--loss)"></span>Jobs lost</span>`;
    const s1 = $('chart1'), H1 = 230, T1 = 18, B1 = 8;
    s1.replaceChildren(); s1.setAttribute('width', W); s1.setAttribute('height', H1);
    const vals = months.map(m => series[m] ? series[m].change : null).filter(x => x != null);
    const ext = niceMax(Math.max(1, ...vals.map(Math.abs)));
    const y1 = x => T1 + (H1 - T1 - B1) * (ext - x) / (2 * ext);
    [-ext, -ext / 2, 0, ext / 2, ext].forEach(t => {
      s1.appendChild(el('line', { x1: ML, x2: W - MR, y1: y1(t), y2: y1(t), class: t === 0 ? 'zero' : 'grid' }));
      s1.appendChild(el('text', { x: ML - 8, y: y1(t) + 4, 'text-anchor': 'end' }, signed(t, ext < 4 ? 1 : 0) + 'k'));
    });
    months.forEach((m, i) => {
      const s = series[m];
      const hit = el('rect', { x: ML + colW * i, y: 0, width: colW, height: H1, class: 'col-hit' });
      s1.appendChild(hit);
      const evs = events.filter(e => e.month === m), ej = evs.reduce((a, e) => a + (e.jobs || 0), 0);
      const html = `<h3>${mlabel(m, true)} · ${esc(reg.name)}</h3>` + (s
        ? `<div class="fig">${signed(s.change)}k employed (${s.change >= 0 ? 'gain' : 'loss'})</div><div>${fmt(s.employed)}k people employed · unemployment ${s.unemployment_rate == null ? 'n/a' : s.unemployment_rate.toFixed(1) + '%'}</div>`
        : `<div>ABS figures for this month are not released yet.</div>`) +
        `<div class="hint">${evs.length} announcement${evs.length === 1 ? '' : 's'} this month${ej ? `, ${fmt(ej)} jobs reported` : ''}</div>`;
      hit.addEventListener('mousemove', e => showTip(html, e)); hit.addEventListener('mouseleave', hideTip);
      if (!s) { if (i && series[months[i - 1]]) s1.appendChild(el('text', { x: cx(i) - bw / 2, y: y1(0) - 8 }, colW > 110 ? 'ABS not yet released' : 'not yet out')); return; }
      const y = y1(Math.max(0, s.change)), h = Math.max(1, Math.abs(y1(s.change) - y1(0)));
      s1.appendChild(el('rect', { x: cx(i) - bw / 2, y, width: bw, height: h, rx: Math.min(4, h / 2), fill: `var(--${s.change >= 0 ? 'gain' : 'loss'})`, 'pointer-events': 'none' }));
      s1.appendChild(el('text', { x: cx(i), y: s.change >= 0 ? y - 5 : y + h + 13, 'text-anchor': 'middle', class: 'val', 'pointer-events': 'none' }, signed(s.change)));
    });

    // ---------- chart 2: announcements
    const byJobs = state.metric === 'jobs';
    $('t2').textContent = byJobs ? 'Announced redundancies and restructures, by jobs affected' : 'Announced redundancies and restructures, by number of announcements';
    const byInd = state.group === 'industry';
    $('s2').textContent = (byInd ? (byJobs ? 'Each block is an industry; height is the jobs reported that month. Click a block for the companies in it. Squares below are announcements with no figure. ' : 'Each block is an industry; height is the number of announcements. Click a block for the companies in it. ')
      : byJobs ? 'Each block is one employer; height is the jobs reported. Squares below are announcements with no figure. ' : 'Each block is one employer\'s announcement. ') +
      'Colour is industry.';
    const lg = $('legend2'); lg.replaceChildren();
    IND_KEYS.forEach(k => {
      if (!v.regional.some(e => e.industry === k)) return;
      const b = document.createElement('button');
      b.type = 'button'; b.className = state.off.has(k) ? 'off' : ''; b.setAttribute('aria-pressed', !state.off.has(k));
      b.innerHTML = `<span class="sw" style="background:var(--${k})"></span>${esc(IND[k])}`;
      b.onclick = () => { state.off.has(k) ? state.off.delete(k) : state.off.add(k); state.pinned = null; render(); };
      lg.appendChild(b);
    });

    const order = (a, b) => IND_KEYS.indexOf(a.industry) - IND_KEYS.indexOf(b.industry) || (b.jobs || 0) - (a.jobs || 0) || a.company.localeCompare(b.company);
    const cols = months.map(m => {
      const evs = events.filter(e => e.month === m).sort(order);
      let main = byJobs ? evs.filter(e => e.jobs) : evs;
      if (byInd) main = IND_KEYS.map(k => {
        const members = evs.filter(e => e.industry === k);
        return { id: 'g-' + m + '-' + k, industry: k, month: m, members, company: SHORT[k], jobs: members.reduce((a, e) => a + (e.jobs || 0), 0) };
      }).filter(g => g.members.length && (!byJobs || g.jobs));
      return { main, extra: byJobs ? evs.filter(e => !e.jobs) : [] };
    });
    const size = e => byJobs ? e.jobs : (e.members ? e.members.length : 1);
    const card = e => e.members ? groupCard(e) : eventCard(e);
    const maxTotal = Math.max(...cols.map(c => c.main.reduce((a, e) => a + size(e), 0)), byJobs ? 100 : 4);
    const step = byJobs ? niceMax(maxTotal / 4) : Math.ceil(maxTotal / 4);
    const nt = Math.max(2, Math.ceil(maxTotal * 1.04 / step)), top = step * nt;
    const SQ = 13, perRow = Math.max(1, Math.floor(bw / (SQ + 2)));
    const extraRows = Math.max(0, ...cols.map(c => Math.ceil(c.extra.length / perRow)));
    const T2 = 16, PH = 380, AX = 22, H2 = T2 + PH + AX + extraRows * (SQ + 2) + (extraRows ? 22 : 4);
    const s2 = $('chart2'); s2.replaceChildren(); s2.setAttribute('width', W); s2.setAttribute('height', H2);
    const y2 = x => T2 + PH * (1 - x / top);
    for (let k = 0; k <= nt; k++) {
      const t = step * k;
      s2.appendChild(el('line', { x1: ML, x2: W - MR, y1: y2(t), y2: y2(t), class: k ? 'grid' : 'axis' }));
      s2.appendChild(el('text', { x: ML - 8, y: y2(t) + 4, 'text-anchor': 'end' }, fmt(t)));
    }
    const block = (e, attrs) => {
      const r = el('rect', Object.assign({ class: 'blk' + (state.pinned === e.id ? ' on' : ''), fill: `var(--${e.industry})`, tabindex: 0, role: 'button', 'data-id': e.id,
        'aria-label': e.members ? `${IND[e.industry]}, ${mlabel(e.month, true)}, ${e.members.length} announcements, ${e.jobs ? fmt(e.jobs) + ' jobs' : 'no job figures'}` : `${e.company}, ${IND[e.industry]}, ${mlabel(e.month, true)}, ${e.jobs ? fmt(e.jobs) + ' jobs' : 'no job figure'}` }, attrs));
      r.addEventListener('mousemove', evt => showTip(card(e), evt));
      r.addEventListener('mouseleave', hideTip);
      r.addEventListener('focus', () => { const b = r.getBoundingClientRect(); showTip(card(e), { clientX: b.right, clientY: b.top }); });
      r.addEventListener('blur', hideTip);
      r.addEventListener('click', () => pin(e));
      r.addEventListener('keydown', k => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); pin(e); } });
      s2.appendChild(r);
    };
    cols.forEach((c, i) => {
      let acc = 0;
      c.main.forEach(e => {
        const yTop = y2(acc + size(e)), h = y2(acc) - yTop;
        block(e, { x: cx(i) - bw / 2, y: yTop, width: bw, height: Math.max(h, 3), rx: 2 });
        if (h >= 15) {
          const maxChars = Math.floor((bw - 8) / 5.9);
          const name = e.company.length > maxChars ? e.company.slice(0, Math.max(1, maxChars - 1)) + '…' : e.company;
          s2.appendChild(el('text', { x: cx(i), y: yTop + h / 2 + 4, 'text-anchor': 'middle', class: 'blklabel',
            style: `fill:${lum(css('--' + e.industry)) > 0.36 ? '#191919' : '#ffffff'}` }, name));
        }
        acc += size(e);
      });
      if (acc) s2.appendChild(el('text', { x: cx(i), y: y2(acc) - 5, 'text-anchor': 'middle', class: 'val' }, fmt(acc)));
      s2.appendChild(el('text', { x: cx(i), y: T2 + PH + 15, 'text-anchor': 'middle' }, mlabel(months[i])));
      c.extra.forEach((e, j) => {
        const rowW = Math.min(perRow, c.extra.length) * (SQ + 2);
        block(e, { x: cx(i) - rowW / 2 + (j % perRow) * (SQ + 2), y: T2 + PH + AX + 18 + Math.floor(j / perRow) * (SQ + 2), width: SQ, height: SQ, rx: 3, 'stroke-width': 1 });
      });
    });
    if (extraRows) s2.appendChild(el('text', { x: ML, y: T2 + PH + AX + 12 }, 'No job figure reported:'));

    $('note').textContent = (v.hiddenNational ? `${v.hiddenNational} national or location-not-stated announcement${v.hiddenNational > 1 ? 's are' : ' is'} hidden in this state view; tick the box above to include them. ` : '') +
      (months.length > 14 ? 'Scroll sideways for earlier months.' : '');
    $('scroll').scrollLeft = W > avail + 1 ? W : 0;

    // ---------- table
    const rows = events.slice().sort((a, b) => a.date < b.date ? 1 : -1);
    $('table').innerHTML = `<thead><tr><th>First reported</th><th>Employer</th><th>Industry</th><th class="n">Jobs</th><th>Themes</th><th class="n">Sources</th></tr></thead><tbody>` +
      rows.map(e => `<tr tabindex="0" data-id="${e.id}"><td>${esc(e.date)}</td><td><b>${esc(e.company)}</b></td><td><span class="sw" style="background:var(--${e.industry})"></span> ${esc(IND[e.industry])}</td><td class="n">${e.jobs ? fmt(e.jobs) : '–'}</td><td>${esc(e.themes.join(', '))}</td><td class="n">${e.sources.length}</td></tr>`).join('') +
      (rows.length ? '' : '<tr><td colspan="6">No announcements match these filters.</td></tr>') + '</tbody>';
    $('table').querySelectorAll('tbody tr[data-id]').forEach(tr => {
      const go = () => { pin(events.find(e => e.id === tr.dataset.id)); $('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
      tr.onclick = go; tr.onkeydown = k => { if (k.key === 'Enter') go(); };
    });
    const keep = events.find(e => e.id === state.pinned);
    if (keep) pin(keep, lastGroup && lastGroup.members.includes(keep) ? lastGroup : null); else if (!(state.pinned && String(state.pinned).startsWith('g-'))) pin(null);
  }

  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(render, 150); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', render);
  render();
})().catch(err => {
  document.querySelector('main').insertAdjacentHTML('beforeend', `<p class="card">Could not load data: ${String(err).replace(/</g, '&lt;')}</p>`);
});
