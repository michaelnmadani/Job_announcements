"""Run the headline rules over tests/headlines.json, real headlines with the reading a person gave them.

  python pipeline/check_headlines.py
Each row: title, and any of  company (null = no Australian employer), jobs (list of figures), cut (does it report a cut),
certain (false = at risk only), denied, reversed, ai (true/false/"denied").
"""
import sys

import figures as fg
from build_events import NOISE, POLITICS, find_company, load_registry, load_unnamed, relevant
from common import ROOT, load_json


def read(title, matchers, tax, unnamed):
    hand = next((c for rx, c in unnamed if rx.search(title)), None)
    company, known = (hand, True) if hand else find_company(title, matchers)
    kinds, ai = fg.themes([title], tax["themes"], [company or "-"])
    return {
        "company": company,
        "jobs": fg.job_figures(title),
        "cut": bool(relevant(title, known) and not fg.ASIDE.search(title) and (hand or not (NOISE.search(title) or POLITICS.search(title)))),
        "certain": fg.certain(title), "denied": fg.denied(title), "reversed": bool(fg.REVERSED.search(title)),
        "ai": "denied" if ai == "denied" else fg.AI in kinds,
    }


def main():
    tax, _, matchers = load_registry()
    rows, wrong, unnamed = load_json(ROOT / "tests" / "headlines.json")["headlines"], 0, load_unnamed()
    for row in rows:
        got = read(row["title"], matchers, tax, unnamed)
        for k, want in row.items():
            if k != "title" and got[k] != want:
                wrong += 1
                print(f"{row['title']}\n    {k}: wanted {want!r}, got {got[k]!r}")
    print(f"{len(rows)} headlines, {wrong} wrong readings")
    return wrong


if __name__ == "__main__":
    sys.exit(1 if main() else 0)
