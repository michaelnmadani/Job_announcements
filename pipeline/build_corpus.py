"""Cut the site's data into the short passages the newspaper's search desk looks through.

Three kinds of passage:
  announcement  one employer, one announcement: the facts and every report behind it
  round-up      totals by employer, industry, month and theme, added up here in code.
                Language models are poor at counting, so "which bank cut most?" has to find
                a sum that already exists.
  statistics    Australian Bureau of Statistics figures on employment, vacancies and pay

A passage is kept under about 200 words so the embedding model reads all of it.
"""
import re
from collections import Counter, defaultdict
from datetime import date

from common import CONFIG, DATA, load_json, save_json, sydney_today
from figures import job_figures

MON = "January February March April May June July August September October November December".split()
MAX_WORDS = 130
PLAIN = {"finance": "banks, insurers, finance and professional services", "resources": "mining, energy and resources",
         "tech": "technology, telecommunications and media", "manufacturing": "manufacturing and food processing",
         "retail": "retail, hospitality and gaming", "public": "government, public sector, universities and education",
         "health": "health and community services", "transport": "transport, construction and logistics", "other": "other employers"}


ASKED = {"AI & automation": "or blamed on artificial intelligence (AI) and automation", "Offshoring & outsourcing": "offshoring and outsourcing",
         "Insolvency": "insolvency, with the employer in administration or liquidation", "Closure": "a closure of stores, sites or the whole business",
         "Merger & acquisition": "a merger or takeover"}


def month(m):
    return f"{MON[int(m[5:7]) - 1]} {m[:4]}"


def dated(title, on):
    """'next month' in a headline gets the month in square brackets, so that nobody reads it as the month of the report."""
    y, m = int(on[:4]), int(on[5:7])
    return re.sub(r"\bnext month\b(?! \[)", lambda x: f"{x[0]} [{month(f'{y + m // 12}-{m % 12 + 1:02}')}]", title, flags=re.I)


def day(d):
    x = date.fromisoformat(d)
    return f"{x.day} {MON[x.month - 1]} {x.year}"


def quarter(q):
    return {"1": "March", "2": "June", "3": "September", "4": "December"}[q[-1]] + " quarter " + q[:4]


def add(ls):
    return ls[0] if len(ls) == 1 else ", ".join(ls[:-1]) + " and " + ls[-1]


def count(n, word):
    return f"{n} {word}{'' if n == 1 else 's'}"


def sector(e):
    return "" if e["industry"] == "other" else f"Industry: {PLAIN[e['industry']]}. "


def jobs_line(e):
    """What is known about the number, in words the model can repeat without going wrong."""
    n, st, vague = f"{e['reported']:,}" if e["reported"] else "", e["status"], e["jobs_note"] in ("hundreds", "thousands", "dozens")
    if e["jobs"]:
        return f"About {e['jobs']:,} jobs, going by the headlines." if e["jobs_note"] == "figure from headlines" else f"About {e['jobs']:,} jobs: {e['jobs_note']}."
    if st == "follow_up":
        return "Follow-up coverage of an earlier announcement, so no jobs are added to the count."
    if st == "worldwide":
        return e["jobs_note"][:1].upper() + e["jobs_note"][1:] + ", so nothing is added to the totals."
    if st == "tip":
        return f"One newsletter reported {n + ' jobs' if n else 'this'} and nobody else has confirmed it, so nothing is added to the totals."
    if st == "at_risk":
        return f"{n + ' jobs' if n else 'Jobs'} described as at risk, not confirmed as cut, so nothing is added to the totals."
    if st == "reversed":
        return f"The employer later dropped this plan{', which covered ' + n + ' jobs' if n else ''}, so nothing is added to the totals."
    if st == "denied":
        return "The employer denied the report, so nothing is added to the totals."
    if st == "averted":
        return f"{n + ' jobs' if n else 'The jobs'} were at risk and have since been saved, so nothing is added to the totals."
    if vague:
        return f"The headlines say {e['jobs_note']} of jobs, without an exact number."
    if any(job_figures(s["title"]) for s in e["sources"]):
        return "The number in the headlines is not added to the totals."
    return "The headlines give no job figure."


def ai_line(e):
    return {"denied": "The employer says AI is not the reason. ", "disputed": "Headlines link the cuts to AI; the employer says they are not about AI. "}.get(e["ai"], "")


def brief(e):
    """The same in a few words, for a list."""
    n = f"{e['reported']:,}" if e["reported"] else ""
    if e["jobs"]:
        return f"about {e['jobs']:,} jobs"
    return {"follow_up": "follow-up coverage", "worldwide": f"{n} not counted as Australian" if n else "cuts worldwide", "tip": f"{n} in one unconfirmed report" if n else "one unconfirmed report",
            "at_risk": f"{n} at risk" if n else "jobs at risk", "reversed": f"{n} planned, then dropped" if n else "a plan later dropped", "denied": "denied by the employer",
            "averted": f"{n} at risk, later saved"}.get(e["status"]) or (e["jobs_note"] if e["jobs_note"] in ("hundreds", "thousands", "dozens") else "no figure")


def at_risk(evs):
    risk = [e for e in evs if e["status"] == "at_risk" and e["reported"]]
    return f"A further {sum(e['reported'] for e in risk):,} jobs at {add([e['company'] for e in risk])} are described as at risk and are not counted. " if risk else ""


def total(evs):
    """What a set of announcements adds up to, with the gap in the data stated."""
    fig = [e for e in evs if e["jobs"]]
    if not fig:
        return f"{count(len(evs), 'announcement')}, none with a job figure"
    return f"{count(len(evs), 'announcement')}, {len(fig)} with a job figure, adding up to {sum(e['jobs'] for e in fig):,} jobs"


def biggest(evs, n=6):
    top = sorted((e for e in evs if e["jobs"]), key=lambda e: -e["jobs"])[:n]
    return "; ".join(f"{e['company']} {e['jobs']:,} ({month(e['month'])})" for e in top)


def build():
    ann = load_json(DATA / "announcements.json")
    ind = load_json(DATA / "industry.json")
    emp = load_json(DATA / "employment.json")
    events, names = ann["events"], ann["industries"]
    first, last = events[0]["month"], events[-1]["month"]
    out = []

    def put(id_, kind, title, text, **meta):
        out.append({"id": id_, "kind": kind, "title": title, "text": " ".join(text.split()), **meta})

    for e in events:
        # Only what was reported goes in, never the local model's own headline: it must not end up citing itself.
        head = f"{e['company']}, {month(e['month'])}. {sector(e)}{jobs_line(e)} "
        head += ai_line(e)
        if e.get("update"):
            head += f"Update: {e['update']['text']} "
        if e["states"]:
            head += f"Places named: {', '.join(e['states'])}. "
        if e["signature"] == "manual":
            head += e["summary"] + " "
        # one line per different headline, most informative first, split over passages if there are many
        reps = {}
        for s in e["sources"]:
            reps.setdefault(s["title"].strip().lower(), {**s, "pubs": []})["pubs"].append(s["publisher"])
        lines = [f"\"{dated(s['title'], s['date'])}\" ({add(list(dict.fromkeys(s['pubs']))[:3])}, {day(s['date'])})."
                 for s in sorted(reps.values(), key=lambda s: (-len(job_figures(s["title"])), s["date"]))]
        parts, cur = [], []
        for ln in lines:
            if cur and len((head + " ".join(cur) + ln).split()) > MAX_WORDS:
                parts.append(cur)
                cur = []
            cur.append(ln)
        parts.append(cur)
        for n, p in enumerate(parts[:12]):
            put(f"a:{e['id']}" + (f":{n}" if n else ""), "announcement", f"{e['company']}, {month(e['month'])}", head + "Reports: " + " ".join(p),
                event=e["id"], company=e["company"], industry=e["industry"], month=e["month"], date=e["date"], jobs=e["jobs"], reported=e["reported"], status=e["status"], themes=e["themes"], ai=e["ai"], states=e["states"],
                **({"world": True} if e["status"] == "worldwide" else {}),
                **({"quoted": True} if not e["jobs"] and any(job_figures(s["title"]) for s in e["sources"]) else {}))

    groups = defaultdict(list)
    for e in events:
        groups["c", e["company"]].append(e)
        groups["i", e["industry"]].append(e)
        groups["m", e["month"]].append(e)
        groups["y", e["month"][:4]].append(e)
        for t in e["themes"]:
            groups["t", t].append(e)
    no_ai = ""
    span = f"since {month(first)}"     # no end date, so that a new month does not change every passage and wipe every written answer

    for (kind, k), evs in groups.items():
        if kind == "c" and len(evs) > 1:
            hist = "; ".join(f"{month(e['month'])}: {brief(e)}" for e in evs)
            put(f"c:{k}", "round-up", f"{k}: every announcement", f"{k}, all announcements {span}: {total(evs)}. By month: {hist}. {sector(evs[0])}".rstrip(),
                company=k, industry=evs[0]["industry"])
        elif kind == "i":
            by = Counter()
            for e in evs:
                by[e["company"]] += e["jobs"] or 0
            most = "; ".join(f"{c} {n:,}" for c, n in by.most_common(10) if n)
            often = Counter(e["company"] for e in evs).most_common(4)
            put(f"i:{k}", "round-up", f"{names[k]}: totals", f"Which employers in {PLAIN[k]} cut the most jobs? {span[0].upper() + span[1:]}: {total(evs)}. Employers by total jobs in announced cuts: {most}. "
                f"Most announcements: {'; '.join(f'{c} {n}' for c, n in often)}.", industry=k)
        elif kind == "m":
            split = Counter()
            for e in evs:
                split[e["industry"]] += e["jobs"] or 0
            put(f"m:{k}", "round-up", f"{month(k)} in review", f"Job cuts announced in {month(k)}: {total(evs)}. Largest: {biggest(evs)}. "
                f"By industry: {'; '.join(f'{names[i]} {n:,}' for i, n in split.most_common(5) if n)}. {at_risk(evs)}"
                f"Also reported, without a figure: {', '.join(e['company'] for e in evs if not e['jobs']) or 'none'}.", month=k)
        elif kind == "y":
            split = Counter()
            for e in evs:
                split[e["industry"]] += e["jobs"] or 0
            months = Counter()
            for e in evs:
                months[e["month"]] += e["jobs"] or 0
            put(f"y:{k}", "round-up", f"{k} in review", f"Job cuts announced in {k}: {total(evs)}. Largest single announcements: {biggest(evs, 6)}. "
                f"Months ranked by jobs in announced cuts: {'; '.join(f'{month(m)} {n:,}' for m, n in months.most_common())}. "
                f"By industry: {'; '.join(f'{names[i]} {n:,}' for i, n in split.most_common() if n)}. {at_risk(evs)}".rstrip(), year=k)
        elif kind == "t":
            if k == "AI & automation":      # cuts whose cause is in dispute stay out of the sum
                odd = [e for e in evs if e["ai"] == "disputed"]
                evs = [e for e in evs if e["ai"] == "linked"]
                said_no = [e for e in events if e["ai"] == "denied" and e["jobs"]]
                no_ai = " Not included: " + "; ".join([*(f"{e['company']} {brief(e)} ({month(e['month'])}), which headlines link to AI but the employer says are not about AI" for e in odd),
                                                       *(f"{e['company']} {brief(e)} ({month(e['month'])}), where the employer says AI is not the reason" for e in said_no)]) + "."
            put(f"t:{k}", "round-up", f"Theme: {k}", f"Which job cuts are {'linked to' if k != 'Union response' else 'opposed or questioned by unions, with a'} {ASKED.get(k, k.lower())}? "
                f"Counting announcements whose coverage mentions it, {span}: {total(evs)}. Largest: {biggest(evs, 8)}. "
                f"Employers: {', '.join(list(dict.fromkeys(e['company'] for e in reversed(evs)))[:22])}." + no_ai * (k == "AI & automation"), theme=k)

    split = Counter()
    for e in events:
        split[e["industry"]] += e["jobs"] or 0
    put("o:all", "round-up", "All announced cuts: totals", f"Total job cuts announced across Australia, {span}: {total(events)}. Many announcements give no number, so the true total is higher. {at_risk(events)}"
        f"Industries ranked by jobs in announced cuts: {'; '.join(f'{names[i]} {n:,}' for i, n in split.most_common() if n)}. "
        f"Largest single announcements: {biggest(events, 8)}.")
    by = Counter()
    for e in events:
        by[e["company"]] += e["jobs"] or 0
    put("o:companies", "round-up", "Employers ranked by total cuts", f"Which companies cut the most jobs in total, {span}: "
        + "; ".join(f"{c} {n:,}" for c, n in by.most_common(15)) + ". Totals add every announcement that gave a figure.")

    late = events[::-1][:12]
    put("o:latest", "round-up", "The latest announcements", "What is new? The most recent job cut announcements, newest first, by the day they were first reported: "
        + "; ".join(f"{e['company']}, {brief(e)} ({day(e['date'])})" for e in late) + ".")
    risk = [e for e in events if e["status"] == "at_risk"][::-1]
    put("o:risk", "round-up", "Jobs at risk, not confirmed as cut", "Jobs described as at risk or in doubt, not confirmed as cut and not in the totals, newest first: "
        + "; ".join(f"{e['company']}, {f'{e['reported']:,} jobs' if e['reported'] else 'no figure'} ({month(e['month'])})" for e in risk[:14]) + ".")
    kept = [e for e in events if e["status"] in ("reversed", "averted", "denied")][::-1]
    put("o:kept", "round-up", "Cuts reversed, avoided or denied", "Which job cuts were reversed, called off or denied by the employer? None is in the totals. Newest first: "
        + "; ".join(f"{e['company']}, {brief(e)} ({month(e['month'])})" for e in kept) + ".")

    lab = {"vacancies": "job vacancies", "filled_jobs": "filled jobs", "wages": "wages"}

    def stat(r, what):
        v = r.get(what)
        if not v or v.get("value") is None:
            return ""
        q = ind["latest"][what]
        if what == "wages":
            return f"Pay (Wage Price Index) rose {v['value']:.1f}% over the year to the {quarter(q)}."
        n = v["value"] * 1000
        ch = v["change_pct"]
        return f"There were {n:,.0f} {lab[what]} in the {quarter(q)}, {'up' if ch > 0 else 'down'} {abs(ch):.1f}% over the year."

    rows = ind["industries"]
    for r in rows:
        put(f"s:{r['code']}", "statistics", f"{r['name']}: hiring and pay", f"{r['name']}, hiring and pay in Australia. {stat(r, 'filled_jobs')} {stat(r, 'vacancies')} {stat(r, 'wages')} "
            "Source: Australian Bureau of Statistics.", industry=r["group"])
    allr = ind["all_industries"]
    put("s:all", "statistics", "All industries: hiring and pay", f"All industries in Australia, hiring and pay. {stat(allr, 'filled_jobs')} {stat(allr, 'vacancies')} {stat(allr, 'wages')} Source: Australian Bureau of Statistics.")
    for what, title, lead in (("filled_jobs", "Where jobs are growing", "Which industries are hiring and adding jobs, and which are shrinking? Change in filled jobs over the year"),
                              ("vacancies", "Where vacancies are rising", "Which industries have more job vacancies and rising demand for workers? Change in vacancies over the year"),
                              ("wages", "Where pay is rising fastest", "Which industries have the fastest wage growth and pay rises? Wage Price Index growth over the year")):
        fld = "value" if what == "wages" else "change_pct"
        rk = sorted((r for r in rows if r.get(what) and r[what].get(fld) is not None), key=lambda r: -r[what][fld])
        put(f"s:{what}", "statistics", title, f"{lead} to the {quarter(ind['latest'][what])}, highest to lowest: " +
            "; ".join(f"{r['name']} {r[what][fld]:+.1f}%" if what != "wages" else f"{r['name']} {r[what][fld]:.1f}%" for r in rk) + ". Source: Australian Bureau of Statistics.")
    ser = emp["regions"]["AUS"]["series"]
    now, year = ser[-1], ser[-13]
    put("s:lf", "statistics", f"Employment and unemployment, {month(now['month'])}",
        f"Australia's unemployment rate was {now['unemployment_rate']:.1f}% in {month(now['month'])}, compared with {year['unemployment_rate']:.1f}% a year earlier. "
        f"{now['employed'] * 1000:,.0f} people were employed, {'up' if now['employed'] > year['employed'] else 'down'} {abs(now['employed'] - year['employed']) * 1000:,.0f} over the year. "
        f"Monthly change in people employed: " + "; ".join(f"{month(s['month'])} {s['change'] * 1000:+,.0f}" for s in ser[-6:]) + ". Seasonally adjusted. Source: Australian Bureau of Statistics, Labour Force.")
    dup = [i for i, c in Counter(c["id"] for c in out).items() if c > 1]
    assert not dup, dup
    listed = load_json(CONFIG / "companies.json")["companies"]
    comps = {c["name"]: [c["name"], *c.get("aliases", [])] for c in listed}
    for c in listed:      # a merged employer is still looked up by its old names
        if c.get("merged_into"):
            comps[c["merged_into"]["name"]] += comps[c["name"]]
    comps = {c: [a for a in comps.get(c, [c])] for c in dict.fromkeys(e["company"] for e in events)}
    save_json(DATA / "corpus.json", {"built": ann["updated"], "reports": sum(len(e["sources"]) for e in events), "collected": ann["article_count"],
                                     "relevant": ann["relevant_article_count"], "announcements": len(events), "first": first, "last": last, "today": sydney_today(),
                                     "employers": comps, "chunks": out})
    kinds = Counter(c["kind"] for c in out)
    print(f"passages: {len(out)} ({', '.join(f'{n} {k}' for k, n in kinds.items())}); longest {max(len(c['text'].split()) for c in out)} words")


if __name__ == "__main__":
    build()
