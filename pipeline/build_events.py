"""Turn collected headlines into company-level announcement events.

Rule-based by default (no API key needed):
  headline -> relevance filter -> company match (registry, then subject pattern)
  -> cluster per company in time -> job figure, states, themes, digest.
If ANTHROPIC_API_KEY is set, pipeline/llm.py refines each event (Australian job
figure, states, written summary, themes) and results are cached between runs.
"""
import hashlib
import re
import statistics
from collections import Counter
from datetime import date, datetime, timedelta, timezone

import figures as fg
import stories
from common import CONFIG, DATA, RAW, load_json, save_json, sydney_today
from figures import CUT, NOUN, VAGUE, job_figures, parse_num

NOISE = re.compile(
    r"^(will|why|how|what|who|is|are|can|could|should|opinion|analysis|explainer|letters?)\b|\?\s*$|"
    r"markets? (today|live|wrap)|asx (slumps|rises|falls|live)|\bcoach\b|premier league|\bnrl\b|\bafl\b|"
    r"\b(trump|doge|musk|white house|federal workers|\buk\b|britain|british|\bbbc\b|\bnhs\b|"
    r"new zealand|\bnz\b|kiwi|canada|qu[eé]bec|mongolia|simandou|chile|madagascar|iceland|utah|serbia|india's|china's|germany|german|europe|wall street|\bus\b jobs)\b", re.I)
AU_HINT = re.compile(r"\b(australia|australian|aussie|aussies|local|anz region)\b", re.I)
GLOBAL_PUBLISHERS = {"theguardian.com", "reuters.com", "bloomberg.com", "timeshighereducation.com",
                     "miningweekly.com", "theconversation.com", "hcamag.com", "businessinsider.com.au"}
AMBIGUOUS = re.compile(r"^(Seven|Nine|Target|Lion|Star|Crown|Origin|Catch|Seek|Opal|Toll|Rex|Block|Meta|Santos)$")
SUBJECT = re.compile(
    r"^(?:[A-Z][a-z]+ (?:giant|maker|chain|firm|retailer|miner|bank|airline|startup|start-up|company|group) )?"
    r"((?:[A-Z][\w&'’.-]*)(?: (?:of|and|&|[A-Z0-9][\w&'’.-]*)){0,3}?)(?:['’]s)? "
    r"(?:to |will |set to |plans to |confirms |announces |reportedly |quietly |has |is |staff|workers|employees|"
    r"job cuts|job losses|redundanc|lay-?offs|cuts|axes|slashes|sheds|sacks|lays off|collapses|enters|goes into|"
    r"closes|closing|shuts|restructur)")
AT = re.compile(r"\b(?:at|from|hit|hits|rock|rocks) ((?:[A-Z][\w&'’.-]*)(?: (?:[A-Z0-9][\w&'’.-]*)){0,3})")
STOP = set("""Union Unions Workers Staff Hundreds Thousands Dozens Australian Australia Aussie Aussies Jobs Job More
Fears Fear The A An Government Labor Coalition Liberals Greens AI Mass Major New Big Another Fresh Federal State
Minister Premier Treasurer Boss CEO Chief Experts Expert Report Tech Bank Banks Miner Retailer Company Companies
Business Businesses Employers Employees Economy Budget Inside Exclusive Revealed Breaking Watch Live Update
Massive Huge Brutal Shock Devastating Iconic Popular Beloved Struggling Embattled Troubled Collapsed Christmas
Sydney Melbourne Brisbane Perth Adelaide Hobart Darwin Canberra Victoria Queensland Tasmania NSW WA SA NT ACT
Nearly Almost Up Over About Around Local Regional Global World One Two Three Four Five Six Ten Half Public Private
Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August
September October November December Redundancies Redundancy Layoffs Restructure Staffers Senior Top Former
Transport Health Education Department Council University Universities Hospital Police Treasury Parliament
Opposition Dutton Albanese Chalmers Kennedy Mining Retail Media Housing Defence Energy Finance""".split())
LEAD = {"The", "A", "An", "Hundreds", "Thousands", "Dozens", "More", "Fears", "Exclusive", "Revealed",
        "Breaking", "Iconic", "Popular", "Beloved", "Struggling", "Embattled", "Troubled", "Collapsed",
        "Major", "Big", "Another", "Aussie", "Massive", "Huge", "Brutal", "Shock"}
STRICT_AU = re.compile(
    rf"(\d{{1,3}}(?:,\d{{3}})+|\d+)\+?\s+(?:Australian|Aussie|local)\s+{NOUN}|"
    rf"(\d{{1,3}}(?:,\d{{3}})+|\d+)\+?\s+{NOUN}\s+(?:in|across)\s+Australia", re.I)
POLITICS = re.compile(r"\bpbo\b|surplus|\b(dutton|coalition|opposition|election|pledge[sd]?|promis\w+|campaign|albanese|"
                      r"chalmers|liberals?|nationals|greens|one nation|polls?)\b", re.I)
GLOBAL_PUBLISHERS |= {"itnews.com.au", "crn.com.au", "arnnet.com.au", "ia.acs.org.au", "insideretail.com.au",
                      "au.finance.yahoo.com", "mumbrella.com.au", "adnews.com.au", "bandt.com.au",
                      "mediaweek.com.au", "hrmonline.com.au", "hrleader.com.au", "capitalbrief.com"}


# What may (or may not) follow a name that is also part of other names.
TAIL = {
    "Macquarie": r"(?! (?:Uni\b|University|Park|Street|Harbour|Island|Fields))",
    "Southern Cross": r"(?! (?:Uni\b|University|Care|Station|School|Cables?|Drive|Travel|Health))",
    "NBN": r"(?! (?:News|Television|TV))",       # WIN's newsroom in Newcastle, not the broadband network
    "Centrelink": r"(?! (?:move|help|support|payments?|queues?|claims?|rules?|offices? to help))",       # help for people who lost jobs elsewhere
    "ASX": r"(?=(?:['’]s)? (?:to |cuts|axes|slashes|staff|job|restructur|redundan|lays|sheds|confirms))",
}
# "Seven Nike-branded stores close" is a count of shops, not the network.
COUNTED = re.compile(r"\s+(?:[\w'’-]+\s+){0,2}(?:stores|shops|outlets|restaurants|cafes|pubs|venues|branches|"
                     r"factories|mines|schools|hospitals)\b", re.I)


KEEP_CASE = {"Bank Australia", "Big W", "Sydney University", "Melbourne University"}
PLACES = load_json(CONFIG / "taxonomy.json")["states"]


def load_registry():
    tax = load_json(CONFIG / "taxonomy.json")
    comps = load_json(CONFIG / "companies.json")["companies"]
    matchers = []
    for c in comps:
        for name in [c["name"], *c.get("aliases", [])]:
            # "Whyalla steelworks" is the Whyalla Steelworks, but "target" is not Target
            loose = re.I if " " in name and not name.startswith("The ") and name not in KEEP_CASE else 0
            matchers.append((re.compile(rf"(?<![\w-]){re.escape(name)}(?![\w-]){TAIL.get(name, '')}", loose), c, name))
    matchers.sort(key=lambda m: -len(m[2]))
    return tax, {c["name"]: c for c in comps}, matchers


CAMPUS = re.compile(r"\b(academics?|lecturers?|humanities|campus|universit\w+|students?)\b", re.I)      # "Macquarie" in these is the university, not the bank

# "300 mine jobs at risk in standoff with Origin Energy": the jobs are someone else's.
OTHER_SIDE = re.compile(r"\b(?:standoff|stand-off|stalemate|dispute|impasse|row) with (?:the )?$|"
                        r"\b(?:former|formerly|ex-?)\s?$", re.I)
SPIN_OFF = re.compile(r"\s+(?:spin-?off|alumni)\b", re.I)        # "PwC spin-off Scyne": Scyne is another company


def find_company(title, matchers):
    best = None
    for rx, comp, name in matchers:
        m = rx.search(title)
        if not m or OTHER_SIDE.search(title[:m.start()]) or SPIN_OFF.match(title, m.end()):
            continue
        if AMBIGUOUS.match(name):
            after = title[m.end():m.end() + 12].lower()
            if re.match(r"\s+(jobs|staff|workers|people|years|months|days|per|in ten|of)\b", after):
                continue
            if name in ("Seven", "Nine") and COUNTED.match(title, m.end()):
                continue
        if best is None or m.start() < best[0]:
            best = (m.start(), comp["name"])
    if best and best[1].startswith("Macquarie") and CAMPUS.search(title):
        return "Macquarie University", any(c["name"] == "Macquarie University" for _, c, _ in matchers)
    if best:
        return best[1], True
    for rx in (SUBJECT, AT):
        m = rx.search(title)
        if m:
            subj = re.sub(r"['’]s$", "", m.group(1).strip(" .,'’"))
            subj = re.sub(r"^[\w.]+-(?:owned|backed|based) ", "", subj)
            words = subj.split()
            while words and words[0] in LEAD:
                words = words[1:]
            subj = " ".join(words)
            if (subj and words[-1] not in STOP and words[0] not in STOP and len(subj) > 2 and not subj.isdigit()
                    and not find_states(PLACES, subj)):
                return subj, False
    return None, False


def first_match(table, text):
    return [k for k, pat in table.items() if re.search(pat, text, re.I)]


def find_states(table, text):
    return [k for k, pat in table.items()
            if re.search(pat, text, re.I) or re.search(rf"(?<![\w-]){k}(?![\w-])", text)]


def load_unnamed():
    """Headlines a person has matched to an employer, because the headline does not name one."""
    rows = load_json(CONFIG / "unnamed.json", {"headlines": []})["headlines"]
    return [(re.compile(r["match"], re.I), r["company"]) for r in rows]


def relevant(title, tracked):
    if CUT.search(title):
        return True
    return tracked and bool(fg.OFFSHORE.search(title) or fg.CLOSE.search(title))


WRAP = re.compile(r"(?:Markets today: )?ASX \w+[^;]*;")


def sort_headlines(arts, registry, matchers, types):
    """Headlines per employer, and the ones that report a cut but match no employer."""
    by_company, missed, total, unnamed = {}, [], 0, load_unnamed()
    for a in arts:
        t = a["title"]
        if WRAP.match(t):       # "ASX closes higher as NAB jumps; Santos cuts jobs" is about Santos
            t = next((c.strip() for c in t.split(";") if fg.CUT.search(c)), t)
        a["source_type"] = types.get(a["domain"], a["source_type"])
        hand = next((r for r in unnamed if r[0].search(t)), None)
        if hand:
            company, known = hand[1], hand[1] in registry
            if not company:
                continue
        else:
            if NOISE.search(t) or POLITICS.search(t):
                continue
            company, known = find_company(t, matchers)
            if not relevant(t, known):
                continue
            abroad = a["domain"] in GLOBAL_PUBLISHERS and not AU_HINT.search(t)
            if not company:
                if not abroad and max(job_figures(t), default=0) >= 20:
                    missed.append(a)
                continue
            if not known and abroad:
                continue
        merged = registry[company].get("merged_into") if known else None
        if merged and a["published"] >= merged["from"]:
            company = merged["name"]
        total += 1
        by_company.setdefault(company, []).append(a)
    return by_company, missed, total


def clusters(items):
    """One employer's headlines, split wherever there are three quiet weeks or two months have passed."""
    items.sort(key=lambda a: a["published"])
    first, kept = {}, []
    for a in items:     # the same title at another outlet weeks later is the old story printed again
        d = first.setdefault(fg.plain(a["title"]), a["published"])
        if (date.fromisoformat(a["published"]) - date.fromisoformat(d)).days <= 14:
            kept.append(a)
    out, cur = [], []
    for a in kept:
        d = date.fromisoformat(a["published"])
        if cur and ((d - date.fromisoformat(cur[-1]["published"])).days > 21
                    or (d - date.fromisoformat(cur[0]["published"])).days > 60):
            out.append(cur)
            cur = []
        cur.append(a)
    out.append(cur)
    return [c for c in out if not all(fg.ASIDE.search(a["title"]) for a in c)]


def australian_figures(a, comp, local):
    """The figures in one headline that count Australian jobs. local: another report ties this story to Australia."""
    t, found = a["title"], [n for n in job_figures(a["title"]) if n <= 15000]
    if fg.HIRING.search(t):
        return []
    if comp and comp.get("local_sites") and re.search(comp["local_sites"], t, re.I):
        return found                # a multinational's own Australian site
    if comp and comp.get("global"):
        if comp.get("au_desk") and (local or a["domain"] not in GLOBAL_PUBLISHERS) and not fg.GLOBAL_FIG.search(t):
            return [n for n in found if n <= 2000]      # the Australian arm of a multinational
        # otherwise only a figure the headline ties to Australia
        return [n for m in STRICT_AU.finditer(t) for n in [parse_num(m.group(1) or m.group(2), True)] if n]
    return [] if fg.GLOBAL_FIG.search(t) else found


def vote(titles_figures):
    """The figure most headlines give. A story on three mastheads has one vote. Ties go to the larger figure."""
    votes, seen = Counter(), set()
    for title, figs in titles_figures:
        key = fg.plain(title)
        if key not in seen:
            seen.add(key)
            votes.update(set(figs))
    if not votes:
        return None
    top = max(votes.values())
    return int(statistics.median_high([n for n, c in votes.items() if c == top]))


NOTES = {
    "follow_up": "continuing coverage of an earlier announcement",
    "worldwide": "{n} worldwide; the Australian share was not reported",
    "tip": "{n} in one newsletter's report that nobody else has confirmed; not counted",
    "at_risk": "{n} at risk; not counted as cut",
    "reversed": "the plan was dropped; not counted",
    "denied": "the employer denies it; not counted",
    "averted": "the jobs were saved; not counted",
}


SOME_HERE = re.compile(r"\b(dozens|hundreds|thousands) of (?:Australian|Aussie|local)\b", re.I)


def note(status, reported, vague):
    n = f"{reported:,}" if reported else (vague or "")
    if status == "worldwide" and not reported:
        return vague or "not reported"
    if status in ("tip", "at_risk") and not n:
        return {"tip": "one newsletter's report that nobody else has confirmed", "at_risk": "jobs at risk; no figure reported"}[status]
    return NOTES[status].format(n=n[:1].upper() + n[1:]) if status in NOTES else (vague or "not reported")


def read_cluster(cl, comp, company, prev, tax):
    """(event, figures) for one run of headlines about one employer, or None if there is not enough to print."""
    main = [a for a in cl if not fg.ASIDE.search(a["title"])]
    text = " . ".join(a["title"] for a in main)
    here = SOME_HERE.search(text)
    local = bool(AU_HINT.search(text) or find_states(tax["states"], text) or (comp or {}).get("home"))
    own = [(a["title"], australian_figures(a, comp, local), a["source_type"] == "tip") for a in main]
    figs = {n for _, f, _ in own for n in f}
    reported = vote([(t, f) for t, f, tip in own if not tip])
    tipped = reported is None
    reported = reported or vote([(t, f) for t, f, _ in own])
    world = None if reported else vote([(a["title"], job_figures(a["title"])) for a in main if not fg.HIRING.search(a["title"])])
    vague = VAGUE.search(text)
    vague = vague.group(1).lower() if vague else None
    outlets = {a["domain"] for a in cl}
    if comp and comp.get("global") and not local and not reported:
        return None             # a multinational with no Australian angle in any headline
    if not comp and not local and ((reported or 0) > 2000 or outlets <= GLOBAL_PUBLISHERS):
        return None             # an unknown employer, and nothing ties it to Australia
    if not comp and reported is None and len(outlets) < 2:
        return None             # one headline, no figure, nobody we know

    titles = {fg.plain(a["title"]): a["title"] for a in main}.values()
    first = date.fromisoformat(main[0]["published"])
    # outlets can report one cut with different figures, so compare with all of them
    old = bool(reported and prev and reported in prev[0] and (first - prev[1]).days < 540)
    status = None
    if sum(bool(fg.REVERSED.search(t)) for t in titles) * 3 >= len(titles):
        status = "reversed"
    elif sum(fg.denied(t) for t in titles) * 2 >= len(titles):
        status = "denied"
    elif old:
        status = "follow_up"
    elif all(a["source_type"] == "tip" for a in cl) or (tipped and reported):
        status = "tip"
    elif reported and not any(fg.certain(t) for t, f, _ in own if reported in f):
        status = "at_risk"
    elif not reported and all(not fg.certain(t) or fg.insolvent_only(t) for t in titles):
        status = "at_risk"
    elif world and ((comp or {}).get("global") or any(fg.GLOBAL_FIG.search(t) for t in titles)):
        status, reported = "worldwide", world
    jobs = reported if reported and status is None else None

    names = [company, *(comp or {}).get("aliases", [])]
    kinds, ai = fg.themes(list(titles), tax["themes"], names)
    pubs = list(dict.fromkeys(a["publisher"] for a in cl))
    distinct = []
    for t in sorted(titles, key=lambda t: -len(job_figures(t))):
        if all(len(set(t.lower().split()) & set(o.lower().split())) < 5 for o in distinct):
            distinct.append(t)
    return {
        "id": None,
        "signature": hashlib.sha1("|".join(sorted(a["id"] for a in cl)).encode()).hexdigest()[:12],
        "company": company,
        "tracked": bool(comp),
        "industry": comp["industry"] if comp else (first_match(tax["industry_keywords"], text) or ["other"])[0],
        "date": main[0]["published"],
        "month": main[0]["published"][:7],
        "last_reported": cl[-1]["published"],
        "jobs": jobs,
        "reported": reported if not jobs else None,
        "status": status,
        "jobs_note": "figure from headlines" if jobs else f"{reported:,} worldwide, {here.group(1).lower()} of them in Australia"
        if status == "worldwide" and reported and here else note(status, reported, vague),
        "ai": ai,
        "states": find_states(tax["states"], text),
        "themes": kinds,
        "summary": f"{len(cl)} report{'s' if len(cl) != 1 else ''} from {', '.join(pubs[:4])}{' and others' if len(pubs) > 4 else ''}; "
                   "{figure}. Key headlines: " + " | ".join(distinct[:3]),
        "summary_method": "headline digest",
        "links": comp.get("links", {}) if comp else {},
        "sources": [{"title": a["title"], "url": a["url"], "publisher": a["publisher"],
                     "type": a["source_type"], "date": a["published"]} for a in cl],
        "_ids": [a["id"] for a in cl],
        "_figures": figs if jobs else set(),
    }


def finish(e):
    """The job figure can still change after the headlines are read, so the digest gets it last."""
    if e["summary_method"] == "headline digest":
        n = e["jobs_note"]
        figure = f"about {e['jobs']:,} jobs reported" if e["jobs"] else f"{n} of jobs reported" if n in ("hundreds", "thousands", "dozens") \
            else "no job figure in headlines" if n == "not reported" else n
        e["summary"] = e["summary"].replace("{figure}", figure, 1)
    return {k: v for k, v in e.items() if not k.startswith("_")}


def by_hand(registry):
    for m in load_json(CONFIG / "manual_events.json", {"events": []})["events"]:
        if not m.get("sources") or not m.get("company") or not m.get("date"):
            print("manual event skipped (needs company, date and a source):", m.get("company"))
            continue
        comp = registry.get(m["company"])
        yield {
            "id": hashlib.sha1(f"manual|{m['company']}|{m['date']}".encode()).hexdigest()[:10],
            "signature": "manual", "company": m["company"], "tracked": bool(comp),
            "industry": m.get("industry") or (comp or {}).get("industry", "other"),
            "date": m["date"], "month": m["date"][:7], "last_reported": max(s["date"] for s in m["sources"]),
            "jobs": m.get("jobs"), "reported": None, "status": m.get("status"),
            "jobs_note": m.get("jobs_note", "added manually"), "ai": m.get("ai"),
            "states": m.get("states", []), "themes": m.get("themes", []),
            "summary": m.get("summary", ""), "summary_method": "written manually",
            "links": (comp or {}).get("links", {}), "sources": m["sources"], "_ids": [], "_figures": set(),
        }


def correct(events, registry):
    """config/corrections.json: what a person has checked and changed. It has the last word."""
    known = {e["id"]: e for e in events}
    for c in load_json(CONFIG / "corrections.json", {"corrections": []})["corrections"]:
        e = known.get(c.get("id"))
        if c.get("id") and not e:
            print("correction for a story that is not there:", c["id"], c.get("company"))
            continue
        if not e:
            continue
        if c.get("drop") or c.get("merge_into"):
            into = known.get(c.get("merge_into"))
            if into:
                have = {s["url"] for s in into["sources"]}
                into["sources"] = sorted([*into["sources"], *(s for s in e["sources"] if s["url"] not in have)], key=lambda s: s["date"])
                into["_ids"] += e["_ids"]
                into["date"], into["last_reported"] = into["sources"][0]["date"], into["sources"][-1]["date"]
            e["_gone"] = c.get("merge_into") or True
            continue
        e["sources"] = sorted([*e["sources"], *c.get("sources", [])], key=lambda s: s["date"])
        change = c.get("set", {})
        e.update(change)
        if "company" in change:
            comp = registry.get(change["company"])
            e.update(tracked=bool(comp), links=(comp or {}).get("links", {}), industry=change.get("industry") or (comp or e)["industry"])
        if "date" in change:
            e["month"] = change["date"][:7]
        elif "month" in change:       # printed under the month the cut was announced in
            e["date"] = max(e["date"], next((s["date"] for s in e["sources"] if s["date"][:7] == change["month"]), change["month"] + "-01"))
        if "status" in change:
            if change["status"] in NOTES:
                e["reported"], e["jobs"] = change.get("reported", e["jobs"] or e["reported"]), None
                e["jobs_note"] = change.get("jobs_note") or note(e["status"], e["reported"], None)
            elif e["jobs"] is None and e["reported"]:
                e["jobs"], e["reported"], e["jobs_note"] = e["reported"], None, "figure from headlines"
        if change.get("jobs"):
            e["reported"], e["status"], e["jobs_note"] = None, None, change.get("jobs_note", "figure checked by hand")
        if c.get("update"):
            e["update"] = c["update"]
            e["last_reported"] = max(e["last_reported"], c["update"]["date"])
        if c.get("reader"):
            e.setdefault("corrections", []).append({"date": c["date"], "text": c["reader"]})
    return [e for e in events if not e.get("_gone")], [e for e in events if e.get("_gone")]


def build():
    tax, registry, matchers = load_registry()
    arts = load_json(RAW / "articles.json", {"articles": []})["articles"]
    types = {d: v[1] for d, v in load_json(CONFIG / "sources.json")["domains"].items()}
    by_company, missed, total = sort_headlines(arts, registry, matchers, types)

    events = []
    for company, items in by_company.items():
        prev = None
        for cl in clusters(items):
            e = read_cluster(cl, registry.get(company), company, prev, tax)
            if not e:
                continue
            if e["_figures"]:
                prev = (e["_figures"], date.fromisoformat(e["date"]))
            events.append(e)

    manual = list(by_hand(registry))
    try:
        import llm
        events = llm.enrich(events, tax)
    except ImportError as exc:  # anthropic SDK not installed
        print("LLM enrichment skipped:", exc)
    events.sort(key=lambda e: (e["date"], e["company"]))
    old = stories.load()
    stories.name(events, old, {e["id"] for e in manual})
    for e in events:
        e["_own"] = list(e["_ids"])         # before another story is merged into it
    events, gone = correct(events + manual, registry)
    events.sort(key=lambda e: (e["date"], e["company"]))
    stories.save(events, gone, old, {a["id"]: a for a in arts})
    events = [finish(e) for e in events]

    live = {e["id"] for e in events}
    save_json(DATA / "corrections.json", {"items": sorted(
        ({"date": c["date"], "company": c["company"], "text": c["reader"], **({"id": c["id"]} if c.get("id") in live else {})}
         for c in load_json(CONFIG / "corrections.json", {"corrections": []})["corrections"] if c.get("reader")), key=lambda c: (c["date"], "id" not in c), reverse=True)})     # newest first, general ones before single stories
    recent = (date.fromisoformat(sydney_today()) - timedelta(days=60)).isoformat()
    missed = [{"date": a["published"], "publisher": a["publisher"], "title": a["title"], "jobs": job_figures(a["title"])}
              for a in reversed(missed) if a["published"] >= recent]
    save_json(RAW / "unmatched.json", {
        "_comment": "Headlines of the last 60 days with a job figure and no employer we could name. If one is a real Australian cut, "
                    "add it to config/unnamed.json (or the employer to config/companies.json).", "headlines": missed})
    out = {
        "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "industries": tax["industries"],
        "article_count": len(arts),
        "relevant_article_count": total,
        "events": events,
    }
    save_json(DATA / "announcements.json", out)
    print(f"events: {len(events)} from {total} relevant of {len(arts)} articles; with a counted figure: "
          f"{sum(1 for e in events if e['jobs'])}, {sum(e['jobs'] or 0 for e in events):,} jobs; "
          f"at risk {sum(e['reported'] or 0 for e in events if e['status'] == 'at_risk'):,}; "
          f"headlines with a figure and no employer, last 60 days: {len(missed)}")
    return out


if __name__ == "__main__":
    build()
