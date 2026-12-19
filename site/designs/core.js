/* Shared data + drill-down drawer + tooltip for the design options. Each page themes these with
   CSS variables: --jd-bg --jd-fg --jd-line --jd-accent --jd-font */
(function () {
  const JD = window.JD = {};
  const NS = 'http://www.w3.org/2000/svg';
  JD.BASE = new URL('../data/', document.currentScript.src).href;
  JD.NAMES = ['Broadsheet', 'Terminal', 'Timeline', 'Bubble field', 'Heat grid', 'Mirror', 'Poster', 'Control room', 'Ledger', 'Radial'];
  JD.COL = { finance: '#257de0', resources: '#f47230', tech: '#00b894', manufacturing: '#f2a600', retail: '#ee7fac', public: '#008a17', health: '#6a4ce2', transport: '#ec4647', other: '#8f8f8f' };
  JD.SHORT = { finance: 'Finance', resources: 'Mining & energy', tech: 'Tech & media', manufacturing: 'Manufacturing', retail: 'Retail', public: 'Public sector', health: 'Health', transport: 'Transport', other: 'Other' };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  JD.esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  JD.fmt = n => Math.round(n).toLocaleString('en-AU');
  JD.signed = (k, d = 1) => (k > 0 ? '+' : k < 0 ? '−' : '') + Math.abs(k).toFixed(d);
  JD.ml = (m, long) => MON[+m.slice(5) - 1] + ' ' + (long ? m.slice(0, 4) : m.slice(2, 4));
  JD.mon = m => MON[+m.slice(5) - 1];
  JD.svg = (tag, attrs = {}, text) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; return n; };
  JD.el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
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
#jd-drawer .jd-x{float:right}#jd-drawer .jd-back{border:0;padding:0;color:var(--jd-accent,#257de0);margin-bottom:10px}
.jd-m{opacity:.68;font-size:12px;margin:3px 0}.jd-fig{font-size:17px;font-weight:700;margin:8px 0}
.jd-chips{display:flex;flex-wrap:wrap;gap:5px;margin:8px 0}.jd-chips span{border:1px solid var(--jd-line,#ccc);border-radius:99px;padding:0 9px;font-size:11.5px}
.jd-row{display:flex;justify-content:space-between;gap:14px}.jd-row span:last-child{opacity:.7;white-space:nowrap;font-variant-numeric:tabular-nums}
#jd-drawer ol{padding-left:20px}#jd-drawer li{margin-bottom:8px}
#jd-drawer .jd-co{display:block;width:100%;text-align:left;margin:0 0 8px;padding:10px 12px}#jd-drawer .jd-co:hover{background:rgba(128,128,128,.14)}
.jd-dot{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px}
#jd-tip{position:fixed;z-index:60;max-width:340px;pointer-events:none;background:var(--jd-bg,#fff);color:var(--jd-fg,#191919);font:13px/1.45 var(--jd-font,system-ui,sans-serif);border:1px solid var(--jd-line,#ddd);border-radius:8px;padding:10px 12px;box-shadow:0 8px 26px rgba(0,0,0,.25)}
#jd-nav{position:fixed;z-index:40;left:50%;bottom:14px;transform:translateX(-50%);display:flex;gap:2px;align-items:center;background:#111;color:#fff;border-radius:99px;padding:5px 8px;font:13px system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.35)}
#jd-nav a{color:#fff;text-decoration:none;padding:4px 11px;border-radius:99px}#jd-nav a:hover{background:#333}#jd-nav select{font:600 13px system-ui,sans-serif;background:#111;color:#fff;border:1px solid #444;border-radius:99px;padding:4px 8px;cursor:pointer}`;
    document.head.appendChild(JD.el(`<style>${css}</style>`));
    document.body.appendChild(JD.el('<aside id="jd-drawer" aria-live="polite"></aside>'));
    document.body.appendChild(JD.el('<div id="jd-tip" role="tooltip" hidden></div>'));
    const here = new URL('./', document.currentScript ? document.currentScript.src : JD.BASE).href, dir = new URL('../designs/', JD.BASE).href;
    const n = +(location.pathname.match(/d(\d+)\.html/) || [])[1] || (location.href.replace(/[?#].*/, '').replace(/index\.html$/, '') === new URL('../', JD.BASE).href ? 8 : 0);
    const url = i => i === 8 ? new URL('../', JD.BASE).href : dir + 'd' + i + '.html';
    if (n) {
      const nav = JD.el(`<nav id="jd-nav" aria-label="Layout"><a href="${url(n === 1 ? 10 : n - 1)}" aria-label="Previous layout">‹</a><select aria-label="Choose layout">${JD.NAMES.map((nm, i) => `<option value="${i + 1}"${i + 1 === n ? ' selected' : ''}>${i + 1} / 10 · ${nm}</option>`).join('')}</select><a href="${url(n === 10 ? 1 : n + 1)}" aria-label="Next layout">›</a><a href="${dir}">All layouts</a></nav>`);
      nav.querySelector('select').onchange = e => { location.href = url(+e.target.value); };
      document.body.appendChild(nav);
    }
    addEventListener('keydown', e => { if (e.key === 'Escape') JD.close(); });
  }
  JD.close = () => document.getElementById('jd-drawer').classList.remove('open');
  const open = html => { const d = document.getElementById('jd-drawer'); d.innerHTML = '<button class="jd-x" type="button">Close</button>' + html; d.classList.add('open'); d.scrollTop = 0; d.querySelector('.jd-x').onclick = JD.close; return d; };

  JD.show = function (e, back) {
    const L = e.links || {}, names = { website: 'Company website', asx: 'ASX announcements', linkedin: 'LinkedIn', x: 'X', newsroom: 'Newsroom' };
    const d = open(`${back ? `<button class="jd-back" type="button">← ${esc(back.title)}</button>` : ''}
      <h3>${esc(e.company)}</h3><div class="jd-m"><span class="jd-dot" style="background:${JD.COL[e.industry]}"></span>${esc(JD.IND[e.industry])} · ${JD.ml(e.month, true)}</div>
      <div class="jd-fig">${e.jobs ? fmt(e.jobs) + ' jobs' : 'No job figure reported'} <span class="jd-m">${esc(e.jobs_note || '')}</span></div>
      <div>${esc(e.summary)}</div>${e.themes.length ? `<div class="jd-chips">${e.themes.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
      ${Object.keys(L).length ? `<p><b>Official channels</b><br>${Object.keys(L).map(k => `<a href="${url(L[k])}" target="_blank" rel="noopener">${names[k] || esc(k)}</a>`).join(' · ')}</p>` : ''}
      <p><b>Sources (${e.sources.length})</b></p><ol>${e.sources.slice().sort((a, b) => a.date < b.date ? -1 : 1).map(s => `<li><a href="${url(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a><div class="jd-m">${esc(s.publisher)} · ${esc(s.type)} · ${esc(s.date)}</div></li>`).join('')}</ol>`);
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
    node.style.cursor = 'pointer'; node.setAttribute('tabindex', 0);
    if (tipHtml) { node.addEventListener('mousemove', e => JD.tip(typeof tipHtml === 'function' ? tipHtml() : tipHtml, e)); node.addEventListener('mouseleave', JD.hide); }
    node.addEventListener('click', e => { JD.hide(); onClick(e); });
    node.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(e); } });
    return node;
  };
  JD.bindEvent = (node, e) => JD.bind(node, () => JD.tipEvent(e), () => JD.show(e));
  JD.bindGroup = (node, title, evs) => JD.bind(node, () => JD.tipGroup(title, evs), () => JD.showGroup(title, evs));
})();
