/* Collects what the video shows from a real run: node video/data.mjs > video/data.js */
import fs from 'node:fs';
import path from 'node:path';
import * as ort from '../site/roster/model/ort.wasm.bundle.min.mjs';
import { Embedder, Index, search, verify, words, monthName } from '../site/roster/rag.js';

import { art } from '../site/roster/art.js';

const at = f => path.join(import.meta.dirname, '..', f), read = f => JSON.parse(fs.readFileSync(at(f), 'utf8')), M = 'site/roster/model/';
const corpus = read('site/data/corpus.json'), ann = read('site/data/announcements.json'), arts = read('data/articles.json'), heads = read('site/data/headlines.json'), store = read('data/headlines.json'), answers = read('site/data/answers.json'), score = read('site/data/search-score.json');
ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
const emb = new Embedder(ort, await ort.InferenceSession.create(fs.readFileSync(at(M + 'minilm-q8.onnx'))), fs.readFileSync(at(M + 'vocab.txt'), 'utf8'));
const vec = new Int8Array(fs.readFileSync(at('site/data/vectors.bin'))), index = new Index(corpus, vec);

const Q = 'Which bank has cut the most jobs?', r = await search(index, emb, Q), a = answers.answers.find(x => x.q === Q);
if (!a) throw new Error('no recorded answer for ' + Q);
const row = ([i, s]) => ({ i, id: corpus.chunks[i].id, title: corpus.chunks[i].title, s: +s.toFixed(3) });
const list = Array.isArray(arts) ? arts : Object.values(arts.articles || arts);
const real = ann.events.flatMap(e => e.sources.map(s => ({ t: s.title, p: s.publisher, d: s.date }))).filter(s => s.t.length > 34 && s.t.length < 74 && !/\s(a|an|the|th|of|and|for|to|in)$/i.test(s.t));
const show = 'Bunnings', ev = ann.events.find(e => e.company === show && e.month === '2026-11'), h = heads.items[ev.id], c = corpus.chunks.find(x => x.event === ev.id), ci = corpus.chunks.indexOf(c);
const pix = read('site/data/pictures.json'), free = Object.values(pix.photos), pic = f => ({ src: `../site/data/pics/${f.id}-l.webp`, by: f.by, lic: f.lic.replace('-', '\u2011').replaceAll(' ', '\u00a0'), what: f.what, year: f.year, focus: f.focus, company: f.company });
const drawn = Object.keys(pix.scenes).find(c => c === 'Canva') || Object.keys(pix.scenes)[0];
const kinds = {}; corpus.chunks.forEach(x => kinds[x.kind] = (kinds[x.kind] || 0) + 1);
const terms = [...new Set((c.title + ' ' + c.text).toLowerCase().match(/[a-z]{4,}/g))].map(w => [w, words(w)[0]]).filter(([, s]) => s && index.df.has(s)).map(([w, s]) => [w, index.df.get(s)]);
const pool = corpus.chunks.map((x, i) => x.industry === r.understood.industry);
const refused = Object.values(store).flatMap(v => v.tries.filter(t => t.refused.length).map(t => ({ company: v.company, h: t.headline, why: t.refused[0], then: v.by === 'model' ? v.headline : null })));

console.log('window.D=' + JSON.stringify({
  collected: ann.article_count, held: list.length, relevant: ann.relevant_article_count, events: ann.events.map(e => e.sources.length), since: monthName(corpus.first),
  feed: real.filter((_, i) => i % Math.floor(real.length / 60) === 0).slice(0, 60),
  sub: { company: show, reports: ev.sources.map(s => ({ t: s.title, p: s.publisher })), h, model: heads.model, written: heads.written, outlet: heads.outlet }, refused,
  passage: { title: c.title, text: c.text, vec: [...vec.slice(ci * 384, ci * 384 + 384)], terms }, kinds, total: corpus.chunks.length, order: corpus.chunks.map(x => x.kind[0]),
  q: Q, pool, poolN: r.pool, filters: r.filters, dense: r.dense.slice(0, 5).map(row), sparse: r.sparse.slice(0, 5).map(row), denseN: r.dense.length, sparseN: r.sparse.length,
  merged: r.order.slice(0, 9).map(f => ({ title: f.chunk.title, id: f.chunk.id, meaning: f.meaning || 0, words: f.words || 0, scope: f.scope || 0, score: +f.score.toFixed(4) })), hits: r.hits.map(x => ({ title: x.chunk.title, id: x.chunk.id, text: x.chunk.text })),
  answer: a, check: verify(a.say.map(s => s.text).join(' '), a.hits.map(id => ({ chunk: corpus.chunks.find(x => x.id === id) })), index.names, Q), score: { n: score.questions, rows: score.rows.map(x => [x.name, x.hit]), fresh: score.fresh }, answers: answers.answers.length,
  pic: { lead: pic(pix.photos[pix.stories[ev.id]]), more: ['Rio Tinto', 'Qantas', 'CSL', 'Coles', 'Westpac'].map(c => free.find(f => f.company === c && f.id !== pix.stories[ev.id])).filter(Boolean).slice(0, 3).map(pic), n: free.length, stories: Object.values(pix.stories).filter(id => pix.photos[id]).length, all: ann.events.length, drawn: { company: drawn, svg: art(pix.scenes[drawn], drawn) } },
}) + ';');
