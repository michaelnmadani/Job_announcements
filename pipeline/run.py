"""Daily entry point: refresh ABS data, collect new headlines, rebuild events, set the newspaper."""
import subprocess
import sys
from pathlib import Path

import build_events
import fetch_abs
import fetch_industry
import paper
from common import DATA, save_json

HERE = Path(__file__).resolve().parent


def main():
    failures = []
    try:
        save_json(DATA / "employment.json", fetch_abs.fetch())
        print("ABS employment refreshed")
    except Exception as exc:  # keep yesterday's file and carry on
        failures.append(f"ABS: {exc}")
    try:
        save_json(DATA / "industry.json", fetch_industry.fetch())
        print("ABS industry indicators refreshed")
    except Exception as exc:
        failures.append(f"ABS industry: {exc}")
    news = subprocess.run([sys.executable, str(HERE / "fetch_news.py"), *sys.argv[1:]])
    if news.returncode:
        failures.append("news collection failed")
    build_events.build()
    try:
        paper.build()
    except Exception as exc:
        failures.append(f"newspaper: {exc}")
    if failures:
        print("FAILURES:", *failures, sep="\n  ")
        sys.exit(1)


if __name__ == "__main__":
    main()
