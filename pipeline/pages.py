"""One small web page per story, so that a shared link shows the headline and a picture, and the RSS feed.

  site/roster/story/<id>/index.html   headline, summary and sources; opens the paper for anyone with JavaScript
  site/roster/story/<id>/card.jpg     1200 x 630, drawn here from the headline, the section colour and the employer's photo
  site/roster/card.jpg                the picture for a link to the front page: today's lead story
  site/roster/feed.xml                the latest 30 stories
They are built on every run and not kept in the repository. They must never stop the paper: run.py calls this last, on its own.
"""
import html
import shutil
from datetime import date, datetime, time, timezone
from email.utils import format_datetime
from pathlib import Path

from common import DATA, ROOT, SYDNEY, load_json

SITE = "https://michaelnmadani.github.io/Job_announcements/"       # public address of the site; share cards need full addresses
OUT = ROOT / "site" / "roster"
FONTS = Path(__file__).resolve().parent / "fonts"
INK = {"finance": "#00855a", "transport": "#eaa800", "public": "#7b3fd4", "retail": "#dd1c78", "tech": "#2a4be0", "resources": "#e8590c",
       "manufacturing": "#0a9fc4", "health": "#d92d20", "other": "#5a6872"}
DARK_TEXT = {"transport", "resources", "manufacturing"}
STAMP = {"at_risk": "At risk", "denied": "Denied", "reversed": "Reversed", "averted": "Saved", "tip": "Single source", "worldwide": "Worldwide figure", "follow_up": "Follow-up"}
esc = lambda t: html.escape(str(t), quote=True)


def long_day(d):
    x = date.fromisoformat(d)
    return f"{x.day} {x:%B %Y}"


def figure(e):
    if e["jobs"]:
        return f"{e['jobs']:,}", "jobs"
    if e["reported"] and e["status"] in ("at_risk", "worldwide", "tip"):
        return f"{e['reported']:,}", {"at_risk": "jobs at risk", "worldwide": "jobs worldwide", "tip": "jobs, one source"}[e["status"]]
    return None, None


def tidy(t):
    """Some outlets' headlines arrive cut off mid-word; end them cleanly, as the paper does."""
    words, cut = t.strip().split(" "), False
    while len(words) > 3 and words[-1].lower() in ("a", "an", "the", "th", "of", "and", "for", "from", "with", "its"):
        words.pop()
        cut = True
    return " ".join(words).rstrip(",;:") + "…" if cut else t.strip()


def story_text(e, h):
    n, unit = figure(e)
    outlets = list(dict.fromkeys(s["publisher"] for s in e["sources"]))
    return h.get("standfirst") or f"{e['company']}: {n + ' ' + unit if n else 'no job figure given'}. Reported by {', '.join(outlets[:3])}{' and others' if len(outlets) > 3 else ''}."


def font(name, size, weight):
    from PIL import ImageFont
    f = ImageFont.truetype(str(FONTS / f"{name}.ttf"), size)
    f.set_variation_by_axes([weight])
    return f


def wrap(draw, text, f, width):
    lines, cur = [], ""
    for w in text.split():
        if cur and draw.textlength(f"{cur} {w}", font=f) > width:
            lines.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}".strip()
    return [*lines, cur]


def card(e, headline, photo):
    from PIL import Image, ImageDraw
    ink, on = INK[e["industry"]], "#14161a" if e["industry"] in DARK_TEXT else "#ffffff"
    im = Image.new("RGB", (1200, 630), "#fdfdfb")
    d = ImageDraw.Draw(im)
    split = 740
    d.rectangle((split, 0, 1200, 630), fill=ink)
    d.rectangle((0, 0, split, 92), fill=ink)
    d.text((44, 48), "The Daily Roster", font=font("Besley", 42, 900), fill=on, anchor="lm")
    pic = DATA / "pics" / f"{photo['id']}-l.webp" if photo else None
    if pic and pic.exists():
        p = Image.open(pic).convert("RGB")
        w, h = 460, 630
        k = max(w / p.width, h / p.height)
        p = p.resize((round(p.width * k), round(p.height * k)), Image.LANCZOS)
        fx, fy = (min(1, max(0, float(v.strip("%")) / 100)) for v in photo["focus"].split())
        x, y = round((p.width - w) * fx), round((p.height - h) * fy)
        im.paste(p.crop((x, y, x + w, y + h)), (split, 0))
        note = f"Photo: {photo['by']}, {photo['lic']}"
        f = font("LibreFranklin", 15, 500)
        while d.textlength(note, font=f) > w - 24 and len(note) > 20:
            note = note[:-2].rstrip(" .,…") + "…"
        d.rectangle((split, 604, 1200, 630), fill="#14161a")
        d.text((split + 12, 617), note, font=f, fill="#ffffff", anchor="lm")
    n, unit = figure(e)
    if not photo and n:         # one dot for each job, as in the paper
        k, w, h = int(n.replace(",", "")), 460, 420
        step = max(4.0, (w * h / k) ** .5)
        cols, dot = int(w // step), Image.new("RGBA", (w * 2, 630 * 2))
        g, r = ImageDraw.Draw(dot), step * .34
        for i in range(k):
            x, y = (i % cols + .5) * w / cols, (i // cols + .5) * step + 6
            if y > 440:
                break
            g.ellipse((2 * (x - r), 2 * (y - r), 2 * (x + r), 2 * (y + r)), fill=(255, 255, 255, 105) if on == "#ffffff" else (20, 22, 26, 95))
        dot = dot.resize((w, 630), Image.LANCZOS)
        im.paste(dot, (split, 0), dot)
    elif not photo:
        f = next(f for s in range(76, 20, -4) if all(d.textlength(x, font=(f := font("LibreCaslonCondensed", s, 700))) <= 400 for x in e["company"].split()) and s * 1.05 * len(wrap(d, e["company"], f, 400)) < 520)
        lines = wrap(d, e["company"], f, 400)
        for i, x in enumerate(lines):
            d.text((split + 230, 315 + (i - (len(lines) - 1) / 2) * f.size * 1.05), x, font=f, fill=on, anchor="mm")
    if n:
        big, small = font("LibreCaslonCondensed", 132, 700), font("LibreFranklin", 26, 600)
        w = max(d.textlength(n, font=big), d.textlength(unit, font=small)) + 48
        base = 604 if photo else 630
        d.rectangle((1200 - w, base - 196, 1200, base), fill=ink)
        d.text((1200 - 24, base - 60), n, font=big, fill=on, anchor="rs")
        d.text((1200 - 24, base - 22), unit, font=small, fill=on, anchor="rs")
    for size in range(84, 35, -4):       # the largest size at which the headline fits
        f = font("LibreCaslonCondensed", size, 700)
        lines = wrap(d, headline, f, split - 88)
        if len(lines) * size * 1.08 <= 370 and all(d.textlength(x, font=f) <= split - 88 for x in lines):
            break
    for i, x in enumerate(lines):
        d.text((44, 128 + i * size * 1.08), x, font=f, fill="#14161a")
    foot = font("LibreFranklin", 24, 600)
    d.text((44, 584), f"{e['company']}  ·  {long_day(e['date'])}" + (f"  ·  {STAMP[e['status']]}" if e["status"] in STAMP else ""), font=foot, fill="#50565c", anchor="ls")
    return im


def page(e, headline, text):
    here = f"{SITE}roster/story/{e['id']}/"
    items = "".join(f'<li><a href="{esc(s["url"])}">{esc(tidy(s["title"]))}</a>, {esc(s["publisher"])}, {long_day(s["date"])}</li>' for s in e["sources"][:40])
    return f"""<!DOCTYPE html>
<html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(headline)} · The Daily Roster</title><meta name="description" content="{esc(text)}"><meta name="robots" content="noindex">
<meta property="og:type" content="article"><meta property="og:site_name" content="The Daily Roster"><meta property="og:title" content="{esc(headline)}">
<meta property="og:description" content="{esc(text)}"><meta property="og:url" content="{here}"><meta property="og:image" content="{here}card.jpg">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="{esc(e['company'])}: {esc(headline)}">
<meta property="article:published_time" content="{e['date']}"><meta name="twitter:card" content="summary_large_image">
<style>body{{max-width:680px;margin:40px auto;padding:0 20px;font:18px/1.5 Georgia,serif;color:#14161a}}h1{{line-height:1.1}}li{{margin:8px 0}}</style>
<script>location.replace('../../#/story/{e["id"]}')</script></head>
<body><p><a href="../../">The Daily Roster</a></p><h1>{esc(headline)}</h1><p>{esc(text)}</p><p>{esc(e['company'])}, {long_day(e['date'])}. {esc(e['jobs_note'][:1].upper() + e['jobs_note'][1:])}.</p>
<h2>What was reported</h2><ul>{items}</ul><p><a href="../../#/story/{e['id']}">Open this story in the paper</a></p></body></html>
"""


def gone(sid, r):
    to = f"#/story/{r['to'] or sid}"
    return f"""<!DOCTYPE html><html lang="en-AU"><head><meta charset="utf-8"><title>Story moved · The Daily Roster</title><meta name="robots" content="noindex">
<script>location.replace('../../{to}')</script></head><body><p>This story about {esc(r['company'])} was {'merged into another one' if r['to'] else 'withdrawn'}. <a href="../../{to}">Open the paper</a></p></body></html>
"""


def feed(events, head, text):
    when = lambda e: format_datetime(datetime.combine(date.fromisoformat(max(e["first_printed"], e["date"])), time(6), SYDNEY).astimezone(timezone.utc))
    prompt = [e for e in events if (date.fromisoformat(e["first_printed"]) - date.fromisoformat(e["date"])).days <= 10]
    rows = "".join(f"<item><title>{esc(head[e['id']])}</title><link>{SITE}roster/story/{e['id']}/</link><guid>{SITE}roster/story/{e['id']}/</guid>"
                   f"<pubDate>{when(e)}</pubDate><category>{esc(e['company'])}</category><description>{esc(text[e['id']])}</description></item>\n"
                   for e in sorted(prompt, key=lambda e: (e["first_printed"], e["date"]), reverse=True)[:30])
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>The Daily Roster</title><link>{SITE}roster/</link>
<atom:link href="{SITE}roster/feed.xml" rel="self" type="application/rss+xml"/>
<description>Australian job cuts, closures and restructures, as they are reported.</description><language>en-au</language><lastBuildDate>{format_datetime(datetime.now(timezone.utc))}</lastBuildDate>
{rows}</channel></rss>
"""


def build():
    events = load_json(DATA / "announcements.json")["events"]
    H = load_json(DATA / "headlines.json", {"items": {}})["items"]
    P = load_json(DATA / "pictures.json", {"photos": {}, "stories": {}})
    head, text, cards = {}, {}, 0
    for e in events:
        h = H.get(e["id"]) or {"headline": e["sources"][0]["title"]}
        head[e["id"]], text[e["id"]] = tidy(h["headline"]), story_text(e, h)
        folder = OUT / "story" / e["id"]
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "index.html").write_text(page(e, head[e["id"]], text[e["id"]]), encoding="utf-8")
        try:
            card(e, head[e["id"]], P["photos"].get(P["stories"].get(e["id"]))).save(folder / "card.jpg", quality=80, optimize=True)
            cards += 1
        except (OSError, ValueError, KeyError) as exc:
            print("  no card for", e["company"], exc)
    for sid, r in load_json(DATA / "retired.json", {}).items():
        folder = OUT / "story" / sid
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "index.html").write_text(gone(sid, r), encoding="utf-8")
    lead = OUT / "story" / load_json(DATA / "edition.json", {}).get("lead", "") / "card.jpg"
    if lead.is_file():
        shutil.copy(lead, OUT / "card.jpg")
    (OUT / "feed.xml").write_text(feed(events, head, text), encoding="utf-8")
    print(f"story pages: {len(events)}, cards: {cards}, feed of {min(30, len(events))}")


if __name__ == "__main__":
    build()
