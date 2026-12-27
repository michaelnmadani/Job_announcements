/* Checks on the search desk that need no language model: what code answers by itself, and what the checker refuses.
   node tests/answers.mjs */
import fs from 'node:fs';
import { Index, sum, verify } from '../site/roster/rag.js';

const corpus = JSON.parse(fs.readFileSync(new URL('../site/data/corpus.json', import.meta.url))), names = new Index(corpus, null).names;
let wrong = 0, n = 0;
const is = (ok, what) => { n++; if (!ok) { wrong++; console.log('WRONG', what); } };
const by = id => corpus.chunks.find(c => c.id === id), made = (kind, more) => ({ chunk: { id: 'x', kind, title: '', states: [], themes: [], ...more } });

// a country question lists only employers whose own headlines name the country
const india = sum('Who is moving work to India?', corpus, names);
is(india && india.hits.length && india.hits.every(h => /India/.test(by(h).text)), 'every employer listed for India has a headline that names India');
is(/^No headline/.test(sum('Which companies are sending work to Poland?', corpus, names).say[0].text), 'a country nobody reported gives a plain no');
// naming a place in the question is not evidence
const list = made('round-up', { title: 'Theme: Offshoring', text: 'Employers: ANZ; Crown Resorts; NAB.' }), nab = made('announcement', { company: 'NAB', title: 'NAB', text: 'NAB, March 2026. "NAB moves 170 roles to India" (Nine).', jobs: 170 });
const said = (t, hits, q) => verify(t, hits, names, q)[0].ok;
is(!said('ANZ, NAB and Crown Resorts are moving work to India [1].', [list], 'Who is moving work to India?'), 'a general list does not show who moved to India');
is(!said('ANZ and NAB are moving work to India [1][2].', [list, nab], 'Who is moving work to India?'), 'India in a report on NAB says nothing about ANZ');
is(said('NAB is moving work to India [1].', [nab], 'Who is moving work to India?'), 'a report that names both is enough');
const shut = sum('Which retailers collapsed into administration?', corpus, names);
is(shut && shut.hits.every(h => by(h).industry === 'retail' && by(h).themes.includes('Insolvency')), 'every retailer listed is a retailer with a collapse on record');
const mix = made('round-up', { title: 'Theme: Insolvency', text: 'Employers: David Jones, Jeanswest, Tahmoor Coal, Healthscope.' });
is(!said('David Jones, Jeanswest, Tahmoor Coal and Healthscope collapsed [1].', [mix], 'Which retailers collapsed into administration?'), 'a mine is not a retailer');
is(said('The Tasmanian Government and the University of Wollongong cut jobs [1].', [made('round-up', { text: 'Employers: Tasmanian Government, University of Wollongong.' })], 'Which universities and government agencies cut jobs?'), 'a question about two kinds of employer accepts both');
is(sum('Which retailers owe workers money?', corpus, names) === null, 'a list is not given for a question with a condition the records cannot check');
const rout = made('announcement', { company: 'Bankwest', title: 'Bankwest, April 2026', text: 'Bankwest, April 2026. The headlines give no job figure. Reports: "More jobs axed as Bankwest rout continues" (Nine).' });
is(!said('Bankwest cut more jobs because of its financial struggles [1].', [rout], 'What was announced in April 2026?'), 'trouble that the source does not mention is refused');
is(said('Bankwest axed more jobs in April 2026 [1].', [rout], 'What was announced in April 2026?'), 'the plain fact is accepted');
const top = sum('Which health employers have cut the most jobs?', corpus, names), sums = new Map();
for (const c of corpus.chunks) if (c.kind === 'announcement' && c.id === 'a:' + c.event && c.industry === 'health') sums.set(c.company, (sums.get(c.company) || 0) + (c.jobs || 0));
is(top && [...sums].sort((a, b) => b[1] - a[1]).slice(0, 3).filter(x => x[1]).every(([c, n]) => top.say.some(x => x.text.includes(c) && x.text.includes(n.toLocaleString('en-AU')))), 'a ranking holds the biggest three with their totals');
const rank = made('round-up', { text: 'Employers by total jobs in announced cuts: Annecto 900; St John WA 90; Montu 50.' });
is(!said('Annecto has cut the most jobs with 900 positions, followed by Montu with 50 jobs [1].', [rank], 'Who cut the most?'), '"followed by" may not skip anyone');
is(said('Annecto has cut the most jobs with 900 positions, followed by St John WA with 90 jobs [1].', [rank], 'Who cut the most?'), 'the right order is accepted');
is(/^\d+ announcements/.test(sum('Which jobs are at risk?', corpus, names).say[0].text) && !by(sum('Which jobs are at risk?', corpus, names).hits[1]).jobs, 'jobs at risk are listed and never counted');
// totals are the sum of the records
const all = corpus.chunks.filter(c => c.kind === 'announcement' && c.id === 'a:' + c.event), total = all.reduce((a, c) => a + (c.jobs || 0), 0).toLocaleString('en-AU');
is(sum('How many jobs have been cut in total?', corpus, names).say[0].text.startsWith(total + ' jobs'), 'the total is the sum of the records');
is(!said('NAB cut 900 jobs [1].', [nab], 'How many jobs has NAB cut?'), 'a figure that is not in the source is refused');
console.log(`${n} checks, ${wrong} wrong`);
process.exit(wrong ? 1 : 0);
