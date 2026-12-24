/* Shared data + drill-down drawer + tooltip for the design options. Each page themes these with
   CSS variables: --jd-bg --jd-fg --jd-line --jd-accent --jd-font */
(function () {
  const JD = window.JD = {};
  const NS = 'http://www.w3.org/2000/svg';
  JD.BASE = new URL('../data/', document.currentScript.src).href;
  JD.NAMES = ['Broadsheet', 'Terminal', 'Timeline', 'Bubble field', 'Heat grid', 'Mirror', 'Poster', 'Control room', 'Ledger', 'Radial'];
  // One hue per industry on every layout. Pages with a dark background set <html data-theme="dark">
  // and get the dark steps of the same hues; both sets pass the colour-blind separation checks.
  JD.DARK = document.documentElement.dataset.theme === 'dark';
  JD.COL = JD.DARK
    ? { finance: '#338ced', resources: '#e76624', tech: '#00a888', manufacturing: '#d28e05', retail: '#e24d8b', public: '#0aac23', health: '#9887ef', transport: '#eb6263', other: '#8a8f99' }
    : { finance: '#257de0', resources: '#f47230', tech: '#00b894', manufacturing: '#f2a600', retail: '#ee7fac', public: '#008a17', health: '#6a4ce2', transport: '#ec4647', other: '#8f8f8f' };
  JD.GAIN = JD.DARK ? '#338ced' : '#257de0'; JD.LOSS = JD.DARK ? '#eb6263' : '#dc3c3d';
  JD.SHORT = { finance: 'Finance', resources: 'Mining & energy', tech: 'Tech & media', manufacturing: 'Manufacturing', retail: 'Retail', public: 'Public sector', health: 'Health', transport: 'Transport', other: 'Other' };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  JD.esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  JD.fmt = n => Math.round(n).toLocaleString('en-AU');
  JD.signed = (k, d = 1) => { const t = Math.abs(k).toFixed(d); return (+t === 0 ? '' : k > 0 ? '+' : '−') + t; };
  JD.ml = (m, long) => MON[+m.slice(5) - 1] + ' ' + (long ? m.slice(0, 4) : m.slice(2, 4));
  JD.mon = m => MON[+m.slice(5) - 1];
  JD.svg = (tag, attrs = {}, text) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; return n; };
  JD.el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
  // Black or white text, whichever reads better on a fill.
  JD.ink = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); const L = .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; return 1.05 / (L + .05) > (L + .05) / .056 ? '#fff' : '#0e0e0e'; };
  const ruler = document.createElement('canvas').getContext('2d');
  JD.textW = (text, font) => { ruler.font = font; return ruler.measureText(text).width; };
  // Clean axis ticks from 0 up to at least max.
  JD.ticks = (max, n = 4) => { const raw = max / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(x => x * p).find(x => x >= raw); const out = []; for (let v = 0; v < max + step * .999; v += step) out.push(v); return out; };
  // Draw at the element's real pixel width, and again whenever that width changes.
  JD.responsive = (node, draw) => { let last = 0; const go = () => { const w = Math.round(node.clientWidth); if (w && w !== last) { last = w; draw(w); } }; new ResizeObserver(go).observe(node); go(); };
  // Column with a rounded data end and a square baseline end. dir 1 grows up from y0, -1 hangs down.
  JD.col = (x, y0, w, h, dir, r = 3) => { r = Math.min(r, w / 2, h); const y1 = y0 - dir * h; return `M${x},${y0}V${y1 + dir * r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + dir * r}V${y0}Z`; };
  // Some publishers' headlines arrive cut off mid-word; end them cleanly instead.
  JD.headline = t => { let c = t.trim(), cut = false; while (/\s(a|an|the|th|of|and|for|from|with|its)$/i.test(c)) { c = c.replace(/[\s,]+\S+$/, ''); cut = true; } return cut ? c.replace(/[,;:]$/, '') + '…' : t; };
  // "AI & automation" keeps its capitals mid-sentence.
  JD.lower = t => /^[A-Z]{2}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);
  const next = m => { let y = +m.slice(0, 4), mo = +m.slice(5) + 1; if (mo > 12) { mo = 1; y++; } return y + '-' + String(mo).padStart(2, '0'); };
  const url = u => /^https:\/\//.test(u) ? u : '#';
  const esc = JD.esc, fmt = JD.fmt;

  JD.load = async function () {
    const [emp, ann] = await Promise.all([JD.BASE + 'employment.json', JD.BASE + 'announcements.json'].map(u => fetch(u, { cache: 'no-cache' }).then(r => r.json())));
    JD.IND = ann.industries; JD.KEYS = Object.keys(ann.industries); JD.events = ann.events; JD.ann = ann;
    const series = emp.regions.AUS.series, map = Object.fromEntries(series.map(s => [s.month, s]));
    JD.series = series; JD.latest = series[series.length - 1];
    JD.emp = m => map[m] || null;
    const end = [JD.latest.month, ann.events[ann.events.length - 1].month, new Date().toISOString().slice(0, 7)].sort().pop();
    JD.all = []; for (let m = ann.events[0].month; m <= end; m = next(m)) JD.all.push(m);
    JD.months = n => JD.all.slice(-n);
    JD.ev = m => JD.events.filter(e => e.month === m);
    JD.jobs = evs => evs.reduce((a, e) => a + (e.jobs || 0), 0);
    JD.byInd = evs => JD.KEYS.map(k => { const members = evs.filter(e => e.industry === k); return { k, members, n: members.length, jobs: JD.jobs(members) }; }).filter(g => g.n);
    JD.themes = evs => { const c = {}; evs.forEach(e => e.themes.forEach(t => c[t] = (c[t] || 0) + 1)); return Object.entries(c).sort((a, b) => b[1] - a[1]); };
    JD.big = evs => evs.slice().sort((a, b) => (b.jobs || 0) - (a.jobs || 0) || b.sources.length - a.sources.length);
    JD.stamp = `ABS to ${JD.ml(JD.latest.month, true)} · announcements updated ${new Date(ann.updated).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}`;
    chrome();
    return JD;
  };

  JD.jobsText = e => e.jobs ? fmt(e.jobs) + ' jobs' : 'no figure';
  JD.tipEvent = e => `<b>${esc(e.company)}</b><div class="jd-m">${esc(JD.SHORT[e.industry])} · ${JD.ml(e.month, true)} · ${JD.jobsText(e)}</div>
    <div>${esc(e.summary.length > 230 ? e.summary.slice(0, 230) + '…' : e.summary)}</div>${e.themes.length ? `<div class="jd-chips">${e.themes.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}<div class="jd-m">Click for sources</div>`;
  JD.tipGroup = (title, evs) => `<b>${esc(title)}</b><div class="jd-m">${evs.length} announcement${evs.length === 1 ? '' : 's'} · ${fmt(JD.jobs(evs))} jobs reported</div>
    ${JD.big(evs).slice(0, 6).map(e => `<div class="jd-row"><span>${esc(e.company)}</span><span>${JD.jobsText(e)}</span></div>`).join('')}${evs.length > 6 ? `<div class="jd-m">and ${evs.length - 6} more</div>` : ''}<div class="jd-m">Click to list the companies</div>`;

  function chrome() {
    const css = `#jd-drawer{position:fixed;z-index:50;top:0;right:0;bottom:0;width:min(470px,100vw);background:var(--jd-bg,#fff);color:var(--jd-fg,#191919);font:14px/1.5 var(--jd-font,system-ui,sans-serif);border-left:1px solid var(--jd-line,#ddd);transform:translateX(105%);visibility:hidden;transition:transform .22s;overflow:auto;padding:22px 24px 80px}
#jd-drawer.open{transform:none;visibility:visible;box-shadow:-18px 0 40px rgba(0,0,0,.22)}#jd-drawer h3{margin:0 0 4px;font-size:20px;line-height:1.2}#jd-drawer a{color:var(--jd-accent,#257de0)}
#jd-drawer button{font:inherit;color:inherit;background:none;border:1px solid var(--jd-line,#ddd);border-radius:6px;padding:4px 10px;cursor:pointer}
#jd-drawer .jd-x{float:right}#jd-drawer table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}#jd-drawer th,#jd-drawer td{padding:4px 6px 4px 0;text-align:right;border-bottom:1px solid var(--jd-line,#ddd);font-weight:400;background:none;position:static;color:inherit;text-transform:none;letter-spacing:0;font-size:13px;white-space:nowrap}#jd-drawer th{opacity:.68;font-size:12px}#jd-drawer th:first-child,#jd-drawer td:first-child{text-align:left;white-space:normal}#jd-drawer tr[tabindex]:hover{background:rgba(128,128,128,.14)}
#jd-drawer h4{margin:18px 0 2px;font:inherit;font-weight:700;display:flex;justify-content:space-between;gap:12px}#jd-drawer svg{display:block;width:100%;height:auto;overflow:visible}#jd-drawer svg text{font:11px var(--jd-font,system-ui,sans-serif);fill:currentColor;opacity:.72}#jd-drawer .jd-wide{display:block;width:100%;margin-top:16px;padding:9px 12px;text-align:left}#jd-drawer .jd-back{border:0;padding:0;color:var(--jd-accent,#257de0);margin-bottom:10px}
.jd-m{opacity:.68;font-size:12px;margin:3px 0}.jd-fig{font-size:17px;font-weight:700;margin:8px 0}
.jd-chips{display:flex;flex-wrap:wrap;gap:5px;margin:8px 0}.jd-chips span{border:1px solid var(--jd-line,#ccc);border-radius:99px;padding:0 9px;font-size:11.5px}
.jd-row{display:flex;justify-content:space-between;gap:14px}.jd-row span:last-child{opacity:.7;white-space:nowrap;font-variant-numeric:tabular-nums}
#jd-drawer ol{padding-left:20px}#jd-drawer li{margin-bottom:8px}
#jd-drawer .jd-co{display:block;width:100%;text-align:left;margin:0 0 8px;padding:10px 12px}#jd-drawer .jd-co:hover{background:rgba(128,128,128,.14)}
.jd-dot{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px}
#jd-tip{position:fixed;z-index:60;max-width:340px;pointer-events:none;background:var(--jd-bg,#fff);color:var(--jd-fg,#191919);font:13px/1.45 var(--jd-font,system-ui,sans-serif);border:1px solid var(--jd-line,#ddd);border-radius:8px;padding:10px 12px;box-shadow:0 8px 26px rgba(0,0,0,.25)}
:focus-visible{outline:2px solid var(--jd-accent,#257de0);outline-offset:2px}
.jd-note{font-size:12px;opacity:.82;line-height:1.5}.jd-note a{color:var(--jd-accent,#257de0)}
@media(max-width:560px){#jd-nav .jd-all{display:none}#jd-nav{max-width:calc(100vw - 12px)}#jd-nav a{padding:4px 7px}#jd-nav select{flex:0 1 104px;min-width:60px;max-width:104px}}@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
#jd-nav{white-space:nowrap;position:fixed;z-index:40;left:50%;bottom:14px;transform:translateX(-50%);display:flex;gap:2px;align-items:center;background:#111;color:#fff;border-radius:99px;padding:5px 8px;font:13px system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.35)}
#jd-nav a{color:#fff;text-decoration:none;padding:4px 11px;border-radius:99px}#jd-nav a:hover{background:#333}#jd-nav select{font:600 13px system-ui,sans-serif;background:#111;color:#fff;border:1px solid #444;border-radius:99px;padding:4px 8px;cursor:pointer}`;
    document.head.appendChild(JD.el(`<style>${css}</style>`));
    document.body.appendChild(JD.el('<aside id="jd-drawer" aria-live="polite"></aside>'));
    document.body.appendChild(JD.el('<div id="jd-tip" role="tooltip" hidden></div>'));
    const dir = new URL('../designs/', JD.BASE).href;
    const n = +(location.pathname.match(/d(\d+)\.html/) || [])[1] || (location.href.replace(/[?#].*/, '').replace(/index\.html$/, '') === new URL('../', JD.BASE).href ? 8 : 0);
    const url = i => i === 8 ? new URL('../', JD.BASE).href : dir + 'd' + i + '.html';
    if (n) {
      const nav = JD.el(`<nav id="jd-nav" aria-label="Layout"><a href="${url(n === 1 ? 10 : n - 1)}" aria-label="Previous layout">‹</a><select aria-label="Choose layout">${JD.NAMES.map((nm, i) => `<option value="${i + 1}"${i + 1 === n ? ' selected' : ''}>${i + 1} / 10 · ${nm}</option>`).join('')}</select><a href="${url(n === 10 ? 1 : n + 1)}" aria-label="Next layout">›</a><a href="#hire" class="jd-hire">Hiring &amp; pay</a><a href="${new URL('../roster/', JD.BASE).href}">Newspaper</a><a class="jd-all" href="${dir}">All layouts</a></nav>`);
      nav.querySelector('select').onchange = e => { location.href = url(+e.target.value); };
      document.body.appendChild(nav);
    }
    addEventListener('keydown', e => { if (e.key === 'Escape') JD.close(); });
  }
  let opener = null;
  JD.close = () => { const d = document.getElementById('jd-drawer'); if (!d.classList.contains('open')) return; d.classList.remove('open'); if (opener && opener.isConnected) opener.focus({ preventScroll: true }); opener = null; };
  const open = html => { const d = document.getElementById('jd-drawer'); if (!d.classList.contains('open')) opener = document.activeElement; d.innerHTML = '<button class="jd-x" type="button">Close</button>' + html; d.classList.add('open'); d.scrollTop = 0; const x = d.querySelector('.jd-x'); x.onclick = JD.close; x.focus({ preventScroll: true }); return d; };

  JD.show = function (e, back) {
    const L = e.links || {}, names = { website: 'Company website', asx: 'ASX announcements', linkedin: 'LinkedIn', x: 'X', newsroom: 'Newsroom' };
    const d = open(`${back ? `<button class="jd-back" type="button">← ${esc(back.title)}</button>` : ''}
      <h3>${esc(e.company)}</h3><div class="jd-m"><span class="jd-dot" style="background:${JD.COL[e.industry]}"></span>${esc(JD.IND[e.industry])} · ${JD.ml(e.month, true)}</div>
      <div class="jd-fig">${e.jobs ? fmt(e.jobs) + ' jobs' : 'No job figure reported'} <span class="jd-m">${esc(e.jobs_note || '')}</span></div>
      <div>${esc(e.summary)}</div>${e.themes.length ? `<div class="jd-chips">${e.themes.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
      ${Object.keys(L).length ? `<p><b>Official channels</b><br>${Object.keys(L).map(k => `<a href="${url(L[k])}" target="_blank" rel="noopener">${names[k] || esc(k)}</a>`).join(' · ')}</p>` : ''}
      <p><b>Sources (${e.sources.length})</b></p><ol>${e.sources.slice().sort((a, b) => a.date < b.date ? -1 : 1).map(s => `<li><a href="${url(s.url)}" target="_blank" rel="noopener">${esc(JD.headline(s.title))}</a><div class="jd-m">${esc(s.publisher)} · ${esc(s.type)} · ${esc(s.date)}</div></li>`).join('')}</ol>`);
    if (back) d.querySelector('.jd-back').onclick = () => JD.showGroup(back.title, back.evs);
  };
  JD.showGroup = function (title, evs) {
    const list = JD.big(evs);
    const d = open(`<h3>${esc(title)}</h3><div class="jd-m">${evs.length} announcement${evs.length === 1 ? '' : 's'} · ${fmt(JD.jobs(evs))} jobs reported. Select a company for its summary and sources.</div><div style="margin-top:14px">
      ${list.map((e, i) => `<button class="jd-co" type="button" data-i="${i}"><div class="jd-row"><b><span class="jd-dot" style="background:${JD.COL[e.industry]}"></span>${esc(e.company)}</b><span>${JD.jobsText(e)}</span></div><div class="jd-m">${JD.ml(e.month, true)} · ${e.sources.length} source${e.sources.length > 1 ? 's' : ''}${e.themes.length ? ' · ' + esc(e.themes.slice(0, 3).join(', ')) : ''}</div></button>`).join('')}</div>`);
    d.querySelectorAll('.jd-co').forEach(b => b.onclick = () => JD.show(list[+b.dataset.i], { title, evs }));
  };
  JD.tip = function (html, evt) {
    const t = document.getElementById('jd-tip'); t.innerHTML = html; t.hidden = false;
    const r = t.getBoundingClientRect(); let x = evt.clientX + 14, y = evt.clientY + 14;
    if (x + r.width > innerWidth - 8) x = evt.clientX - r.width - 14;
    if (y + r.height > innerHeight - 8) y = Math.max(8, innerHeight - r.height - 8);
    t.style.left = Math.max(8, x) + 'px'; t.style.top = y + 'px';
  };
  JD.hide = () => { document.getElementById('jd-tip').hidden = true; };
  JD.bind = function (node, tipHtml, onClick) {
    const html = () => typeof tipHtml === 'function' ? tipHtml() : tipHtml;
    node.style.cursor = 'pointer'; node.setAttribute('tabindex', 0);
    if (!/^(tr|button)$/i.test(node.tagName)) node.setAttribute('role', 'button');
    if (tipHtml) {
      node.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') JD.tip(html(), e); }); node.addEventListener('pointerleave', JD.hide);
      node.addEventListener('focus', () => { if (!node.matches(':focus-visible')) return; const r = node.getBoundingClientRect(); JD.tip(html(), { clientX: r.right, clientY: r.top }); }); node.addEventListener('blur', JD.hide);
    }
    node.addEventListener('click', e => { JD.hide(); onClick(e); });
    node.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); JD.hide(); onClick(e); } });
    return node;
  };
  const label = (node, text) => { if (node.namespaceURI === NS) node.setAttribute('aria-label', text); return node; };
  JD.bindEvent = (node, e) => JD.bind(label(node, `${e.company}, ${JD.ml(e.month, true)}, ${JD.jobsText(e)}`), () => JD.tipEvent(e), () => JD.show(e));
  JD.bindGroup = (node, title, evs) => JD.bind(label(node, `${title}: ${fmt(JD.jobs(evs))} jobs in ${evs.length} announcements`), () => JD.tipGroup(title, evs), () => JD.showGroup(title, evs));

  /* ---- Hiring and pay by industry (ABS: filled jobs, job vacancies, Wage Price Index) ---- */
  const DIV = { A: 'Agriculture', B: 'Mining', C: 'Manufacturing', D: 'Electricity, gas & water', E: 'Construction', F: 'Wholesale trade', G: 'Retail trade', H: 'Accommodation & food', I: 'Transport & postal', J: 'Media & telecoms', K: 'Finance & insurance', L: 'Rental & real estate', M: 'Professional services', N: 'Admin & support', O: 'Public administration', P: 'Education', Q: 'Health care', R: 'Arts & recreation', S: 'Other services' };
  // Shorter still, for labels inside phone-width charts.
  const TINY = { D: 'Utilities', F: 'Wholesale', G: 'Retail', H: 'Hospitality', I: 'Transport', J: 'Media', K: 'Finance', L: 'Real estate', M: 'Professional', N: 'Admin', O: 'Public admin', R: 'Arts' };
  JD.MEAS = {
    jobs: { name: 'Filled jobs', what: 'change on a year ago', signed: true },
    vac: { name: 'Job vacancies', what: 'change on a year ago', signed: true },
    wage: { name: 'Wage growth', what: 'annual', signed: false },
  };
  JD.pct = (v, k) => v == null ? 'n/a' : (k === 'wage' ? (v < 0 ? '−' : '') + Math.abs(v).toFixed(1) : JD.signed(v)) + '%';
  JD.kn = k => k >= 1000 ? (k / 1000).toFixed(2) + 'm' : k >= 100 ? Math.round(k) + 'k' : k.toFixed(1) + 'k';          // thousands -> 738k, 1.36m
  JD.kd = k => (k > 0 ? '+' : k < 0 ? '−' : '') + JD.kn(Math.abs(k));
  JD.qq = q => ({ 1: 'Mar', 2: 'Jun', 3: 'Sep', 4: 'Dec' })[q.slice(6)] + ' qtr ' + q.slice(0, 4);
  JD.qv = q => ({ 1: 'Feb', 2: 'May', 3: 'Aug', 4: 'Nov' })[q.slice(6)] + ' ' + q.slice(0, 4);                           // vacancies are counted mid-quarter
  JD.qs = q => ({ 1: 'Mar', 2: 'Jun', 3: 'Sep', 4: 'Dec' })[q.slice(6)] + ' ' + q.slice(2, 4);

  JD.loadHire = async function () {
    const I = await fetch(JD.BASE + 'industry.json', { cache: 'no-cache' }).then(r => r.json());
    const yoy = h => { const m = Object.fromEntries(h); return h.map(([q, v]) => { const p = m[(+q.slice(0, 4) - 1) + q.slice(4)]; return p ? [q, (v - p) / p * 100] : null; }).filter(Boolean); };
    const row = i => {
      const j = i.filled_jobs, v = i.vacancies, w = i.wages;
      return {
        code: i.code || 'TOT', name: i.name || 'All industries', short: DIV[i.code] || 'All industries', tiny: TINY[i.code] || DIV[i.code] || 'All industries', group: i.group, col: JD.COL[i.group],
        jobs: j ? j.change_pct : null, jobsN: j ? j.change : null, jobsV: j ? j.value : null, vac: v ? v.change_pct : null, vacN: v ? v.change : null, vacV: v ? v.value : null, wage: w ? w.value : null,
        hist: { jobs: j ? yoy(j.history) : [], vac: v ? yoy(v.history) : [], wage: w ? w.history : [] }, level: { jobs: j ? j.history : [], vac: v ? v.history : [] },
      };
    };
    const S = I.sources, L = I.latest, a = (s, d) => `<a href="${url(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a> (${d})`;
    const H = JD.hire = { rows: I.industries.map(row), all: row(I.all_industries), latest: L, when: JD.qq(L.filled_jobs) };
    H.sources = `Sources: ${a(S.filled_jobs, JD.qq(L.filled_jobs))}, ${a(S.vacancies, JD.qv(L.vacancies))}, ${a(S.wages, JD.qq(L.wages))}.`;
    H.note = `${H.sources} Filled jobs are seasonally adjusted and count positions, so a person with two jobs counts twice. Wage growth is the annual change in hourly pay excluding bonuses for the same jobs. Vacancies swing a lot in small industries. The ABS does not publish vacancies or wage growth for agriculture.`;
    H.by = (k, rows = H.rows) => rows.slice().sort((x, y) => (y[k] == null ? -1e9 : y[k]) - (x[k] == null ? -1e9 : x[k]));
    H.max = k => Math.max(...H.rows.map(r => Math.abs(r[k] || 0)));
    // The same rows as they stood in an earlier quarter.
    H.at = q => H.rows.map(r => { const g = k => (r.hist[k].find(x => x[0] === q) || [])[1]; return { ...r, jobs: g('jobs'), vac: g('vac'), wage: g('wage') }; });
    return H;
  };
  // Pages are drawn after the data arrives, so honour a #hire link once the section exists.
  JD.arrive = () => { if (location.hash === '#hire') { const n = document.getElementById('hire'); if (n) requestAnimationFrame(() => n.scrollIntoView()); } };

  JD.tipHire = r => `<b>${esc(r.name)}</b>
    <div class="jd-row"><span>Filled jobs${r.jobsV ? ' ' + JD.kn(r.jobsV) : ''}</span><span>${JD.pct(r.jobs)}</span></div>
    <div class="jd-row"><span>Vacancies${r.vacV ? ' ' + JD.kn(r.vacV) : ''}</span><span>${JD.pct(r.vac)}</span></div>
    <div class="jd-row"><span>Wage growth</span><span>${JD.pct(r.wage, 'wage')}</span></div><div class="jd-m">Changes are on a year ago. Click for the history.</div>`;
  JD.bindHire = (node, r) => JD.bind(label(node, `${r.name}: filled jobs ${JD.pct(r.jobs)}, vacancies ${JD.pct(r.vac)}, wage growth ${JD.pct(r.wage, 'wage')}`), () => JD.tipHire(r), () => JD.showHire(r));

  // Small history line for the drawer: one series, end point labelled, hover on each quarter.
  function line(hist, text, when, compare) {
    const W = 420, H = 104, x0 = 4, x1 = W - 62, y0 = 12, y1 = H - 22, vals = hist.map(h => h[1]).concat((compare || []).map(h => h[1]));
    let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo || 1) * .12; lo -= pad; hi += pad;
    const x = i => x0 + (x1 - x0) * i / (hist.length - 1), y = v => y1 - (v - lo) / (hi - lo) * (y1 - y0), n = JD.svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' });
    n.appendChild(JD.svg('line', { x1: x0, x2: x1, y1: y1, y2: y1, stroke: 'currentColor', 'stroke-opacity': .25 }));
    const path = h => 'M' + h.map((p, i) => x(i).toFixed(1) + ',' + y(p[1]).toFixed(1)).join('L');
    if (compare && compare.length === hist.length) n.appendChild(JD.svg('path', { d: path(compare), fill: 'none', stroke: 'currentColor', 'stroke-opacity': .4, 'stroke-width': 1.5 }));
    n.appendChild(JD.svg('path', { d: path(hist), fill: 'none', stroke: 'var(--jd-accent,#257de0)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    const last = hist.length - 1; n.appendChild(JD.svg('circle', { cx: x(last), cy: y(hist[last][1]), r: 4, fill: 'var(--jd-accent,#257de0)' }));
    const t = JD.svg('text', { x: x1 + 9, y: y(hist[last][1]) + 4 }, text(hist[last][1])); t.style.opacity = 1; t.style.fontWeight = 700; n.appendChild(t);
    n.appendChild(JD.svg('text', { x: x0, y: H - 6 }, when(hist[0][0]))); n.appendChild(JD.svg('text', { x: x1, y: H - 6, 'text-anchor': 'end' }, when(hist[last][0])));
    hist.forEach((h, i) => { const w = (x1 - x0) / last, r = JD.svg('rect', { x: x(i) - w / 2, y: 0, width: w, height: y1, fill: 'transparent' }); r.addEventListener('pointermove', e => JD.tip(`<b>${text(h[1])}</b><div class="jd-m">${when(h[0])}</div>${compare && compare[i] ? `<div class="jd-m">All industries ${text(compare[i][1])}</div>` : ''}`, e)); r.addEventListener('pointerleave', JD.hide); n.appendChild(r); });
    return n;
  }
  JD.showHire = function (r, back) {
    r = r.code === 'TOT' ? JD.hire.all : JD.hire.rows.find(x => x.code === r.code);
    const A = JD.hire.all, L = JD.hire.latest, part = (id, title, val, sub) => `<h4><span>${title}</span><span>${val}</span></h4><div class="jd-m">${sub}</div><div data-c="${id}"></div>`;
    const cuts = r.group ? JD.events.filter(e => e.industry === r.group && JD.months(12).includes(e.month)) : [];
    const q = r.hist.jobs.slice(-8).reverse().map(([k, v]) => { const g = m => (r.hist[m].find(x => x[0] === k) || [])[1]; return `<tr><td>${JD.qq(k)}</td><td>${JD.pct(v)}</td><td>${JD.pct(g('vac'))}</td><td>${JD.pct(g('wage'), 'wage')}</td></tr>`; }).join('');
    const d = open(`${back ? '<button class="jd-back" type="button">← All industries</button>' : ''}<h3>${esc(r.name)}</h3><div class="jd-m">Hiring and pay, ABS. Changes are on a year ago.</div>
      ${part('jobs', 'Filled jobs', JD.pct(r.jobs), `${JD.kn(r.jobsV)} in ${JD.qq(L.filled_jobs)}, ${JD.kd(r.jobsN)} on a year ago`)}
      ${r.vac == null ? '<h4><span>Job vacancies</span><span>not published</span></h4>' : part('vac', 'Job vacancies', JD.pct(r.vac), `${JD.kn(r.vacV)} in ${JD.qv(L.vacancies)}, ${JD.kd(r.vacN)} on a year ago`)}
      ${r.wage == null ? '<h4><span>Wage growth</span><span>not published</span></h4>' : part('wage', 'Wage growth', JD.pct(r.wage, 'wage'), r.group ? `All industries ${JD.pct(A.wage, 'wage')} (grey line)` : 'Annual change in hourly pay')}
      ${cuts.length ? `<button class="jd-wide" type="button">${cuts.length} announced cuts and restructures in ${esc(JD.IND[r.group])}, past 12 months →</button>` : ''}
      <h4><span>By quarter</span></h4><table><thead><tr><th>Quarter</th><th>Jobs</th><th>Vacancies</th><th>Wages</th></tr></thead><tbody>${q}</tbody></table><p class="jd-note">${JD.hire.sources}</p>`);
    d.querySelector('[data-c=jobs]').appendChild(line(r.level.jobs, JD.kn, JD.qs));
    if (r.vac != null) d.querySelector('[data-c=vac]').appendChild(line(r.level.vac, JD.kn, JD.qs));
    if (r.wage != null) d.querySelector('[data-c=wage]').appendChild(line(r.hist.wage, v => JD.pct(v, 'wage'), JD.qs, r.group ? A.hist.wage : null));
    if (cuts.length) d.querySelector('.jd-wide').onclick = () => JD.showGroup(JD.IND[r.group] + ', past 12 months', cuts);
    if (back) d.querySelector('.jd-back').onclick = back;
  };
  // Every industry in one plain table, for the latest quarter or an earlier one.
  JD.showHireAll = function (q) {
    q = q || JD.hire.latest.filled_jobs; const rows = JD.hire.by('jobs', JD.hire.at(q));
    const d = open(`<h3>Hiring and pay by industry</h3><div class="jd-m">${JD.qq(q)}. Changes on a year ago. Select an industry for its history.</div><table style="margin-top:12px"><thead><tr><th>Industry</th><th>Jobs</th><th>Vacancies</th><th>Wages</th></tr></thead><tbody></tbody></table><p class="jd-note">${JD.hire.sources}</p>`), tb = d.querySelector('tbody');
    rows.forEach(r => { const tr = JD.el(`<table><tbody><tr><td>${esc(r.name)}</td><td>${JD.pct(r.jobs)}</td><td>${JD.pct(r.vac)}</td><td>${JD.pct(r.wage, 'wage')}</td></tr></tbody></table>`).querySelector('tr'); JD.bind(tr, null, () => JD.showHire(r, () => JD.showHireAll(q))); tb.appendChild(tr); });
  };
})();
