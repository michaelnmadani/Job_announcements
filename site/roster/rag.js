/* Retrieval-augmented search over the site's data. The same file runs in the reader's browser
   and in the daily build (pipeline/rag.mjs), so what is tested is what readers use.

   question -> understand (employer, month, industry) -> filter -> two searches (meaning, words)
            -> merge the rankings -> top passages -> prompt -> answer -> check every sentence     */

export const TOP = 5, EACH = 30, K = 60, FLOOR = 0.3, SCALE = 127 * 2.5;   // SCALE: how vectors are packed into bytes

/* ── the embedding model: all-MiniLM-L6-v2, 384 numbers per passage ─────────────────────────── */
export class Embedder {
  constructor(ort, session, vocab) {
    this.ort = ort; this.session = session; this.vocab = new Map(vocab.split('\n').map((w, i) => [w.trim(), i]));
  }
  ids(text, max = 256) {   // BERT word pieces, lower case
    const out = [101], v = this.vocab;
    for (const w of text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) || []) {
      const got = []; let a = 0;
      while (a < w.length) {
        let b = w.length, id;
        while (b > a && (id = v.get((a ? '##' : '') + w.slice(a, b))) === undefined) b--;
        if (b === a) { got.length = 0; got.push(100); break; }
        got.push(id); a = b;
      }
      out.push(...got);
      if (out.length >= max - 1) break;
    }
    return [...out.slice(0, max - 1), 102];
  }
  async embed(text) {      // average the word vectors, scale to length 1
    const ids = this.ids(text), n = ids.length, T = this.ort.Tensor, big = a => BigInt64Array.from(a, BigInt);
    const res = await this.session.run({ input_ids: new T('int64', big(ids), [1, n]), attention_mask: new T('int64', big(ids.map(() => 1)), [1, n]), token_type_ids: new T('int64', big(ids.map(() => 0)), [1, n]) });
    const h = res[this.session.outputNames[0]], d = h.dims[2], v = new Float32Array(d);
    for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) v[j] += h.data[i * d + j];
    const len = Math.hypot(...v); return v.map(x => x / len);
  }
}

/* ── keyword index: BM25 ────────────────────────────────────────────────────────────────────── */
const STOP = new Set('a an the and or of to in on at by for from with as is are was were be been it its this that these those which who whom whose what when where why how did do does has have had will would can could their there they about into than then so if any all me my i you we us tell give show many much company companies employer employers australia australian job jobs'.split(' '));
export const stem = w => w.length > 4 ? w.replace(/(?:isations?|ations?|ments?|ings?|ies|ers?|ed|es|s|e|y)$/, m => w.length - m.length >= 3 ? '' : m) : w.replace(/s$/, '');
const SAME = { layoff: 'redund', sack: 'redund', axe: 'cut', slash: 'cut', shed: 'cut', salari: 'pay', salary: 'pay', wag: 'pay', wage: 'pay', artificial: 'ai', automat: 'ai', uni: 'univers', hir: 'vacanc', clos: 'clos', shut: 'clos', closur: 'clos', offshor: 'offshor', outsourc: 'offshor' };
export const words = t => (t.toLowerCase().replace(/[’']/g, '').match(/[a-z]+|\d[\d,]*/g) || []).filter(w => !STOP.has(w)).map(w => { const s = stem(w.replace(/,/g, '')); return SAME[s] || s; });

export class Index {
  constructor(corpus, vectors) {
    this.corpus = corpus; this.chunks = corpus.chunks; this.vec = vectors; this.dim = vectors ? vectors.length / corpus.chunks.length : 0;
    this.tf = this.chunks.map(c => { const m = new Map(); for (const w of words(c.title + ' ' + c.text)) m.set(w, (m.get(w) || 0) + 1); return m; });
    this.len = this.tf.map(m => [...m.values()].reduce((a, b) => a + b, 0)); this.avg = this.len.reduce((a, b) => a + b, 0) / this.len.length;
    this.df = new Map(); this.tf.forEach(m => m.forEach((_, w) => this.df.set(w, (this.df.get(w) || 0) + 1)));
    this.names = Object.entries(corpus.employers).flatMap(([c, as]) => as.map(a => [a, c])).sort((a, b) => b[0].length - a[0].length);
    this.names.counted = figured(corpus.chunks);
    this.names.field = new Map(corpus.chunks.filter(c => c.kind === 'announcement').map(c => [c.company, c.industry]));
  }
  bm25(q, i) {
    let s = 0; const N = this.chunks.length;
    for (const w of new Set(q)) { const f = this.tf[i].get(w); if (!f) continue; const df = this.df.get(w); s += Math.log(1 + (N - df + .5) / (df + .5)) * f * 2.2 / (f + 1.2 * (.25 + .75 * this.len[i] / this.avg)); }
    return s;
  }
  cos(v, i) { let s = 0; const o = i * this.dim; for (let j = 0; j < this.dim; j++) s += v[j] * this.vec[o + j]; return s / SCALE; }
}

/* ── understanding the question ─────────────────────────────────────────────────────────────── */
const MON = 'january february march april may june july august september october november december'.split(' ');
/* 'What is happening at the ANU', but 'at Telstra' */
export const the = c => /(Government|Public Service|National University)$|^(University|NSW Department|Art Gallery|State Library|ABC$)/.test(c) ? 'the ' + c : c;
export const monthName = m => MON[+m.slice(5) - 1].replace(/^./, c => c.toUpperCase()) + ' ' + m.slice(0, 4);
const TRICKY = /^(Seven|Nine|Target|Lion|Star|Crown|Origin|Catch|Seek|Opal|Toll|Rex|Block|Meta|Cue|Who)$/;   // ordinary words too, so the capital letter matters
const FIELDS = [['finance', /\b(bank(?!rupt)\w*|insur\w*|financ\w*|consult(?:ing|ancy|ants?)|accounting|big four)\b/i], ['resources', /\b(min(?:e|es|ing|ers?)|energy|coal|gas|oil|resources)\b/i],
  ['tech', /\b(tech|technology|software|media|telcos?|telecom\w*|newsrooms?|journalis\w*|television|tv)\b/i], ['manufacturing', /\b(manufactur\w*|factor(?:y|ies)|smelters?)\b/i],
  ['retail', /\b(retail\w*|shops?|stores?|fashion|hospitality|restaurants?|casinos?|pubs?)\b/i], ['public', /\b(public (?:service|sector|servants?)|government|universit\w*|unis?|education|academics?|schools?)\b/i],
  ['health', /\b(health\w*|hospitals?|aged care|nurses?)\b/i], ['transport', /\b(transport|airlines?|aviation|construction|builders?|logistics|freight)\b/i]];
const ADD_UP = /\b(most|biggest|largest|highest|total|totals|overall|altogether|how many|how much|rank\w*|top|worst|hardest|add(?:s|ed)? up|compare|which (?:compan\w+|employers?|industr\w+|sectors?|banks?|universit\w+)|every|all the|in review|list)\b/i;
const THEMES = [['AI & automation', /\b(AI|A\.I\.|artificial intelligence|automat\w*|chatbots?|robots?)\b/i], ['Offshoring & outsourcing', /\b(offshor\w*|outsourc\w*|overseas|india|philippines|manila)\b/i],
  ['Insolvency', /\b(insolven\w*|administration|liquidat\w*|receivership|collaps\w*|went (?:bust|broke|under))\b/i], ['Closure', /\b(clos(?:e|ed|es|ing|ures?)|shut\w*)\b/i],
  ['Merger & acquisition', /\b(merg\w*|takeovers?|acqui\w*)\b/i], ['Union response', /\b(unions?|strikes?)\b/i], ['Government funding & policy', /\b(funding cuts?|budget cuts?|government policy)\b/i]];
const PLACES = [['NSW', /\b(NSW|New South Wales|Sydney|Newcastle|Wollongong)\b/], ['VIC', /\b(Vic|VIC|Victorian?|Melbourne|Geelong)\b/], ['QLD', /\b(Qld|QLD|Queensland|Brisbane|Gold Coast)\b/i], ['SA', /\b(SA|South Australian?|Adelaide)\b/], ['WA', /\b(WA|Western Australian?|Perth|Pilbara)\b/], ['TAS', /\b(Tas|TAS|Tasmanian?|Hobart|Launceston)\b/], ['NT', /\b(NT|Northern Territory|Darwin)\b/], ['ACT', /\b(ACT|Canberra)\b/]];
/* countries that work is moved to; a report counts when it names one */
const LANDS = [['India', /\b(India|Indian|Bengaluru|Bangalore|Hyderabad|Chennai|Mumbai)\b/i], ['the Philippines', /\b(Philippines|Filipino|Manila)\b/i], ['Vietnam', /\b(Vietnam|Vietnamese)\b/i], ['Malaysia', /\bMalaysian?\b/i], ['Sri Lanka', /\bSri Lankan?\b/i], ['Singapore', /\bSingapore\b/i], ['China', /\b(China|Chinese)\b/i], ['New Zealand', /\bNew Zealand\b/i], ['Fiji', /\bFiji\b/i], ['South Africa', /\bSouth Africa\b/i], ['Poland', /\bPoland\b/i]];
const MOVES = /\b(mov\w+|offshor\w*|outsourc\w*|send\w*|sent|ship\w*|shift\w*|transfer\w*|relocat\w*|jobs?|roles?|work|hir\w+)\b/i;
/* times that move with the calendar: days back from the paper's date */
const WHEN = [['today', 0, /\b(?:to-?day|tonight|this morning)\b/i], ['since yesterday', 1, /\byesterday\b/i], ['in the past seven days', 6, /\b(?:(?:this|last|past) (?:week|seven days|7 days)|week)\b/i], ['in the past 30 days', 29, /\b(?:last|past) (?:30|thirty) days\b|\b(?:recent(?:ly)?|lately)\b/i]];
const NEWEST = /\b(latest|newest|most recent|what['’]?s new|what is new|any news|new(?:s)?)\b/i;
const back = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - n); return x.toISOString().slice(0, 10); };
const STATS = /\b(hiring|hire|vacanc\w*|pay|wages?|salar\w*|unemploy\w*|employment|people (?:in work|employed)|filled jobs|job growth|growing|in demand|creating jobs|adding jobs)\b/i;

export function understand(q, corpus, names) {
  const out = { employers: [], month: null, year: null, when: null, place: null, newest: NEWEST.test(q), industry: null, themes: THEMES.filter(([, rx]) => rx.test(q)).map(t => t[0]), wantsTotal: ADD_UP.test(q) || /^\s*(which|who)\b/i.test(q), wantsStats: STATS.test(q) && !/\b(pay cuts?|redundancy pay)\b/i.test(q) };
  let rest = q;
  for (const [alias, name] of names) {
    const rx = new RegExp(`(?<![\\w-])${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, TRICKY.test(alias) || alias.length < 4 ? '' : 'i');
    if (rx.test(rest)) { if (!out.employers.includes(name)) out.employers.push(name); rest = rest.replace(rx, ' '); }
  }
  const at = PLACES.find(([, rx]) => rx.test(rest)); if (at && !out.employers.length) { out.place = at[0]; rest = rest.replace(new RegExp(at[1].source, at[1].flags + 'g'), ' '); }
  const today = corpus.today || corpus.last + '-28', [ly, lm] = today.split('-').map(Number), pad = (y, m) => `${y}-${String(m).padStart(2, '0')}`, low = rest.toLowerCase();
  const named = low.match(new RegExp(`\\b(${MON.join('|')})\\b(?:\\s+(20\\d\\d))?`));
  if (named && (named[1] !== 'may' || named[2] || /\b(in|since|during|of|for|last) may\b/.test(low))) {
    const m = MON.indexOf(named[1]) + 1; out.month = pad(named[2] ? +named[2] : m <= lm ? ly : ly - 1, m);
  } else if (/\bthis month\b/.test(low)) { out.month = pad(ly, lm); out.rolls = true; }
  else if (/\blast month\b/.test(low)) { out.month = lm > 1 ? pad(ly, lm - 1) : pad(ly - 1, 12); out.rolls = true; }
  else { const y = low.match(/\b(20\d\d)\b/); out.year = y ? y[1] : /\bthis year\b/.test(low) ? String(ly) : /\blast year\b/.test(low) ? String(ly - 1) : null; }
  if (!out.month && !out.year) { const w = WHEN.find(([, , rx]) => rx.test(rest)); if (w) { out.when = { label: w[0], from: back(today, w[1]), to: today }; rest = rest.replace(w[2], ' '); } }
  out.rest = rest;
  if (!out.employers.length) out.industry = (FIELDS.find(([, rx]) => rx.test(rest)) || [null])[0];
  return out;
}

/* ── search ─────────────────────────────────────────────────────────────────────────────────── */
export async function search(index, embedder, question, opt = {}) {
  const o = { dense: true, sparse: true, filter: true, vote: true, top: TOP, ...opt }, C = index.chunks, clock = [], T = () => performance.now();
  let t = T(); const lap = n => { const x = T(); clock.push([n, x - t]); t = x; };
  const u = understand(question, index.corpus, index.names);
  const tests = {
    employers: c => u.employers.includes(c.company), industry: c => c.industry === u.industry,
    month: c => c.month === u.month, when: c => c.date >= u.when.from || c.id === 'o:latest', place: c => (c.states || []).includes(u.place), year: c => c.year === u.year || (c.month || '').startsWith(u.year),
  };
  let use = o.filter ? Object.keys(tests).filter(k => Array.isArray(u[k]) ? u[k].length : u[k]) : [];
  if (u.wantsStats && !u.employers.length) use = use.filter(k => k === 'industry');     // statistics are not filed by month
  let pool = [];
  for (; ; use = use.slice(0, -1)) {       // if a combination leaves nothing, drop the last filter
    pool = C.map((_, i) => i).filter(i => use.every(k => tests[k](C[i])));
    if (pool.length || !use.length) break;
  }
  lap('understand');
  const qv = o.dense ? await embedder.embed(question) : null; lap('embed');
  const qw = words(question), rank = (score, set) => set.map(i => [i, score(i)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, EACH);
  const dense = o.dense ? rank(i => index.cos(qv, i), pool) : [], sparse = o.sparse ? rank(i => index.bm25(qw, i), pool) : [];
  const lists = [['meaning', dense], ['words', sparse]];
  if (o.vote) {   // an extra vote for the round-up of exactly what was asked about, counted twice if the question wants a total or a ranking
    const stats = u.wantsStats && !u.employers.length, scoped = use.length || u.themes.length;
    const fits = c => stats ? c.kind === 'statistics' : c.kind === 'round-up' && (u.themes.includes(c.theme) || (scoped
      ? (u.employers.includes(c.company) || (u.month && c.month === u.month) || (u.year && c.year === u.year) || (u.industry && c.industry === u.industry && !c.company) || (u.when && c.id === 'o:latest')) : ['o:all', 'o:companies'].includes(c.id)));
    if (stats || scoped || u.wantsTotal) lists.push(['scope', rank(i => 1 + index.cos(qv || [], i) || 1, C.map((_, i) => i).filter(i => fits(C[i]))).slice(0, 6), stats || u.wantsTotal ? 2 : 1]);
  }
  lap('search');
  const fused = new Map();
  for (const [name, list, weight = 1] of lists) list.forEach(([i, s], r) => { const f = fused.get(i) || { i, score: 0 }; f.score += weight / (K + r + 1); f[name] = r + 1; if (name === 'meaning') f.cos = s; fused.set(i, f); });
  const order = [...fused.values()].sort((a, b) => b.score - a.score).map(f => ({ ...f, chunk: C[f.i] }));
  const hits = [], per = new Map();
  const seats = u.employers.length > 1 ? Math.max(2, Math.floor(o.top / u.employers.length)) : o.top;    // comparing employers: each gets seats
  for (const f of order) {
    const e = f.chunk.event || f.chunk.id, n = per.get(e) || 0, c = 'co:' + f.chunk.company, m = per.get(c) || 0;
    if (n >= 2 || (u.employers.length > 1 && m >= seats)) continue;
    per.set(e, n + 1); per.set(c, m + 1); hits.push(f); if (hits.length === o.top) break;
  }
  lap('merge');
  const best = o.dense ? Math.max(0, ...pool.map(i => index.cos(qv, i))) : 1;
  return { question, understood: u, filters: use, pool: pool.length, total: C.length, dense, sparse, lists: lists.map(l => l[0]), order, hits, best, enough: best >= FLOOR || !!(u.employers.length || u.themes.length || u.industry), ms: clock };
}

/* ── sums ───────────────────────────────────────────────────────────────────────────────────────
   "How many jobs has Qantas cut this year?" is a sum, so code does it, from the records, at the moment it is asked.
   It answers only when it understood every word of the question; anything left over and it says nothing. */
const COUNT = /\bhow many (?:\w+ ){0,2}?(?:jobs?|roles?|positions?|people|workers|staff|employees|redundanc\w+|lay-?offs?|cuts|announcements?|stories)\b|\btotal (?:number of )?(?:jobs?|job cuts|cuts|redundancies|layoffs)\b|\b(?:jobs?|cuts|redundancies|layoffs) in total\b/i;
const NEWS = /\b(what|which|who|any|latest|newest|new|recent|list|show)\b/i;
const SMALL = new Set(`how many much what what's whats which who any is are was were be been being has have had did do does will the a an in at by of from to on for across all and or so far since total totals number overall altogether there it its this last past that i me my show tell give list
  jobs job roles role positions position people workers worker staff employees redundancies redundancy redundant layoffs layoff laid off cuts cut cutting announced announcement announcements announce stories story news new latest newest recent recently lately most more lost lose losing loss losses axed axe slashed slash shed gone go going made make sacked reported happened happening came come out up added
  australia australian australia's nationally national country companies company employers employer businesses business january february march april may june july august september october november december month year week day days`.split(/\s+/));
const WHOLE = { finance: /\b(?:finance|financial services|finance (?:sector|industry))\b/gi, resources: /\b(?:mining and energy|resources)\b/gi, tech: /\b(?:tech and media|technology and media)\b/gi, manufacturing: /\bmanufactur(?:ing|ers?)\b/gi, retail: /\bretail(?:ers?)?\b/gi, public: /\bpublic sector\b/gi, health: /\bhealth(?:care)?\b/gi, transport: /\btransport\b/gi };
const CAUSE = { 'AI & automation': [/\b(?:(?:linked|due) to|because of|blamed on|from|over|to) (?:the )?(?:AI|artificial intelligence|automation)(?: and automation)?\b|\bAI\b/gi, 'linked to AI'] };
const SECTOR = { finance: 'finance, insurance and professional services', resources: 'mining, energy and resources', tech: 'technology, telecommunications and media', manufacturing: 'manufacturing and food processing', retail: 'retail, hospitality and gaming', public: 'the public sector and education', health: 'health and community services', transport: 'transport, construction and logistics' };
/* 'Which retailers collapsed?': a list by kind of employer, with or without a theme */
const GROUP = [[/\bbanks?\b/gi, 'banks', c => /Bank|^(ANZ|NAB|Westpac|HSBC|Macquarie|ING)\b/.test(c)], [/\b(?:universit(?:y|ies)|unis?)\b/gi, 'universities', c => /Universit/.test(c)],
  ...Object.entries({ ...WHOLE, resources: /\b(?:mining and energy|mining|miners?|resources|energy (?:companies|firms|employers))\b/gi, tech: /\b(?:tech|technology)(?: and media)?\b/gi, public: /\b(?:public sector|government (?:agencies|departments))\b/gi }).map(([k, rx]) => [rx, 'employers in ' + SECTOR[k], (c, i) => i === k, k])];
const STATES = [[/\b(?:at risk|in doubt)\b/i, ['at_risk'], 'described as putting jobs at risk, not confirmed as cuts', 'o:risk'],
  [/\b(?:reversed|called off|dropped|saved|averted|avoided|cancelled|scrapped|abandoned|withdrawn|denied|walked back)\b/i, ['reversed', 'averted', 'denied'], 'later dropped, avoided or denied by the employer', 'o:kept']];
const ABOUT = { 'AI & automation': 'that reports link to AI', 'Offshoring & outsourcing': 'whose headlines mention offshoring or outsourcing', Insolvency: 'whose headlines report a collapse or insolvency', Closure: 'whose headlines report a closure', 'Merger & acquisition': 'whose headlines mention a merger or takeover', 'Union response': 'whose headlines report a response from a union', 'Government funding & policy': 'whose headlines mention government funding or policy' };
const longDay = d => { const [y, m, x] = d.split('-'); return `${+x} ${MONTHS[+m - 1]} ${y}`; };
export function sum(q, corpus, names) {
  const u = understand(q, corpus, names), counting = COUNT.test(q);
  const all = corpus.chunks.filter(c => c.kind === 'announcement' && c.id === 'a:' + c.event), fmt = n => n.toLocaleString('en-AU'), s = (n, w) => `${fmt(n)} ${w}${n === 1 ? '' : 's'}`;
  const hits = [], cite = id => { let i = hits.indexOf(id); if (i < 0) i = hits.push(id) - 1; return i + 1; }, has = id => corpus.chunks.some(c => c.id === id), say = [], add = (text, ...ids) => { const cites = [...new Set(ids.filter(Boolean).map(cite))]; say.push({ text: text + cites.map(n => ` [${n}]`).join(''), cites, ok: true }); };
  const what = c => c.jobs ? `${c.company} (${fmt(c.jobs)} jobs, ${longDay(c.date)})` : `${c.company} (${{ at_risk: c.reported ? fmt(c.reported) + ' at risk' : 'jobs at risk', tip: 'one unconfirmed report', worldwide: 'worldwide figure only', follow_up: 'follow-up', reversed: 'plan later dropped', denied: 'denied by the employer', averted: 'jobs later saved' }[c.status] || 'no figure'}, ${longDay(c.date)})`;
  const newest = l => l.slice().sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : (b.jobs || 0) - (a.jobs || 0));
  /* 'Which retailers collapsed?', 'Which bank has cut the most jobs?', 'Which jobs are at risk?': lists that code can read
     straight from the records. A question with a word that code does not understand goes to the search instead. */
  const ranks = /\b(most|biggest|largest|highest|worst|hardest|top|rank)\b/i.test(q), state = STATES.find(([rx]) => rx.test(q)), whole = GROUP.filter(([rx]) => q.search(rx) >= 0), kinds = whole.some(g => g[3]) ? whole.filter(g => g[3]) : whole;
  const anyone = /\b(who|employers?|compan(?:y|ies)|organisations?|businesses|firms?)\b/i.test(q);
  if (/^\s*(?:who|which|what|list|name|rank)\b/i.test(q) && !counting && !u.employers.length && !u.place && !u.wantsStats && !u.newest && u.themes.length < 2 && !LANDS.some(([, rx]) => rx.test(q)) && !/\b(least|fewest|first|industr\w+|sectors?|months?|years?)\b/i.test(q.replace(/\b(this|last) (year|month)\b/gi, ''))
    && (state ? !ranks && !u.themes.length : ranks ? (kinds.length || anyone) && !u.themes.length && !/^\s*what\b|\bannouncements?\b/i.test(q) : kinds.length)) {
    const theme = u.themes[0], strip = (t, rx) => t.replace(new RegExp(rx.source, 'gi'), ' '); let left = u.rest;
    if (theme) left = THEMES.filter(t => t[0] === theme).reduce((t, [, x]) => strip(t, x), left);
    for (const g of whole) { left = strip(left, g[0]); if (g[3]) left = strip(left, FIELDS.find(f => f[0] === g[3])[1]); }
    if (state) left = strip(left, state[0]);
    if ((left.toLowerCase().match(/[a-z']+|\d+/g) || []).every(w => SMALL.has(w) || /^(20\d\d|into|under|went|gone|because|due|linked|blamed|this|jobs|biggest|largest|highest|worst|hardest|hit|top|rank|firms?|organisations?|agenc(?:y|ies)|departments?|then|later|planned|plans?|still|currently)$/.test(w))) {
      const time = u.month ? ` in ${monthName(u.month)}` : u.year ? ` in ${u.year}` : u.when ? ` ${u.when.label}` : ` since ${monthName(corpus.first)}`, kind = kinds.length ? kinds.map(k => k[1]).join(' and ') : 'employers';
      const evs = newest(all).filter(c => (!kinds.length || kinds.some(k => k[2](c.company, c.industry))) && (!u.month || c.month === u.month) && (!u.year || c.month.startsWith(u.year)) && (!u.when || c.date >= u.when.from) && (!theme || (theme === 'AI & automation' ? c.ai === 'linked' : c.themes.includes(theme))) && (!state || state[1].includes(c.status)));
      if (state && evs.length) {
        const n = evs.reduce((t, c) => t + (c.reported || 0), 0), sorted = evs.slice().sort((a, b) => (b.reported || 0) - (a.reported || 0)), own = !kinds.length && has(state[3]) ? state[3] : null;
        add(`${s(evs.length, 'announcement')}${kinds.length ? ` at ${kind}` : ''}${time} ${evs.length === 1 ? 'was' : 'were'} ${state[2]}, so ${evs.length === 1 ? 'it is' : 'none is'} not counted in the total${n ? `. The figures given come to ${fmt(n)} jobs` : ''}.`.replace('none is not', 'none is'), own || sorted[0].id);
        add(`${sorted.slice(0, 12).map(what).join('; ')}${sorted.length > 12 ? `; and ${sorted.length - 12} more` : ''}.`, own, ...sorted.slice(0, 6).map(c => c.id));
        return { say, hits, u, list: true };
      }
      const m = new Map(); for (const c of evs) { const x = m.get(c.company) || { n: 0, id: c.id, top: 0 }; x.n += c.jobs || 0; if ((c.jobs || 0) > x.top) { x.top = c.jobs; x.id = c.id; } m.set(c.company, x); }
      const l = [...m].sort((a, b) => b[1].n - a[1].n), fig = l.filter(([, x]) => x.n), id = ([c, x]) => theme || u.month || u.year || u.when || !has('c:' + c) ? x.id : 'c:' + c;
      if (!state && ranks && fig.length) {
        const [first, ...next] = fig, tie = next.filter(([, x]) => x.n === first[1].n);
        add(`${[first, ...tie].map(([c]) => the(c)).join(' and ').replace(/^t/, 'T')}, with ${fmt(first[1].n)} jobs${tie.length ? ' each' : ''}${time}, adding up the announcements that gave a figure.`, ...[first, ...tie].map(id));
        const rest = next.slice(tie.length, tie.length + 5); if (rest.length) add(`Next ${rest.length === 1 ? 'is' : 'are'} ${rest.map(([c, x]) => `${the(c)} (${fmt(x.n)})`).join(', ').replace(/, ([^,]*\([^)]*\))$/, ' and $1')}.`, ...rest.map(id));
        if (l.length > fig.length) add(`${l.length - fig.length === 1 ? `One more of the ${kind}` : `Another ${l.length - fig.length} ${kind}`} had cuts or plans reported without a figure that could be counted.`, l[fig.length][1].id);
        return { say, hits, u };
      }
      if (!state && !ranks && l.length) {
        add(`The records hold announcements${time} from ${l.length === 1 ? 'one of the ' : l.length + ' '}${kind}${theme ? ', counting only those ' + ABOUT[theme] : ''}: ${l.slice(0, 12).map(([c, x]) => `${c} (${x.n ? fmt(x.n) + ' jobs' : 'no figure counted'})`).join(', ')}${l.length > 12 ? ` and ${l.length - 12} more` : ''}.`, ...l.slice(0, 12).map(([, x]) => x.id));
        return { say, hits, u, list: true };
      }
    }
  }
  // 'Who is moving work to India?' is answered from the reports that name India, never from the general offshoring list.
  const land = LANDS.find(([, rx]) => rx.test(q));
  if (land && MOVES.test(q) && !u.place) {
    const evs = newest(all.filter(c => c.themes.includes('Offshoring & outsourcing') && land[1].test(c.text) && (!u.employers.length || u.employers.includes(c.company)) && (!u.month || c.month === u.month) && (!u.year || c.month.startsWith(u.year)) && (!u.industry || c.industry === u.industry)));
    const mine = [...new Map(evs.slice().reverse().map(c => [c.company, c])).values()].sort((a, b) => a.date < b.date ? 1 : -1), who = u.employers.length ? ' about ' + u.employers.join(' or ') : '';
    if (!evs.length) { add(`No headline on record${who} says work is moving to ${land[0]}.`, ...(u.employers.length ? u.employers.map(e => has('c:' + e) ? 'c:' + e : (newest(all.filter(c => c.company === e))[0] || {}).id) : ['t:Offshoring & outsourcing'])); return { say, hits, u, list: true }; }
    add(u.employers.length ? `Headlines${who} mention work moving to ${land[0]} in ${s(evs.length, 'story').replace('storys', 'stories')}: ${evs.map(c => `${u.employers.length > 1 ? c.company + ', ' : ''}${monthName(c.month)}`).join('; ')}.`
      : `Headlines about ${s(mine.length, 'employer')} mention work moving to ${land[0]}: ${mine.map(c => `${c.company} (${monthName(c.month)})`).join(', ')}.`, ...(u.employers.length ? evs : mine).slice(0, 12).map(c => c.id));
    add(evs.length === 1 ? 'It may be a plan, a claim by a union or a single unconfirmed report, so read the story.' : 'Some are plans, claims by a union or single unconfirmed reports, so read the story behind each one.', evs[0].id); return { say, hits, u, list: true };
  }
  const asked = q.match(/^\s*(?:who|which|what)\b.*?\b(\d[\d,]*)\s+(?:jobs?|roles?|staff|workers?|positions?|people|employees)\b/i), figure = asked ? +asked[1].replace(/,/g, '') : 0;      // 'Who cut 850 jobs?'
  if (!figure && !(counting || (u.newest || u.when || u.rolls) && NEWS.test(q)) || u.place || u.wantsStats) return null;
  if (figure) {
    const evs = newest(all.filter(c => c.jobs === figure || c.reported === figure)); if (!evs.length) return null;
    evs.slice(0, 5).forEach(c => add(`${what(c)}.`, c.id)); return { say, hits, u };
  }
  let rest = u.rest;
  const cause = Object.keys(CAUSE).find(k => u.themes.includes(k));
  if (cause) rest = rest.replace(CAUSE[cause][0], ' ');
  if (u.themes.length > (cause ? 1 : 0)) return null;
  if (u.industry) { const w = WHOLE[u.industry]; if (counting && !w.test(rest)) return null; rest = rest.replace(w, ' '); if (!counting) rest = rest.replace(new RegExp(FIELDS.find(f => f[0] === u.industry)[1].source, 'gi'), ' '); rest = rest.replace(/\b(?:sector|industry)\b/gi, ' '); }
  if ((rest.toLowerCase().replace(/’/g, "'").match(/[a-z']+|\d+/g) || []).some(w => !SMALL.has(w.replace(/^'|'$/g, '')) && !/^20\d\d$/.test(w))) return null;
  const fits = c => (!u.month || c.month === u.month) && (!u.year || c.month.startsWith(u.year)) && (!u.when || c.date >= u.when.from) && (!u.industry || c.industry === u.industry) && (!cause || c.ai === 'linked');
  const time = u.month ? ` in ${monthName(u.month)}` : u.year ? ` in ${u.year}` : u.when ? (u.when.label === 'today' ? ` today, ${longDay(corpus.today)}` : ` ${u.when.label}`) : ` since ${monthName(corpus.first)}`;
  const field = u.industry ? ` in ${SECTOR[u.industry]}` : '', why = cause ? ' ' + CAUSE[cause][1] : '';
  if (!counting) {      // what is new?
    let evs = newest(all.filter(c => fits(c) && (!u.employers.length || u.employers.includes(c.company))));
    if ((u.when || u.rolls) && !evs.length) { add(`Nothing was first reported${time}${field}${why}.`); evs = newest(all.filter(c => (!u.industry || c.industry === u.industry) && (!u.employers.length || u.employers.includes(c.company)))); if (evs[0]) add(`The most recent story is ${what(evs[0])}.`, evs[0].id); return { say, hits, u }; }
    if (!evs.length) return null;
    const top = evs.slice(0, 5); if (u.when || u.rolls) add(`${s(evs.length, 'announcement')} ${evs.length === 1 ? 'was' : 'were'} first reported${time}${field}${why}.`, u.when ? 'o:latest' : has('m:' + u.month) ? 'm:' + u.month : null);
    top.forEach((c, i) => add(`${i ? '' : 'The most recent is '}${what(c)}.`, c.id)); return { say, hits, u };
  }
  const groups = u.employers.length ? u.employers.map(e => [` at ${e}`, c => c.company === e, has('c:' + e) ? 'c:' + e : null]) : [['', () => true, null]];
  for (const [who, mine, own] of groups) {
    if ((u.month || u.year || '9') < (u.month ? corpus.first : corpus.first.slice(0, 4))) { add(`The records start in ${monthName(corpus.first)}, so they cannot answer that.`, 'o:all'); break; }
    const evs = all.filter(c => mine(c) && fits(c)), fig = evs.filter(c => c.jobs).sort((a, b) => b.jobs - a.jobs), n = fig.reduce((a, c) => a + c.jobs, 0), none = evs.length - fig.length;
    const round = u.employers.length ? own : (u.month && !field && !why ? 'm:' + u.month : u.year && !field && !why ? 'y:' + u.year : !u.when && !u.month && !u.year ? (field && !why ? 'i:' + u.industry : why && !field ? 't:' + cause : 'o:all') : null), src = round && has(round) ? round : null, where = who + field + why + time;
    if (!evs.length) { add(`The records hold no announcement${where}.`, u.when ? 'o:latest' : src); if (u.when) { const l = newest(all.filter(mine))[0]; if (l) add(`The most recent is ${what(l)}.`, l.id); } continue; }
    if (!fig.length) { add(`No job figure is on record${where}: ${s(evs.length, 'announcement')}, none with a number that counts towards the total.`, src, ...(src ? [] : evs.slice(0, 3).map(c => c.id))); continue; }
    add(`${fmt(n)} jobs${where}, ${fig.length > 1 ? `adding up the ${fig.length} announcements` : 'from the one announcement'} that gave a figure.`, src, ...(src ? [] : fig.slice(0, 4).map(c => c.id)));
    if (none) add(`${none === 1 ? 'One more announcement is' : `${fmt(none)} more announcements are`} not in that sum, because ${none === 1 ? 'it' : 'they'} gave no figure or one that could not be counted.`, src, ...(src ? [] : [evs.find(c => !c.jobs).id]));
    if (fig.length > 1) add(`The largest was ${who ? `${fmt(fig[0].jobs)} jobs in ${monthName(fig[0].month)}` : `${fig[0].company}, ${fmt(fig[0].jobs)} jobs, in ${monthName(fig[0].month)}`}.`, fig[0].id);
    const odd = cause ? all.filter(c => mine(c) && c.jobs && c.ai && c.ai !== 'linked' && (!u.year || c.month.startsWith(u.year)) && (!u.month || c.month === u.month) && (!u.industry || c.industry === u.industry)).sort((a, b) => b.jobs - a.jobs) : [];
    if (odd.length) add(`It leaves out ${odd.map(c => `${c.company} (${fmt(c.jobs)} jobs)`).join(', ').replace(/, ([^,]*\([^)]*\))$/, ' and $1')}, where the employer says AI is not the reason.`, 't:' + cause);
    const risk = evs.filter(c => c.status === 'at_risk' && c.reported); if (risk.length) add(`Another ${fmt(risk.reduce((a, c) => a + c.reported, 0))} jobs were described as at risk, which is not counted.`, risk[0].id);
  }
  return { say, hits, u };
}

/* ── answer ─────────────────────────────────────────────────────────────────────────────────── */
export const RULES = `You are a newspaper librarian. Read the numbered sources about Australian job cuts and hiring, then answer the reader's question in two or three short, plain sentences.
- Take every fact from the sources, and copy names and figures exactly as printed.
- End each sentence with the number of its source in square brackets.
- Give the direct answer first, then one or two useful details, such as dates, amounts or reasons.
- When a source is a round-up or a ranking that covers the question, use it rather than single announcements.
- Do not add up or compare numbers yourself, and do not use lists or headings.
- If a source gives no job figure, say that no figure was reported.
- If the sources are not about the question, reply only: The records do not answer that.`;
export const NOTHING = 'The records do not answer that.';
export const prompt = r => r.hits.map((h, n) => `<source id="${n + 1}" title="${h.chunk.title}">\n${h.chunk.text}\n</source>`).join('\n') + `\n\nReader's question: ${r.question}\nAnswer with source numbers in square brackets:`;

const figures = t => new Set((t.replace(/\[\d+\]/g, ' ').match(/\d[\d,]*(?:\.\d+)?/g) || []).map(n => parseFloat(n.replace(/,/g, ''))));
const flat = t => t.toLowerCase().replace(/’/g, "'");
const NAME = /(?<![.!?]\s|^)\b[A-Z][\w&'’-]+(?:\s+[A-Z][\w&'’-]+)*/g;
/* Every sentence has to cite a source, and that source has to back it:
   - each figure and each name in the sentence is in the source
   - a job figure sits next to the employer it is given to, not just somewhere on the page
   - "most", "largest" and the like come from a round-up, which code has ranked, not from one announcement */
export const figured = chunks => { const m = new Map(); for (const c of chunks) if (c.kind === 'announcement' && (c.jobs || c.quoted)) m.set(c.company, [...(m.get(c.company) || []), { month: c.month, jobs: c.jobs }]); return m; };     // employer → months with a number in the reports
const DENIES = /\b(?:no|without|lacks?|lacking)\b(?:\s+[\w-]+){0,4}\s+(?:figures?|numbers?|totals?|counts?)\b|\b(?:figures?|numbers?|totals?|counts?)\b[^.;]{0,30}\b(?:not|never|unknown|undisclosed)\b|\b(?:not|never|n't)\b(?:\s+[\w-]+){0,4}\s+(?:figures?|numbers?|totals?|counts?)\b/i;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], MONTH = new RegExp(`\\b(${MONTHS.join('|')})\\b(?: (20\\d\\d))?`, 'g');
const SILENT = /^(?:However, )?(?:The|None of the|No) (?:provided |numbered |available )?(?:records?|sources?|reports?)\b[^.]{0,20}\b(?:do|does|did) not (?:provide|list|give|mention|name|specify|answer|say|contain|include)\b/i;
export function verify(answer, hits, names, question = '') {
  const parts = answer.replace(/\[(\d+(?:\s*,\s*\d+)+)\]/g, (_, l) => l.split(/\s*,\s*/).map(n => `[${n}]`).join('')).replace(/\s+/g, ' ').trim()
    .match(/[^.!?]+(?:[.!?](?=[a-z\d])[^.!?]+)*[.!?]*(?:\s*\[\d+\])*[.]?\s*/g) || [];
  const out = parts.map(p => p.trim()).filter(p => /\w/.test(p)).map(text => {
    if (text.startsWith(NOTHING.slice(0, -1))) return { text, ok: true, cites: [], none: true };
    const cites = [...new Set([...text.matchAll(/\[(\d+)\]/g)].map(m => +m[1]))].filter(n => hits[n - 1]), why = [], bare = text.replace(/\s*\[\d+\]/g, '');
    if (!cites.length) return { text, ok: false, why: 'no source given', cites };
    const src = cites.map(n => hits[n - 1].chunk), page = src.map(c => c.title + '. ' + c.text).join(' '), has = figures(page), low = flat(page + ' ' + question + (/\bSA\b/.test(page) ? ' south australia south australian' : ''));
    const bad = [...figures(bare)].filter(n => !has.has(n));
    if (bad.length) why.push(`${bad.map(n => n.toLocaleString('en-AU')).join(' and ')} is not in the source`);
    const who = []; let rest = bare;
    for (const [alias, name] of names) {
      const rx = new RegExp(`(?<![\\w-])${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])${/^(Seven|Nine)$/.test(alias) ? '(?! (?:[\\w-]+ ){0,3}(?:stores|shops|sites|branches|plants|factories|announcements|employers|companies|organisations|industries|reports|retailers|banks|universities|months|others|times)\\b)' : ''}`);
      if (rx.test(rest)) { who.push([alias, name]); rest = rest.replace(rx, ' '); }
    }
    const aliases = c => names.filter(n => n[1] === c).map(n => flat(n[0]));
    const stray = who.filter(([, c]) => !aliases(c).some(a => low.includes(a))).map(w => w[0]);
    stray.push(...(rest.match(NAME) || []).filter(w => !flat(w).replace(/'s$/, '').split(/\s+/).every(x => low.includes(x.replace(/'s$/, '')))));
    if (stray.length) why.push(`${stray.join(', ')} is not in the source`);
    // The reader's question may name a place; that is no evidence that any employer is there or moving there.
    for (const [land, rx] of [...LANDS, ...PLACES.map(([code, x]) => [code, x, code])].filter(l => l[1].test(rest))) {
      const code = PLACES.some(p => p[0] === land) && land, there = c => rx.test(c.text) || (code && (c.states || []).includes(code));
      if (!src.some(there)) { if (rx.test(question)) why.push(`${land} is not in the source`); continue; }
      const off = who.filter(w => !src.some(c => there(c) && (c.company ? c.company === w[1] : c.text.split(/[;.](?=\s|$)|", "/).some(cl => rx.test(cl) && aliases(w[1]).some(a => flat(cl).includes(a))))));
      if (off.length && rx.test(question)) why.push(`the source does not link ${off.map(w => w[0]).join(' or ')} with ${land}`);
    }
    // 'Which retailers …?' wants retailers: a list that slips in a mine or a hospital is refused.
    const kinds = /^\s*(?:who|which|what)\b/i.test(question) && who.length > 1 ? GROUP.filter(([rx]) => question.search(rx) >= 0) : [];
    if (kinds.length && names.field && !names.some(([alias]) => ` ${question.replace(/[^\w&' -]/g, ' ')} `.includes(` ${alias} `))) { const off = who.filter(([, c]) => names.field.has(c) && !kinds.some(k => k[2](c, names.field.get(c)))); if (off.length) why.push(`${off.map(w => w[0]).join(', ')} ${off.length > 1 ? 'are' : 'is'} not among the ${kinds.map(k => k[1]).join(' or ')}`); }
    const cuts = [...figures(bare)].filter(n => n >= 5 && !(n >= 1990 && n <= 2040) && new RegExp(`(?<![\\d.,])${n.toLocaleString('en-AU').replace('.', '\\.')}\\s+(?:\\w+\\s+){0,3}?(?:jobs?|roles?|staff|positions?|workers|people|employees|layoffs|redundancies)\\b`).test(bare));
    if (who.length && cuts.length && !why.length) for (const n of cuts) {
      const near = src.some(c => (c.company && who.some(w => w[1] === c.company) && figures(c.text).has(n))
        || c.text.split(/[;.](?=\s|$)|", "/).some(cl => figures(cl).has(n) && who.some(w => aliases(w[1]).some(a => flat(cl).includes(a)))) || (figures(c.text.split(': ')[1] || '').has(n) && !c.company));
      if (!near) { why.push(`the source does not give ${n.toLocaleString('en-AU')} to ${who.map(w => w[0]).join(' or ')}`); break; }
    }
    // "200 at both Alcoa and Westpac" has to be true of each of them.
    const pair = bare.match(/(\d[\d,]*)[^\d.;]*?\b(?:both|each of)\b([^.;\d]*)/);
    if (pair) {
      const n = parseFloat(pair[1].replace(/,/g, '')), part = flat(pair[2]);
      const off = who.filter(w => part.includes(flat(w[0])) && !src.some(c => (c.company === w[1] && figures(c.text).has(n))
        || c.text.split(/[;.](?=\s|$)|", "/).some(cl => figures(cl).has(n) && aliases(w[1]).some(a => flat(cl).includes(a)))));
      if (n >= 5 && off.length) why.push(`the source does not give ${pair[1]} to ${off.map(w => w[0]).join(' or ')}`);
    }
    // "The largest was A, followed by B with 120 and C with 180" is not in order.
    const order = bare.match(/\bfollowed by\b(.*?)(?=\b(?:total|part of|out of|adding|between|while|compared)|$)/i);
    if (order) {
      const seq = [...order[1].matchAll(/(?<![\d.,])\d[\d,]*(?:\.\d+)?/g)].map(m => m[0].replace(/,$/, '')).filter(x => !/^(?:19|20)\d\d$/.test(x)).map(x => parseFloat(x.replace(/,/g, '')));
      if (seq.some((n, i) => i && n > seq[i - 1])) why.push('the figures after "followed by" are not in order');
      // … and nobody may be skipped: B has to come straight after A in the ranking that is cited.
      const put = w => bare.indexOf(w[0]), at = bare.search(/\bfollowed by\b/i), a = who.filter(w => put(w) < at).sort((x, y) => put(y) - put(x))[0], b = who.filter(w => put(w) > at).sort((x, y) => put(x) - put(y))[0];
      if (a && b) for (const c of src.filter(c => c.kind !== 'announcement')) for (const part of c.text.split(/[:.] /)) {
        const row = part.split('; ').map(x => x.match(/^(.+?),? (?:about )?(\d[\d,]*)\b/)).filter(Boolean).map(x => [flat(x[1]), parseFloat(x[2].replace(/,/g, ''))]), i = row.findIndex(x => aliases(a[1]).includes(x[0])), j = row.findIndex(x => aliases(b[1]).includes(x[0]));
        if (i >= 0 && j > i + 1 && row[i + 1][1] > row[j][1]) { why.push(`"followed by" leaves out ${row.slice(i + 1, j).filter(x => x[1] > row[j][1]).map(x => x[0]).join(', ')}`); break; }
      }
    }
    // Trouble or wrongdoing is never the paper's own guess: the source has to use the word.
    const claim = [...bare.matchAll(/\b(struggl|troubl|distress|insolven|bankrupt|scandal|fraud|illegal|unlawful|misconduct|corrupt|sham\b|crisis|loss-making|mismanag|negligen|breach)\w*/gi)].filter(m => !low.replace(flat(question), ' ').includes(m[1].toLowerCase()));
    if (claim.length) why.push(`"${claim.map(m => m[0].toLowerCase()).join('", "')}" is not in the source`);
    const share = bare.match(/\b(?:primarily|mainly|mostly|largely|chiefly|predominantly|majority|nearly all|almost all|half)\b/i);
    if (share && !low.includes(share[0].toLowerCase())) why.push(`"${share[0].toLowerCase()}" is not in the source`);
    // A number the reports call at risk, denied, dropped or unconfirmed has to be printed that way.
    const soft = cuts.find(n => src.some(c => c.kind === 'announcement' && !c.jobs && c.reported === n && c.status && c.status !== 'worldwide') && !src.some(c => c.jobs === n || (c.kind !== 'announcement' && figures(c.text).has(n))));
    if (soft && !/\b(?:risk|denie[ds]|deny|dropped|reversed|abandoned|withdr\w+|scrapped|unconfirmed|one newsletter|reported(?:ly)?|saved|averted|could|may|might|earlier|follow-up|not (?:been )?confirmed|proposed|planned)\b/i.test(bare)) why.push(`${soft.toLocaleString('en-AU')} is not a confirmed cut`);
    const wide = cuts.find(n => src.some(c => c.world && who.some(w => w[1] === c.company) && figures(c.text).has(n)) && !src.some(c => !c.world && figures(c.text).has(n)));
    if (wide && !/\b(?:global|world)/i.test(who.reduce((t, w) => t.replaceAll(w[0], ''), bare))) why.push(`${wide.toLocaleString('en-AU')} is not known to be Australian`);
    // "No figure was reported" has to hold for everything on file about that employer, unless the sentence is about one month.
    // "… along with two additional reports that gave no number" is about those reports, not the employers named before it.
    if (DENIES.test(bare.replace(/,? (?:along with|as well as|plus|while|and) \w+ (?:additional|other|further|more) (?:reports?|announcements?)\b.*$/i, ''))) {
      const when = [...(bare + ' ' + question).matchAll(MONTH)].map(m => [String(MONTHS.indexOf(m[1]) + 1).padStart(2, '0'), m[2]]);
      const known = who.filter(([, c]) => { const all = names.counted?.get(c) || [], said = figures(bare); return !all.some(x => said.has(x.jobs)) && !cuts.some(n => src.some(s => s.company === c && figures(s.text).has(n))) && all.some(({ month: m }) => !when.length || when.some(([mm, y]) => m.slice(5) === mm && (!y || m.slice(0, 4) === y))); });
      if (known.length) why.push(`the records do hold a job figure for ${known.map(w => w[0]).join(' and ')}`);
    }
    if (/\b(most|largest|biggest|highest|fastest|worst|top)\b/i.test(bare) && src.every(c => c.kind === 'announcement')) why.push('one announcement cannot show a ranking');
    return { text, ok: !why.length, why: why.join('; '), cites };
  });
  // "The records do not list …" next to a sentence that answers is noise, and usually wrong.
  if (out.some(x => x.ok && !x.none && !SILENT.test(x.text))) for (const x of out) if (x.ok && !x.none && SILENT.test(x.text)) { x.ok = false; x.why = 'says the sources are silent, but another sentence answers'; }
  return out;
}
