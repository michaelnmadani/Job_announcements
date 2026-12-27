"""The last look before the paper goes out. Run after run.py; exits with an error, and says why, if today's files should not be published.

The workflow then puts back the last good files, so a bad day shows yesterday's paper instead of a broken one.
"""
import json
import os
import shutil
import subprocess
import sys
import threading
from datetime import date
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from common import DATA, ROOT, load_json, sydney_today

DROP = .03              # a scheduled run may not lose more than this share of the stories or of the counted jobs
problems = []


def check(ok, text):
    if not ok:
        problems.append(text)


def before(name):
    """The file as last committed."""
    r = subprocess.run(["git", "show", f"HEAD:site/data/{name}"], cwd=ROOT, capture_output=True, text=True)
    return json.loads(r.stdout) if r.returncode == 0 else None


def files():
    ann, ed, corpus, heads = (load_json(DATA / f"{n}.json") for n in ("announcements", "edition", "corpus", "headlines"))
    events, today = ann["events"], sydney_today()
    ids = {e["id"] for e in events}
    check(events, "there are no stories")
    check(len(ids) == len(events), "two stories share an id")
    late = [e["company"] for e in events if max(e["date"], *(s["date"] for s in e["sources"])) > today]
    check(not late, f"stories dated in the future: {late[:5]}")
    check(all(e["jobs"] is None or 0 < e["jobs"] <= 30000 for e in events), "a job figure is out of range")
    check(all("{" not in e["summary"] for e in events), "a summary has an unfilled gap")
    old = before("announcements.json")
    if old and os.environ.get("GITHUB_EVENT_NAME") == "schedule":     # a change to the code may drop stories on purpose; a daily run may not
        for name, count in (("stories", len), ("counted jobs", lambda ev: sum(e["jobs"] or 0 for e in ev))):
            a, b = count(old["events"]), count(events)
            check(b >= a * (1 - DROP), f"{name} fell from {a:,} to {b:,}")
    check(ids <= set(heads["items"]), f"stories without a headline: {len(ids - set(heads['items']))}")
    check(ed["lead"] in ids and set(ed["front"]) <= ids and len(ed["front"]) >= min(12, len(ids)), "the front page names stories that are not there")
    check(ed["date"] == today or date.fromisoformat(ed["date"]) <= date.fromisoformat(today), "the edition is dated in the future")
    last = load_json(DATA / "employment.json")["regions"]["AUS"]["series"][-1]
    check(last["unemployment_rate"] is not None and 1 < last["unemployment_rate"] < 15, f"unemployment for {last['month']} is {last['unemployment_rate']}")
    check((DATA / "vectors.bin").stat().st_size == len(corpus["chunks"]) * 384, "the search index does not match the passages")
    answers = load_json(DATA / "answers.json")["answers"]
    check((DATA / "answers.bin").stat().st_size == len(answers) * 384, "the answer index does not match the answers")
    known = {c["id"] for c in corpus["chunks"]}
    check(all(set(a["hits"]) <= known for a in answers), "an answer cites a passage that is not there")
    missing = [i for i in ids if not (ROOT / "site/roster/story" / i / "index.html").exists()]
    check(not missing, f"{len(missing)} stories have no page")
    check((ROOT / "site/roster/feed.xml").exists(), "there is no feed")
    return ed["lead"]


def browser(lead):
    exe = next((p for p in (shutil.which("google-chrome"), shutil.which("chromium"), "/opt/pw-browsers/chromium") if p and os.path.exists(p)), None)
    if not exe:
        print("no browser here, so the pages were not opened")
        return
    class Quiet(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    web = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(ROOT / "site")))
    threading.Thread(target=web.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{web.server_address[1]}/"
    for path, want in (("roster/", 'class="splash"'), (f"roster/#/story/{lead}", 'class="clips"'), ("roster/#/ask/What%20was%20announced%20this%20week%3F", "Added up by code"), ("", "</svg>")):
        try:
            dom = subprocess.run([exe, "--headless", "--no-sandbox", "--disable-gpu", "--virtual-time-budget=20000", "--dump-dom", base + path], capture_output=True, text=True, timeout=90).stdout
        except subprocess.TimeoutExpired:
            dom = ""
        check(want in dom and "did not load" not in dom, f"the page /{path} did not open properly")
    web.shutdown()


if __name__ == "__main__":
    try:
        browser(files())
    except (OSError, KeyError, ValueError, TypeError, IndexError) as exc:
        problems.append(f"a file is missing or malformed: {type(exc).__name__} {exc}")
    if problems:
        print("NOT FIT TO PRINT:", *problems, sep="\n  ")
        sys.exit(1)
    print("checked: files agree and the pages open")
