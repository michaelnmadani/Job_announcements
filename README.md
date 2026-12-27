# Australian jobs: employment change vs restructuring announcements

An interactive page that sets the ABS monthly change in employment for Australia above the redundancy and restructuring announcements reported in the same
month. Announcements are stacked columns by industry; clicking an industry lists the companies behind
it, and clicking a company shows a summary of the coverage, its themes and every source with
links, plus the company's own channels. The chart can also be stacked by company.

Data refreshes every day through GitHub Actions and the page is published with GitHub Pages.

## Where the data comes from

| What | Source | How |
|---|---|---|
| Jobs gained / lost | ABS *Labour Force, Australia* (dataflow `ABS:LF`) | Free SDMX API at `data.api.abs.gov.au`, no key. Employed persons, month-on-month change. Seasonally adjusted for Australia and the six states; trend for NT and ACT (the ABS publishes no seasonally adjusted series for them). |
| Announcements | Google News RSS search (Australian edition), plus GDELT as a second index | Free, no key. Filtered to an allowlist of verified publishers in `config/sources.json`: national and metro news, wire services, trade press, unions, regulators, ASX. |
| Company channels | `config/companies.json` | About 265 tracked employers with industry, aliases, website, ASX page and LinkedIn page. Articles published on a company's own domain are accepted as sources; the links are shown in the pinned panel. |

ABS figures come out monthly, roughly three weeks after the reference month, so the most recent
one or two columns show announcements before the matching employment figure exists.

### What is not covered

* **Social media posts are not scraped.** LinkedIn has no public API and X's is paid. The page links
  to each tracked company's official channels instead, and company statements are picked up when
  they are reported or published on the company's own site.
* **Job figures are as reported in headlines**, not audited. Only confirmed Australian cuts are
  counted. Jobs at risk, worldwide figures, figures from a single newsletter, and cuts an employer has
  denied, dropped or averted are shown with a label and kept out of every total.
* Announced cuts are small next to monthly labour-market flows and often take months to occur.
  The two charts share a time axis for context; they do not show cause.

## How it works

```
pipeline/fetch_abs.py      ABS API            -> site/data/employment.json
pipeline/fetch_news.py     news feeds         -> data/articles.json        (grows daily, de-duplicated)
pipeline/build_events.py   articles -> events -> site/data/announcements.json
pipeline/llm.py            optional Claude pass: written summaries, Australian job figure, themes
pipeline/figures.py        reads a job figure, and how sure it is, from one headline
pipeline/stories.py        keeps each story's id and first-printed day as coverage grows
pipeline/edition.py        picks the lead, the front page and what is new -> site/data/edition.json
pipeline/paper.py          the newspaper: pictures, search index, headlines, answers
pipeline/pages.py          one small web page and share picture per story, and the RSS feed
pipeline/run.py            runs all of the above (the daily entry point)
pipeline/gate.py           the last check before publishing
site/                      static page (no build step, no dependencies)
.github/workflows/daily.yml   daily schedule, commits data, deploys Pages
```

`build_events.py` keeps a headline only if it describes job cuts, a closure or a restructure,
matches it to an employer (the registry first, then the subject of the headline), groups each
employer's coverage into one event, and derives the job figure, states and themes from keyword
rules in `config/taxonomy.json`. An event needs a tracked employer, a job figure, or two
independent outlets.

### Better summaries with Claude (optional)

Without an API key the hover text is a digest of the headlines. Add a repository secret named
`ANTHROPIC_API_KEY` (Settings -> Secrets and variables -> Actions) and each new event is also read
by Claude, which drops false positives, separates Australian from global job figures, and writes a
short summary and themes. Results are cached in `data/llm_cache.json`, so a daily run only
sends events that are new or have new coverage. The first run sends the whole history.

## Corrections

`config/corrections.json` has the last word on any story. Each entry names a story `id`, a `date`, what to `set` (for example `jobs`, `status`, `ai`, `date`), and a `reader` line that is printed in the Corrections column and on the story. `"drop": true` removes a story. An entry without an `id` is only printed. Readers report errors through GitHub issues.

`tests/headlines.json` holds headlines that were once misread, with the right reading. `python pipeline/check_headlines.py` checks them, and a push that breaks one is not published. Add a line when you find a new one. `node tests/answers.mjs` does the same for the search desk: what code answers by itself, and what the checker refuses. A sentence in a written answer that is wrong can be left out by adding it to `answers` in `config/spiked.json`.

## When it runs

Twice a night, at 14:17 and 19:17 UTC; GitHub usually starts scheduled runs three or four hours late. A push rebuilds from stored data without collecting news. After each run `gate.py` checks that the files agree with each other, that a scheduled run has not lost stories, and that the pages open in a browser. If it fails, the last good data is published again and the run is marked as failed. When the news search itself does not finish, the front page says so.

## Running it

```bash
python pipeline/run.py
```

Without asking anyone for news:

```bash
python pipeline/run.py --no-collect
```

```bash
python -m http.server 8000 --directory site
```

Backfill history from a given month (slow: about ten minutes per year):

```bash
python pipeline/fetch_news.py --backfill-from 2025-01
```

Only the Python standard library is needed unless you use the Claude step (`pip install -r requirements.txt`).

## One-time setup on GitHub

1. The workflow file must be on the repository's default branch for the daily schedule to run.
2. Settings -> Pages -> Source: **GitHub Actions**.
3. Optional: add the `ANTHROPIC_API_KEY` secret.

## Tuning

* Add or fix employers, aliases and links in `config/companies.json`.
* Add trusted publishers in `config/sources.json`.
* Adjust industries, theme keywords and place names in `config/taxonomy.json`.

## Hiring and pay by industry

`pipeline/fetch_industry.py` adds three official quarterly series by ANZSIC industry division, written to `site/data/industry.json` and shown in the hiring and pay section (`#hire`) of the main page and all ten layouts:

- [ABS Labour Account](https://www.abs.gov.au/statistics/labour/labour-accounts/labour-account-australia/latest-release): filled jobs, seasonally adjusted (dataflow `LABOUR_ACCT_Q`, measure M12).
- [ABS Job Vacancies](https://www.abs.gov.au/statistics/labour/jobs/job-vacancies-australia/latest-release): vacancies, original (dataflow `JV`).
- [ABS Wage Price Index](https://www.abs.gov.au/statistics/economy/price-indexes-and-inflation/wage-price-index-australia/latest-release): annual change in hourly rates of pay excluding bonuses, original (dataflow `WPI`).

## The newspaper: The Daily Roster

`site/roster/` is a newspaper with the latest 15 stories on its front page, an issue for each past month, a timeline for each employer, and a search desk that answers questions from the records. `pipeline/paper.py` sets it every day, after the data is in:

1. `build_corpus.py` turns the announcements into short passages, plus round-ups (by employer, industry, month, year and theme) and ABS figures. Code adds up every total, so the model never has to.
2. `rag.mjs index` embeds the passages with all-MiniLM-L6-v2 (Apache 2.0, reduced to 8 bits, in `site/roster/model/`). `rag.mjs score` runs the test questions in `config/questions.json` and writes `site/data/search-score.json`.
3. `headlines.py` has a local model, Qwen 3.5 9B (Apache 2.0), write each headline from the outlets' headlines. Stories about a dispute or denial always run under an outlet's own headline. `grounding.py` checks every number and word against them. After failed tries the paper prints an outlet's own headline, credited. To turn a headline down by hand, add it to `config/spiked.json`.
4. `rag.mjs answers` records answers for about 125 likely questions. Each sentence must cite a passage that contains its figures and names, or it is dropped. An answer stays in print while the passages it cites are unchanged.

Questions that ask for a count, a total or the latest news are not left to the model: `sum()` in `site/roster/rag.js` works them out from the records in the browser.

`local_llm.py` runs the model with llama.cpp in Docker. The weights come from Docker Hub, pinned by digest. Set `LLM_URL` to use a server you already have. Only headlines and answers whose sources changed are written again, within `MODEL_MINUTES` (default 40); the rest wait for the next run.

### Pictures

Every story has a picture. `pipeline/pictures.py` chooses it each day, before the headlines are written:

- **Chosen photos.** `config/pictures.json` lists free-licence photos from Wikimedia Commons for each employer, with a caption and the point to keep in view when cropping. A photo with a `when` pattern runs with stories that use those words. Of the rest, an employer's biggest story gets the first one listed and the others take turns.
- **New employers.** If an employer is not listed, the build uses the photo Wikidata records for it, but only when the match is certain: the same official website, or the exact name of an Australian organisation.
- **Drawings.** Where there is no photo, `site/roster/art.js` draws one of ten scenes in the section's colour, labelled as an illustration. The local model names the scene for a new employer. No picture is made by an image model.

Only public domain, CC0, CC BY and CC BY-SA photos are used. Each is downloaded once, resized into `site/data/pics/`, and credited beside the picture and on the photo credits page. Requests to Wikimedia carry the address of the published site as a contact, go one at a time, and stop if the server refuses; the paper then prints with the pictures it already has.

To look for more photos, list employers and search words in `data/scout/ask.json` and push it. The "Scout photos" workflow replies with contact sheets in `data/scout/` to choose from.

In the browser, `site/roster/rag.js` does the searching: the question is matched by meaning and by words, the rankings are merged, and the best five passages are shown. It is the same file the daily tests run. Readers can also connect a model on their own computer (Ollama, LM Studio, llama.cpp) to answer any other question.

The film on the "How this paper is made" page is drawn from the real data. To record it again, start a web server in `site/`, run `node video/data.mjs > video/data.js`, `node video/shots.js <address of roster/> <story id> "<question>"` and `node video/render.js film site/roster/how.mp4`. It follows one story and one question, chosen at the top of `video/data.mjs`.

`site/roster/model/` also holds ONNX Runtime Web (MIT), so the page loads no code from other sites.

## Layouts

`site/index.html` is the Control room layout. The other nine are `site/designs/d1.html` to `d10.html` (`d8.html` redirects to the main page), listed in `site/designs/index.html`. They all load `site/designs/core.js`, which holds the data loading, colours, tooltips, detail drawer and the hiring and pay helpers (`JD.loadHire`, `JD.showHire`). Dark pages set `<html data-theme="dark">` to get the dark palette.
