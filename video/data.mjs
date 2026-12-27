/* Collects what the film shows from a real edition: node video/data.mjs > video/data.js
   It follows one story, given as its employer and month, and one question that has a written answer. */
import fs from 'node:fs';
import path from 'node:path';
import * as ort from '../site/roster/model/ort.wasm.bundle.min.mjs';
import { Embedder, Index, search, verify, monthName } from '../site/roster/rag.js';

const [WHO, WHEN, Q] = process.argv.length > 4 ? process.argv.slice(2) : ['Cue', '2026-12', 'Is the fashion chain Cue closing?'];
const at = f => path.join(import.meta.dirname, '..', f), read = f => JSON.parse(fs.readFileSync(at(f), 'utf8')), M = 'site/roster/model/';
const corpus = read('site/data/corpus.json'), ann = read('site/data/announcements.json'), heads = read('site/data/headlines.json'), answers = read('site/data/answers.json'), pix = read('site/data/pictures.json'), edition = read('site/data/edition.json');

const ev = ann.events.find(e => e.company === WHO && e.month === WHEN), h = heads.items[ev.id], pic = pix.photos[pix.stories[ev.id]], a = answers.answers.find(x => x.q === Q);
if (!a || h.by !== 'model' || !pic) throw new Error('this story needs a written headline, a photo and a written answer');
ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
const emb = new Embedder(ort, await ort.InferenceSession.create(fs.readFileSync(at(M + 'minilm-q8.onnx'))), fs.readFileSync(at(M + 'vocab.txt'), 'utf8'));
const index = new Index(corpus, new Int8Array(fs.readFileSync(at('site/data/vectors.bin')))), r = await search(index, emb, Q);
if (r.hits.map(x => x.chunk.id).join() !== a.hits.join()) throw new Error('the search now finds other passages than the answer was written from');
const chunk = id => corpus.chunks.find(c => c.id === id), check = verify(a.say.map(s => s.text).join(' '), a.hits.map(id => ({ chunk: chunk(id) })), index.names, Q);
if (check.some(s => !s.ok)) throw new Error('the answer no longer passes the check');

const whole = ann.events.flatMap(e => e.sources.map(s => ({ t: s.title, p: s.publisher, d: s.date }))).filter(s => s.t.length > 34 && s.t.length < 70 && !/\s(a|an|the|th|of|and|for|to|in)$/i.test(s.t));
const same = {}; ev.sources.forEach(s => (same[s.title] = same[s.title] || []).push(s.publisher));

console.log('window.D=' + JSON.stringify({
  date: edition.date, since: monthName(corpus.first), collected: ann.article_count, relevant: ann.relevant_article_count, events: ann.events.map(e => e.sources.length), mine: ann.events.indexOf(ev),
  feed: whole.filter((_, i) => i % Math.floor(whole.length / 40) === 0).slice(0, 40),
  story: { company: ev.company, month: monthName(ev.month), reports: Object.entries(same).map(([t, p]) => ({ t, p: p.length > 1 ? p.slice(0, -1).join(', ') + ' and ' + p.at(-1) : p[0] })), n: ev.sources.length, date: ev.date, headline: h.headline, model: heads.model,
    pic: { src: `../site/data/pics/${pic.id}-l.webp`, by: pic.by, lic: pic.lic, what: pic.what, year: pic.year, focus: pic.focus } },
  q: Q, passages: corpus.chunks.length, hits: r.hits.map(x => ({ i: corpus.chunks.indexOf(x.chunk), title: x.chunk.title, text: x.chunk.text })), say: a.say,
}) + ';');
