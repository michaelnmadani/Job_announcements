import { Embedder, Index, search, prompt, verify, understand, sum, the, words, RULES, NOTHING, SCALE, monthName } from './rag.js';
import { art, SCENE } from './art.js';

const JD = window.JD, $ = s => document.querySelector(s), esc = JD.esc, fmt = JD.fmt, page = $('#page'), here = import.meta.url;
const get = (f, as = 'json') => fetch(new URL('../data/' + f, here), { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(f + ' ' + r.status); return r[as](); });
const link = u => /^https:\/\//.test(u) ? esc(u) : '#', plural = (n, w) => `${fmt(n)} ${n === 1 ? w : w.replace(/y$/, 'ie') + 's'}`, day = d => new Date(d + 'T00:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
const DESK = { finance: 'Banks & finance', resources: 'Mining & energy', tech: 'Tech & media', retail: 'Retail', public: 'Public sector', transport: 'Transport', manufacturing: 'Manufacturing', health: 'Health', other: 'Other' };

const STACK = ['finance', 'transport', 'public', 'retail', 'tech', 'resources', 'manufacturing', 'health', 'other'];      // the order the section inks were checked in
let H, ED, FIX, GONE, corpus, answers, score, HI, PIX = { photos: {}, stories: {}, scenes: {} }, byId = {};
/* ── small pieces ───────────────────────────────────────────────────────────────────────────── */
const head = e => { const h = H.items[e.id]; return h && h.by === 'model' ? h.headline : JD.headline(h ? h.headline : e.sources[0].title); };
const story = e => `#/story/${e.id}`, firm = c => `#/employer/${encodeURIComponent(c)}`, short = c => c.replace(/ \(.*/, ''), cap = t => t.replace(/^./, c => c.toUpperCase());
const pubs = e => [...new Set(e.sources.map(s => s.publisher))];
const byline = e => { const h = H.items[e.id] || {}, p = pubs(e), who = h.by === 'model' ? p[0] : h.outlet || p[0]; return `${esc(who)}${p.length > 1 ? ` and ${plural(p.length - 1, 'other')}` : ''}, ${day(e.date)}. ${h.by === 'model' ? 'Headline by AI' : ''}`; };
/* what is known about the number; only confirmed Australian cuts are counted */
const LOOSE = { at_risk: 'at risk', worldwide: 'worldwide', tip: 'jobs reported' }, SAID = { averted: 'saved', reversed: 'reversed', denied: 'denied', follow_up: 'counted earlier' };
const about = e => e.jobs ? `${fmt(e.jobs)} jobs` : e.reported && (LOOSE[e.status] || SAID[e.status]) ? `${fmt(e.reported)} ${LOOSE[e.status] || SAID[e.status]}` : /^(hundreds|thousands|dozens)$/.test(e.jobs_note) ? `${cap(e.jobs_note)} of jobs` : 'No figure given';
const STAMP = { at_risk: ['At risk', 'Not confirmed as cut, and not in our total'], denied: ['Denied', 'The employer denies it. Not in our total'], reversed: ['Reversed', 'The employer dropped the plan. Not in our total'], averted: ['Saved', 'The jobs were at risk and have been saved. Not in our total'], tip: ['Single source', 'Reported by one newsletter only. Not in our total'], worldwide: ['Worldwide figure', 'The Australian share is not known. Not in our total'], follow_up: ['Follow-up', 'Continues an earlier story whose jobs are already counted'] };
const stampOf = e => STAMP[e.status] ? `<span class="stamp st" title="${STAMP[e.status][1]}">${STAMP[e.status][0]}</span>` : '';
const outlets = e => { const p = pubs(e); return p.length > 3 ? `${p.slice(0, 3).join(', ')} and ${p.length - 3} more` : p.join(', ').replace(/, ([^,]*)$/, ' and $1'); };
const quotes = (e, n) => { const seen = [], w = t => new Set(words(t)); for (const s of e.sources) { const a = w(s.title); if (!seen.some(x => { const b = w(x.title); return [...a].filter(k => b.has(k)).length / Math.min(a.size, b.size) > .6; })) seen.push(s); if (seen.length === n) break; } return seen; };
const lead = e => (H.items[e.id] || {}).standfirst || `${e.jobs ? `${fmt(e.jobs)} jobs are affected, going by the headlines.` : STAMP[e.status] ? `${STAMP[e.status][1].split('. ')[0]}.` : /^(hundreds|thousands|dozens)$/.test(e.jobs_note) ? `${cap(e.jobs_note)} of jobs are affected, but no exact figure was given.` : 'The headlines give no job figure.'} Covered by ${outlets(e)}.`;
const order = evs => evs.slice().sort((a, b) => (b.jobs || 0) - (a.jobs || 0) || b.sources.length - a.sources.length || (a.date < b.date ? 1 : -1));
const newest = evs => evs.slice().sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : (b.jobs || 0) - (a.jobs || 0));
const E = id => JD.events.find(e => e.id === id), pick = ids => ids.map(E).filter(Boolean);
const sydney = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
const clock = t => new Date(t).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).replace(/ at |, (?=\d+:)/, ', ');
const weekday = d => new Date(d + 'T00:00:00').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
const REPO = 'https://github.com/michaelnmadani/Job_announcements/issues/new', page_of = e => new URL(`./story/${e.id}/`, here).href;
const report = e => `${REPO}?title=${encodeURIComponent('Error in the paper' + (e ? `: ${short(e.company)}, ${monthName(e.month)}` : ''))}&body=${encodeURIComponent(`What is wrong:\n\n\nWhere it can be checked (a link helps):\n\n${e ? `\nStory: ${head(e)}\n${page_of(e)}` : ''}`)}`;

/* The picture: one dot for every job, inked unevenly like newsprint. */
function dots(fig, n) {
  const cv = document.createElement('canvas'); fig.prepend(cv);
  JD.responsive(fig, w => {
    const h = Math.round(w * (fig.dataset.tall || .62)), k = devicePixelRatio || 1; cv.width = w * k; cv.height = h * k; const c = cv.getContext('2d'); c.scale(k, k);
    let cols = Math.max(1, Math.round(Math.sqrt(n * w / h))); while (Math.ceil(n / cols) * (w / cols) > h) cols++;
    const s = w / cols, rows = Math.ceil(n / cols), top = h - rows * s; let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    c.fillStyle = getComputedStyle(fig).getPropertyValue('--c');
    for (let i = 0; i < n; i++) { const x = i % cols, y = Math.floor(i / cols); c.beginPath(); c.arc((x + .5) * s, top + (y + .5) * s, s * (.27 + .15 * rnd()), 0, 7); c.fill(); }
  });
}
const picture = (e, tall = .5) => e.jobs ? `<figure class="dots" data-d="${e.industry}" data-n="${e.jobs}" data-tall="${tall}"><figcaption>${fmt(e.jobs)} dots, one for each job at ${esc(e.company)}.</figcaption></figure>` : '';
const inkDots = () => page.querySelectorAll('.dots[data-n]').forEach(f => dots(f, +f.dataset.n));
/* Photos of the employer where one is free to use, a drawing where none is. pipeline/pictures.py chooses both. */
const photo = e => PIX.photos[PIX.stories[e.id]], file = (f, size) => new URL(`../data/pics/${f.id}-${size}.webp`, here).href;
const image = (e, sizes, eager) => { const f = photo(e); return f ? `<img src="${file(f, 's')}" srcset="${file(f, 's')} 560w, ${file(f, 'l')} 1200w" sizes="${sizes}" alt="${esc(f.what)}" style="object-position:${f.focus}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">` : art(PIX.scenes[e.company] || SCENE[e.industry], e.id); };
const credit = f => `Photo: <a href="${link(f.page)}" target="_blank" rel="noopener">${esc(f.by)}</a>, ${f.licurl ? `<a href="${link(f.licurl)}" target="_blank" rel="noopener">${esc(f.lic)}</a>` : esc(f.lic)}`;
const caption = (e, long) => { const f = photo(e); return f ? `${long ? `${esc(f.what)}${f.year ? `, ${f.year}` : ''}. ` : ''}${credit(f)}` : 'Illustration, drawn by the daily build.'; };
const thumb = e => `<a class="thumb" data-d="${e.industry}" href="${story(e)}" tabindex="-1" aria-hidden="true">${image(e, '150px').replace(/alt="[^"]*"/, 'alt=""')}</a>`;
const big = e => `<figure class="shot big" data-d="${e.industry}"><div class="pane">${image(e, '(max-width:1000px) 100vw, 880px', true)}${e.jobs || (e.reported && LOOSE[e.status]) ? `<b class="count">${fmt(e.jobs || e.reported)}<small>${e.jobs ? 'jobs' : e.status === 'tip' ? 'jobs, by one source' : 'jobs ' + LOOSE[e.status]}</small></b>` : ''}</div><figcaption>${caption(e, true)}</figcaption></figure>`;
const chip = e => `<a class="chip" data-d="${e.industry}" href="${firm(e.company)}">${esc(e.company)}</a>`, stamps = e => stampOf(e) + e.themes.map(t => `<span class="stamp">${esc(t)}</span>`).join('');
const ink = d => { const m = $('.mast'); if (d && d !== 'other') m.dataset.d = d; else delete m.dataset.d; };

const item = e => `<article data-d="${e.industry}"><figure class="shot"><a class="pane" href="${story(e)}" tabindex="-1" aria-hidden="true">${image(e, '(max-width:640px) 100vw, 300px')}<span class="tag">${esc(e.company)}</span></a><figcaption>${caption(e)}</figcaption></figure><h3><a href="${story(e)}">${esc(head(e))}</a></h3><p><span class="fig">${about(e)}</span> ${stampOf(e)} ${esc((H.items[e.id] || {}).standfirst || (pubs(e).length > 1 ? `Covered by ${outlets(e)}.` : ''))}</p><div class="by">${byline(e)}</div></article>`;
const bars = (rows, text) => { const m = Math.max(...rows.map(r => r.v)); return rows.map(r => `<a class="bar" href="${r.href}"${r.d ? ` data-d="${r.d}" style="--bar:var(--c)"` : ''}><span>${esc(r.name)}</span><i style="width:${Math.max(1.5, 100 * r.v / m)}%"></i><span>${text(r.v)}</span></a>`).join(''); };

/* ── pages ──────────────────────────────────────────────────────────────────────────────────── */
/* Today's paper holds the latest stories, whatever month they fall in. A back issue holds one month. */
function front() {
  const [top, ...rest] = pick(ED.front), month30 = pick(ED.days30.ids), prev = JD.all.filter(m => JD.ev(m).length && m < ED.date.slice(0, 7)).at(-1);
  sheet({ top, rest, fresh: fresh(), more: `<a class="u" href="#/${(JD.ev(ED.date.slice(0, 7)).length ? ED.date.slice(0, 7) : prev)}">Every story from ${esc(monthName(JD.ev(ED.date.slice(0, 7)).length ? ED.date.slice(0, 7) : prev))}</a>`, span: 'Past 30 days', evs: month30, stat: JD.latest,
    below: `<section class="row">${fixes(3)}</section>${prev ? `<section class="row" data-d="${order(JD.ev(prev))[0].industry}"><h2 class="label"><a href="#/${prev}">Biggest cuts of ${esc(monthName(prev))}</a></h2><div class="four wrap">${order(JD.ev(prev).filter(e => !ED.front.includes(e.id))).slice(0, 4).map(item).join('')}</div></section>` : ''}`, now: null });
}
function issue(month) {
  const ms = JD.all.filter(m => JD.ev(m).length), i = ms.indexOf(month), evs = JD.ev(month), [top, ...rest] = order(evs), go = (m, t, cls) => m ? `<a class="${cls}" href="#/${m}">${t.replace('*', esc(monthName(m)))}</a>` : '<span></span>';
  document.title = `${monthName(month)} · The Daily Roster`;
  sheet({ top, rest, fresh: `<nav class="turn" aria-label="Back issues">${go(ms[i - 1], '← *', 'prev')}<b>${esc(monthName(month))} issue</b>${go(ms[i + 1], '* →', 'next')}</nav>`, more: rest.length > 14 ? `<a class="u" href="#/month/${month}">All ${evs.length} stories from ${esc(monthName(month))}</a>` : '', span: monthName(month), evs, stat: JD.emp(month) || JD.latest, below: '', now: month });
}
function sheet({ top, rest, fresh, more: all, span, evs, stat, below, now }) {
  const strong = order(rest).filter(e => e.jobs || e.sources.length > 1 || e.status !== 'tip'), main = strong.slice(0, 3), more = strong.length >= 7 ? strong.slice(3, 7) : [], brief = rest.filter(e => !main.includes(e) && !more.includes(e)), room = main.length ? 7 : 4;
  const ind = JD.byInd(evs).filter(g => g.jobs).sort((a, b) => b.jobs - a.jobs), wages = HI.by('wage').filter(r => r.wage != null), risk = evs.filter(e => e.status === 'at_risk' && e.reported);
  ink(top.industry);
  page.innerHTML = `${fresh}<div class="front">
    <section class="splash" data-d="${top.industry}"><div class="kick">${chip(top)} ${day(top.date)} ${stamps(top)}</div><h1><a href="${story(top)}">${esc(head(top))}</a></h1>${big(top)}
      <div class="cols"><div><p class="stand">${esc(lead(top))}</p><div class="by">${byline(top)}</div><ul class="said">${quotes(top, 3).map(s => `<li>“${esc(JD.headline(s.title))}”<span class="u">${esc(s.publisher)}, ${day(s.date)}</span></li>`).join('')}</ul></div>${picture(top)}</div>${main.length ? `<h2 class="sr">More stories</h2><div class="four three">${main.map(item).join('')}</div>` : ''}</section>
    <aside class="brief"><h2 class="label">In brief</h2><div class="items">${brief.slice(0, room).map(e => `<article>${thumb(e)}<h3><a href="${story(e)}">${esc(head(e))}</a></h3><div class="by">${stampOf(e)} ${byline(e)}</div></article>`).join('') || '<p class="u">There are no other stories.</p>'}${all ? `<article class="all">${all}</article>` : ''}</div>${helpBox()}</aside>
    ${more.length ? `<section class="row four wrap">${more.map(item).join('')}</section>` : ''}
    <section class="row nums band"><div><h3>${esc(span)}: jobs in announced cuts</h3>${ind.length ? bars(ind.map(g => ({ name: DESK[g.k], v: g.jobs, d: g.k, href: '#/section/' + g.k })), fmt) : `<p>${plural(evs.length, 'announcement')}, none with a job figure.</p>`}${risk.length ? `<p class="aside">Not counted: ${fmt(JD.jobs(risk.map(e => ({ jobs: e.reported }))))} more jobs at risk at ${risk.map(e => `<a href="${story(e)}">${esc(short(e.company))}</a>`).join(', ')}.</p>` : ''}</div>
      <div><h3>Unemployment, ${stat.unemployment_rate.toFixed(1)}% in ${esc(monthName(stat.month))}</h3><div id="un"></div></div>
      <div><h3>Pay rises, year to ${esc(JD.qq(HI.latest.wages))}</h3>${bars(wages.slice(0, 7).map(r => ({ name: r.tiny, v: r.wage, href: '#/ask/' + encodeURIComponent('Where are wages rising fastest?') })), v => v.toFixed(1) + '%')}</div></section>
    ${below}
    <section class="row issues"><h2 class="label">Back issues</h2><div class="pickm"><p class="u">Jobs in announced cuts, by month and section. Select a column to open that month.</p><label class="u">Open a month <select id="mon"><option value="">Choose</option>${JD.all.filter(m => JD.ev(m).length).reverse().map(m => `<option value="${m}"${m === now ? ' selected' : ''}>${esc(monthName(m))}, ${JD.jobs(JD.ev(m)) ? `${fmt(JD.jobs(JD.ev(m)))} jobs` : 'no figures'}</option>`).join('')}</select></label></div><div class="key">${STACK.filter(k => JD.events.some(e => e.industry === k && e.jobs)).map(k => `<span data-d="${k}"><i></i>${DESK[k]}</span>`).join('')}</div><div id="iss"></div></section></div>`;
  $('#mon').onchange = e => { if (e.target.value) location.hash = '#/' + e.target.value; };
  inkDots(); line($('#un'), JD.series.filter(s => s.month <= stat.month).slice(-25).map(s => [s.month, s.unemployment_rate])); issues($('#iss'), now);
}
/* New since yesterday. It says so when nothing is new, and when the news could not be collected. */
function fresh() {
  const now = sydney(), n = ED.news, late = !n.finished || Date.now() - new Date(n.finished) > 30 * 36e5, link1 = e => `<a href="${story(e)}">${esc(head(e))}</a>`, neu = pick(ED.new), mov = ED.moving.map(m => ({ e: E(m.id), n: m.reports })).filter(m => m.e), today = ED.date === now, ago = e => (new Date(ED.date) - new Date(e.date)) / 864e5 > 1.5 ? ` <span class="u">reported ${day(e.date).replace(/ \d{4}$/, '')}</span>` : '';
  const last = pick(ED.last_new.ids);
  return `<section class="fresh band" aria-label="New since yesterday"><div><h2>${neu.length ? (today ? 'New in today’s paper' : `New on ${weekday(ED.date)}`) : late ? 'No update' : 'Nothing new'}</h2>${neu.length ? `<ul>${neu.map(e => `<li>${link1(e)}${ago(e)}</li>`).join('')}</ul>` : `<p>${late ? '' : `No new cuts ${today ? 'today' : `on ${weekday(ED.date)}`}. `}The last new ${last.length === 1 ? 'story' : 'stories'} ran on ${weekday(ED.last_new.date)}: ${last.slice(0, 3).map(link1).join('; ')}.</p>`}
    ${mov.length ? `<p class="also">Also moving: ${mov.slice(0, 4).map(m => `<a href="${story(m.e)}">${esc(short(m.e.company))}</a> (${plural(m.n, 'new report')})`).join(', ')}.</p>` : ''}</div>
    <p class="u${late || n.failed ? ' warn' : ''}">${late ? `No new reports could be collected since ${n.finished ? clock(n.finished) : 'this edition was built'}, Sydney time, so this page may be missing news.` : n.failed ? `The latest news search did not finish (${n.answered} of ${n.searches} searches answered), so something may be missing. The last full search was on ${clock(n.finished)}, Sydney time.` : `News last checked on ${clock(n.finished)}, Sydney time.`}</p></section>`;
}
function line(box, pts) {
  JD.responsive(box, w => {
    const h = 176, x = i => 2 + (w - 44) * i / (pts.length - 1), v = pts.map(p => p[1]), lo = Math.floor(Math.min(...v) * 2) / 2, hi = Math.ceil(Math.max(...v) * 2) / 2, y = k => 12 + (h - 40) * (hi - k) / (hi - lo || 1), g = JD.svg('svg', { width: w, height: h, role: 'img', 'aria-label': `Unemployment rate from ${pts[0][1]}% to ${v.at(-1)}%` });
    for (const k of [lo, hi]) { g.append(JD.svg('line', { x1: 0, x2: w - 40, y1: y(k), y2: y(k), stroke: '#ffffff40' }), JD.svg('text', { x: w - 34, y: y(k) + 4 }, k.toFixed(1) + '%')); }
    g.append(JD.svg('path', { d: 'M' + pts.map((p, i) => x(i).toFixed(1) + ',' + y(p[1]).toFixed(1)).join('L'), fill: 'none', stroke: 'var(--hi)', 'stroke-width': 3, 'stroke-linejoin': 'round' }), JD.svg('circle', { cx: x(pts.length - 1), cy: y(v.at(-1)), r: 5.5, fill: 'var(--hi)' }));
    g.append(JD.svg('text', { x: 0, y: h - 6 }, JD.ml(pts[0][0], true)), JD.svg('text', { x: w - 40, y: h - 6, 'text-anchor': 'end' }, JD.ml(pts.at(-1)[0], true)));
    pts.forEach((p, i) => { const r = JD.svg('rect', { x: x(i) - (w - 44) / pts.length / 2, y: 0, width: (w - 44) / pts.length, height: h, fill: 'transparent' }); r.addEventListener('pointermove', e => JD.tip(`<b>${p[1].toFixed(1)}%</b><div class="jd-m">${esc(monthName(p[0]))}, seasonally adjusted</div>`, e)); r.addEventListener('pointerleave', JD.hide); g.append(r); });
    box.replaceChildren(g);
  });
}
/* one column, a slice for each section, with a gap of paper between them */
function pile(evs, x, base, w, h, n) {
  if (!n) return [JD.svg('rect', { x, y: base - 2, width: w, height: 2, fill: 'var(--rule)' })];
  let y = base; return STACK.map(k => [k, JD.jobs(evs.filter(e => e.industry === k))]).filter(r => r[1]).map(([k, v]) => { const t = h * v / n; y -= t; const b = JD.svg('rect', { class: 'b', x, y, width: w, height: Math.max(1, t - 1.5), fill: 'var(--c)' }); b.dataset.d = k; return b; });
}
function issues(box, now) {
  const ms = JD.all.filter(m => JD.ev(m).length), top = Math.max(...ms.map(m => JD.jobs(JD.ev(m))));
  JD.responsive(box, w => {
    const h = 190, s = w / ms.length, g = JD.svg('svg', { width: w, height: h, role: 'group', 'aria-label': 'Back issues' }), base = h - 38;
    ms.forEach((m, i) => {
      const evs = JD.ev(m), n = JD.jobs(evs), bh = Math.max(2, (base - 24) * n / top), k = JD.svg('g');
      k.append(JD.svg('rect', { x: i * s, y: 0, width: s, height: h, fill: 'transparent' }), ...pile(evs, i * s + 2, base, s - 4, bh, n));
      if (m === now) k.append(JD.svg('rect', { class: 'now', x: i * s + 2, y: h - 4, width: s - 4, height: 4 }));
      const t = JD.svg('text', { x: i * s + s / 2, y: base + 16, 'text-anchor': 'middle' }, JD.mon(m)); if (s < 30 && i % 3) t.style.display = 'none'; k.append(t);
      if (!i || m.endsWith('-01')) k.append(JD.svg('text', { x: i * s + s / 2, y: base + 32, 'text-anchor': i ? 'middle' : 'start', style: 'font-weight:700' }, m.slice(0, 4)));
      if (s > 38) k.append(JD.svg('text', { x: i * s + s / 2, y: base - bh - 6, 'text-anchor': 'middle' }, n ? fmt(n) : 'none'));
      JD.bind(k, () => JD.tipGroup(monthName(m), evs).replace('Click to list the companies', 'Click to open this issue'), () => { location.hash = '#/' + m; }); k.setAttribute('aria-label', `${monthName(m)}: ${n ? `${fmt(n)} jobs` : 'no job figures'} in ${plural(evs.length, 'announcement')}`); g.append(k);
    });
    box.replaceChildren(g);
  });
}
const rowOf = e => `<article data-d="${e.industry}">${thumb(e)}<div><div class="kick" style="margin:0 0 4px">${chip(e)} ${day(e.date)} ${stampOf(e)}</div><h3><a href="${story(e)}">${esc(head(e))}</a></h3><div class="by">${byline(e)}</div></div><span class="fig">${about(e)}</span></article>`;
const list = (title, sub, evs, d) => { const ranked = order(evs), top = ranked.find(photo) || ranked[0]; d = d || top.industry; ink(d); document.title = `${title} · The Daily Roster`; page.innerHTML = `<div class="top band" data-d="${d}"><div><h1>${esc(title)}</h1><p>${sub}</p></div><figure class="shot"><div class="pane">${image(top, '380px', true)}<span class="tag">${esc(top.company)}</span></div><figcaption>${caption(top)}</figcaption></figure></div><section class="list">${evs.map(rowOf).join('')}</section>`; };
const tally = evs => { const f = evs.filter(e => e.jobs).length, risk = evs.filter(e => e.status === 'at_risk' && e.reported).reduce((a, e) => a + e.reported, 0); return `${plural(evs.length, 'announcement')}, ${f ? `${f} with a job figure, adding up to ${fmt(JD.jobs(evs))} jobs` : 'none with a job figure'}.${risk ? ` Another ${fmt(risk)} jobs are at risk and not counted.` : ''}`; };

const clip = s => `<li><a href="${link(s.url)}" target="_blank" rel="noopener">${esc(JD.headline(s.title))}</a><div class="u">${esc(s.publisher)}, ${day(s.date)}</div></li>`;
const clips = list => { const s = list.slice().sort((a, b) => a.date < b.date ? -1 : 1), n = s.length > 11 ? 8 : s.length; return `<ol class="clips">${s.slice(0, n).map(clip).join('')}</ol>${s.length > n ? `<details class="rest"><summary>${s.length - n} later reports, to ${day(s.at(-1).date)}</summary><ol class="clips">${s.slice(n).map(clip).join('')}</ol></details>` : ''}`; };
function read(e, note) {
  const same = newest(JD.events.filter(x => x.company === e.company && x !== e)), near = newest(JD.events.filter(x => x.industry === e.industry && x.company !== e.company && x.date <= e.date)).slice(0, 4), h = H.items[e.id] || {}, L = e.links || {}, N = { website: 'Website', asx: 'ASX announcements', linkedin: 'LinkedIn', x: 'X', newsroom: 'Newsroom' }, st = STAMP[e.status];
  const row = x => `<article>${thumb(x)}<h3><a href="${story(x)}">${esc(head(x))}</a></h3><div class="by">${esc(x.company)}, ${esc(monthName(x.month))}. ${about(x)} ${stampOf(x)}</div></article>`;
  ink(e.industry); document.title = `${head(e)} · The Daily Roster`;
  page.innerHTML = `<div class="story" data-d="${e.industry}"><article>${note ? `<p class="notice">${note}</p>` : ''}<div class="kick">${chip(e)} ${day(e.date)} ${stamps(e)}</div><h1>${esc(head(e))}</h1>${big(e)}
    <p class="stand" style="margin-top:16px">${esc(lead(e))}</p>${e.update ? `<p class="notice"><b>What happened next.</b> ${esc(e.update.text)} <a href="${link(e.update.url)}" target="_blank" rel="noopener">${esc(e.update.publisher)}, ${day(e.update.date)}</a></p>` : ''}${(e.corrections || []).map(c => `<p class="notice"><b>Correction, ${day(c.date)}.</b> ${esc(c.text)}</p>`).join('')}
    <div class="by">${h.by === 'model' ? `Headline${h.standfirst ? ' and summary' : ''} written by ${esc(H.model)}, a local language model, from the ${plural(e.sources.length, 'report')} below, then checked against them.` : `This is the headline ${esc(h.outlet || e.sources[0].publisher)} ran. ${h.waiting ? 'The local model has not written one yet.' : h.careful ? 'Stories about a dispute or a denial always run under an outlet’s own headline.' : 'The local model’s versions did not pass the fact check.'}`}</div>
    <div class="acts"><button class="go" type="button" id="share">Share this story</button><a href="${firm(e.company)}">${same.length ? `All ${same.length + 1} stories on ${esc(short(e.company))}` : `More on ${esc(short(e.company))}`}</a>${same.length ? `<a href="#/ask/${encodeURIComponent(`What is happening at ${the(short(e.company))}?`)}">Ask the paper about ${esc(short(e.company))}</a>` : ''}<a href="${esc(report(e))}" target="_blank" rel="noopener">Report an error</a><span id="shared" class="u" role="status"></span></div>
    <dl class="facts"><dt>Jobs</dt><dd>${about(e)}${e.jobs_note && e.jobs ? ` (${esc(e.jobs_note)})` : ''}${st ? `. ${st[1]}.` : ''}</dd><dt>Industry</dt><dd><a href="#/section/${e.industry}">${esc(JD.IND[e.industry])}</a></dd>${e.themes.length ? `<dt>Themes</dt><dd>${e.themes.map(esc).join(', ')}</dd>` : ''}${e.ai === 'denied' || e.ai === 'disputed' ? `<dt>AI</dt><dd>${e.ai === 'denied' ? 'The employer says AI is not the reason.' : 'Headlines link the cuts to AI. The employer says they are not about AI.'}</dd>` : ''}${Object.keys(L).length ? `<dt>Official</dt><dd>${Object.keys(L).map(k => `<a href="${link(L[k])}" target="_blank" rel="noopener">${N[k] || esc(k)}</a>`).join(', ')}</dd>` : ''}</dl>
    <h2 class="label" style="margin-top:20px">What was reported</h2>${clips(e.sources)}</article>
    <aside>${picture(e, .62)}${same.length ? `<div class="brief"><h2 class="label">More on ${esc(short(e.company))}</h2>${same.slice(0, 6).map(row).join('')}<article class="all"><a class="u" href="${firm(e.company)}">Full timeline</a></article></div>` : ''}<div class="side">${helpBox(true)}</div><div class="brief"><h2 class="label">Also in ${esc(DESK[e.industry].toLowerCase().replace(/^./, c => c.toUpperCase()))}</h2>${near.map(row).join('')}</div></aside></div>`;
  inkDots();
  $('#share').onclick = async () => { const url = page_of(e), say = t => { $('#shared').textContent = t; }; try { if (navigator.share && matchMedia('(pointer:coarse)').matches) await navigator.share({ title: head(e), url }); else { await navigator.clipboard.writeText(url); say('Link copied.'); } } catch (x) { if (x.name !== 'AbortError') say(url); } };
}

/* one employer, newest first, with the running total */
function employer(c) {
  const evs = newest(JD.events.filter(e => e.company === c)), ind = evs[0].industry, L = evs.find(e => Object.keys(e.links || {}).length)?.links || {}, N = { website: 'Website', asx: 'ASX announcements', linkedin: 'LinkedIn', x: 'X', newsroom: 'Newsroom' }; let sum = JD.jobs(evs);
  const top = order(evs).find(photo) || evs[0]; ink(ind); document.title = `${c} · The Daily Roster`;
  page.innerHTML = `<div class="top band" data-d="${ind}"><div><h1>${esc(c)}</h1><p>${tally(evs)} Since ${esc(monthName(JD.events[0].month))}.</p><p class="acts">${evs.length > 1 ? `<a href="#/ask/${encodeURIComponent(`What is happening at ${the(short(c))}?`)}">Ask the paper about ${esc(short(c))}</a>` : ''}<a href="#/section/${ind}">${esc(DESK[ind])}</a>${Object.keys(L).map(k => `<a href="${link(L[k])}" target="_blank" rel="noopener">${N[k] || esc(k)}</a>`).join('')}<a href="#/employers">All employers</a></p></div><figure class="shot"><div class="pane">${image(top, '380px', true)}</div><figcaption>${caption(top)}</figcaption></figure></div>
    <ol class="line" data-d="${ind}">${evs.map(e => { const t = sum; sum -= e.jobs || 0; return `<li><div class="when"><b>${day(e.date)}</b><span>${JD.jobs(evs) ? `${fmt(t)} so far` : ''}</span></div><div><h2><a href="${story(e)}">${esc(head(e))}</a></h2><p><span class="fig">${about(e)}</span> ${stamps(e)}</p>${e.update ? `<p class="next">${esc(e.update.text)}</p>` : ''}<div class="by">${byline(e)}</div></div></li>`; }).join('')}</ol>`;
}
function employers() {
  const by = {}; JD.events.forEach(e => (by[e.company] = by[e.company] || []).push(e)); ink(); document.title = 'Employers · The Daily Roster';
  const all = Object.entries(by).sort((a, b) => a[0].toLowerCase() < b[0].toLowerCase() ? -1 : 1);
  page.innerHTML = `<div class="how" style="max-width:none"><h1>Employers in the records</h1><p>${plural(all.length, 'employer')} since ${esc(monthName(JD.events[0].month))}. Totals count confirmed Australian cuts that came with a figure.</p><ul class="az">${all.map(([c, v]) => `<li data-d="${v[0].industry}"><a href="${firm(c)}">${esc(c)}</a><span>${JD.jobs(v) ? fmt(JD.jobs(v)) + ' jobs' : plural(v.length, 'story')}</span></li>`).join('')}</ul></div>`;
}

/* ── help, corrections, the week ────────────────────────────────────────────────────────────── */
const HELP = [['Redundancy pay', 'https://www.fairwork.gov.au/ending-employment/redundancy/redundancy-pay', 'Fair Work Ombudsman', 'Most permanent staff with at least a year of service are owed 4 to 16 weeks of pay, depending on how long they have worked there. Employers with fewer than 15 staff usually do not have to pay it.'],
  ['If the employer has collapsed', 'https://www.dewr.gov.au/fair-entitlements-guarantee/claimants/making-feg-claim', 'Fair Entitlements Guarantee', 'If the employer is in liquidation or bankrupt, the government can cover unpaid wages, leave and redundancy pay, but not super. Claim within 12 months. Hotline: 1300 135 040.'],
  ['Unfair dismissal', 'https://www.fwc.gov.au/job-loss-or-dismissal/unfair-dismissal/process-unfair-dismissal-claims', 'Fair Work Commission', 'If you think it was not a real redundancy, you have 21 days from the dismissal to apply.'],
  ['Finding work', 'https://www.workforceaustralia.gov.au/individuals/coaching/assistance/retrenched-workers', 'Workforce Australia', 'Free help is open to retrenched workers from three months before they finish to six months after. Call 1800 805 260.'],
  ['Tax on the payout', 'https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/employment-termination-payments', 'Australian Taxation Office', 'In a genuine redundancy in 2026–27, the first $13,598 plus $6,801 for each full year of service is tax free.']];
const helpBox = () => `<section class="helpbox"><h2 class="label">If you are losing your job</h2><ul>${HELP.slice(0, 4).map(h => `<li><a href="${h[1]}" target="_blank" rel="noopener">${h[0]}</a> <span class="u">${h[2]}</span></li>`).join('')}</ul><a class="u" href="#/help">What each one covers</a></section>`;
function help() {
  ink(); document.title = 'If you are losing your job · The Daily Roster';
  page.innerHTML = `<div class="how"><h1>If you are losing your job</h1><p>Where to check what you are owed and who can help. All of these are official Australian services, and free.</p>${HELP.map(h => `<h2>${h[0]}</h2><p>${h[3]}</p><p><a class="go" href="${h[1]}" target="_blank" rel="noopener">${h[2]}</a></p>`).join('')}<h2>Before you sign anything</h2><p>Your award, enterprise agreement or contract may give you more than these minimums. If you are in a union, it can check this for you. The Fair Work Ombudsman’s Infoline is 13 13 94.</p><p class="u">General information, not legal or financial advice. Amounts and time limits were checked on 27 December 2026 and can change, so rely on the official page.</p></div>`;
}
const fixItem = c => `<li><b>${day(c.date)}, ${c.id && E(c.id) ? `<a href="#/story/${c.id}">${esc(c.company)}</a>` : esc(c.company)}</b> ${esc(c.text)}</li>`;
const fixes = n => `<section class="fixes"><h2 class="label">Corrections</h2>${FIX.items.length ? `<ul>${FIX.items.slice(0, n).map(fixItem).join('')}</ul><a class="u" href="#/corrections">All ${plural(FIX.items.length, 'correction')}</a>` : '<p class="u">None so far.</p>'}</section>`;
function corrections() {
  ink(); document.title = 'Corrections · The Daily Roster';
  page.innerHTML = `<div class="how"><h1>Corrections</h1><p>When the paper gets something wrong, the record is fixed and the mistake is listed here. Code reads the headlines and can misread them, so please tell us what you find.</p><p><a class="go" href="${esc(report())}" target="_blank" rel="noopener">Report an error</a> <span class="u">Opens a form on GitHub, which needs a free account. What you write there is public.</span></p><ul class="fixlist">${FIX.items.map(fixItem).join('')}</ul></div>`;
}
function week() {
  const evs = pick(ED.week.ids), title = 'The week in job cuts', span = `${weekday(ED.week.from)} to ${weekday(ED.week.to)}`;
  if (evs.length) return list(title, `${span}. ${tally(evs)}`, evs);
  ink(); document.title = `${title} · The Daily Roster`; page.innerHTML = `<div class="how"><h1>${title}</h1><p>No new cuts were reported from ${span}. <a href="#/">See the latest stories</a>.</p></div>`;
}

/* ── the search desk ────────────────────────────────────────────────────────────────────────── */
let index, embedder, loading, ansVec;
async function ready() {      // the passages: enough for keyword search, sums and answers written ahead
  if (!index) { const [c, v] = await Promise.all([corpus || get('corpus.json'), get('vectors.bin', 'arrayBuffer')]); corpus = c; index = new Index(c, new Int8Array(v)); c.chunks.forEach(x => byId[x.id] = x); }
}
/* The model that reads questions by meaning: 38 MB, fetched the first time it is needed and then kept on this device. */
async function kept(url, as) {
  try { const box = await caches.open('roster-model-1'); let r = await box.match(url); if (!r) { r = await fetch(url); if (!r.ok) throw new Error(url); await box.put(url, r.clone()); } return r[as](); }
  catch { const r = await fetch(url); if (!r.ok) throw new Error(url); return r[as](); }
}
function model() {
  loading = loading || (async () => {
    const at = f => new URL('./model/' + f, here).href, ort = await import(at('ort.wasm.bundle.min.mjs'));
    const [m, w, v, a] = await Promise.all([kept(at('minilm-q8.onnx'), 'arrayBuffer'), kept(at('ort-wasm-simd-threaded.wasm'), 'arrayBuffer'), kept(at('vocab.txt'), 'text'), get('answers.bin', 'arrayBuffer')]);
    ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = { wasm: at('ort-wasm-simd-threaded.wasm') }; ort.env.wasm.wasmBinary = w; ort.env.logLevel = 'error';
    ansVec = new Int8Array(a); embedder = new Embedder(ort, await ort.InferenceSession.create(m), v);
  })();
  loading.catch(() => { loading = null; }); return loading;
}
const plain = q => q.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
/* A written answer is shown only for the question it was written for. For any other, the nearest ones are offered as links. */
const written = q => answers.answers.find(a => plain(a.q) === plain(q));
async function nearby(q) {
  const v = await embedder.embed(q);
  return answers.answers.map((a, i) => { let s = 0; for (let j = 0; j < 384; j++) s += v[j] * ansVec[i * 384 + j] / SCALE; return { q: a.q, s }; }).filter(x => x.s > .5).sort((x, y) => y.s - x.s).slice(0, 3).map(x => x.q);
}
const chips = u => [...u.employers.map(c => ['employer', c]), u.month && ['month', monthName(u.month)], u.year && ['year', u.year], u.when && ['time', u.when.label.replace(/^in /, '')], u.place && ['place', u.place], u.industry && ['industry', DESK[u.industry]], ...u.themes.map(t => ['theme', t]), u.wantsTotal && ['wants', 'a total or ranking'], u.wantsStats && !u.employers.length && ['wants', 'hiring and pay figures']].filter(Boolean).map(([k, v]) => `${k} <b>${esc(v)}</b>`).join('  ');
/* Evidence: with an answer, mark the figures and names it used; without one, mark the reader's own words. */
const rxEsc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mark = (t, q, say) => {
  if (!say.length) {
    const want = new Set(words(q).filter(w => !['cut', 'redund', 'work', 'staff'].includes(w)));
    return esc(t).split(/(&\w+;|[\p{L}\p{N}][\p{L}\p{N},.’'-]*%?)/u).map((w, i) => { const x = w.replace(/[.,]+$/, ''); return i % 2 && !w.startsWith('&') && want.has(words(x)[0]) ? `<mark>${x}</mark>${w.slice(x.length)}` : w; }).join('');
  }
  const said = say.join(' ').replace(/\[\d+\]/g, ''), nums = [...new Set((said.match(/\d[\d,.]*\d%?|\d%?/g) || []).filter(n => !/^20\d\d$/.test(n)))];
  let rest = said; const who = new Set();      // whole names only, longest first, so "University" alone is never marked
  for (const [a, c] of index.names) { const rx = new RegExp(`(?<![\\w-])${rxEsc(a)}(?![\\w-])${/^(Seven|Nine)$/.test(a) ? '(?! [a-z])' : ''}`, 'g'); if (rx.test(rest)) { who.add(c); rest = rest.replace(rx, ' '); } }
  const names = index.names.filter(([, c]) => who.has(c)).map(([a]) => rxEsc(a)), any = [...names.map(a => `(?<![\\w-])${a}(?![\\w-])`), ...nums.map(n => `(?<![\\d.,])${rxEsc(n)}(?![\\d%]|[.,]\\d)`)];
  return any.length ? t.split(new RegExp(`(${any.join('|')})`)).map((x, i) => i % 2 ? `<mark>${esc(x)}</mark>` : esc(x)).join('') : esc(t);
};
const card = (c, n, q, say, spare) => { const t = c.event ? `<a href="#/story/${c.event}">${esc(c.title)}</a>` : esc(c.title); const e = JD.events.find(x => x.id === c.event) || JD.events.filter(x => x.company === c.company).at(-1), d = e ? e.industry : DESK[c.id.slice(2)] ? c.id.slice(2) : ''; return `<article class="card${spare ? ' spare' : ''}" id="s${n}"${d ? ` data-d="${d}"` : ''}>${e ? thumb(e) : ''}<h3><i>${n}</i><span>${t}</span></h3><p>${spare ? esc(c.text) : mark(c.text, q, say)}</p><div class="u">${spare ? 'Read by the model, not used in the answer. ' : ''}${c.event ? `<a href="#/story/${c.event}">Open the story</a>` : c.kind === 'round-up' ? 'Round-up: totals added by code, not by a language model.' : 'Official statistics, Australian Bureau of Statistics.'}</div></article>`; };
const cited = say => say.map(s => `<p>${esc(s.text).replace(/\s*((?:\[\d+\]\s*)+)([.!?])?/g, (_, c, dot) => (dot || '') + c.replace(/\[(\d+)\]\s*/g, ' <button class="cite" type="button" data-n="$1" aria-label="Source $1">$1</button>'))}</p>`).join('');

let turn = 0;
async function ask(q) {
  const t = ++turn; $('#q').value = q; page.innerHTML = `<div class="ask"><section><h1>${esc(q)}</h1><p class="read" id="say">Searching the records…</p></section></div>`; document.title = `${q} · The Daily Roster`; ink();
  try { await ready(); } catch { page.innerHTML = '<p class="wait">The records did not load. Check your connection and search again.</p>'; return; }
  if (t !== turn) return;
  const total = sum(q, corpus, index.names);      // a sum, or what is new: code answers from the records
  if (total) return show(q, { understood: total.u }, { say: total.say, hits: total.hits, code: true, list: total.list });
  const done = written(q);
  if (done) return show(q, await search(index, null, q, { dense: false }), done);
  show(q, await search(index, null, q, { dense: false }), null, 'wait');
  let ok = true; try { await model(); } catch { ok = false; }
  if (t !== turn) return;
  if (!ok) return show(q, await search(index, null, q, { dense: false }), null, 'failed');
  const r = await search(index, embedder, q), near = await nearby(q); if (t === turn) show(q, r, null, '', near);
}
function show(q, r, a, state = '', near = []) {
  const cards = a ? a.hits.map(id => byId[id]) : r.hits.map(h => h.chunk), nothing = !a && !state && !r.enough, say = a ? a.say : [], who = r.understood.employers;
  const step = (n, t) => `<li><b>${n}</b><span>${t}</span></li>`, ms = n => { const x = (r.ms || []).find(m => m[0] === n); return x ? `${x[1] < 1 ? '<1' : Math.round(x[1])} ms` : ''; };
  const trail = a && a.code ? step('Understood', 'Every word of the question matched something the records can count or list.') + step('Answer', `${a.list ? 'Listed' : 'Added up'} by code from the announcements, at the moment you asked. No language model was used.`)
    : a ? step('Answer', `${esc(answers.model)} wrote it ahead of time in ${Math.round(a.ms / 1000)} seconds, from the ${plural(cards.length, 'passage')} shown: ${fmt(a.in)} tokens read, ${fmt(a.out)} written.`) + step('Check', `${a.say.length} of ${a.say.length + a.refused} sentences were backed by the source they cite.`)
    : step('Understood', `${r.filters.length ? `Narrowed ${fmt(r.total)} passages to ${fmt(r.pool)} by ${r.filters.map(f => ({ employers: 'employer', when: 'time' })[f] || f).join(' and ')}` : `Searched all ${fmt(r.total)} passages`}.`)
      + step('Search by meaning', state === 'failed' ? 'The search model did not load, so this search used keywords only.' : state ? 'Waiting for the model.' : `${plural(r.dense.length, 'match').replace('matchs', 'matches')}, best score ${r.best.toFixed(2)}. ${ms('embed')} to read the question.`)
      + step('Search by words', `${plural(r.sparse.length, 'match').replace('matchs', 'matches')}.`)
      + step('Merge', `${r.lists.length} rankings into one, best ${r.hits.length} kept. ${r.lists.includes('scope') ? 'Round-ups of what you asked about got an extra vote. ' : ''}${ms('search')}.`) + step('Answer', 'None written for this question.');
  page.innerHTML = `<div class="ask"><section><h1>${esc(q)}</h1>${chips(r.understood) ? `<p class="read">Read as: ${chips(r.understood)}</p>` : ''}
    <div class="answer" id="ans" aria-live="polite">${a ? cited(a.say) : nothing ? `<p class="none">Nothing in the records is close to that question. The paper covers Australian job cuts since ${esc(monthName(corpus.first))}, plus official figures on jobs, vacancies and pay.</p>` : `<p class="none">${state === 'wait' ? 'These are the closest keyword matches so far. Loading the model that searches by meaning: 38 MB the first time, then kept on this device.' : `No answer has been written for this question. ${cards.length > 1 ? 'These are the records that match it best' : 'This is the record that matches it best'}, with the matching words marked.`}</p>`}</div>
    ${a ? `<div class="by">${a.list ? 'Listed by code from the records shown, going by their headlines.' : a.code ? 'Added up by code from the records shown. It counts confirmed Australian cuts that came with a figure.' : `Answer written by ${esc(answers.model)} from the ${plural(cards.length, 'passage')} shown.${a.refused ? ` ${plural(a.refused, 'sentence')} the sources did not support ${a.refused === 1 ? 'was' : 'were'} left out.` : ' Every sentence passed the source check.'}`}</div>` : ''}
    ${who.length ? `<p class="read">${who.slice(0, 3).map(c => `<a href="${firm(c)}">All stories on ${esc(short(c))}</a>`).join(' &nbsp; ')}</p>` : ''}
    ${!a && !nothing && near.length ? `<p class="read">Already answered: ${near.map(x => `<a href="#/ask/${encodeURIComponent(x)}">${esc(x)}</a>`).join(' &nbsp; ')}</p>` : ''}
    <div id="own"></div></section>
    <aside aria-label="Sources">${nothing ? '' : '<h2 class="sr">Sources</h2>'}${nothing ? '' : cards.map((c, i) => { if (!c) return [1, '']; const by = say.filter(s => s.cites.includes(i + 1)).map(s => s.text); return [a && !by.length, card(c, i + 1, q, by, a && !by.length)]; }).sort((x, y) => x[0] - y[0]).map(x => x[1]).join('')}</aside>
    <div class="trail"><h2 style="font-size:24px">How this was found</h2><ol>${trail}</ol></div></div>`;
  wire(); if (!state && !nothing && !a) own(q, r); back();
}
function wire() {
  const on = (n, go) => { page.querySelectorAll('.card,.cite').forEach(x => x.classList.remove('on')); const c = $('#s' + n); if (!c) return; c.classList.add('on'); page.querySelectorAll(`.cite[data-n="${n}"]`).forEach(x => x.classList.add('on')); if (go) c.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); };
  page.querySelectorAll('.cite').forEach(b => { b.onclick = () => on(b.dataset.n, true); b.onpointerenter = e => { if (e.pointerType === 'mouse') on(b.dataset.n); }; });
}
/* Optional: a reader who runs a model on their own computer can have it write the answer from the same passages, under the same check. */
function own(q, r) {
  const box = $('#own'), mem = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, keep = (k, v) => { try { localStorage.setItem(k, v); } catch { } };
  box.innerHTML = `<details class="own"${mem('roster-model') ? ' open' : ''}><summary>Have a model on your own computer write an answer</summary><p>Works with any program that serves models over the OpenAI format, such as Ollama, LM Studio or llama.cpp. The question goes only to the address below. Ollama has to allow this site first: set <code>OLLAMA_ORIGINS</code> to <code>${esc(location.origin)}</code>.</p>
    <div class="field"><input id="addr" aria-label="Address of the model server" value="${esc(mem('roster-addr') || 'http://localhost:11434')}"><button type="button" id="find">Connect</button></div><div id="pick"></div><p id="note" role="status"></p></details>`;
  const note = t => { $('#note').textContent = t; }, base = () => $('#addr').value.trim().replace(/\/+$/, '').replace(/\/v1$/, '');
  $('#find').onclick = async () => {
    if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(base())) { note('Use an address on this computer, such as http://localhost:11434.'); return; }
    note('Connecting…'); let ids;
    try { ids = (await (await fetch(base() + '/v1/models', { signal: AbortSignal.timeout(8000) })).json()).data.map(m => m.id); if (!ids.length) throw 0; } catch { note('No model answered at that address. Check that the program is running and allows this site.'); return; }
    keep('roster-addr', base()); note('');
    $('#pick').innerHTML = `<div class="field"><select id="mod" aria-label="Model">${ids.map(i => `<option${i === mem('roster-model') ? ' selected' : ''}>${esc(i)}</option>`).join('')}</select><button type="button" id="write">Write the answer</button></div>`;
    $('#write').onclick = async () => {
      const model = $('#mod').value, t0 = Date.now(); keep('roster-model', model); $('#write').disabled = true; note(`${model} is reading ${r.hits.length} passages…`);
      try {
        const b = await (await fetch(base() + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(300000), body: JSON.stringify({ model, messages: [{ role: 'system', content: RULES }, { role: 'user', content: prompt(r) }], temperature: .1, max_tokens: 1200, chat_template_kwargs: { enable_thinking: false } }) })).json();
        const v = verify(b.choices[0].message.content.replace(/<think>[\s\S]*?<\/think>/, ''), r.hits, index.names, q), good = v.filter(x => x.ok);
        $('#ans').innerHTML = good.length ? good[0].none ? `<p class="none">${esc(NOTHING)}</p>` : cited(good) : '<p class="none">The model wrote nothing the sources support, so there is no answer to print.</p>';
        note(`Written by ${model} in ${Math.round((Date.now() - t0) / 1000)} seconds. ${good.length} of ${v.length} sentences passed the source check.`); wire();
      } catch { note('The model stopped before it finished. Try again.'); }
      $('#write').disabled = false;
    };
  };
}

/* ── how it is made ─────────────────────────────────────────────────────────────────────────── */
function how() {
  document.title = 'How this paper is made · The Daily Roster';
  const pc = x => Math.round(100 * x) + '%', c = corpus, last = score.rows.at(-1), wait = Object.values(H.items).filter(h => h.waiting).length;
  page.innerHTML = `<div class="how"><h1>How this paper is made</h1><p>No journalist works here. Every night a script collects reports about job cuts, groups them into announcements, and hands them to an open language model that runs inside the project’s own daily build. The headlines and answers are written without sending anything to an AI company.</p>
    <video controls playsinline preload="metadata" poster="how.jpg" src="how.mp4?v=3" aria-label="How a story gets into The Daily Roster, in six steps. A silent film; the text below covers the same steps."></video><p class="u">90 seconds, no sound. The figures in it are from the edition of 27 December 2026.</p>
    <h2>The headlines</h2><p>${esc(H.model)} has written ${fmt(H.written)} of the ${fmt(H.written + H.outlet)} headlines. It sees only the headlines other outlets ran, because full articles are not in the database. Before one is printed, code checks that every number and every word of substance comes from those reports, that “may” has not become “will”, that a number the outlets disagree on is left out, and that it is not a copy. It gets three tries. If none passes, the paper prints an outlet’s own headline and says whose it is.${wait ? ` ${plural(wait, 'story')} still ${wait === 1 ? 'waits' : 'wait'} for the model.` : ''}</p>
    <h2>The pictures</h2><p>${(n => n ? `${fmt(n)} of the ${fmt(JD.events.length)} stories carry a photo of the employer, its buildings or its equipment. The photos come from Wikimedia Commons, under licences that allow reuse, and each one is credited. They are file photos: none shows the job cuts themselves. For the rest, the` : 'The')(JD.events.filter(photo).length)} build draws a scene in the section’s colour and labels it an illustration. No picture is made by an image model.${Object.keys(PIX.photos).length ? ' <a href="#/pictures">All photo credits</a>.' : ''}</p>
    <h2>The search desk</h2><p>${fmt(c.collected)} collected articles led to ${fmt(c.relevant)} relevant reports and ${fmt(c.announcements)} announcements. Those become ${fmt(c.chunks.length)} short passages, including round-ups whose totals are added by code. Questions that ask for a number, a total or the latest news are answered by code, straight from the records. ${esc(answers.model)} wrote answers ahead of time for ${answers.answers.length} other likely questions. For anything else, your question is compared with every passage twice, by meaning and by words, inside your browser. You get the matching passages, and you can connect a model on your own computer to write the answer.</p>
    <p>Every sentence in an answer must name its source, and the figures, names and job counts in it must be in that source. ${fmt(answers.refused)} of the ${fmt(answers.sentences)} sentences the model wrote failed that check and were left out.</p>
    <h2>How well search works</h2><p>The score is how often the right passage is among the top ${score.top}, over ${score.questions} test questions.</p>
    <table><thead><tr><th>Search method</th><th>In the top ${score.top}</th><th>Ranked first</th></tr></thead><tbody>${score.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${pc(r.hit)}</td><td>${pc(r.first)}</td></tr>`).join('')}</tbody></table>
    <p>The search was adjusted using those questions, so ${pc(last.hit)} flatters it. On ${score.fresh.questions} further questions it was not adjusted to, it found the right passage for ${score.fresh.hit}.</p>
    <h2>What it cannot do</h2><p>The records hold headlines and dates, not full articles, so reasons and details are only as good as the headlines. Many announcements give no job figure, so totals are too low. Jobs at risk, worldwide figures, reports from a single newsletter, and cuts an employer has denied or dropped are shown but not counted. The check catches wrong numbers and names, but it cannot catch every wrong inference, so open the sources before relying on an answer.</p></div>`;
}

function credits() {
  document.title = 'Photo credits · The Daily Roster'; ink(); const used = Object.values(PIX.photos).sort((a, b) => a.what < b.what ? -1 : 1);
  page.innerHTML = `<div class="how" style="max-width:none"><h1>Photo credits</h1><p>${plural(used.length, 'photo')} from Wikimedia Commons, cropped and resized for this paper. Each stays under the licence shown.</p><ul class="credits">${used.map(f => `<li><span class="thumb"><img src="${file(f, 's')}" alt="" loading="lazy" style="object-position:${f.focus}"></span>${esc(f.what)}${f.year ? `, ${f.year}` : ''}.<br>${credit(f)}</li>`).join('')}</ul></div>`;
}

/* ── routes ─────────────────────────────────────────────────────────────────────────────────── */
function route() {
  const [, a = '', b = ''] = (location.hash || '#/').split('/'); document.title = 'The Daily Roster · Australian job cuts, every day'; JD.hide && JD.hide(); if (a !== 'ask') { turn++; $('#q').value = ''; }
  let e, arg = b; try { arg = decodeURIComponent(location.hash.split('/').slice(2).join('/')); } catch { }
  if (a === 'story' && (e = E(b))) read(e);
  else if (a === 'story' && GONE[b] && (e = E(GONE[b].to))) read(e, `The story you followed is now part of this one.`);
  else if (a === 'story') { ink(); page.innerHTML = `<div class="how"><h1>${GONE[b] ? 'This story has been withdrawn' : 'No story at this address'}</h1><p>${GONE[b] ? `It was about ${esc(GONE[b].company)} and ran in ${esc(monthName(GONE[b].month))}. On a second look it did not report a job cut there, or it repeated another story. <a href="#/corrections">See the corrections</a>.` : 'The link may be incomplete.'}</p><p><a class="go" href="#/">Open the front page</a></p></div>`; }
  else if (a === 'section' && DESK[b]) list(DESK[b], tally(JD.events.filter(x => x.industry === b)), newest(JD.events.filter(x => x.industry === b)), b);
  else if (a === 'month' && JD.ev(b).length) list(monthName(b), tally(JD.ev(b)), order(JD.ev(b)));
  else if (a === 'ask' && arg) ask(arg.slice(0, 300));
  else if (a === 'employer' && JD.events.some(x => x.company === arg)) employer(arg);
  else if (a === 'employers' || a === 'employer') employers();
  else if (a === 'how') { ink(); how(); }
  else if (a === 'help') help();
  else if (a === 'corrections') corrections();
  else if (a === 'week') week();
  else if (a === 'pictures') credits();
  else if (/^\d{4}-\d\d$/.test(a) && JD.ev(a).length) issue(a);
  else front();
  $('#sections').innerHTML = [['#/', 'Front page'], ['#/week', 'This week'], ...Object.keys(DESK).filter(k => k !== 'other' && JD.events.some(x => x.industry === k)).map(k => ['#/section/' + k, DESK[k], k])].map(([h, t, d]) => `<a href="${h}"${d ? ` data-d="${d}"` : ''}${(location.hash || '#/') === h ? ' aria-current="page"' : ''}>${esc(t)}</a>`).join('');
  $('#tries').hidden = a === 'ask';
}
/* Back returns to the place you left; a link starts at the top. */
history.scrollRestoration = 'manual';
const spots = (() => { try { return JSON.parse(sessionStorage.getItem('roster-spots') || '{}'); } catch { return {}; } })();
let spot = 0;
const mark_ = () => { const k = history.state && history.state.k; if (k) return k; const n = Date.now().toString(36) + Math.random().toString(36).slice(2, 5); history.replaceState({ k: n }, ''); return n; };
let here_ = mark_();
addEventListener('scroll', () => { clearTimeout(spot); spot = setTimeout(() => { spots[here_] = scrollY; try { sessionStorage.setItem('roster-spots', JSON.stringify(spots)); } catch { } }, 90); }, { passive: true });
addEventListener('click', () => { spots[here_] = scrollY; }, true);
const back = () => { const y = spots[here_]; if (y) scrollTo(0, y); };

(async () => {
  try {
    const none = { items: [] }, got = await Promise.all([JD.load(), JD.loadHire(), get('headlines.json'), get('answers.json'), get('search-score.json'), get('corpus.json'), get('edition.json'), get('pictures.json').catch(() => PIX), get('corrections.json').catch(() => none), get('retired.json').catch(() => ({}))]);
    [, HI, H, answers, score, corpus, ED, PIX, FIX, GONE] = got;
  } catch (e) { page.innerHTML = '<p class="wait">The paper did not load. Refresh the page to try again.</p>'; throw e; }
  const m30 = pick(ED.days30.ids), n30 = JD.jobs(m30);
  $('#today').textContent = new Date(ED.date + 'T00:00:00').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('#earL').innerHTML = n30 ? `<b>${fmt(n30)}</b>jobs in ${plural(m30.length, 'announcement')} in the past 30 days` : `<b>${m30.length}</b>${m30.length === 1 ? 'announcement' : 'announcements'} in the past 30 days, none with a job figure`;
  $('#earR').innerHTML = `<b>${JD.latest.unemployment_rate.toFixed(1)}%</b>unemployment in ${esc(monthName(JD.latest.month))}, seasonally adjusted`;
  const late = [...new Set(newest(JD.events).map(e => e.company))].map(c => `What is happening at ${the(short(c))}?`).filter(q => written(q)).slice(0, 2), best = answers.answers.filter(a => a.show && !late.includes(a.q)).slice(0, 3).map(a => a.q);
  $('#tries').innerHTML = ['What was announced this week?', ...late, ...best].map(q => `<a href="#/ask/${encodeURIComponent(q)}">${esc(q)}</a>`).join('');
  $('#foot').innerHTML = `<div class="ribbon" aria-hidden="true">${STACK.map(k => `<i data-d="${k}"></i>`).join('')}</div><p class="ways"><a href="#/employers">Employers A to Z</a><a href="#/help">If you are losing your job</a><a href="#/corrections">Corrections</a><a href="${esc(report())}" target="_blank" rel="noopener">Report an error</a><a href="feed.xml">RSS feed</a><a href="#/how">How this paper is made</a><a href="../">Control room</a><a href="../designs/">All layouts</a></p><p>Headlines link to the original reports. ${JD.stamp.replace(/^./, c => c.toUpperCase())}. Job figures are the ones most often reported, and many announcements give none. Employment figures: Australian Bureau of Statistics.</p><p>Headlines and answers written by ${esc(H.model)}, an open language model run locally inside the daily build. ${Object.keys(PIX.photos).length ? 'Photos from <a href="#/pictures">Wikimedia Commons</a>.' : 'Illustrations drawn by the daily build.'}</p>`;
  $('#names').innerHTML = [...new Set(JD.events.map(e => e.company))].sort().map(c => `<option value="${esc(c)}">`).join('');
  const go = q => { q = q.trim(); if (!q) return; const c = JD.events.find(e => plain(e.company) === plain(q) || plain(short(e.company)) === plain(q)), h = c ? firm(c.company) : '#/ask/' + encodeURIComponent(q); if (location.hash === h) route(); else location.hash = h; };
  $('#desk').onsubmit = e => { e.preventDefault(); $('#q').blur(); go($('#q').value); };
  /* a picture that fails to load is asked for once more */
  addEventListener('error', e => { const i = e.target; if (i.tagName !== 'IMG' || i.dataset.again) return; i.dataset.again = 1; setTimeout(() => { i.src = i.src.split('?')[0] + '?2'; if (i.srcset) i.srcset = i.srcset.replaceAll('.webp', '.webp?2'); }, 1200); }, true);
  addEventListener('hashchange', () => { clearTimeout(spot); const seen = !!(history.state && history.state.k); here_ = mark_(); route(); if (seen) back(); else { scrollTo(0, 0); page.focus({ preventScroll: true }); } }); route(); back();
})();
