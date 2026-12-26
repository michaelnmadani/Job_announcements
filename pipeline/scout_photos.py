"""An editor's tool: gather candidate photos for employers and lay them out on contact sheets to choose from.

Reads data/scout/ask.json, {employer: {"category": [...], "search": [...], "file": [...]}}, and writes
data/scout/found.json and sheet-N.jpg. Nothing here is published; choices go into config/pictures.json."""
import io
import json
import re
import textwrap
import time

from PIL import Image, ImageDraw, ImageFont

import commons
from common import RAW

HERE = RAW / "scout"
SKIP = re.compile(r"logo|icon|\bmaps?\b|\.svg|\.pdf|\.tiff?$|portrait|\bCEO\b|minister|premier|signing|award|graduat|protest|\bteam\b|headshot|screenshot|chart|diagram|coat of arms|banknote|stamp", re.I)
EACH, ENOUGH, COLS, W, H = 12, 6, 7, 224, 196
SEARCH_UNTIL = 14 * 60      # seconds


def good(r):
    return r["free"] and r["thumb"] and (r["mime"] or "") in ("image/jpeg", "image/png", "image/webp") and r["w"] >= 1000 \
        and .85 <= r["w"] / r["h"] <= 2.6 and not SKIP.search(r["file"])


def choose(pools):
    """Up to EACH photos, taking turns between the sources."""
    pools, pick, seen = [[r for r in p if good(r)] for p in pools], [], set()
    while any(pools) and len(pick) < EACH:
        for p in pools:
            if p and len(pick) < EACH:
                r = p.pop(0)
                if r["file"] not in seen:
                    seen.add(r["file"]); pick.append(r)
    return pick


def main():
    ask, pools, start = json.loads((HERE / "ask.json").read_text()), {}, time.time()
    named = commons.files([f for q in ask.values() for f in q.get("file", [])], 330)

    def save():
        out = {w: choose(p) for w, p in pools.items()}
        (HERE / "found.json").write_text(json.dumps(out, indent=1, ensure_ascii=False))
        return out
    try:
        for who, q in ask.items():      # the employer's own category first: quick, and rarely the wrong subject
            pools[who] = [[named[f] for f in q.get("file", []) if f in named]] + [commons.category(c) for c in q.get("category", [])]
        print("categories", round(time.time() - start), "s", {w: len(r) for w, r in save().items()}, flush=True)
        for who, q in ask.items():      # then search, which is slow, where that found little
            for words in q.get("search", []):
                if time.time() - start < SEARCH_UNTIL and len(choose(pools[who])) < ENOUGH:
                    pools[who].append(commons.search(words))
        print("search", round(time.time() - start), "s", flush=True)
    except commons.Refused as e:
        print("stopped:", e)
    found = save()
    rows, font = [(w, n, r) for w, rs in found.items() for n, r in enumerate(rs)], ImageFont.load_default(10)
    for s in range(0, len(rows), COLS * 6):
        part = rows[s:s + COLS * 6]
        im = Image.new("RGB", (W * COLS, H * -(-len(part) // COLS)), "white")
        g = ImageDraw.Draw(im)
        for i, (who, n, r) in enumerate(part):
            x, y = i % COLS * W, i // COLS * H
            try:
                t = Image.open(io.BytesIO(commons.get(r["thumb"]))).convert("RGB")
                t.thumbnail((W - 6, 140)); im.paste(t, (x + 3, y + 3))
            except commons.Refused as e:
                print("stopped:", e); im.save(HERE / f"sheet-{s // (COLS * 6):02}.jpg", quality=62); return
            except Exception as e:
                print("skipped", r["file"], e)
            g.text((x + 3, y + 146), "\n".join(textwrap.wrap(f"{who[:14]} #{n}: {r['file'][5:]}", 38)[:3]) + f"\n{r['year']} {r['w']}x{r['h']}", fill="black", font=font)
        im.save(HERE / f"sheet-{s // (COLS * 6):02}.jpg", quality=62)
        print("sheet", s // (COLS * 6), flush=True)


if __name__ == "__main__":
    main()
