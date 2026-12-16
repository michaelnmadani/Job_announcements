"""Optional Claude enrichment of announcement events.

Runs only when ANTHROPIC_API_KEY is set. For each new or changed event Claude
reads the headlines and returns: whether it is a genuine Australian job-loss /
restructuring announcement, the Australian job figure, states, a short written
summary and the themes in the reporting. Results are cached by event signature
in site/data/llm_cache.json, so a daily run only pays for what changed.
"""
import json
import os
from typing import List, Optional

from common import RAW, load_json, save_json

MODEL = os.environ.get("CLAUDE_MODEL", "claude-opus-5-5")
BATCH = 15
CACHE = RAW / "llm_cache.json"

SYSTEM = """You are helping build a public dashboard of large-scale redundancy and \
restructuring announcements by employers in Australia. You are given candidate events, \
each a set of news headlines (with publisher and date) that a rule-based step grouped \
under one employer. The headlines are all the evidence you have: do not add facts from \
memory, and when the headlines do not say something, leave it null or say it was not reported.

For each event decide and report:
- relevant: true only if the headlines describe actual or formally proposed job losses, \
redundancies, a closure or a restructure affecting workers in Australia at that employer. \
False for commentary, purely overseas cuts with no Australian impact, sport, politics, or a \
mis-identified employer.
- company: the employer's common name (correct it if the grouping got it wrong).
- industry: the single best key from the industry list supplied.
- australian_jobs: number of jobs affected in Australia if the headlines state or clearly \
imply it; null if only a global figure or no figure is given.
- jobs_note: a few words on the figure, e.g. "1,600 globally; Australian share not reported".
- states: Australian state/territory codes where the affected jobs are, from \
NSW, VIC, QLD, SA, WA, TAS, NT, ACT. Empty when national or not stated.
- summary: 2-3 plain sentences a general reader can follow: what was announced, how many \
jobs, where, and the stated reason. Neutral tone, no speculation.
- themes: 1-4 short labels for the reasons and framing in the coverage. Prefer the theme \
labels supplied; add a new one only when none fits."""


def enrich(events, tax):
    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("LLM enrichment skipped: ANTHROPIC_API_KEY not set (using headline digests)")
        return events
    import anthropic
    from pydantic import BaseModel

    class Verdict(BaseModel):
        event_id: str
        relevant: bool
        company: str
        industry: str
        australian_jobs: Optional[int]
        jobs_note: str
        states: List[str]
        summary: str
        themes: List[str]

    class Verdicts(BaseModel):
        events: List[Verdict]

    cache = load_json(CACHE, {})
    todo = [e for e in events if e["signature"] not in cache]
    client = anthropic.Anthropic()
    context = ("Industry keys: " + json.dumps(tax["industries"]) +
               "\nPreferred theme labels: " + json.dumps(list(tax["themes"])))
    for i in range(0, len(todo), BATCH):
        batch = todo[i:i + BATCH]
        payload = [{"event_id": e["id"], "employer_guess": e["company"],
                    "headlines": [f'{s["date"]} | {s["publisher"]} | {s["title"]}' for s in e["sources"]]}
                   for e in batch]
        try:
            resp = client.messages.parse(
                model=MODEL,
                max_tokens=16000,
                system=SYSTEM + "\n\n" + context,
                messages=[{"role": "user", "content": json.dumps(payload, ensure_ascii=False)}],
                output_format=Verdicts,
            )
        except anthropic.RateLimitError as exc:
            print("LLM rate limited; remaining events keep headline digests:", exc)
            break
        except anthropic.APIStatusError as exc:
            print(f"LLM batch failed ({exc.status_code}); keeping headline digests for it")
            continue
        except anthropic.APIConnectionError as exc:
            print("LLM unreachable; keeping headline digests:", exc)
            break
        if resp.stop_reason != "end_turn" or resp.parsed_output is None:
            print("LLM batch not usable (stop_reason=%s); keeping headline digests" % resp.stop_reason)
            continue
        by_id = {e["id"]: e for e in batch}
        for v in resp.parsed_output.events:
            if v.event_id in by_id:
                cache[by_id[v.event_id]["signature"]] = v.model_dump()
        save_json(CACHE, cache)
        print(f"LLM enriched {min(i + BATCH, len(todo))}/{len(todo)}")

    valid_states = {"NSW", "VIC", "QLD", "SA", "WA", "TAS", "NT", "ACT"}
    out = []
    for e in events:
        v = cache.get(e["signature"])
        if not v:
            out.append(e)
            continue
        if not v["relevant"]:
            continue
        e.update({
            "company": v["company"] or e["company"],
            "industry": v["industry"] if v["industry"] in tax["industries"] else e["industry"],
            "jobs": v["australian_jobs"] if v["australian_jobs"] and v["australian_jobs"] > 0 else None,
            "jobs_note": v["jobs_note"],
            "states": [s for s in v["states"] if s in valid_states],
            "summary": v["summary"],
            "summary_method": "Claude summary of headlines",
            "themes": v["themes"][:4],
        })
        out.append(e)
    # keep the cache from growing forever
    live = {e["signature"] for e in events}
    save_json(CACHE, {k: v for k, v in cache.items() if k in live})
    return out
