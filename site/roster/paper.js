import { Embedder, Index, search, prompt, verify, understand, words, RULES, NOTHING, SCALE, EACH, monthName } from './rag.js';
import { art, SCENE } from './art.js';

const JD = window.JD, $ = s => document.querySelector(s), esc = JD.esc, fmt = JD.fmt, page = $('#page'), here = import.meta.url;
const get = (f, as = 'json') => fetch(new URL('../data/' + f, here), { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(f + ' ' + r.status); return r[as](); });
const link = u => /^https:\/\//.test(u) ? esc(u) : '#', plural = (n, w) => `${fmt(n)} ${n === 1 ? w : w.replace(/y$/, 'ie') + 's'}`, day = d => new Date(d + 'T00:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
const DESK = { finance: 'Banks & finance', resources: 'Mining & energy', tech: 'Tech & media', retail: 'Retail', public: 'Public sector', transport: 'Transport', manufacturing: 'Manufacturing', health: 'Health', other: 'Other' };

const STACK = ['finance', 'transport', 'public', 'retail', 'tech', 'resources', 'manufacturing', 'health', 'other'];      // the order the section inks were checked in
let H, corpus, answers, score, HI, PIX = { photos: {}, stories: {}, scenes: {} }, byId = {};
/* ── small pieces ───────────────────────────────────────────────────────────────────────────── */
const head = e => { const h = H.items[e.id]; return h && h.by === 'model' ? h.headline : JD.headline(h ? h.headline : e.sources[0].title); };
const story = e => `#/story/${e.id}`;
const byline = e => { const h = H.items[e.id]; return !h || h.by !== 'model' ? `Headline from ${esc(h && h.outlet || e.sources[0].publisher)}` : `Headline by ${esc(H.model)}`; };
const about = e => e.jobs ? `${fmt(e.jobs)} jobs` : 'No figure given';
const outlets = e => { const p = [...new Set(e.sources.map(s => s.publisher))]; return p.length > 3 ? `${p.slice(0, 3).join(', ')} and ${p.length - 3} more` : p.join(', ').replace(/, ([^,]*)$/, ' and $1'); };
const quotes = (e, n) => { const seen = [], w = t => new Set(words(t)); for (const s of e.sources) { const a = w(s.title); if (!seen.some(x => { const b = w(x.title); return [...a].filter(k => b.has(k)).length / Math.min(a.size, b.size) > .6; })) seen.push(s); if (seen.length === n) break; } return seen; };
const lead = e => (H.items[e.id] || {}).standfirst || `${e.jobs ? `${fmt(e.jobs)} jobs are affected, going by the headlines.` : 'The headlines give no job figure.'} Covered by ${outlets(e)}.`;
const order = evs => evs.slice().sort((a, b) => (b.jobs || 0) - (a.jobs || 0) || b.sources.length - a.sources.length || (a.date < b.date ? 1 : -1));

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
const picture = (e, tall = .5) => e.jobs ? `<figure class="dots" data-d="${e.industry}" data-n="${e.jobs}" data-tall="${tall}" role="img" aria-label="${fmt(e.jobs)} dots, one for each job"><figcaption>${fmt(e.jobs)} dots, one for each job at ${esc(e.company)}.</figcaption></figure>` : '';
const inkDots = () => page.querySelectorAll('.dots[data-n]').forEach(f => dots(f, +f.dataset.n));
/* Photos of the employer where one is free to use, a drawing where none is. pipeline/pictures.py chooses both. */
const photo = e => PIX.photos[PIX.stories[e.id]], file = (f, size) => new URL(`../data/pics/${f.id}-${size}.webp`, here).href;
const image = (e, sizes, eager) => { const f = photo(e); return f ? `<img src="${file(f, 's')}" srcset="${file(f, 's')} 560w, ${file(f, 'l')} 1200w" sizes="${sizes}" alt="${esc(f.what)}" style="object-position:${f.focus}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">` : art(PIX.scenes[e.company] || SCENE[e.industry], e.id); };
const credit = f => `Photo: <a href="${link(f.page)}" target="_blank" rel="noopener">${esc(f.by)}</a>, ${f.licurl ? `<a href="${link(f.licurl)}" target="_blank" rel="noopener">${esc(f.lic)}</a>` : esc(f.lic)}`;
const caption = (e, long) => { const f = photo(e); return f ? `${long ? `${esc(f.what)}${f.year ? `, ${f.year}` : ''}. ` : ''}${credit(f)}` : 'Illustration, drawn by the daily build.'; };
const thumb = e => `<a class="thumb" data-d="${e.industry}" href="${story(e)}" tabindex="-1" aria-hidden="true">${image(e, '150px').replace(/alt="[^"]*"/, 'alt=""')}</a>`;
const big = e => `<figure class="shot big" data-d="${e.industry}"><div class="pane">${image(e, '(max-width:1000px) 100vw, 880px', true)}${e.jobs ? `<b class="count">${fmt(e.jobs)}<small>jobs</small></b>` : ''}</div><figcaption>${caption(e, true)}</figcaption></figure>`;
const chip = e => `<span class="chip" data-d="${e.industry}">${esc(e.company)}</span>`, stamps = e => e.themes.map(t => `<span class="stamp">${esc(t)}</span>`).join('');
const ink = d => { const m = $('.mast'); if (d && d !== 'other') m.dataset.d = d; else delete m.dataset.d; };

const item = e => `<article data-d="${e.industry}"><figure class="shot"><a class="pane" href="${story(e)}" tabindex="-1" aria-hidden="true">${image(e, '(max-width:640px) 100vw, 300px')}<span class="tag">${esc(e.company)}</span></a><figcaption>${caption(e)}</figcaption></figure><h3><a href="${story(e)}">${esc(head(e))}</a></h3><p><span class="fig">${about(e)}</span> ${esc((H.items[e.id] || {}).standfirst || `Covered by ${outlets(e)}.`)}</p><div class="by">${byline(e)}</div></article>`;
const bars = (rows, text) => { const m = Math.max(...rows.map(r => r.v)); return rows.map(r => `<a class="bar" href="${r.href}"${r.d ? ` data-d="${r.d}" style="--bar:var(--c)"` : ''}><span>${esc(r.name)}</span><i style="width:${Math.max(1.5, 100 * r.v / m)}%"></i><span>${text(r.v)}</span></a>`).join(''); };

/* ── pages ──────────────────────────────────────────────────────────────────────────────────── */
function front(month) {
  const evs = order(JD.ev(month)), i = JD.all.indexOf(month), before = JD.all.slice(0, i).reverse().find(m => JD.ev(m).length);
  const [top, ...rest] = evs, sub = rest.filter(e => e.jobs || e.sources.length > 1), main = sub.slice(0, 3), more = sub.length >= 7 ? sub.slice(3, 7) : [], brief = rest.filter(e => !main.includes(e) && !more.includes(e)), room = main.length ? 7 : 4;
  const ind = JD.byInd(evs).filter(g => g.jobs).sort((a, b) => b.jobs - a.jobs), wages = HI.by('wage').filter(r => r.wage != null);
  const stat = JD.emp(month) || JD.latest;
  ink(top.industry);
  page.innerHTML = `<div class="front">
    <section class="splash" data-d="${top.industry}">${big(top)}<h1><a href="${story(top)}">${esc(head(top))}</a></h1>
      <div class="cols"><div><div class="kick">${chip(top)} ${esc(monthName(month))} ${stamps(top)}</div><p class="stand">${esc(lead(top))}</p><div class="by">${byline(top)}</div><ul class="said">${quotes(top, 3).map(s => `<li>“${esc(JD.headline(s.title))}”<span class="u">${esc(s.publisher)}, ${day(s.date)}</span></li>`).join('')}</ul></div>${picture(top)}</div>${main.length ? `<div class="four three">${main.map(item).join('')}</div>` : ''}</section>
    <aside class="brief"><h2 class="label">In brief</h2><div class="items">${brief.slice(0, room).map(e => `<article>${thumb(e)}<h3><a href="${story(e)}">${esc(head(e))}</a></h3><div class="by">${esc(e.company)}. ${byline(e)}</div></article>`).join('') || '<p>Nothing else this month.</p>'}${brief.length > room ? `<article class="all"><a class="u" href="#/month/${month}">All ${evs.length} stories from ${esc(monthName(month))}</a></article>` : ''}</div></aside>
    ${more.length ? `<section class="row four wrap">${more.map(item).join('')}</section>` : ''}
    <section class="row nums band"><div><h3>${esc(monthName(month))}: jobs in announced cuts</h3>${ind.length ? bars(ind.map(g => ({ name: DESK[g.k], v: g.jobs, d: g.k, href: '#/section/' + g.k })), fmt) : '<p>No figures were reported.</p>'}</div>
      <div><h3>Unemployment, ${stat.unemployment_rate.toFixed(1)}% in ${esc(monthName(stat.month))}</h3><div id="un"></div></div>
      <div><h3>Pay rises, year to ${esc(JD.qq(HI.latest.wages))}</h3>${bars(wages.slice(0, 7).map(r => ({ name: r.tiny, v: r.wage, href: '#/ask/' + encodeURIComponent('Where are wages rising fastest?') })), v => v.toFixed(1) + '%')}</div></section>
    ${before ? `<section class="row" data-d="${order(JD.ev(before))[0].industry}"><h2 class="label">From the ${esc(monthName(before))} issue</h2><div class="four wrap">${order(JD.ev(before)).slice(0, 4).map(item).join('')}</div></section>` : ''}
    <section class="row issues"><h2 class="label">Back issues</h2><p class="u">Jobs in announced cuts, by month and section. Select a month to open its front page.</p><div class="key">${STACK.filter(k => JD.events.some(e => e.industry === k && e.jobs)).map(k => `<span data-d="${k}"><i></i>${DESK[k]}</span>`).join('')}</div><div id="iss"></div></section></div>`;
  inkDots(); line($('#un'), JD.series.filter(s => s.month <= stat.month).slice(-25).map(s => [s.month, s.unemployment_rate])); issues($('#iss'), month);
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
      if (s > 38) k.append(JD.svg('text', { x: i * s + s / 2, y: base - bh - 6, 'text-anchor': 'middle' }, fmt(n)));
      JD.bind(k, () => JD.tipGroup(monthName(m), evs).replace('Click to list the companies', 'Click to open this issue'), () => { location.hash = '#/' + m; }); k.setAttribute('aria-label', `${monthName(m)}: ${fmt(n)} jobs in ${evs.length} announcements`); g.append(k);
    });
    box.replaceChildren(g);
  });
}
const list = (title, sub, evs, d) => { const ranked = order(evs), top = ranked.find(photo) || ranked[0]; d = d || top.industry; ink(d); page.innerHTML = `<div class="top band" data-d="${d}"><div><h1>${esc(title)}</h1><p>${sub}</p></div><figure class="shot"><div class="pane">${image(top, '380px', true)}<span class="tag">${esc(top.company)}</span></div><figcaption>${caption(top)}</figcaption></figure></div><section class="list">${evs.map(e => `<article data-d="${e.industry}">${thumb(e)}<div><div class="kick" style="margin:0 0 4px">${chip(e)} ${esc(monthName(e.month))}</div><h3><a href="${story(e)}">${esc(head(e))}</a></h3><div class="by">${byline(e)}</div></div><span class="fig">${about(e)}</span></article>`).join('')}</section>`; };
const tally = evs => `${plural(evs.length, 'announcement')}, ${evs.filter(e => e.jobs).length} with a job figure, adding up to ${fmt(JD.jobs(evs))} jobs.`;

function read(e) {
  const same = order(JD.events.filter(x => x.company === e.company && x !== e)).sort((a, b) => a.month < b.month ? 1 : -1), near = order(JD.events.filter(x => x.industry === e.industry && x.company !== e.company && x.month <= e.month)).sort((a, b) => a.month < b.month ? 1 : -1).slice(0, 4), h = H.items[e.id] || {}, L = e.links || {}, N = { website: 'Website', asx: 'ASX announcements', linkedin: 'LinkedIn', x: 'X', newsroom: 'Newsroom' };
  const row = x => `<article>${thumb(x)}<h3><a href="${story(x)}">${esc(head(x))}</a></h3><div class="by">${esc(x.company)}, ${esc(monthName(x.month))}. ${about(x)}</div></article>`;
  ink(e.industry);
  page.innerHTML = `<div class="story" data-d="${e.industry}"><article><div class="kick">${chip(e)} ${esc(monthName(e.month))} ${stamps(e)}</div><h1>${esc(head(e))}</h1>${big(e)}
    <p class="stand" style="margin-top:16px">${esc(lead(e))}</p>
    <div class="by">${h.by === 'model' ? `Headline${h.standfirst ? ' and summary' : ''} written by ${esc(H.model)}, a local language model, from the ${plural(e.sources.length, 'report')} below, then checked against them.` : `This is the headline ${esc(h.outlet || e.sources[0].publisher)} ran. ${h.waiting ? 'The local model has not written one yet.' : 'The local model’s versions did not pass the fact check.'}`}</div>
    <dl class="facts"><dt>Jobs</dt><dd>${about(e)}${e.jobs_note && e.jobs ? ` (${esc(e.jobs_note)})` : ''}</dd><dt>Industry</dt><dd><a href="#/section/${e.industry}">${esc(JD.IND[e.industry])}</a></dd>${e.themes.length ? `<dt>Themes</dt><dd>${e.themes.map(esc).join(', ')}</dd>` : ''}${Object.keys(L).length ? `<dt>Official</dt><dd>${Object.keys(L).map(k => `<a href="${link(L[k])}" target="_blank" rel="noopener">${N[k] || esc(k)}</a>`).join(', ')}</dd>` : ''}</dl>
    <a class="go" href="#/ask/${encodeURIComponent(`What is happening at ${e.company.replace(/ \(.*/, '')}?`)}">Ask the paper about ${esc(e.company.replace(/ \(.*/, ''))}</a>
    <h2 class="label" style="margin-top:20px">What was reported</h2><ol class="clips">${e.sources.slice().sort((a, b) => a.date < b.date ? -1 : 1).map(s => `<li><a href="${link(s.url)}" target="_blank" rel="noopener">${esc(JD.headline(s.title))}</a><div class="u">${esc(s.publisher)}, ${day(s.date)}</div></li>`).join('')}</ol></article>
    <aside>${picture(e, .62)}${same.length ? `<div class="brief"><h2 class="label">More on ${esc(e.company)}</h2>${same.slice(0, 6).map(row).join('')}</div>` : ''}<div class="brief"><h2 class="label">Also in ${esc(DESK[e.industry].toLowerCase().replace(/^./, c => c.toUpperCase()))}</h2>${near.map(row).join('')}</div></aside></div>`;
  inkDots();
}

/* ── the search desk ────────────────────────────────────────────────────────────────────────── */
let index, embedder, loading, ansVec;
async function ready() {      // passages first (fast), then the embedding model (38 MB, kept by the browser)
  if (!index) { const [c, v] = await Promise.all([corpus || get('corpus.json'), get('vectors.bin', 'arrayBuffer')]); corpus = c; index = new Index(c, new Int8Array(v)); c.chunks.forEach(x => byId[x.id] = x); }
  loading = loading || (async () => {
    const at = f => new URL('./model/' + f, here).href, ort = await import(at('ort.wasm.bundle.min.mjs'));
    ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = { wasm: at('ort-wasm-simd-threaded.wasm') }; ort.env.logLevel = 'error';
    const [m, v, a] = await Promise.all([fetch(at('minilm-q8.onnx')).then(r => r.arrayBuffer()), fetch(at('vocab.txt')).then(r => r.text()), get('answers.bin', 'arrayBuffer')]);
    ansVec = new Int8Array(a); embedder = new Embedder(ort, await ort.InferenceSession.create(m), v);
  })();
  loading.catch(() => { });
}
const plain = q => q.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
/* A written answer is reused only for the same question, or one that means nearly the same and asks for the same employer, month, year, industry and theme. */
async function written(q) {
  const same = answers.answers.find(a => plain(a.q) === plain(q)); if (same) return { a: same, near: [] };
  const v = await embedder.embed(q), ask = x => { const u = understand(x, corpus, index.names); return JSON.stringify([u.employers.slice().sort(), u.month, u.year, u.industry, u.themes, u.wantsStats]); }, mine = ask(q);
  const near = answers.answers.map((a, i) => { let s = 0; for (let j = 0; j < 384; j++) s += v[j] * ansVec[i * 384 + j] / SCALE; return { a, s }; }).filter(x => x.s > .5).sort((x, y) => y.s - x.s), hit = near.find(x => x.s >= .8 && ask(x.a.q) === mine);
  return { a: hit ? hit.a : null, near: near.slice(0, 3).map(x => x.a.q) };
}
const chips = u => [...u.employers.map(c => ['employer', c]), u.month && ['month', monthName(u.month)], u.year && ['year', u.year], u.industry && ['industry', DESK[u.industry]], ...u.themes.map(t => ['theme', t]), u.wantsTotal && ['wants', 'a total or ranking'], u.wantsStats && !u.employers.length && ['wants', 'hiring and pay figures']].filter(Boolean).map(([k, v]) => `${k} <b>${esc(v)}</b>`).join('  ');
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
  const t = ++turn; $('#q').value = q; page.innerHTML = `<div class="ask"><div><h1>${esc(q)}</h1><p class="read" id="say">Searching the records…</p></div></div>`; document.title = `${q} · The Daily Roster`;
  try { await ready(); } catch { page.innerHTML = '<p class="wait">The records did not load. Check your connection and search again.</p>'; return; }
  if (t !== turn) return;
  const quick = answers.answers.find(a => plain(a.q) === plain(q));
  if (!quick && !embedder) { show(q, await search(index, null, q, { dense: false }), null, true); }
  else if (quick && !embedder) { show(q, await search(index, null, q, { dense: false }), quick, true); }
  let ok = true; try { await loading; } catch { ok = false; }
  if (t !== turn) return;
  if (!ok) { show(q, await search(index, null, q, { dense: false }), quick, false, true); return; }
  const r = await search(index, embedder, q), { a, near } = await written(q); if (t === turn) show(q, r, a, false, false, near);
}
function show(q, r, a, partial, failed, near = []) {
  const cards = a ? a.hits.map(id => byId[id]) : r.hits.map(h => h.chunk), nothing = !a && !partial && !failed && !r.enough, other = a && plain(a.q) !== plain(q), say = a ? a.say : [];
  const step = (n, t) => `<li><b>${n}</b><span>${t}</span></li>`, ms = n => { const x = r.ms.find(m => m[0] === n); return x ? `${x[1] < 1 ? '<1' : Math.round(x[1])} ms` : ''; };
  page.innerHTML = `<div class="ask"><section><h1>${esc(q)}</h1>${chips(r.understood) ? `<p class="read">Read as: ${chips(r.understood)}</p>` : ''}
    <div class="answer" id="ans" aria-live="polite">${a ? cited(a.say) : nothing ? `<p class="none">Nothing in the records is close to that question. The paper covers Australian job cuts since ${esc(monthName(corpus.first))}, plus official figures on jobs, vacancies and pay.</p>` : `<p class="none">${partial ? 'Loading the search model (38 MB, first visit only). These are the closest keyword matches so far.' : `No answer has been written for this question yet. ${cards.length > 1 ? 'The records that match it best are beside it' : 'The record that matches it best is beside it'}, with the matching words marked.`}</p>`}</div>
    ${a ? `<div class="by">${other ? `Written for the question “${esc(a.q)}”. ` : ''}Answer written by ${esc(answers.model)} from the ${plural(cards.length, 'passage')} shown.${a.refused ? ` ${plural(a.refused, 'sentence')} the sources did not support ${a.refused === 1 ? 'was' : 'were'} left out.` : ' Every sentence passed the source check.'}</div>` : ''}
    ${!a && !nothing && near.length ? `<p class="read">Already answered: ${near.map(x => `<a href="#/ask/${encodeURIComponent(x)}">${esc(x)}</a>`).join(' &nbsp; ')}</p>` : ''}
    <div id="own"></div>
    <div class="trail"><h2 style="font-size:24px">How this was found</h2><ol>
      ${step('Understood', `${r.filters.length ? `Narrowed ${fmt(r.total)} passages to ${fmt(r.pool)} by ${r.filters.map(f => f.replace('employers', 'employer')).join(' and ')}` : `Searched all ${fmt(r.total)} passages`}.`)}
      ${step('Search by meaning', failed ? 'The search model did not load, so this search used keywords only.' : partial ? 'Waiting for the model.' : `${r.dense.length} ${r.dense.length === 1 ? 'match' : 'matches'}, best score ${r.best.toFixed(2)}. ${ms('embed')} to read the question.`)}
      ${step('Search by words', `${r.sparse.length} ${r.sparse.length === 1 ? 'match' : 'matches'}.`)}
      ${step('Merge', `${r.lists.length} rankings into one, best ${r.hits.length} kept. ${r.lists.includes('scope') ? 'Round-ups of what you asked about got an extra vote. ' : ''}${ms('search')}.`)}
      ${step('Answer', a ? `${esc(answers.model)}, written ahead of time in ${Math.round(a.ms / 1000)} seconds: ${fmt(a.in)} tokens read, ${fmt(a.out)} written.` : 'None written for this question.')}
      ${a ? step('Check', `${a.say.length} of ${a.say.length + a.refused} sentences backed by the source they cite.`) : ''}</ol></div></section>
    <aside aria-label="Sources">${nothing ? '' : cards.map((c, i) => { const by = say.filter(s => s.cites.includes(i + 1)).map(s => s.text); return [a && !by.length, card(c, i + 1, q, by, a && !by.length)]; }).sort((x, y) => x[0] - y[0]).map(x => x[1]).join('')}</aside></div>`;
  wire(); if (!partial && !nothing && !(a && !other)) own(q, r);
}
function wire() {
  const on = (n, go) => { page.querySelectorAll('.card,.cite').forEach(x => x.classList.remove('on')); const c = $('#s' + n); if (!c) return; c.classList.add('on'); page.querySelectorAll(`.cite[data-n="${n}"]`).forEach(x => x.classList.add('on')); if (go) c.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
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
  const pc = x => Math.round(100 * x) + '%', c = corpus, last = score.rows.at(-1), wait = Object.values(H.items).filter(h => h.waiting).length;
  page.innerHTML = `<div class="how"><h1>How this paper is made</h1><p>No journalist works here. Each morning a script collects reports about job cuts, groups them into announcements, and hands them to an open language model that runs inside the project’s own daily build. The headlines and answers are written without sending anything to an AI company.</p>
    <video controls playsinline preload="metadata" poster="how.jpg" src="how.mp4"></video>
    <h2>The headlines</h2><p>${esc(H.model)} has written ${fmt(H.written)} of the ${fmt(H.written + H.outlet)} headlines. It sees only the headlines other outlets ran, because full articles are not in the database. Before one is printed, code checks that every number and every word of substance comes from those reports, that “may” has not become “will”, that a number the outlets disagree on is left out, and that it is not a copy. It gets three tries. If none passes, the paper prints an outlet’s own headline and says whose it is.${wait ? ` ${plural(wait, 'story')} still ${wait === 1 ? 'waits' : 'wait'} for the model.` : ''}</p>
    <h2>The pictures</h2><p>${(n => n ? `${fmt(n)} of the ${fmt(JD.events.length)} stories carry a photo of the employer, its buildings or its equipment. The photos come from Wikimedia Commons, under licences that allow reuse, and each one is credited. They are file photos: none shows the job cuts themselves. For the rest, the` : 'The')(JD.events.filter(photo).length)} build draws a scene in the section’s colour and labels it an illustration. No picture is made by an image model.${Object.keys(PIX.photos).length ? ' <a href="#/pictures">All photo credits</a>.' : ''}</p>
    <h2>The search desk</h2><p>${fmt(c.collected)} collected articles led to ${fmt(c.relevant)} relevant reports and ${fmt(c.announcements)} announcements. Those become ${fmt(c.chunks.length)} short passages, including round-ups whose totals are added by code. Your question is compared with all of them twice, by meaning and by words, inside your browser. ${esc(answers.model)} wrote answers ahead of time for ${answers.answers.length} likely questions. For any other question you get the matching passages, and you can connect a model on your own computer to write the answer.</p>
    <p>Every sentence in an answer must name its source, and the figures, names and job counts in it must be in that source. ${fmt(answers.refused)} of the ${fmt(answers.sentences)} sentences the model wrote failed that check and were left out.</p>
    <h2>How well search works</h2><p>The score is how often the right passage is among the top ${score.top}, over ${score.questions} test questions.</p>
    <table><thead><tr><th>Search method</th><th>In the top ${score.top}</th><th>Ranked first</th></tr></thead><tbody>${score.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${pc(r.hit)}</td><td>${pc(r.first)}</td></tr>`).join('')}</tbody></table>
    <p>The search was adjusted using those questions, so ${pc(last.hit)} flatters it. On ${score.fresh.questions} further questions it was not adjusted to, it found the right passage for ${score.fresh.hit}.</p>
    <h2>What it cannot do</h2><p>The records hold headlines and dates, not full articles, so reasons and details are only as good as the headlines. Many announcements give no job figure, so totals are too low. The check catches wrong numbers and names, but it cannot catch every wrong inference, so open the sources before relying on an answer.</p></div>`;
}

function credits() {
  ink(); const used = Object.values(PIX.photos).sort((a, b) => a.what < b.what ? -1 : 1);
  page.innerHTML = `<div class="how" style="max-width:none"><h1>Photo credits</h1><p>${plural(used.length, 'photo')} from Wikimedia Commons, cropped and resized for this paper. Each stays under the licence shown.</p><ul class="credits">${used.map(f => `<li><span class="thumb"><img src="${file(f, 's')}" alt="" loading="lazy" style="object-position:${f.focus}"></span>${esc(f.what)}${f.year ? `, ${f.year}` : ''}.<br>${credit(f)}</li>`).join('')}</ul></div>`;
}

/* ── routes ─────────────────────────────────────────────────────────────────────────────────── */
function route() {
  const [, a = '', b = ''] = (location.hash || '#/').split('/'), last = JD.all.filter(m => JD.ev(m).length).at(-1); document.title = 'The Daily Roster · Australian job cuts and hiring'; JD.hide && JD.hide(); if (a !== 'ask') { turn++; $('#q').value = ''; }
  let e, arg = b; try { arg = decodeURIComponent(location.hash.split('/').slice(2).join('/')); } catch { }
  if (a === 'story' && (e = JD.events.find(x => x.id === b))) read(e);
  else if (a === 'section' && DESK[b]) list(DESK[b], tally(JD.events.filter(x => x.industry === b)), JD.events.filter(x => x.industry === b).reverse(), b);
  else if (a === 'month' && JD.ev(b).length) list(monthName(b), tally(JD.ev(b)), order(JD.ev(b)));
  else if (a === 'ask' && arg) ask(arg.slice(0, 300));
  else if (a === 'how') { ink(); how(); }
  else if (a === 'pictures') credits();
  else front(JD.ev(a).length ? a : last);
  $('#sections').innerHTML = [['#/', 'Front page'], ...Object.keys(DESK).filter(k => JD.events.some(x => x.industry === k)).map(k => ['#/section/' + k, DESK[k], k])].map(([h, t, d]) => `<a href="${h}"${d ? ` data-d="${d}"` : ''}${(location.hash || '#/') === h ? ' aria-current="page"' : ''}>${esc(t)}</a>`).join('');
  $('#tries').hidden = a === 'ask';
}
(async () => {
  try {
    const got = await Promise.all([JD.load(), JD.loadHire(), get('headlines.json'), get('answers.json'), get('search-score.json'), get('corpus.json'), get('pictures.json').catch(() => PIX)]);
    [, HI, H, answers, score, corpus, PIX] = got;
  } catch (e) { page.innerHTML = '<p class="wait">The paper did not load. Refresh the page to try again.</p>'; throw e; }
  const now = JD.all.filter(m => JD.ev(m).length).at(-1), evs = JD.ev(now), d = new Date(JD.ann.updated);
  $('#today').textContent = d.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('#earL').innerHTML = `<b>${fmt(JD.jobs(evs))}</b>jobs in ${plural(evs.length, 'announcement')} so far in ${esc(monthName(now))}`;
  $('#earR').innerHTML = `<b>${JD.latest.unemployment_rate.toFixed(1)}%</b>unemployment in ${esc(monthName(JD.latest.month))}, seasonally adjusted`;
  $('#tries').innerHTML = answers.answers.filter(a => a.show).slice(1, 7).map(a => `<a href="#/ask/${encodeURIComponent(a.q)}">${esc(a.q)}</a>`).join('');
  $('#foot').innerHTML = `<div class="ribbon" aria-hidden="true">${STACK.map(k => `<i data-d="${k}"></i>`).join('')}</div><p>Headlines link to the original reports. ${JD.stamp.replace(/^./, c => c.toUpperCase())}. Job figures are the ones most often reported, and many announcements give none. Employment figures: Australian Bureau of Statistics.</p><p>Headlines and answers written by ${esc(H.model)}, an open language model run locally inside the daily build. ${Object.keys(PIX.photos).length ? 'Photos from <a href="#/pictures">Wikimedia Commons</a>.' : 'Illustrations drawn by the daily build.'} <a href="#/how">How this paper is made</a>.</p>`;
  const go = q => { q = q.trim(); if (q) { const h = '#/ask/' + encodeURIComponent(q); if (location.hash === h) ask(q); else location.hash = h; } };
  $('#desk').onsubmit = e => { e.preventDefault(); go($('#q').value); }; $('#q').addEventListener('focus', () => ready().catch(() => { }), { once: true });
  /* a picture that fails to load is asked for once more */
  addEventListener('error', e => { const i = e.target; if (i.tagName !== 'IMG' || i.dataset.again) return; i.dataset.again = 1; setTimeout(() => { i.src = i.src.split('?')[0] + '?2'; if (i.srcset) i.srcset = i.srcset.replaceAll('.webp', '.webp?2'); }, 1200); }, true);
  addEventListener('hashchange', () => { route(); scrollTo(0, 0); page.focus({ preventScroll: true }); }); route();
})();
