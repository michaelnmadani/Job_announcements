"""A picture for every story: a free-licence photo of the employer where there is one, otherwise a drawing.

config/pictures.json holds photos an editor chose. A new employer that is not listed there gets the photo
Wikidata records for it, if the match is certain; failing that, the local model names the scene to draw
(site/roster/art.js). Photos are downloaded once, cut to two sizes and kept with their credits.
A problem here never stops the paper."""
import hashlib
import io
import os
import re
from collections import defaultdict
from urllib.parse import urlparse

import commons
import local_llm
from common import CONFIG, DATA, RAW, load_json, save_json

OUT, PICS, SEEN = DATA / "pictures.json", DATA / "pics", RAW / "pictures_seen.json"
SIZES = {"l": 1200, "s": 560}
SCENES = {"bank": "a bank, insurer or lender", "office": "an office building, professional or general services", "shop": "a store or restaurant",
          "screens": "software, websites or media", "security": "security guards or cameras", "houses": "property, housing or valuation",
          "mine": "mining, oil, gas or power", "factory": "making goods, food or drink", "campus": "a university, college, museum or government department",
          "truck": "freight, transport, travel or construction"}
NOT_PLACE = re.compile(r"logo|icon|\bmaps?\b|\.svg|\.pdf|\.gif|portrait|\bCEO\b|screenshot|chart|headshot", re.I)


def key(file):
    return hashlib.sha1(file.encode()).hexdigest()[:10]


def on_disk(f):
    return all((PICS / f"{f['id']}-{s}.webp").exists() for s in SIZES)


def focus(at):
    return [min(100, max(0, float(v.strip("%")))) / 100 for v in at.split()]


def cut(raw, name, at):
    """Two sizes; a tall photo is trimmed to 5:4 around the point that matters."""
    from PIL import Image, ImageOps
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
    w, h = im.size
    if w * .8 < h:
        top = round((h - w * .8) * focus(at)[1])
        im = im.crop((0, top, w, top + round(w * .8)))
    PICS.mkdir(parents=True, exist_ok=True)
    for size, wide in SIZES.items():
        c = im.copy()
        c.thumbnail((wide, wide * 2))
        c.save(PICS / f"{name}-{size}.webp", quality=72, method=6)


def fetch(wanted, have):
    """Download what is new. Returns {file: photo} for everything that can be shown."""
    ready = {p["file"]: {**have[p["file"]], **p} for p in wanted if p["file"] in have and on_disk(have[p["file"]])}
    new = [p for p in wanted if p["file"] not in ready]
    if not new:
        return ready
    try:
        info = commons.files([p["file"] for p in new])
        for p in new:
            r = info.get(p["file"])
            if not r or not r["free"] or not r["thumb"]:
                print("  no usable photo:", p["file"])
                continue
            f = {"id": key(p["file"]), **{k: r[k] for k in ("page", "by", "lic", "licurl", "year")}, **p}      # a year set by hand wins
            try:
                cut(commons.get(r["thumb"]), f["id"], f["focus"])
                ready[p["file"]] = f
            except OSError as e:
                print("  could not read", p["file"], e)
    except (commons.Refused, OSError, ValueError) as e:
        print("  photos stopped early:", e)
    return ready


def site(url):
    return re.sub(r"^www\.", "", urlparse(url or "").netloc.lower())


def lookup(company, website):
    """The photo Wikidata holds for this employer: only when its website matches ours, or, for an employer
    we hold no website for, when the name is exact and it is recorded as an Australian organisation."""
    hits = commons.api("www.wikidata.org", action="wbsearchentities", search=company, language="en", limit="6", type="item").get("search", [])
    if not hits:
        return None
    found = commons.api("www.wikidata.org", action="wbgetentities", ids="|".join(h["id"] for h in hits), props="claims|labels|aliases", languages="en").get("entities", {})
    for h in hits:
        e = found.get(h["id"], {})
        val = lambda p: [c["mainsnak"]["datavalue"]["value"] for c in e.get("claims", {}).get(p, []) if "datavalue" in c["mainsnak"]]
        ids = lambda p: [v.get("id") for v in val(p) if isinstance(v, dict)]
        names = {e.get("labels", {}).get("en", {}).get("value", "").lower(), *(a["value"].lower() for a in e.get("aliases", {}).get("en", []))}
        sites = [site(u) for u in val("P856") if isinstance(u, str)]
        sure = site(website) in sites if website else (company.lower() in names and "Q408" in ids("P17") and any(sites) and "Q5" not in ids("P31"))
        if sure and val("P18") and not NOT_PLACE.search(val("P18")[0]):
            return "File:" + val("P18")[0]
    return None


def words(e):
    return " ".join([e.get("summary") or "", *(s["title"] for s in e["sources"])])


def assign(events, photos):
    """Which photo runs with which story. A photo tied to certain words runs with stories that use them. Of the
    rest, an employer's biggest story gets the first one listed and the others take turns."""
    pool, mine, out = defaultdict(list), defaultdict(list), {}
    for f in photos.values():
        pool[f["company"]].append(f)
    for e in sorted(events, key=lambda e: (e["date"], e["id"])):
        fit = [f for f in pool[e["company"]] if f.get("when") and re.search(f["when"], words(e), re.I)]
        if fit:
            out[e["id"]] = fit[0]["id"]
        else:
            mine[e["company"]].append(e)
    for company, stories in mine.items():
        choice = [f["id"] for f in pool[company] if not f.get("when")]
        if not choice:
            continue
        top = max(stories, key=lambda e: (e["jobs"] or 0, len(e["sources"])))
        turns = choice[1:] + choice[:1]
        out[top["id"]] = choice[0]
        out.update({e["id"]: turns[n % len(turns)] for n, e in enumerate(e for e in stories if e is not top)})
    return out


def load():
    return load_json(CONFIG / "pictures.json", {"photos": [], "scenes": {}}), load_json(SEEN, {}), load_json(DATA / "announcements.json")["events"]


def build():
    chosen, seen, events = load()
    names = {e["company"]: e for e in events}
    listed = {p["company"] for p in chosen["photos"]} | set(chosen["scenes"])
    try:
        for c, e in names.items():
            if c not in listed and "file" not in seen.get(c, {}):
                seen[c] = {**seen.get(c, {}), "file": lookup(c, e["links"].get("website"))}
                print("  looked up", c, "->", seen[c]["file"])
    except (commons.Refused, OSError, ValueError, KeyError) as e:
        print("  lookup stopped early:", e)
    auto = [{"company": c, "file": s["file"], "what": f"Picture recorded for {c} on Wikidata", "focus": "50% 50%"}
            for c, s in seen.items() if s.get("file") and c in names and c not in listed]
    have = {f["file"]: f for f in (load_json(OUT, {}) or {}).get("photos", {}).values()}
    photos = fetch([{"focus": "50% 50%", **p} for p in chosen["photos"] if p["company"] in names] + auto, have)
    save_json(SEEN, seen)
    save(chosen, seen, events, photos)


def save(chosen, seen, events, photos):
    out = {"photos": {f["id"]: f for f in photos.values()}, "stories": assign(events, photos),
           "scenes": {**{c: s["scene"] for c, s in seen.items() if s.get("scene")}, **chosen["scenes"]}}
    save_json(OUT, out)
    for old in PICS.glob("*.webp"):
        if old.name.rsplit("-", 1)[0] not in out["photos"]:
            old.unlink()
    print(f"pictures: {len(out['stories'])} of {len(events)} stories have a photo, from {len(out['photos'])} photos")


def undrawn():
    """Employers with no photo whose scene nobody has named yet."""
    chosen, seen, events = load()
    out = load_json(OUT, {"stories": {}})
    shown = {e["company"] for e in events if e["id"] in out["stories"]}
    return {e["company"]: e for e in events if e["company"] not in shown and e["company"] not in chosen["scenes"] and not seen.get(e["company"], {}).get("scene")}


def draw(url=None):
    """The local model names the scene to draw for each of them."""
    url = url or os.environ.get("LLM_URL")
    todo = undrawn()
    if not todo or not url:
        return
    chosen, seen, events = load()
    schema = {"type": "object", "properties": {"scene": {"type": "string", "enum": list(SCENES)}}, "required": ["scene"]}
    system = "You choose the illustration for a newspaper story. Pick the scene that shows what the employer does.\n" + "\n".join(f"{k}: {v}" for k, v in SCENES.items())
    for c, e in todo.items():
        reply, _ = local_llm.chat(url, system, f"Employer: {c}\nIndustry: {e['industry']}\nHeadlines: " + " | ".join(s["title"] for s in e["sources"][:4]), schema, max_tokens=20, temperature=0)
        seen[c] = {**seen.get(c, {}), "scene": reply["scene"]}
        print("  scene for", c, "->", reply["scene"])
    save_json(SEEN, seen)
    save(chosen, seen, events, {f["file"]: f for f in load_json(OUT)["photos"].values()})


if __name__ == "__main__":
    build()
    draw()
