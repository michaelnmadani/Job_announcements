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
const STATS = /\b(hiring|hire|vacanc\w*|pay|wages?|salar\w*|unemploy\w*|employment|people (?:in work|employed)|filled jobs|job growth|growing|in demand|creating jobs|adding jobs)\b/i;

export function understand(q, corpus, names) {
  const out = { employers: [], month: null, year: null, industry: null, themes: THEMES.filter(([, rx]) => rx.test(q)).map(t => t[0]), wantsTotal: ADD_UP.test(q) || /^\s*(which|who)\b/i.test(q), wantsStats: STATS.test(q) && !/\b(pay cuts?|redundancy pay)\b/i.test(q) };
  let rest = q;
  for (const [alias, name] of names) {
    const rx = new RegExp(`(?<![\\w-])${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, TRICKY.test(alias) || alias.length < 4 ? '' : 'i');
    if (rx.test(rest)) { if (!out.employers.includes(name)) out.employers.push(name); rest = rest.replace(rx, ' '); }
  }
  const [ly, lm] = corpus.last.split('-').map(Number), pad = (y, m) => `${y}-${String(m).padStart(2, '0')}`, low = rest.toLowerCase();
  const named = low.match(new RegExp(`\\b(${MON.join('|')})\\b(?:\\s+(20\\d\\d))?`));
  if (named && (named[1] !== 'may' || named[2] || /\b(in|since|during|of|for|last) may\b/.test(low))) {
    const m = MON.indexOf(named[1]) + 1; out.month = pad(named[2] ? +named[2] : m <= lm ? ly : ly - 1, m);
  } else if (/\bthis month\b/.test(low)) out.month = corpus.last;
  else if (/\blast month\b/.test(low)) out.month = lm > 1 ? pad(ly, lm - 1) : pad(ly - 1, 12);
  else { const y = low.match(/\b(20\d\d)\b/); out.year = y ? y[1] : /\bthis year\b/.test(low) ? String(ly) : /\blast year\b/.test(low) ? String(ly - 1) : null; }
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
    month: c => c.month === u.month, year: c => c.year === u.year || (c.month || '').startsWith(u.year),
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
      ? (u.employers.includes(c.company) || (u.month && c.month === u.month) || (u.year && c.year === u.year) || (u.industry && c.industry === u.industry && !c.company)) : c.id.startsWith('o:')));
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
      const rx = new RegExp(`(?<![\\w-])${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])${/^(Seven|Nine)$/.test(alias) ? '(?! (?:[a-z-]+ ){0,3}(?:announcements|employers|companies|organisations|industries|reports|retailers|banks|universities|months|others|times)\\b)' : ''}`);
      if (rx.test(rest)) { who.push([alias, name]); rest = rest.replace(rx, ' '); }
    }
    const aliases = c => names.filter(n => n[1] === c).map(n => flat(n[0]));
    const stray = who.filter(([, c]) => !aliases(c).some(a => low.includes(a))).map(w => w[0]);
    stray.push(...(rest.match(NAME) || []).filter(w => !flat(w).replace(/'s$/, '').split(/\s+/).every(x => low.includes(x.replace(/'s$/, '')))));
    if (stray.length) why.push(`${stray.join(', ')} is not in the source`);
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
    }
    const share = bare.match(/\b(?:primarily|mainly|mostly|largely|chiefly|predominantly|majority|nearly all|almost all|half)\b/i);
    if (share && !low.includes(share[0].toLowerCase())) why.push(`"${share[0].toLowerCase()}" is not in the source`);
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
