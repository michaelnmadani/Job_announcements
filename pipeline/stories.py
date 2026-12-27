"""Every story keeps one address for good, and the paper remembers when it first printed it.

data/stories.json: id -> employer, month, the day it first appeared, its report ids, and which reports arrived on which day.
A story that a person dropped or merged stays in the file, marked "gone", so that it is recognised and dropped again next time.
site/data/retired.json: ids that were merged into another story or withdrawn, so that old links still say something.
"""
import hashlib
from datetime import date, timedelta

from common import DATA, RAW, load_json, save_json, sydney_today

LOG_DAYS = 14       # how long to remember which day a report arrived


def load():
    return load_json(RAW / "stories.json", {"stories": {}, "retired": {}})


def name(events, old, taken):
    """Give each event the id of the story that already holds most of its reports, or a new one."""
    holder = {}
    for sid, s in old["stories"].items():
        for a in s["reports"]:
            holder.setdefault(a, []).append(sid)
    wish = []
    for i, e in enumerate(events):
        share = {}
        for a in e["_ids"]:
            for sid in holder.get(a, []):
                share[sid] = share.get(sid, 0) + 1
        wish += [(-n, old["stories"][sid]["company"] != e["company"], sid, i) for sid, n in share.items()]
    used = set(taken)
    for _, _, sid, i in sorted(wish):
        if events[i]["id"] is None and sid not in used:
            events[i]["id"] = sid
            used.add(sid)
    used |= set(old["stories"]) | set(old["retired"])
    for e in events:
        n = 1
        while e["id"] is None:
            key = f"{e['company']}|{e['month']}" + (f"|{n}" if n > 1 else "")
            sid = hashlib.sha1(key.encode()).hexdigest()[:10]
            if sid not in used:
                e["id"] = sid
                used.add(sid)
            n += 1


def save(events, gone, old, articles):
    today = sydney_today()
    recent = (date.fromisoformat(today) - timedelta(days=7)).isoformat()        # an old report found today is not news
    new, where = {}, {}
    for e in events:
        was = old["stories"].get(e["id"])
        have = set(was["reports"]) if was else set()
        own = e.get("_own", e["_ids"])
        fresh = [a for a in own if a not in have]
        log = dict(was["log"]) if was else {}
        news = [a for a in fresh if a in articles and articles[a]["published"] >= recent]
        if was and news:
            log[today] = sorted({*log.get(today, []), *news})
        s = {"company": e["company"], "month": e["month"], "first_printed": was["first_printed"] if was else today,
             "reports": [*(was["reports"] if was else []), *fresh], "log": dict(sorted(log.items())[-LOG_DAYS:])}
        new[e["id"]] = s
        e["first_printed"] = s["first_printed"]
        for a in e["_ids"]:
            where[a] = e["id"]
    for e in gone:
        was = old["stories"].get(e["id"], {})
        new[e["id"]] = {"company": e["company"], "month": e["month"], "first_printed": was.get("first_printed", today),
                        "reports": sorted({*was.get("reports", []), *e["_own"]}), "log": {}, "gone": True}
    retired = {k: v for k, v in old["retired"].items() if k not in new or new[k].get("gone")}
    for sid, s in {**old["stories"], **{e["id"]: new[e["id"]] for e in gone}}.items():
        if sid not in new or new[sid].get("gone"):
            homes = [where[a] for a in s["reports"] if a in where]
            retired[sid] = {"company": s["company"], "month": s["month"], "to": max(set(homes), key=homes.count) if homes else None}
    for r in retired.values():      # follow a story that has moved twice
        while r["to"] in retired:
            r["to"] = retired[r["to"]]["to"]
    save_json(RAW / "stories.json", {"stories": new, "retired": retired})
    save_json(DATA / "retired.json", retired)
