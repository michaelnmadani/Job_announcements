"""Decide what is in today's paper: the lead, the front page, what is new since yesterday, and how fresh the news is.

Writes site/data/edition.json. The front page always holds the latest stories, whatever the month, so it never starts empty.
"""
from datetime import date, datetime, timedelta, timezone

from common import DATA, RAW, SYDNEY, load_json, save_json, sydney_today

FRONT = 15              # stories on the front page
FRESH = 10              # days from the first report to print; later than that, a story is a gap we filled, not news
LEAD_DAYS = 7
STALE = 30              # hours without a completed news search before the paper says so
QUIET = {"tip", "denied", "reversed", "averted", "follow_up", "worldwide"}      # never the lead while there is anything else


def weight(e):
    return (e["jobs"] or 0, len({s["publisher"] for s in e["sources"]}), e["date"])


def pull(e, today):
    """How strongly a story asks to lead: its jobs, or its coverage when no figure is known, less three tenths for every day of age."""
    return (e["jobs"] or 20 * len({s["publisher"] for s in e["sources"]})) * .7 ** (today - date.fromisoformat(e["date"])).days


def choose_lead(events, today):
    since = (today - timedelta(days=LEAD_DAYS)).isoformat()
    solid = [e for e in events if e["status"] not in QUIET]
    for pool in ([e for e in solid if e["date"] >= since], [e for e in solid if e["last_reported"] >= since], sorted(solid, key=lambda e: e["date"])[-1:]):
        if pool:
            return max(pool, key=lambda e: (pull(e, today), weight(e)))


def build():
    events = load_json(DATA / "announcements.json")["events"]
    log = {i: s["log"] for i, s in load_json(RAW / "stories.json")["stories"].items()}
    day = sydney_today()
    today = date.fromisoformat(day)
    ago = lambda n: (today - timedelta(days=n)).isoformat()
    newest = sorted(events, key=lambda e: (e["date"], weight(e)), reverse=True)
    lead = choose_lead(events, today)
    front = [lead["id"], *[e["id"] for e in newest if e is not lead]][:FRONT]
    prompt = [e for e in newest if (date.fromisoformat(e["first_printed"]) - date.fromisoformat(e["date"])).days <= FRESH]     # not an old story we had missed
    fresh = [e for e in prompt if e["first_printed"] == day]
    moving = [{"id": e["id"], "reports": len(log[e["id"]][day])} for e in newest if e not in fresh and day in log.get(e["id"], {})]
    earlier = [e for e in prompt if e["first_printed"] < day]
    last = max((e["first_printed"] for e in earlier), default=None)
    got = load_json(RAW / "collect.json", {})
    done = got.get("finished")
    late = not done or datetime.now(timezone.utc) - datetime.fromisoformat(done) > timedelta(hours=STALE)
    failed = bool(got.get("total")) and got["finished"] != got["tried"]
    week = [e for e in newest if e["date"] >= ago(6)]
    save_json(DATA / "edition.json", {
        "date": day, "built": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "news": {"finished": done, "tried": got.get("tried"), "answered": got.get("ok"), "searches": got.get("total"), "failed": failed, "late": late},
        "lead": lead["id"], "front": front,
        "new": [e["id"] for e in fresh], "moving": sorted(moving, key=lambda m: -m["reports"])[:6],
        "last_new": {"date": last, "ids": [e["id"] for e in earlier if e["first_printed"] == last]},
        "week": {"from": ago(6), "to": day, "ids": [e["id"] for e in sorted(week, key=weight, reverse=True)]},
        "days30": {"from": ago(29), "ids": [e["id"] for e in newest if e["date"] >= ago(29)]},
    })
    print(f"edition of {day}: {len(fresh)} new, {len(moving)} moving, lead {lead['company']} ({lead['date']}); "
          f"last news search {datetime.fromisoformat(done).astimezone(SYDNEY):%d %b %H:%M} Sydney time" + (", FAILED since" if failed else "") if done else "no news search on record")


if __name__ == "__main__":
    build()
