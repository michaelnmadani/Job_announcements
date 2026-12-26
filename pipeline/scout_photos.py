"""An editor's tool: gather candidate photos for employers and lay them out on contact sheets to choose from.

Reads data/scout/ask.json, {employer: {"category": [...], "search": [...], "file": [...]}}, and writes
data/scout/found.json and sheet-N.jpg. Nothing here is published; choices go into config/pictures.json."""
import io
import json
import re
import textwrap

from PIL import Image, ImageDraw, ImageFont

import commons
from common import RAW

HERE = RAW / "scout"
SKIP = re.compile(r"logo|icon|\bmaps?\b|\.svg|\.pdf|\.tiff?$|portrait|\bCEO\b|minister|premier|signing|award|graduat|protest|\bteam\b|headshot|screenshot|chart|diagram|coat of arms|banknote|stamp", re.I)
EACH, COLS, W, H = 12, 7, 224, 196


def good(r):
    return r["free"] and r["thumb"] and (r["mime"] or "") in ("image/jpeg", "image/png", "image/webp") and r["w"] >= 1000 \
        and .85 <= r["w"] / r["h"] <= 2.6 and not SKIP.search(r["file"])


def main():
    ask, found = json.loads((HERE / "ask.json").read_text()), {}
    try:
        for who, q in ask.items():
            pools = [list(commons.files(q["file"], 330).values())] if q.get("file") else []
            pools += [commons.category(c) for c in q.get("category", [])] + [commons.search(s) for s in q.get("search", [])]
            pools, pick, seen = [[r for r in p if good(r)] for p in pools], [], set()
            while any(pools) and len(pick) < EACH:       # a turn for each source
                for p in pools:
                    if p and len(pick) < EACH:
                        r = p.pop(0)
                        if r["file"] not in seen:
                            seen.add(r["file"]); pick.append(r)
            found[who] = pick
            print(who, len(pick), flush=True)
    except commons.Refused as e:
        print("stopped:", e)
    (HERE / "found.json").write_text(json.dumps(found, indent=1, ensure_ascii=False))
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
                print("stopped:", e); im.save(HERE / f"sheet-{s // (COLS * 6)}.jpg", quality=62); return
            except Exception as e:
                print("skipped", r["file"], e)
            g.text((x + 3, y + 146), "\n".join(textwrap.wrap(f"{who[:14]} #{n}: {r['file'][5:]}", 38)[:3]) + f"\n{r['year']} {r['w']}x{r['h']}", fill="black", font=font)
        im.save(HERE / f"sheet-{s // (COLS * 6):02}.jpg", quality=62)
        print("sheet", s // (COLS * 6), flush=True)


if __name__ == "__main__":
    main()
