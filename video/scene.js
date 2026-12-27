/* One continuous scene, drawn from the clock alone: seek(t) always gives the same picture for the same t. */
const D = window.D, X = D.story, $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)], fmt = n => Math.round(n).toLocaleString('en-AU'), esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const cl = x => Math.max(0, Math.min(1, x)), ez = x => { x = cl(x); return x < .5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2; }, out = x => 1 - (1 - cl(x)) ** 3, ramp = (l, a, b) => cl((l - a) / (b - a)), mix = (a, b, k) => a + (b - a) * k;
const show = (n, l, a, d = .5, y = 26) => { const k = out(ramp(l, a, a + d)); n.style.opacity = k; n.style.transform = `translateY(${(1 - k) * y}px)`; };
const day = d => new Date(d + 'T00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const canvas = (box, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; c.style.cssText = `width:${w}px;height:${h}px;display:block`; box.append(c); return c.getContext('2d'); };
const tick = t => `<div><span style="color:var(--green);font-weight:700">✓</span>&ensp;${t}</div>`;

const ROW = 104, feed = D.feed.map(f => ({ ...f })); feed.splice(-3, 1, { t: X.reports[0].t, p: X.reports[0].p.split(/, | and /)[0], d: X.date, mine: true });
const src = D.hits[D.say[0].cites[0] - 1], NO = D.say[0].cites[0];

const S = [
{ pill: 'Collect', dur: 8, h: 'Collect the news', p: `Every day a script gathers new reports about job cuts from news sites, unions and companies. The archive goes back to ${D.since}.`,
  html: `<div class="big" id="c1">0</div><div class="cap" style="margin:8px 0 24px">articles collected so far</div><div style="height:${ROW * 5.5}px;overflow:hidden;-webkit-mask-image:linear-gradient(transparent,#000 12%,#000 86%,transparent)"><div id="feed">${feed.map(f => `<div class="${f.mine ? 'mine' : ''}" style="height:${ROW}px;padding:10px 18px 0"><div class="news" style="font-size:36px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(f.t)}</div><div style="font-size:23px;color:var(--muted)">${esc(f.p)}, ${day(f.d)}</div></div>`).join('')}</div></div>`,
  tick(l) {
    $('#c1').textContent = fmt(D.collected * out(ramp(l, .4, 4.6))); $('#feed').style.transform = `translateY(${mix(ROW * 4, -ROW * (feed.length - 5.25), out(ramp(l, .1, 5.6)))}px)`;
    const k = ramp(l, 5.4, 6); $$('#feed>div').forEach(n => { const m = n.className === 'mine'; n.style.opacity = m ? 1 : mix(1, .3, k); if (m) { n.style.background = `rgba(241,207,134,${.16 * k})`; n.style.boxShadow = `inset 6px 0 rgba(241,207,134,${k})`; } });
  } },

{ pill: 'Sort', dur: 10.5, h: 'Sort it into stories', p: `Code keeps the articles about Australian job cuts and drops the rest. Reports of the same event are joined into one story, so its jobs are counted once.`,
  html: `<div style="display:flex;align-items:baseline;gap:20px;margin-bottom:26px"><div class="big" id="s1"></div><div class="cap" id="s1c" style="font-size:30px"></div></div><div id="dots" style="position:relative"><div id="s2" style="position:absolute;white-space:nowrap;background:var(--gold2);color:var(--ink);font:600 26px Inter;border-radius:8px;padding:8px 18px">${esc(X.company)}: ${X.n} reports, 1 story</div></div>`,
  init(n) {
    this.x = canvas($('#dots', n), 820, 650); const cols = 85, g = 820 / cols, idx = [...Array(D.collected).keys()]; for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    const keep = new Set(idx.slice(0, D.relevant)); this.d = [...Array(D.collected).keys()].map(i => ({ x: (i % cols + .5) * g, y: (Math.floor(i / cols) + .5) * g, k: keep.has(i) }));
    const seats = [], rows = Math.ceil(D.events.length / 19), swap = D.events.map((_, e) => e), spot = Math.floor(rows * .45) * 19 + 8; [swap[D.mine], swap[spot]] = [swap[spot], swap[D.mine]];
    D.events.forEach((c, e) => { const s = swap[e], cx = (s % 19 + .5) * 820 / 19, cy = (Math.floor(s / 19) + .5) * 640 / rows; if (e === D.mine) this.me = [cx, cy]; for (let i = 0; i < c; i++) { const r = 2.6 * Math.sqrt(i) * 1.1, a = i * 2.4; seats.push([cx + r * Math.cos(a), cy + r * Math.sin(a), e === D.mine]); } });
    this.d.filter(p => p.k).forEach((p, i) => { p.to = seats[i] || null; p.w = rnd() * .8; }); Object.assign($('#s2', n).style, { left: this.me[0] + 34 + 'px', top: this.me[1] - 24 + 'px' });
  },
  tick(l) {
    const c = this.x, a = ramp(l, 1.4, 2.4), f = ramp(l, 2.6, 3.6), me = ramp(l, 7.4, 8); c.clearRect(0, 0, 820, 650);
    for (const p of this.d) {
      let x = p.x, y = p.y, o = 1, r = 2.7; if (!p.k) { o = mix(.6, 0, f); if (!o) continue; c.fillStyle = `rgba(115,135,174,${o})`; }
      else { const m = ez(ramp(l, 4.4 + p.w, 5.8 + p.w)); if (p.to) { x = mix(x, p.to[0], m); y = mix(y, p.to[1], m); o = p.to[2] ? 1 : mix(1, .35, me); } else o = 1 - m; r = mix(2.7, 3.2, a); c.fillStyle = a < 1 ? `rgba(${mix(115, 241, a)},${mix(135, 207, a)},${mix(174, 134, a)},${mix(.6, 1, a)})` : `rgba(241,207,134,${o})`; }
      c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
    }
    if (me) { c.strokeStyle = `rgba(241,207,134,${me})`; c.lineWidth = 3; c.beginPath(); c.arc(...this.me, mix(60, 20, out(me)), 0, 7); c.stroke(); } $('#s2').style.opacity = ramp(l, 7.7, 8.2);
    $('#s1').textContent = fmt(l < 1.8 ? D.collected : l < 5 ? mix(D.collected, D.relevant, out(ramp(l, 1.8, 3))) : mix(D.relevant, D.events.length, out(ramp(l, 5, 6.4)))); $('#s1c').textContent = l < 1.8 ? 'articles, one dot each' : l < 3 ? 'checking what each is about' : l < 5 ? 'about Australian job cuts' : l < 6.4 ? 'joining reports of the same event' : 'stories';
  } },

{ pill: 'Write', dur: 12, h: 'Write the headline, check it, add a photo', p: `${X.model}, an open model, writes the headline inside the daily build. Code checks it against the reports, then adds a photo that is free to reuse, or a drawing.`,
  html: `<div class="cap" style="margin-bottom:10px">What the reports said</div><div id="reps">${X.reports.map(r => `<div style="border-top:1px solid var(--line);padding:9px 0 10px"><div class="news" style="font-size:32px;font-weight:500;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.t)}</div><div style="font-size:22px;color:var(--muted)">${esc(r.p)}</div></div>`).join('')}</div>
    <div id="sheet" style="background:#fdfdfb;color:#16181a;border-radius:6px;padding:22px 26px 20px;margin-top:20px;display:grid;grid-template-columns:1fr 290px;gap:26px;align-items:center"><div><div style="display:inline-block;font:600 22px Inter;background:#dd1c78;color:#fff;padding:3px 12px;border-radius:3px;margin-bottom:12px">${esc(X.company)}</div><div class="news" id="hl" style="font-size:50px;line-height:1.06;min-height:212px"></div><div style="font-size:22px;color:#4d5357;margin-top:8px">Headline by ${esc(X.model)}</div></div><div id="ph"><div style="height:250px;overflow:hidden;border-radius:4px"><img src="${X.pic.src}" style="width:100%;height:100%;object-fit:cover;object-position:${X.pic.focus};display:block"></div><div style="font-size:20px;line-height:1.3;color:#4d5357;margin-top:8px">Photo: ${esc(X.pic.by)}, ${X.pic.lic}</div></div></div>
    <div id="ticks" style="display:grid;gap:9px;margin-top:22px;font-size:27px">${['Every number and name is in a report', '“Could” has not become “will”', 'Not a copy of any report'].map(tick).join('')}</div>`,
  tick(l) { $$('#reps>div').forEach((n, i) => show(n, l, .3 + i * .35)); show($('#sheet'), l, 2.2); const t = X.headline; $('#hl').textContent = t.slice(0, Math.round(t.length * ramp(l, 2.8, 5.6))); $$('#ticks>div').forEach((n, i) => show(n, l, 6 + i * .6, .35, 12)); const k = out(ramp(l, 8.2, 8.9)); $('#ph').style.opacity = k; $('#ph').style.transform = `scale(${mix(.94, 1, k)})`; } },

{ pill: 'Print', dur: 11, h: 'Print today’s paper', p: 'The biggest recent story leads, and new ones are listed at the top. A last check opens the pages before they go out. If anything fails, the last good paper stays up.',
  html: `<div id="win1" style="height:700px;border-radius:12px;overflow:hidden;border:1px solid var(--line2);background:#fdfdfb;box-shadow:0 30px 90px rgba(0,0,0,.55)"><img id="fr" src="shots/front.png" style="width:100%;display:block"></div><div id="gt" style="display:grid;grid-template-columns:1fr 1fr;gap:10px 24px;margin-top:28px;font-size:27px">${['No sudden loss of stories', 'The main pages open'].map(tick).join('')}</div>`,
  tick(l) { show($('#win1'), l, .3, .7, 60); $('#fr').style.transform = `translateY(${-mix(0, 1480, ez(ramp(l, 2.6, 7.6)))}px)`; $$('#gt>div').forEach((n, i) => show(n, l, 7.4 + i * .7, .35, 12)); } },

{ pill: 'Ask', dur: 11, h: 'A reader asks a question', p: `The search compares the question with ${fmt(D.passages)} short records, by meaning and by exact words, and keeps the best five. It runs in the reader’s own browser.`,
  html: `<div id="qb" style="display:flex;background:#fff;border:3px solid #16181a;border-radius:4px;color:#16181a"><div id="qt" style="flex:1;font:400 42px Newsreader,serif;padding:0 24px;height:94px;line-height:90px;white-space:nowrap"></div><div style="background:#1d3fc4;color:#fff;font:600 28px Inter;display:grid;place-items:center;padding:0 34px">Search</div></div><div id="qp" style="margin:34px 0 30px"></div><div id="ql">${D.hits.map((h, i) => `<div style="display:flex;align-items:center;gap:18px;height:62px;border-top:1px solid var(--line);font-size:29px"><b class="no">${i + 1}</b>${esc(h.title)}</div>`).join('')}</div>`,
  init(n) { this.x = canvas($('#qp', n), 820, 300); },
  tick(l) {
    $('#qt').textContent = D.q.slice(0, Math.round(D.q.length * ramp(l, .4, 2.6))) + (l % 1 < .5 && l < 3.2 ? '|' : '');
    const c = this.x, rows = Math.ceil(D.passages / 32), g = 820 / 32, v = 300 / rows, sweep = ramp(l, 3.2, 5.2) * (D.passages + 40), f = ramp(l, 5.2, 5.8), top = D.hits.map(h => h.i); c.clearRect(0, 0, 820, 300);
    for (let i = 0; i < D.passages; i++) { const hit = top.includes(i), near = Math.max(0, 1 - Math.abs(i - sweep + 20) / 24) * (l < 5.4 ? 1 : 0); c.globalAlpha = hit ? 1 : mix(1, .28, f); c.fillStyle = hit && f ? `rgb(${mix(80, 241, f)},${mix(100, 207, f)},${mix(145, 134, f)})` : `rgb(${mix(80, 170, near)},${mix(100, 190, near)},${mix(145, 230, near)})`; c.fillRect(i % 32 * g + 2, Math.floor(i / 32) * v + 2, g - 5, v - 5); } c.globalAlpha = 1;
    $$('#ql>div').forEach((n, i) => show(n, l, 5.8 + i * .32, .4, 14));
  } },

{ pill: 'Answer', dur: 14, h: 'The answer names its source', p: `The same model answers likely questions like this one during the daily build, from those five records only. Code looks up its names and figures in the source, and leaves out any sentence that fails.`,
  html: `<div class="card" id="ac"><h4>${esc(D.q)}</h4><div id="an" style="font:400 41px/1.42 'Source Serif 4';min-height:176px"></div></div>
    <div id="pp" style="background:var(--paper);color:var(--paperink);padding:30px 36px;border-radius:4px;box-shadow:0 30px 70px rgba(0,0,0,.45);margin-top:40px"><div class="serif" style="font-weight:700;font-size:33px;margin-bottom:12px;display:flex;align-items:center;gap:16px"><b class="no">${NO}</b>${esc(src.title)}</div><div class="serif" style="font-size:28px;line-height:1.5" id="pt"></div></div><div id="ck" style="margin-top:28px;font-size:28px;display:grid;grid-template-columns:1fr 1fr;gap:12px 24px"></div>`,
  init(n) {
    let t = esc(src.text.split('. Reports: ')[1].split(/ "Christmas|\)\. "/)[0]); const lead = esc(src.text.split('. Reports: ')[0].split('. ').slice(-1)[0]);
    t = `${lead.replace(/, going by the headlines/, ', going by the headlines')}. ${t}${t.endsWith(')') ? '' : ')'}.`;
    this.facts = [['About 350 jobs', '350 jobs'], ['Cue', 'Cue'], ['January 2027', 'January 2027']]; this.facts.forEach(([w]) => { if (!t.includes(w)) throw new Error('not in the source: ' + w); t = t.replace(w, `<span class="hl">${w}</span>`); });
    $('#pt', n).innerHTML = t; $('#ck', n).innerHTML = this.facts.map(([, w]) => tick(`${w}: in source ${NO}`)).join('') + `<div style="color:var(--muted)"><span style="color:var(--crimson);font-weight:700">✗</span>&ensp;1 other sentence left out</div>`;
  },
  tick(l) {
    show($('#ac'), l, .3); const all = D.say.map(s => s.text).join(' '), t = all.slice(0, Math.round(all.length * ramp(l, 1, 4.4))); $('#an').innerHTML = esc(t).replace(/\s*\[(\d)\]\./g, '.<b class="no" style="margin-left:12px;vertical-align:6px;display:inline-grid">$1</b>').replace(/\s*\[\d?\]?$/, '');
    show($('#pp'), l, 5); $$('.hl').forEach((n, i) => n.style.backgroundSize = `${100 * out(ramp(l, 6.2 + i, 6.8 + i))}% 100%`); $$('#ck>div').forEach((n, i) => show(n, l, 6.7 + i, .35, 12));
  } },
];

const T0 = 5, MOVE = 1.1; let at = T0; const H = 1080; S.forEach(s => { s.start = at; at += s.dur; });
const WEB = at, SITE = 12, LAST = 6, TOTAL = WEB + SITE + LAST;
S.forEach((s, i) => {
  const n = s.node = document.createElement('div'); n.className = 'stage'; n.style.top = i * H + 'px'; n.innerHTML = `<div class="L">${s.html}</div><div class="R"><div class="n">Step ${i + 1} of ${S.length}</div><h2>${s.h}</h2><p>${s.p}</p></div>`; $('#world').append(n); if (s.init) s.init(n);
});
$('#spine').style.height = S.length * H + 'px'; $('#pills').innerHTML = S.map((s, i) => `<span>${i + 1} ${s.pill}</span>`).join('');

/* opening */
$('#cover').innerHTML = `<div class="logo" style="width:96px;height:96px;font-size:62px;margin-bottom:44px">D</div><h1 class="serif">How a story gets into The Daily Roster</h1><p style="font-size:40px;color:var(--muted);margin-top:36px">Six steps, following one real story: the fashion chain Cue</p><p style="font-size:28px;color:var(--faint);margin-top:22px">Figures from the edition of ${day(D.date)}</p>`;
/* the real pages, from pictures taken of them */
$('#end').innerHTML = `<div id="win" style="position:absolute;left:210px;top:70px;width:1500px;height:900px;border-radius:14px;overflow:hidden;border:1px solid var(--line2);background:#fdfdfb;box-shadow:0 40px 120px rgba(0,0,0,.6)">${['ask', 'story'].map(k => `<img id="i-${k}" src="shots/${k}.png" style="position:absolute;left:0;top:0;width:1500px;opacity:0">`).join('')}</div><div id="capt" style="position:absolute;left:0;right:0;bottom:30px;text-align:center;font:500 36px Inter;color:var(--text)"></div>
  <div id="fin"><h1 class="serif" style="font-size:104px">Read today’s paper</h1><p class="mono" style="font-size:40px;color:var(--gold2);margin:40px 0 46px">michaelnmadani.github.io/Job_announcements/roster</p><p style="font-size:32px;color:var(--muted);max-width:1450px">The records hold headlines, not full articles, so open the sources before relying on an answer.</p></div>`;

window.TOTAL = TOTAL;
window.seek = t => {
  let i = S.findIndex(s => t < s.start + s.dur); if (i < 0) i = S.length - 1; const s = S[i], y = i ? i - 1 + ez((t - s.start) / MOVE) : 0;
  $('#world').style.transform = `translateY(${-y * H}px)`; $('#done').style.height = y * H + 545 + 'px';
  S.forEach((x, k) => { const vis = Math.abs(k - y) < 1; x.node.style.display = vis ? '' : 'none'; if (vis) x.tick(Math.max(0, Math.min(x.dur + 2, t - x.start - (k ? MOVE * .55 : 0)))); });
  $$('#pills span').forEach((n, k) => n.className = k === i ? 'on' : k < i ? 'was' : '');
  const c = $('#cover'), k = ramp(t, T0 - .8, T0); c.style.opacity = 1 - k; c.style.display = k < 1 ? 'flex' : 'none'; [...c.children].forEach((n, j) => show(n, t, .1 + j * .3, .7));
  const g = t - WEB, e = $('#end'); e.style.display = g > -.7 ? '' : 'none'; e.style.opacity = ramp(g, -.7, -.35); $('#win').style.opacity = ramp(g, -.35, .15); $('#capt').style.opacity = ramp(g, 0, .4);
  if (g > -.7) {
    const im = (n, a, b, y1) => { const q = $('#i-' + n); q.style.opacity = a <= 0 ? 1 : ramp(g, a, a + .5); q.style.transform = `translateY(${-mix(0, y1, ez(ramp(g, a + 1.6, b - .9)))}px)`; };
    im('ask', 0, 5.6, 250); im('story', 5.4, SITE - 1.2, 1120);
    $('#capt').textContent = g < 5.6 ? 'On the site, every answer shows its sources' : 'Every story links to the original reports';
    $('#fin').style.opacity = ramp(g, SITE - .5, SITE + .2); [...$('#fin').children].forEach((n, j) => show(n, g, SITE + .1 + j * .3, .7));
  }
};
const m = location.hash.match(/t=([\d.]+)/); document.fonts.ready.then(() => { seek(m ? +m[1] : 0); if (location.hash === '#play') { const a = performance.now(); (function go() { seek(((performance.now() - a) / 1000) % TOTAL); requestAnimationFrame(go); })(); } });
