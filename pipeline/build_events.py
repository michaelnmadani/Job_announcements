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
from datetime import date, datetime, timezone

from common import CONFIG, DATA, RAW, load_json, save_json

NOUN = r"(?:jobs?|staff|roles?|positions?|workers?|employees|workforce|public servants|redundancies|people)"
CUT = re.compile(
    r"redundan|job cuts?|job loss|lay-?offs?|laid off|lays? off|retrench|downsiz|headcount|"
    r"workforce reduction|stood down|restructur|\bcull|"
    rf"\b(?:cuts?|cutting|axe[sd]?|axing|slash(?:es|ed|ing)?|sheds?|shedding|sack(?:s|ed|ing)?|"
    rf"scraps?|eliminat\w+)\b.{{0,45}}\b{NOUN}\b|"
    rf"\b{NOUN}\b.{{0,40}}\b(?:axed|cut|slashed|sacked|redundant|to go|lost|gone|culled|at risk|on the line|in limbo)\b|"
    rf"\b(?:closure|to close|closes|closing|shuts?|shutting|collaps\w+|administration|liquidation|receivership)\b.{{0,70}}\b{NOUN}\b|"
    rf"\b{NOUN}\b.{{0,70}}\b(?:closure|to close|closes|closing|shuts?|collaps\w+|administration|liquidation)\b", re.I)
NOISE = re.compile(
    r"^(will|why|how|what|who|is|are|can|could|should|opinion|analysis|explainer|letters?)\b|\?\s*$|"
    r"markets? (today|live|wrap)|asx (slumps|rises|falls|live)|\bcoach\b|premier league|\bnrl\b|\bafl\b|"
    r"\b(trump|doge|musk|white house|federal workers|\buk\b|britain|british|\bbbc\b|\bnhs\b|"
    r"new zealand|\bnz\b|kiwi|canada|qu[eé]bec|mongolia|simandou|chile|madagascar|iceland|utah|serbia|india's|china's|germany|german|europe|wall street|\bus\b jobs)\b", re.I)
AU_HINT = re.compile(r"\b(australia|australian|aussie|aussies|local|anz region)\b", re.I)
GLOBAL_PUBLISHERS = {"theguardian.com", "reuters.com", "bloomberg.com", "timeshighereducation.com",
                     "miningweekly.com", "theconversation.com", "hcamag.com", "businessinsider.com.au"}
AMBIGUOUS = re.compile(r"^(Seven|Nine|Target|Lion|Star|Crown|Origin|Catch|Seek|Opal|Toll|Rex|Block|Meta|Santos)$")
NUM = re.compile(
    rf"(?<![$\w.])(\d{{1,3}}(?:,\d{{3}})+|\d+(?:\.\d+)?k?)\+?\s+(?:[\w'-]+\s+){{0,3}}?"
    rf"(?:{NOUN}|job cuts|job losses|lay-?offs|sackings)\b", re.I)
NUM_VERB = re.compile(
    r"\b(?:cuts?|cutting|axe[sd]?|axing|slash(?:es|ed|ing)?|sheds?|shedding|sack(?:s|ed|ing)?|lays? off|"
    r"laid off|loses?|losing|lose)\s+(?:up to |nearly |almost |about |around |more than |over |another )?"
    r"(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?k?)(?!\s*(?:%|per ?cent|pc\b|m\b|bn\b|million|billion|stores|branches|shops|sites|years|days|months|weeks))\b", re.I)
VAGUE = re.compile(r"\b(dozens|scores|hundreds|thousands)\b", re.I)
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
GLOBAL_FIG = re.compile(r"\b(global|globally|worldwide|world-wide|around the world)\b", re.I)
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


PLACES = load_json(CONFIG / "taxonomy.json")["states"]


def load_registry():
    tax = load_json(CONFIG / "taxonomy.json")
    comps = load_json(CONFIG / "companies.json")["companies"]
    matchers = []
    for c in comps:
        for name in [c["name"], *c.get("aliases", [])]:
            matchers.append((re.compile(rf"(?<![\w-]){re.escape(name)}(?![\w-]){TAIL.get(name, '')}"), c, name))
    matchers.sort(key=lambda m: -len(m[2]))
    return tax, {c["name"]: c for c in comps}, matchers


CAMPUS = re.compile(r"\b(academics?|lecturers?|humanities|campus|universit\w+|students?)\b", re.I)      # "Macquarie" in these is the university, not the bank

# "300 mine jobs at risk in standoff with Origin Energy": the jobs are someone else's.
OTHER_SIDE = re.compile(r"\b(?:standoff|stand-off|stalemate|dispute|impasse|row) with (?:the )?$", re.I)


def find_company(title, matchers):
    best = None
    for rx, comp, name in matchers:
        m = rx.search(title)
        if not m or OTHER_SIDE.search(title[:m.start()]):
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


def parse_num(s):
    s = s.lower().replace(",", "")
    v = float(s[:-1]) * 1000 if s.endswith("k") else float(s)
    return int(v) if 5 <= v <= 60000 and not 1990 <= v <= 2040 else None


def job_figures(title):
    title = re.sub(r"\b(?:Channel|Network|Top|Big|Ten|Triple)\s+\d+\b", "", title)
    out = [parse_num(m.group(1)) for rx in (NUM, NUM_VERB) for m in rx.finditer(title)]
    return [n for n in out if n]


def first_match(table, text):
    return [k for k, pat in table.items() if re.search(pat, text, re.I)]


def find_states(table, text):
    return [k for k, pat in table.items()
            if re.search(pat, text, re.I) or re.search(rf"(?<![\w-]){k}(?![\w-])", text)]


def build():
    tax, registry, matchers = load_registry()
    arts = load_json(RAW / "articles.json", {"articles": []})["articles"]
    by_company = {}
    relevant = 0
    for a in arts:
        t = a["title"]
        if not CUT.search(t) or NOISE.search(t) or POLITICS.search(t):
            continue
        company, known = find_company(t, matchers)
        if not company:
            continue
        if not known and a["domain"] in GLOBAL_PUBLISHERS and not AU_HINT.search(t):
            continue
        merged = registry[company].get("merged_into") if known else None
        if merged and a["published"] >= merged["from"]:
            company = merged["name"]
        relevant += 1
        by_company.setdefault(company, []).append(a)

    events = []
    for company, items in by_company.items():
        items.sort(key=lambda a: a["published"])
        clusters, cur = [], []
        for a in items:
            d = date.fromisoformat(a["published"])
            if cur and ((d - date.fromisoformat(cur[-1]["published"])).days > 21
                        or (d - date.fromisoformat(cur[0]["published"])).days > 60):
                clusters.append(cur)
                cur = []
            cur.append(a)
        clusters.append(cur)
        comp = registry.get(company)
        last_fig = {}
        for cl in clusters:
            text = " . ".join(a["title"] for a in cl)
            figs = []
            for a in cl:
                if comp and comp.get("local_sites") and re.search(comp["local_sites"], a["title"], re.I):
                    # a multinational's own Australian site: its figure is Australian
                    figs += [n for n in job_figures(a["title"]) if n <= 15000]
                elif comp and comp.get("global"):
                    # multinational: only take a figure the headline ties to Australia
                    figs += [n for m in STRICT_AU.finditer(a["title"])
                             for n in [parse_num(m.group(1) or m.group(2))] if n]
                elif not GLOBAL_FIG.search(a["title"]):
                    figs += [n for n in job_figures(a["title"]) if n <= 15000]
            jobs = None
            if figs:
                top = Counter(figs).most_common()
                best = [n for n, c in top if c == top[0][1]]
                jobs = int(statistics.median_high(best))
            vague = VAGUE.search(text)
            local = bool(AU_HINT.search(text) or find_states(tax["states"], text))
            if comp and comp.get("global") and not local:
                continue  # multinational with no Australian angle in any headline
            if not comp and not local and ((jobs or 0) > 2000
                                           or all(a["domain"] in GLOBAL_PUBLISHERS for a in cl)):
                continue  # unknown employer, nothing tying it to Australia
            prev = last_fig.get(company)
            # outlets can report one cut with different figures, so compare with all of them
            repeat = bool(jobs and prev and jobs in prev[0]
                          and (date.fromisoformat(cl[0]["published"]) - prev[1]).days < 540)
            if jobs and not repeat:
                last_fig[company] = (set(figs), date.fromisoformat(cl[0]["published"]))
            if repeat:
                jobs = None
            # evidence threshold: a known employer, a figure, or corroboration by 2+ outlets
            if not comp and jobs is None and len({a["domain"] for a in cl}) < 2:
                continue
            industry = comp["industry"] if comp else (first_match(tax["industry_keywords"], text) or ["other"])[0]
            states = find_states(tax["states"], text)
            themes = first_match(tax["themes"], text)[:4]
            pubs = list(dict.fromkeys(a["publisher"] for a in cl))
            distinct = []
            for a in sorted(cl, key=lambda a: (-len(job_figures(a["title"])), a["published"])):
                if all(len(set(a["title"].lower().split()) & set(o.lower().split())) < 5 for o in distinct):
                    distinct.append(a["title"])
            figure_txt = (f"about {jobs:,} jobs reported" if jobs else
                          "follow-up coverage of an earlier announcement" if repeat else
                          f"{vague.group(1).lower()} of jobs reported" if vague else "no job figure in headlines")
            summary = (f"{len(cl)} report{'s' if len(cl) != 1 else ''} from {', '.join(pubs[:4])}"
                       f"{' and others' if len(pubs) > 4 else ''}; {figure_txt}. "
                       f"Key headlines: " + " | ".join(distinct[:3]))
            sig = hashlib.sha1("|".join(sorted(a["id"] for a in cl)).encode()).hexdigest()[:12]
            events.append({
                "id": hashlib.sha1(f"{company}|{cl[0]['published'][:7]}".encode()).hexdigest()[:10],
                "signature": sig,
                "company": company,
                "tracked": bool(comp),
                "industry": industry,
                "date": cl[0]["published"],
                "month": cl[0]["published"][:7],
                "last_reported": cl[-1]["published"],
                "jobs": jobs,
                "jobs_note": ("figure from headlines" if jobs else
                              "continuing coverage of an earlier announcement" if repeat else
                              (vague.group(1).lower() if vague else "not reported")),
                "states": states,
                "themes": themes,
                "summary": summary,
                "summary_method": "headline digest",
                "links": comp.get("links", {}) if comp else {},
                "sources": [{"title": a["title"], "url": a["url"], "publisher": a["publisher"],
                             "type": a["source_type"], "date": a["published"]} for a in cl],
            })

    for m in load_json(CONFIG / "manual_events.json", {"events": []})["events"]:
        if not m.get("sources") or not m.get("company") or not m.get("date"):
            print("manual event skipped (needs company, date and a source):", m.get("company"))
            continue
        comp = registry.get(m["company"])
        events.append({
            "id": hashlib.sha1(f"manual|{m['company']}|{m['date']}".encode()).hexdigest()[:10],
            "signature": "manual", "company": m["company"], "tracked": bool(comp),
            "industry": m.get("industry") or (comp or {}).get("industry", "other"),
            "date": m["date"], "month": m["date"][:7], "last_reported": m["date"],
            "jobs": m.get("jobs"), "jobs_note": m.get("jobs_note", "added manually"),
            "states": m.get("states", []), "themes": m.get("themes", []),
            "summary": m.get("summary", ""), "summary_method": "written manually",
            "links": (comp or {}).get("links", {}), "sources": m["sources"],
        })
    auto = [e for e in events if e["signature"] != "manual"]
    manual = [e for e in events if e["signature"] == "manual"]
    try:
        import llm
        events = llm.enrich(auto, tax) + manual
    except ImportError as exc:  # anthropic SDK not installed
        print("LLM enrichment skipped:", exc)

    events.sort(key=lambda e: (e["date"], e["company"]))
    seen = set()
    for e in events:  # two announcements by one employer in one month
        if e["id"] in seen:
            e["id"] = hashlib.sha1(f"{e['company']}|{e['date']}|2".encode()).hexdigest()[:10]
        seen.add(e["id"])
    out = {
        "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "industries": tax["industries"],
        "article_count": len(arts),
        "relevant_article_count": relevant,
        "events": events,
    }
    save_json(DATA / "announcements.json", out)
    print(f"events: {len(events)} from {relevant} relevant of {len(arts)} articles; "
          f"with job figure: {sum(1 for e in events if e['jobs'])}")
    return out


if __name__ == "__main__":
    build()
