"""Write the newspaper's headlines with a local model, and check each one before it is printed.

Only announcements whose reports have changed are written again, so a normal day is a handful.
Every headline must pass grounding.check() against the reports it came from. After three failed
tries the paper prints the best original headline instead, credited to its publisher.
"""
import hashlib
import re
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, timedelta

import local_llm
from common import CONFIG, DATA, RAW, load_json, save_json
from figures import ASIDE, certain, job_figures
from grounding import DOUBT, check, copied, tokens

STORE = RAW / "headlines.json"      # everything written so far, with its tries
JOBS = re.compile(r"\b(jobs?|roles?|positions?|staff|workers?|employees|people|pilots?|redundan\w+|lay-?offs?|laid|cut(s|ting)?|ax(e|es|ed|ing)|sack\w*|slash\w*|shed\w*|clos(e|es|ed|ing|ure|ures)|shut\w*|collaps\w+|administration|liquidat\w+|restructur\w+|offshor\w+|outsourc\w+|hir(e|es|ing)|workforce|headcount)\b", re.I)
GLOBAL = {c["name"] for c in load_json(CONFIG / "companies.json")["companies"] if c.get("global")}
WORLD = re.compile(r"\b(global(ly)?|world-?wide|across the world|around the world)\b", re.I)
SPIKED = load_json(CONFIG / "spiked.json")["headlines"]
LEFT_OFF = load_json(CONFIG / "spiked.json")["standfirsts"]
CLAIM = re.compile(r"\b(claim(s|ed)?|alleg\w+|accus\w+|union says|says union)\b", re.I)
# A dispute in court or a denial is easy to get wrong in twelve words, so those stories run under an outlet's own headline.
CAREFUL = re.compile(r"\b(sued?|sues|suing|lawsuit|class action|alleg\w+|accus\w+|court|tribunal|unlawful\w*|illegal\w*|sham|fraud|ICAC|discriminat\w+|den(?:y|ies|ied)|rul(?:es|ed) out|slams?|slammed)\b", re.I)
SOON = re.compile(r"\b(?:next|this|last) (?:week|month|year)\b|\b(?:today|tomorrow|yesterday|tonight)\b", re.I)      # wrong by the time somebody reads it
CUT_SHORT = re.compile(r"(?:…|\.\.\.|\b(?:a|an|the|of|and|or|for|from|with|its|to|in|on|at|as|by|after|amid|th))$", re.I)
COMMON = {"with", "from", "that", "this", "have", "more", "amid", "after", "over", "into", "jobs", "roles", "staff", "workers", "cuts", "australia", "australian"}
SOURCED = re.compile(r"\b(claim\w*|alleg\w+|accus\w+|says?|said|according|union|reports?|reported\w*|critics|staff say)\b", re.I)
VERSION = 1                         # raise this to have every headline written again
MIN_REPORTS = 3                     # fewer different reports than this and there is nothing to add in a second sentence
SYSTEM = """You are a careful sub-editor on an Australian newspaper that covers jobs. You are given press headlines that all report on one employer. Write one new headline{also}.
Rules:
- Use only facts stated in the reports. Never add a cause, place, date, number or description that is not there.
- Write it fresh, normally starting with the employer's name. Do not copy a report word for word, and do not guess what happened behind the reports.
- Words a report puts in quote marks are somebody's claim. Keep the quote marks or leave them out.
- Keep hedges. "Up to", "about", "at risk", "could" and "plans to" must survive.
- If the reports are not about new job cuts, say what they are about.
- A report may be cut off at the end. Ignore the unfinished part.
- Plain and factual, in sentence case, with Australian spelling. No puns, no emotive words, no exclamation marks.
- headline: at most 12 words. It must name the employer.{rule}"""
ALSO = " and one standfirst, the sentence printed under it"
RULE = "\n- standfirst: one sentence of at most 28 words. It adds a fact from the reports that the headline leaves out, such as which teams, why, or how the reports differ."


def distinct(e):
    seen = {}
    for s in e["sources"]:
        seen.setdefault(s["title"].strip().lower(), s)
    return list(seen.values())


def key(e):
    text = "|".join([str(VERSION), e["company"], str(e["jobs"]), *([e["status"], str(e["reported"])] if e["status"] else []), *sorted(s["title"] for s in distinct(e))])
    return hashlib.sha1(text.encode()).hexdigest()[:12]


def fallback(e):
    """The original headline that says most: a whole one that is about the cut, with this site's figure if there is one, then the longest."""
    good = lambda t: (not CUT_SHORT.search(t.strip()), not ASIDE.search(t), JOBS.search(t) is not None, len(t) < 110)
    s = max(distinct(e), key=lambda s: (not CUT_SHORT.search(s["title"].strip()), (e["jobs"] or e["reported"]) in job_figures(s["title"]), sum(good(s["title"])), len(s["title"])))
    return {"headline": s["title"], "standfirst": None, "by": "outlet", "outlet": s["publisher"]}


def names_employer(text, names):
    have = {t.lower().replace("’", "'").removesuffix("'s") for t in tokens(text)}
    return any(all(t.lower().replace("’", "'").removesuffix("'s") in have for t in tokens(n.split("(")[0])) for n in names)


def context(e):
    """What the model's words are checked against."""
    reps = distinct(e)
    then = date.fromisoformat(e["date"])
    extra = " ".join([e["company"], *((then.replace(day=1) + timedelta(days=d)).strftime("%B") for d in (-1, 0, 32)), *(s["publisher"] + " " + s["date"] for s in reps), e["summary"] if e["signature"] == "manual" else "",
                      f"{e['jobs']:,}" if e["jobs"] else "",       # an editor's figure may be in no headline
                      "global globally worldwide" if e["company"] in GLOBAL else ""])
    return [s["title"] for s in reps], extra


def careful(e):
    """Is a fair share of the coverage about a dispute or a denial?"""
    reps = distinct(e)
    return sum(bool(CAREFUL.search(s["title"])) for s in reps) * 3 >= len(reps)


SAY = {"at_risk": "The jobs are at risk. Nothing has been confirmed as cut, so say so.", "worldwide": "Any job figure is worldwide, not Australian. Say \"worldwide\" if you give it.",
       "tip": "Only one newsletter has reported this. Write \"reported\" or \"reportedly\" if a report does.", "reversed": "The employer has dropped the plan. Say so if the reports do.",
       "denied": "The employer denies this.", "averted": "The jobs were at risk when these reports ran.", "follow_up": "This is follow-up coverage of cuts announced earlier."}


def alike(a, b):
    """The same words but for one swap, in the order given or not."""
    a, b = set(a.lower().split()), set(b.lower().split())
    return len(a & b) / len(a | b) >= 0.75


def count(text, e, titles, names):
    """A number the records did not take as the job figure: is it in dispute, or worldwide?"""
    said = set(job_figures(text))
    if e["jobs"] is not None or not said:
        return []
    given = {n for t in titles for n in job_figures(t)}
    if len(given) > 1:
        return [f"the reports disagree on the number ({', '.join(f'{n:,}' for n in sorted(given))}); leave it out"]
    if not WORLD.search(text) and e["status"] == "worldwide":
        return ['the reports do not say that number is Australian; say "worldwide" if it is, or leave it out']
    return []


def claimed(text, titles):
    """Is something a report marks as a claim printed as a fact?"""
    if SOURCED.search(text):
        return []
    stems = lambda x: {w.lower()[:6] for w in tokens(x) if len(w) > 3 and w.lower() not in COMMON}
    plain = set().union(*(stems(t) for t in titles if not CLAIM.search(t)), set())
    for t in titles:
        if CLAIM.search(t):
            own = stems(text) & stems(t) - plain        # words only the claim supplies
            if len(own) >= 2:
                return [f"\"{' '.join(sorted(own))}\" is only a claim in the reports; say who claims it"]
    return []


def lead_in(s, e, titles, names, extra):
    """Everything wrong with a summary."""
    return check(s, titles, names, None, extra) + count(s, e, titles, names) + claimed(s, titles) + ([f'"{SOON.search(s).group(0)}" will be out of date'] if SOON.search(s) else []) + (["an editor left this out"] if any(alike(s, x) for x in LEFT_OFF) else [])


def refuse(h, e, names):
    titles, extra = context(e)
    why = check(h, titles, names, e["jobs"], extra)
    if not names_employer(h, names):
        why.append("the headline must name the employer")
    if copied(h, titles):
        why.append("it copies a report almost word for word; open with the number, the place or the action instead, and use a different verb")
    why += count(h, e, titles, names)
    if re.search(r"^(?!.*\bto\b).*\band (?:axe|slash|shed|sack|lose|close|lay) ", h):
        why.append("the verb after \"and\" does not match the first one; write it as 'confirms ... and axes ...'")
    if not JOBS.search(h) and all(JOBS.search(x["title"]) for x in e["sources"]):
        why.append("say what is happening to jobs")
    if SOON.search(h):
        why.append(f'"{SOON.search(h).group(0)}" will be out of date; give the month by name, or leave it out')
    if any(alike(h, s) for s in SPIKED):
        why.append("an editor turned this wording down; write it another way")
    if e["status"] == "at_risk" and certain(h) and JOBS.search(h) and not DOUBT.search(h):
        why.append("nothing is confirmed as cut; say the jobs are at risk")
    if len(h.split()) > 14:
        why.append("the headline is too long")
    return why


def write(url, e, names, end=float("inf")):
    reps = distinct(e)
    titles, extra = context(e)
    if careful(e):
        return {**fallback(e), "tries": [], "careful": True}
    long = len(reps) >= MIN_REPORTS
    props = {"headline": {"type": "string", "maxLength": 120}}
    if long:
        props["standfirst"] = {"type": "string", "maxLength": 230}
    schema = {"type": "object", "properties": props, "required": list(props)}
    # reports with a figure first, then the earliest; twelve is plenty
    show = sorted(reps, key=lambda s: (-len(job_figures(s["title"])), s["date"]))[:12]
    ask = f"Employer: {e['company']}\n" + (f"Job figure used on this site: {e['jobs']:,}\n" if e["jobs"] else "") + \
          (f"Note: {SAY[e['status']]}\n" if e["status"] in SAY else "") + \
          "Reports:\n" + "\n".join(f"- {s['title']} ({s['publisher']}, {s['date']})" for s in show)
    tries, note, head, stand = [], "", None, None
    for n in range(3):
        if n and head is None and time.time() > end:
            return None         # out of time between tries; it waits for the next run
        out, _ = local_llm.chat(url, SYSTEM.format(also=ALSO if long else "", rule=RULE if long else ""), ask + note, schema,
                                temperature=(0.2, 0.5, 0.8)[n], seed=n + 1)
        h = out["headline"].strip().rstrip(".")
        why = refuse(h, e, names)
        s = (out.get("standfirst") or "").strip()
        why2 = lead_in(s, e, titles, names, extra) if s else []
        tries.append({"headline": h, "refused": why, **({"standfirst": s, "standfirst_refused": why2} if s else {})})
        if not why and head is None:
            head = h
        if s and not why2 and stand is None:
            stand = s
        if head and (stand or not long or n):     # one extra try for a standfirst, no more
            break
        if len(titles) == 1 and n == 1 or any(t["headline"] == h for t in tries[:-1]) and not head:
            break       # one report leaves little to say in other words, and a repeat will only repeat again
        note = "\n\nYour last attempt was refused: " + "; ".join([*why, *why2]) + ". Try again."
    if head:
        return {"headline": head, "standfirst": stand, "by": "model", "tries": tries}
    return {**fallback(e), "tries": tries}


def publish(events, store):
    def one(e):
        r = store.get(key(e))
        if not r:
            return {**fallback(e), "waiting": True}
        return {**fallback(e), **({"careful": True} if r.get("careful") else {})} if r["by"] == "outlet" else {k: v for k, v in r.items() if k != "tries"}
    out = {e["id"]: one(e) for e in events}
    by = Counter(v["by"] for v in out.values())
    save_json(DATA / "headlines.json", {"model": local_llm.NAME, "written": by["model"], "outlet": by["outlet"], "items": out})
    return by


def waiting():
    store = load_json(STORE, {})
    return sum(key(e) not in store for e in load_json(DATA / "announcements.json")["events"])


def run(limit=None, minutes=25):
    events = load_json(DATA / "announcements.json")["events"]
    store = load_json(STORE, {})
    alias = {c["name"]: [c["name"], *c.get("aliases", [])] for c in load_json(CONFIG / "companies.json")["companies"]}
    # Rules get stricter over time, so what is already written is checked again.
    names = lambda e: alias.get(e["company"], [e["company"]])
    for e in events:
        old = store.get(key(e))
        if old and old["by"] == "model" and (why := refuse(old["headline"], e, names(e))):
            print(f"withdrawn: {old['headline']} ({'; '.join(why)})")
            del store[key(e)]
        elif old and old["by"] == "model" and careful(e):
            print(f"left to an outlet: {old['headline']}")
            store[key(e)] = {"company": e["company"], "month": e["month"], **fallback(e), "tries": [], "careful": True}
        elif old and old["by"] == "model" and old["standfirst"] and (why := lead_in(old["standfirst"], e, context(e)[0], names(e), context(e)[1])):
            print(f"summary left off: {old['standfirst']} ({'; '.join(why)})")
            old["standfirst"] = None
    todo = [e for e in reversed(events) if key(e) not in store][:limit]
    pool = None
    print(f"headlines: {len(events) - len(todo)} up to date, {len(todo)} to write")
    try:
        if todo and minutes:
            end = time.time() + minutes * 60
            pool = ThreadPoolExecutor(local_llm.SLOTS)
            with local_llm.server() as url:
                work = {pool.submit(lambda e: write(url, e, names(e), end) if time.time() < end else None, e): e for e in todo}
                for n, job in enumerate(as_completed(work), 1):
                    e, r = work[job], job.result()
                    if not r:       # out of time; it waits for the next run
                        continue
                    store[key(e)] = {"company": e["company"], "month": e["month"], **r}
                    print(f"{n:3} {e['month']} [{r['by']}, {len(r['tries'])}] {r['headline']}" + (f"\n      {r['standfirst']}" if r["standfirst"] else ""), flush=True)
                    if n % 5 == 0:
                        save_json(STORE, store)
    finally:
        if pool:
            pool.shutdown(wait=False, cancel_futures=True)
        live = {key(e) for e in events}
        save_json(STORE, {k: v for k, v in store.items() if k in live})
        by = publish(events, store)
        print(f"printed: {by['model']} by the model, {by['outlet']} from an outlet, {sum(key(e) not in store for e in events)} still to write")


if __name__ == "__main__":
    run(limit=int(sys.argv[1]) if len(sys.argv) > 1 else None, minutes=600 if len(sys.argv) > 1 else 25)
