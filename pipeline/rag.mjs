/* Daily build of the search desk: embed the passages, score the search on the test questions,
   and record answers from the local model for the example questions.
   node pipeline/rag.mjs [index] [score] [answers]     or: pending, which exits with 1 if answers are missing */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as ort from '../site/roster/model/ort.wasm.bundle.min.mjs';
import { Embedder, Index, search, prompt, verify as check, sum, the, RULES, NOTHING, TOP, SCALE } from '../site/roster/rag.js';

const ROOT = path.resolve(import.meta.dirname, '..'), at = (...p) => path.join(ROOT, ...p), read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const save = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 1) + '\n');
const MODELS = at('site', 'roster', 'model');
const steps = process.argv.slice(2), want = s => !steps.length || steps.includes(s);

ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
const session = await ort.InferenceSession.create(fs.readFileSync(path.join(MODELS, 'minilm-q8.onnx')));
const embedder = new Embedder(ort, session, fs.readFileSync(path.join(MODELS, 'vocab.txt'), 'utf8'));
const corpus = read(at('site/data/corpus.json')), VEC = at('site/data/vectors.bin');

if (want('index')) {
  const t = performance.now(), out = new Int8Array(corpus.chunks.length * 384);
  let long = 0;
  for (const [i, c] of corpus.chunks.entries()) {
    if (embedder.ids(c.title + '. ' + c.text, 9999).length > 256) long++;
    out.set((await embedder.embed(c.title + '. ' + c.text)).map(x => Math.max(-127, Math.min(127, Math.round(x * SCALE)))), i * 384);
  }
  fs.writeFileSync(VEC, out);
  console.log(`index: ${corpus.chunks.length} passages embedded in ${((performance.now() - t) / 1000).toFixed(1)} s, ${long} longer than the model reads`);
}
const index = new Index(corpus, new Int8Array(fs.readFileSync(VEC)));
const { questions: qs, fresh } = read(at('config/questions.json'));
// a sentence that a person has turned down is refused like one that fails a check
const { answers: SPIKED = [] } = read(at('config/spiked.json')), bare = t => t.replace(/\s*\[\d+\]/g, '').trim();
const verify = (...a) => check(...a).map(x => SPIKED.includes(bare(x.text)) ? { ...x, ok: false, why: 'an editor left this out' } : x);
const holds = (w, c) => w.startsWith('a:') ? c.kind === 'announcement' && (([co, m]) => c.company === co && (!m || c.month === m))(w.slice(2).split('|')) : c.id === w;

if (want('score')) {
  const setups = [['Words only (BM25)', { dense: false, filter: false, vote: false }], ['Meaning only (vectors)', { sparse: false, filter: false, vote: false }],
    ['Both, merged', { filter: false, vote: false }], ['Both + filters', { vote: false }], ['Both + filters + round-up vote', {}]];
  const real = qs.filter(q => !q.trap), rows = [];
  const grade = async (q, opt) => {
    const r = await search(index, embedder, q.q, opt), pos = r.hits.findIndex(h => q.want.some(w => holds(w, h.chunk)));
    return (q.all ? q.want.every(w => r.hits.some(h => holds(w, h.chunk))) : pos >= 0) ? pos + 1 : 0;
  };
  for (const q of qs) for (const w of q.want || []) if (!corpus.chunks.some(c => holds(w, c))) console.log(`note: no passage matches ${w} (${q.q})`);
  for (const [name, opt] of setups) {
    let hit = 0, first = 0, rr = 0; const miss = [];
    for (const q of real) {
      const at = await grade(q, opt);
      if (at) { hit++; rr += 1 / at; if (at === 1) first++; } else miss.push(q.q);
    }
    rows.push({ name, hit: hit / real.length, first: first / real.length, mrr: rr / real.length, missed: miss });
    console.log(`${name.padEnd(30)} in top ${TOP}: ${(100 * hit / real.length).toFixed(0)}%  first: ${(100 * first / real.length).toFixed(0)}%  mrr ${(rr / real.length).toFixed(2)}`, name === setups.at(-1)[0] ? miss : miss.length);
  }
  const news = fresh.filter(q => !q.trap), got = [];
  for (const q of news) got.push(await grade(q, {}));
  console.log(`fresh questions                in top ${TOP}: ${got.filter(Boolean).length} of ${news.length}  first: ${got.filter(x => x === 1).length}`, news.filter((_, i) => !got[i]).map(q => q.q));
  for (const q of [...qs, ...fresh]) { const r = await search(index, embedder, q.q); if (q.trap || r.best < 0.4) console.log(`  ${q.trap ? 'trap' : 'real'} best ${r.best.toFixed(2)} enough=${r.enough} ${q.q}`); }
  save(at('site/data/search-score.json'), { questions: real.length, traps: [...qs, ...fresh].filter(q => q.trap).length, top: TOP, rows, fresh: { questions: news.length, hit: got.filter(Boolean).length, first: got.filter(x => x === 1).length } });
}

/* Answers are written ahead for the questions readers are most likely to ask. Each is stored under a
   fingerprint of its exact prompt, so it is written again only when the passages behind it change,
   and one whose passages have changed is never shown. */
if (want('answers') || steps.includes('pending')) {
  const VERSION = 1, STORE = at('data/answers.json'), store = fs.existsSync(STORE) ? read(STORE) : {};
  const url = process.env.LLM_URL || 'http://127.0.0.1:8181', end = Date.now() + 60000 * (process.env.MINUTES ?? 20);
  const E = corpus.chunks.filter(c => c.kind === 'round-up'), long = m => new Date(m + '-15').toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });
  const FIELD = { finance: 'Which banks and finance firms have cut the most jobs?', resources: 'Which mining and energy companies have cut the most jobs?', tech: 'Which tech and media companies have cut the most jobs?', manufacturing: 'Which manufacturers have cut the most jobs?',
    retail: 'Which retailers have cut the most jobs?', public: 'Which universities and government agencies have cut the most jobs?', health: 'Which health employers have cut the most jobs?', transport: 'Which transport and construction companies have cut the most jobs?' };
  const THEME = { 'AI & automation': 'Which job cuts are linked to AI?', 'Offshoring & outsourcing': 'Which job cuts are linked to offshoring?', Insolvency: 'Which employers collapsed into administration?', Closure: 'Which employers are closing sites?', 'Merger & acquisition': 'Which job cuts followed a merger?', 'Union response': 'Where have unions fought job cuts?' };
  const list = [...qs.filter(q => q.show), ...qs.filter(q => !q.show && !q.trap)].map(q => ({ q: q.q, show: !!q.show }));
  const more = [...E.filter(c => c.year).map(c => `What were the largest cuts in ${c.year}?`), ...E.filter(c => c.month).reverse().map(c => `What was announced in ${long(c.month)}?`), ...E.filter(c => c.id.startsWith('i:')).map(c => FIELD[c.industry]),
    ...E.filter(c => c.theme).map(c => THEME[c.theme]), 'Which job cuts were reversed?', 'Which jobs are at risk?', 'Which industry has cut the most jobs?', 'Which industries are losing jobs?', 'Where are job vacancies rising?', 'Which industries have the slowest wage growth?',
    ...E.filter(c => c.company).sort((a, b) => index.chunks.filter(x => x.company === b.company).length - index.chunks.filter(x => x.company === a.company).length).map(c => `What is happening at ${the(c.company.replace(/ \(.*/, ''))}?`)];
  for (const q of more) if (q && !list.some(x => x.q === q)) list.push({ q, show: false });
  const jobs = [], sha = t => crypto.createHash('sha1').update(t).digest('hex'), byId = Object.fromEntries(corpus.chunks.map(c => [c.id, c]));
  for (const x of list) {
    if (sum(x.q, corpus, index.names)) continue;       // code answers these on the page, from the records
    const r = await search(index, embedder, x.q), p = prompt(r);
    jobs.push({ ...x, r, p, key: sha(VERSION + RULES + p).slice(0, 14) });
  }
  // These questions were picked because the records cover them, so a decline is a miss: ask once more, and never print it.
  const none = t => t.startsWith(NOTHING.slice(0, -1)), HINT = '\n(The sources do cover this question. Start from the round-up.)';
  for (const [k, s] of Object.entries(store)) if (none(s.raw) && s.tries < 2) delete store[k];
  /* A new report changes some of the passages behind an answer. If none of the ones it cites has changed, and it still
     passes every check, it stays in print until the model has written a new one. */
  const old = j => { for (const s of Object.values(store)) {
    if (s.q !== j.q || !s.hits || !s.hits.every(h => byId[h.id])) continue;
    const hits = s.hits.map(h => ({ chunk: byId[h.id] })), v = verify(s.raw, hits, index.names, j.q);
    if (v.some(x => x.ok && !x.none) && v.every(x => x.ok && !x.none && x.cites.every(n => sha(byId[s.hits[n - 1].id].text) === s.hits[n - 1].sha))) return { s, hits };
  } };
  for (const j of jobs) if (!store[j.key]) j.old = old(j);
  const todo = jobs.filter(j => !store[j.key]).sort((a, b) => !!a.old - !!b.old || b.show - a.show);
  console.log(`answers: ${jobs.length} questions, ${todo.length} to write, ${todo.filter(j => j.old).length} of them still covered by an earlier answer`);
  if (steps.includes('pending')) process.exit(todo.length ? 1 : 0);
  const ask = async (p, temperature) => {
    const t = Date.now(), res = await fetch(url + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(300000),
      body: JSON.stringify({ messages: [{ role: 'system', content: RULES }, { role: 'user', content: p }], temperature, max_tokens: 260, seed: 1, chat_template_kwargs: { enable_thinking: false } }) });
    if (!res.ok) throw new Error('model server: ' + res.status);
    const b = await res.json(); return { text: b.choices[0].message.content.trim(), in: b.usage.prompt_tokens, out: b.usage.completion_tokens, ms: Date.now() - t };
  };
  let n = 0;
  try {
    const line = todo.slice(), worker = async () => { for (let j; Date.now() < end && (j = line.shift());) {
      let a, v, tries = 0;      // a second try if a sentence fails; the try with the fewest failures is kept
      for (const temp of [0.1, 0.5]) {
        if (tries && Date.now() > end) break;
        const b = await ask(j.p + (a && none(a.text) ? HINT : ''), temp), w = verify(b.text, j.r.hits, index.names, j.q), bad = x => x.filter(y => !y.ok || y.none).length / x.length; tries++;
        if (!a || bad(w) < bad(v)) { a = b; v = w; }
        if (!bad(v)) break;
      }
      store[j.key] = { q: j.q, raw: a.text, in: a.in, out: a.out, ms: a.ms, tries, hits: j.r.hits.map(h => ({ id: h.chunk.id, sha: sha(h.chunk.text) })) };
      console.log(`${String(++n).padStart(3)} ${(a.ms / 1000).toFixed(0)}s ${j.q}\n      ${v.map(x => (x.ok ? '' : `[REFUSED: ${x.why}] `) + x.text).join('\n      ')}`);
      if (n % 5 === 0) save(STORE, store);
    } };
    await Promise.all(Array.from({ length: +(process.env.MODEL_SLOTS || 1) }, worker));
    if (line.length) console.log(`out of time; ${line.length} left for the next run`);
  } finally {
    const keep = new Set(jobs.map(j => store[j.key] || (j.old && j.old.s)).filter(Boolean));
    save(STORE, Object.fromEntries(Object.entries(store).filter(([, s]) => keep.has(s))));
  }
  const out = [], vec = []; let sentences = 0, refused = 0;
  for (const j of jobs) {
    const s = store[j.key] || (j.old && j.old.s); if (!s) continue;
    const hits = store[j.key] ? j.r.hits : j.old.hits, v = verify(s.raw, hits, index.names, j.q), good = v.filter(x => x.ok); sentences += v.length; refused += v.length - good.length;
    if (!good.length || good[0].none) continue;
    out.push({ q: j.q, show: j.show, say: good.map(x => ({ text: x.text, cites: x.cites })), refused: v.length - good.length, hits: hits.map(h => h.chunk.id), in: s.in, out: s.out, ms: s.ms });
    vec.push(...(await embedder.embed(j.q)).map(x => Math.max(-127, Math.min(127, Math.round(x * SCALE)))));
  }
  save(at('site/data/answers.json'), { model: process.env.LLM_NAME || 'Qwen 3.5 9B', sentences, refused, answers: out });
  fs.writeFileSync(at('site/data/answers.bin'), new Int8Array(vec));
  console.log(`answers printed: ${out.length}; ${refused} of ${sentences} sentences refused`);
}
