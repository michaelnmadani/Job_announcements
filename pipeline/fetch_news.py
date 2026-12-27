"""Collect job-loss / restructuring headlines from verified sources.

Feeds used (no API keys needed):
  * Google News RSS search (Australian edition) - aggregates news outlets,
    trade press, union and company newsrooms. Date operators allow backfill.
  * GDELT DOC 2.0 API (optional second index, recent 3 months only).

Only items whose publisher domain is on the allowlist in config/sources.json,
or is a tracked company's own domain (config/companies.json), are kept.
"""
import argparse
import hashlib
import html
import json
import re
import sys
import time
import urllib.parse
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

from common import CONFIG, RAW, SYDNEY, http_get, load_json, save_json

GN = "https://news.google.com/rss/search?q={q}&hl=en-AU&gl=AU&ceid=AU:en"
GDELT = ("https://api.gdeltproject.org/api/v2/doc/doc?query={q}&mode=artlist"
         "&format=json&maxrecords=250&timespan={span}")

QUERIES = [
    "redundancies Australia",
    '"job cuts" Australia',
    '"jobs to go" OR "axes jobs" OR "cuts jobs" OR "slashes jobs" OR "to axe" jobs Australia',
    "restructure staff roles cut Australia",
    "layoffs OR \"laid off\" OR retrenched staff Australia",
    "closure OR \"to close\" workers jobs lost Australia",
    "administration OR liquidation OR collapse jobs staff Australia",
]
STATE_QUERIES = ["New South Wales", "Victoria", "Queensland", "South Australia",
                 "Western Australia", "Tasmania", "Northern Territory", "Canberra"]


ENOUGH = 0.8        # share of searches that must answer before a collection counts as done


def norm_domain(url):
    host = urllib.parse.urlparse(url).netloc.lower()
    return re.sub(r"^(www|amp|m)\.", "", host)


def load_allowlist():
    domains = {d: {"publisher": v[0], "type": v[1]}
               for d, v in load_json(CONFIG / "sources.json")["domains"].items()}
    for c in load_json(CONFIG / "companies.json", {"companies": []})["companies"]:
        site = c.get("links", {}).get("website")
        if site:
            domains.setdefault(norm_domain(site), {"publisher": c["name"], "type": "company"})
    return domains


def classify(domain, allow):
    """Return allowlist entry for a domain or one of its parent domains."""
    parts = domain.split(".")
    for i in range(len(parts) - 1):
        hit = allow.get(".".join(parts[i:]))
        if hit:
            return hit
    return None


def article_id(title, domain):
    key = re.sub(r"[^a-z0-9]+", " ", title.lower()).strip() + "|" + domain
    return hashlib.sha1(key.encode()).hexdigest()[:14]


def google_news(query):
    xml = http_get(GN.format(q=urllib.parse.quote_plus(query)))
    for item in re.findall(r"<item>(.*?)</item>", xml, re.S):
        def tag(name):
            m = re.search(rf"<{name}[^>]*>(.*?)</{name}>", item, re.S)
            return html.unescape(m.group(1)).strip() if m else ""
        src = re.search(r'<source url="([^"]+)">(.*?)</source>', item, re.S)
        if not src:
            continue
        publisher = html.unescape(src.group(2)).strip()
        title = tag("title")
        if title.endswith(" - " + publisher):
            title = title[: -len(publisher) - 3]
        try:
            published = parsedate_to_datetime(tag("pubDate")).astimezone(SYDNEY).date().isoformat()
        except (TypeError, ValueError):
            continue
        yield {"title": title, "url": tag("link"), "domain": norm_domain(src.group(1)),
               "published": published, "via": "google-news"}


def gdelt(query, span="7d"):
    try:
        body = http_get(GDELT.format(q=urllib.parse.quote(query), span=span), retries=1)
        arts = json.loads(body).get("articles", [])
    except (RuntimeError, ValueError):
        return  # GDELT is best-effort (rate limited); Google News is the primary feed
    for a in arts:
        if a.get("language") != "English" or not a.get("seendate"):
            continue
        yield {"title": a["title"].strip(), "url": a["url"], "domain": norm_domain(a["url"]),
               "published": datetime.strptime(a["seendate"][:15] + "+0000", "%Y%m%dT%H%M%S%z").astimezone(SYDNEY).date().isoformat(),
               "via": "gdelt"}


GIVE_UP = 5         # refusals in a row, after which asking again would only make it worse


def collect(queries, store, allow, pause=1.0, gdelt_span=None, tally=None):
    """tally counts the searches that answered: {"ok": 0, "total": 0}."""
    added, refused = 0, 0
    queries = list(queries)
    if tally:
        tally["total"] += len(queries)
    for q in queries:
        if refused == GIVE_UP:
            print(f"  {GIVE_UP} searches in a row were refused; stopping")
            break
        feeds = [gdelt(q, gdelt_span)] if gdelt_span else [google_news(q)]
        for feed in feeds:
            try:
                for art in feed:
                    meta = classify(art["domain"], allow)
                    if not meta:
                        continue
                    aid = article_id(art["title"], art["domain"])
                    if aid in store:
                        continue
                    store[aid] = {**art, "id": aid, "publisher": meta["publisher"],
                                  "source_type": meta["type"]}
                    added += 1
                refused = 0
                if tally:
                    tally["ok"] += 1
            except RuntimeError as exc:
                refused += 1
                print("  feed failed:", exc)
        time.sleep(pause)
    return added


def watch_queries():
    """One dedicated search per employer flagged watch: true in companies.json."""
    for c in load_json(CONFIG / "companies.json")["companies"]:
        if c.get("watch"):
            names = " OR ".join(f'"{n}"' for n in [c["name"], *c.get("aliases", [])][:4])
            yield f'({names}) "job cuts" OR redundancies OR jobs OR staff OR restructure'
            for term in c.get("watch_terms", []):
                yield f'"{c["name"]}" "{term}" jobs OR roles OR redundancies OR restructure OR staff'


def month_windows(start, end):
    """Half-month windows (Google News caps each search at ~100 items)."""
    cur = date(start.year, start.month, 1)
    while cur <= end:
        nxt = date(cur.year + (cur.month == 12), cur.month % 12 + 1, 1)
        mid = cur + timedelta(days=15)
        yield cur, mid
        yield mid, nxt
        cur = nxt


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backfill-from", help="YYYY-MM: backfill history from this month")
    ap.add_argument("--watch-only", action="store_true",
                    help="with --backfill-from: only the per-employer watch searches, in two-month windows")
    ap.add_argument("--days", type=int, default=7, help="daily mode look-back window")
    args = ap.parse_args()

    allow = load_allowlist()
    path = RAW / "articles.json"
    store = {a["id"]: a for a in load_json(path, {"articles": []})["articles"]}
    before = len(store)

    if args.backfill_from:
        y, m = map(int, args.backfill_from.split("-"))
        wins = list(month_windows(date(y, m, 1), date.today()))
        if args.watch_only:  # merge the half-month windows into two-month ones
            wins = [(wins[i][0], wins[min(i + 3, len(wins) - 1)][1]) for i in range(0, len(wins), 4)]
        for a, b in wins:
            base = list(watch_queries()) if args.watch_only else QUERIES
            qs = [f"{q} after:{a.isoformat()} before:{b.isoformat()}" for q in base]
            n = collect(qs, store, allow, pause=0.4)
            print(f"{a} .. {b}: +{n}", flush=True)
    else:
        qs = [f"{q} when:{args.days}d" for q in QUERIES]
        qs += [f"redundancies OR \"job cuts\" OR layoffs {s} when:{args.days}d" for s in STATE_QUERIES]
        qs += [f"{q} when:{args.days}d" for q in watch_queries()]
        tally = {"ok": 0, "total": 0}
        collect(qs, store, allow, pause=0.5, tally=tally)
        collect(["(redundancies OR \"job cuts\" OR layoffs) sourcecountry:AS"], store, allow,
                gdelt_span=f"{args.days}d")

    arts = sorted(store.values(), key=lambda a: (a["published"], a["id"]))
    save_json(path, {"updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                     "articles": arts})
    print(f"articles: {before} -> {len(arts)}")
    if not args.backfill_from:
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        good = tally["ok"] >= ENOUGH * tally["total"]
        was = load_json(RAW / "collect.json", {})
        save_json(RAW / "collect.json", {"tried": now, "finished": now if good else was.get("finished"), **tally})
        print(f"searches answered: {tally['ok']} of {tally['total']}")
        if not good:
            sys.exit("too few news searches answered for a complete edition")


if __name__ == "__main__":
    main()
