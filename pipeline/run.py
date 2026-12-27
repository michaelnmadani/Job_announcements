"""Daily entry point: refresh ABS data, collect new headlines, rebuild events, set the newspaper, write the story pages.

  python pipeline/run.py               the scheduled run
  python pipeline/run.py --no-collect  rebuild from what is stored (a change to the code or the page asks nobody for news)
Any other argument is passed on to fetch_news.py.
"""
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import build_events
import edition
import fetch_abs
import fetch_industry
import pages
import paper
from common import DATA, load_json, save_json

HERE = Path(__file__).resolve().parent
STALE_DAYS = 45         # the ABS figures are monthly, so a day when its service is down matters only after this long


def refresh(name, what, fetch):
    """Fetch one ABS file. A failure keeps the stored file, and is reported as one only when that file is getting old."""
    try:
        save_json(DATA / name, fetch())
        print(what, "refreshed")
    except Exception as exc:
        stored = load_json(DATA / name, {}).get("updated")
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(stored)).days if stored else 999
        print(f"WARNING {what}: {exc}. Using figures fetched {age} days ago.")
        if age > STALE_DAYS:
            return f"{what}: {exc}"


def main():
    args = sys.argv[1:]
    failures = []
    if "--no-collect" not in args:
        failures += [refresh("employment.json", "ABS employment", fetch_abs.fetch), refresh("industry.json", "ABS industry indicators", fetch_industry.fetch)]
        if subprocess.run([sys.executable, str(HERE / "fetch_news.py"), *args]).returncode:
            failures.append("news collection failed")
    build_events.build()
    edition.build()
    for name, step in (("newspaper", paper.build), ("story pages", pages.build)):
        try:
            step()
        except Exception as exc:
            failures.append(f"{name}: {exc}")
    failures = [f for f in failures if f]
    if failures:
        print("FAILURES:", *failures, sep="\n  ")
        sys.exit(1)


if __name__ == "__main__":
    main()
