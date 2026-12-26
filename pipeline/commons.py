"""Free-licence photos from Wikimedia Commons, fetched the way its robot policy asks: a contact in every
request, one request at a time, and a pause whenever the server asks for one."""
import html
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request

AGENT = "DailyRosterBuild/1.0 (https://michaelnmadani.github.io/Job_announcements/)"
FREE = re.compile(r"^(CC0( 1\.0)?|CC BY(-SA)? [1-4]\.\d( [a-z]{2,3})?|Public domain|PDM( 1\.0)?|No restrictions|Attribution)$", re.I)
PAUSE = 0.4
FIELDS = {"prop": "imageinfo", "iiprop": "url|size|mime|extmetadata",
          "iiextmetadatafilter": "LicenseShortName|LicenseUrl|Artist|Credit|DateTimeOriginal|ImageDescription"}


class Refused(RuntimeError):
    """The server will not serve this client; stop asking."""


def get(url, waits=6):
    for _ in range(waits):
        time.sleep(PAUSE)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": AGENT}), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code not in (429, 503):
                raise
            body = e.read()
            if b"robot policy" in body:
                raise Refused("Wikimedia does not accept downloads from this address") from None
            time.sleep(min(120, int(e.headers.get("retry-after") or 20) + 1))
        except (TimeoutError, urllib.error.URLError):
            time.sleep(8)
    raise Refused("Wikimedia kept asking to wait")


def api(host="commons.wikimedia.org", tries=6, **p):
    for _ in range(tries):
        out = json.loads(get(f"https://{host}/w/api.php?" + urllib.parse.urlencode({**p, "format": "json", "formatversion": "2"})))
        if "error" not in out:
            return out
        time.sleep(6)       # search answers "too busy" this way
    return {}


def plain(text):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text or ""))).strip()


def author(text):
    """The name alone, without the talk links, time stamps and home towns that often follow it."""
    text = re.sub(r"\s*\(\s*(?:talk|discuss|contribs)[^)]*\).*|\s+from\s+[A-Z].*|\s*,?\s*\d\d:\d\d,.*", "", text)
    return re.sub(r"^(?:Photo(?:graph)?(?:ed)? by|The original uploader was|User:)\s*", "", text, flags=re.I).strip(" ,").removesuffix(" .") or "unknown author"


def record(page):
    """One file: what is needed to show it and to credit it."""
    if not page.get("imageinfo"):
        return None
    i = page["imageinfo"][0]
    m = {k: plain(str(v.get("value"))) for k, v in i.get("extmetadata", {}).items()}
    year = re.search(r"\b(19|20)\d\d\b", m.get("DateTimeOriginal", ""))
    lic = m.get("LicenseShortName", "")
    return {"file": page["title"], "w": i["width"], "h": i["height"], "mime": i.get("mime"), "thumb": i.get("thumburl"), "page": i.get("descriptionurl"),
            "by": author(m.get("Artist") or m.get("Credit") or "")[:80], "lic": lic, "licurl": (m.get("LicenseUrl") or "").replace("http://", "https://") or None,
            "free": bool(FREE.match(lic)), "year": int(year.group(0)) if year else None, "about": m.get("ImageDescription", "")[:240]}


def files(titles, width=1280):
    out = {}
    for a in range(0, len(titles), 40):
        q = api(action="query", titles="|".join(titles[a:a + 40]), iiurlwidth=str(width), **FIELDS).get("query", {})
        back = {n["to"]: n["from"] for n in q.get("normalized", [])}
        for p in q.get("pages", []):
            r = record(p)
            if r:
                out[back.get(p["title"], p["title"])] = r
    return out


def listing(width=330, **gen):
    q = api(action="query", iiurlwidth=str(width), **FIELDS, **gen).get("query", {})
    return [r for r in map(record, sorted(q.get("pages", []), key=lambda p: p.get("index", 0))) if r]


def category(name, limit=40):
    return listing(generator="categorymembers", gcmtitle="Category:" + name, gcmtype="file", gcmlimit=str(limit))


def search(words, limit=12):
    return listing(generator="search", gsrsearch=words + " filetype:bitmap", gsrnamespace="6", gsrlimit=str(limit), tries=4)
