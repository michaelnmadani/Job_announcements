"""Checks that a sentence the model wrote is supported by the reports it was given.

Deliberately blunt: every number, name and meaningful word has to trace back to a report,
either as the same word or as a listed synonym. A good sentence is sometimes refused; the
cost of that is one more try, or printing the original headline instead.
"""
import re
from difflib import SequenceMatcher

WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
         "ten": 10, "eleven": 11, "twelve": 12, "dozen": 12}
# Words in one group stand in for each other.
GROUPS = [
    "close closure shut shutdown shutter closing wind", "collapse administration liquidation receivership insolvency insolvent administrator bust",
    "restructure overhaul shakeup shake-up revamp reorganise reorganisation reshape rejig realign transform transformation",
    "offshore offshoring outsource outsourcing overseas india philippines", "christmas xmas festive", "compensation compo payout",
    "ai artificial intelligence automation automate", "more another further fresh again additional extra round wave latest second new",
    "union fsu nteu cpsu cfmeu amwu twu asu unions", "university uni unis campus", "government federal state govt",
    "tech technology it digital", "begin start commence kick", "month monthly december november january october",
    "merger merge takeover acquisition deal combine", "slump fall drop decline downturn dip plunge downgrade", "head office headquarters hq corporate",
    "worker staff employee people job role position workforce headcount staffer personnel team", "hundreds hundred", "thousands thousand", "dozens dozen",
    "academic professor lecturer", "store shop outlet", "plant factory smelter refinery facility site mine", "chief ceo boss executive",
    "warn warning flag brace fear risk threat threaten doubt limbo", "criticise criticism slam blast condemn anger outrage fury", "profit earnings",
    "bank lender", "retailer chain retail", "airline carrier", "media broadcaster tv television network", "miner mining", "claim allege accuse say",
    "strike industrial action walkout", "pay wage salary entitlement", "consult consultation propose proposal proposed", "year annual",
    "voluntary volunteer", "reduce reduction shrink trim", "half halve", "teller branch", "court tribunal commission fwc", "replace replacement",
]
# Always allowed: how newspapers join facts, and words for what every entry here is about.
FREE = set("""a an the and or but of to in on at by for from with without as after before amid over under into out off up down
it its their his her they them that this these those which who whom whose where when while during is are was were be been being has have had
will would could may might can cannot not no than then also both each every all some any other others such via per between among across against about
around nearly almost least most only just still yet so if since until because due through within including
cut cuts cutting job jobs role roles position positions staff worker workers employee employees people workforce redundancy redundancies redundant
layoff layoffs axe axes axed shed sheds slash slashes loss losses lose loses lost go going sack sacked remove removed affect affected affecting
plan plans planned planning set expect expected report reports reported reporting according outlet outlets coverage
announce announces announced announcement face faces facing see sees make makes made making number numbers figure figures range ranging
receive receives received get gets continue continues proceed proceeds indicate indicates show shows suggest suggests note notes
company firm employer business group australia australian australias part follow follows following total up-to one several various different differ differs vary varies
result resulting impact impacted impacts involve involves include includes move moves week day days weeks give given unspecified detail details""".split())
HEDGE = re.compile(r"\b(up to|about|around|nearly|almost|more than|over|at least|close to|as many as|potentially|could|may|might|at risk|"
                   r"some|approximately|fears?|threat\w*|risk\w*|limbo|on the line|plus|roughly|or more|under)\b|\d\+", re.I)


FLIP = re.compile(r"(?:un(?:confirm|affect|law|fair|necess|expect)\w*|illegal\w*|den(?:y|ies|ied)|confirm\w*|refut\w*)$", re.I)
DOUBT = re.compile(r"\b(unconfirmed|alleged(?:ly)?|allegations?|rumou?r(?:s|ed)?|reportedly|denies|denied|refutes?|could|may|might|fears?|feared|poised|considers?|considering|flags?|plans?|will|"
                   r"to (?:cut|axe|slash|shed|lose|close|shut|lay|sack|go|begin|start|offshore|move|restructure))\b", re.I)


def stem(w):
    w = w.lower().replace("’", "'")
    w = re.sub(r"'s?$", "", w)
    for suf in ("isation", "ations", "ation", "ments", "ment", "ings", "ing", "ies", "ied", "ers", "es", "ed", "er", "s", "e", "y"):
        if w.endswith(suf) and len(w) - len(suf) >= 3:
            w = w[:-len(suf)]
            break
    return w[:-1] if len(w) > 3 and w[-1] == w[-2] else w


GROUP_OF = {}
for i, g in enumerate(GROUPS):
    for w in g.split():
        GROUP_OF.setdefault(stem(w), set()).add(i)
FREE_STEMS = {stem(w) for w in FREE}


def tokens(text):
    return re.findall(r"[A-Za-z][A-Za-z'’&.-]*[A-Za-z]|[A-Za-z]", text)


def numbers(text):
    """Every figure in the text, with 1.5k, 1,500 and 'seven' made comparable."""
    out = set()
    for m in re.finditer(r"(?<![\w.])\$?(\d[\d,]*(?:\.\d+)?)\s?(k|m|bn|million|billion|per cent|pc|%)?", text, re.I):
        v = float(m.group(1).replace(",", ""))
        if (m.group(2) or "").lower() == "k":
            v *= 1000
        out.add(v)
    return out


def number_words(text):
    return {float(WORDS[w.lower()]) for w in re.findall(r"[A-Za-z]+", text) if w.lower() in WORDS}


QUOTED = re.compile(r"(?<!\w)[‘'“\"]([^‘’'“”\"]+)[’'”\"](?!\w)")


def plain(text):
    return " ".join(re.findall(r"[a-z0-9]+", text.lower().replace("’", "").replace("'", "")))


def copied(text, sources):
    """The report this text repeats almost word for word, if there is one."""
    return next((s for s in sources if SequenceMatcher(None, plain(text), plain(s)).ratio() > 0.86), None)


def loaded(sources):
    """Words the reports only ever print inside quote marks: somebody's claim, not a fact."""
    inside, outside = set(), set()
    for s in sources:
        for q in QUOTED.findall(s):
            inside |= {stem(t) for t in tokens(q)}
        outside |= {stem(t) for t in tokens(QUOTED.sub(" ", s))}
    return {w for w in inside - outside - FREE_STEMS if len(w) > 2}


PRESS = re.compile(r"\b(reports|outlets|headlines|coverage|newspapers) (?:say|says|said|told|tell|confirm|confirmed)\b", re.I)


def check(text, sources, names=(), jobs=None, extra=""):
    """Reasons the text is not supported by the sources; an empty list means it passed."""
    text = PRESS.sub(r"\1", text)        # "reports say" is about the press; anyone else "said" it only if a report has them saying it
    src = " . ".join([*sources, *names, extra])
    why = []
    have = numbers(src) | number_words(src)
    bad = [n for n in numbers(text) if n not in have]
    if bad:
        why.append("the reports do not contain the number " + ", ".join(f"{n:g}" for n in bad))
    have_stems = {stem(p) for t in tokens(src) for p in (t, *re.split(r"[-.&]", t)) if p}
    have_groups = {g for s in have_stems for g in GROUP_OF.get(s, ())}
    missing = []
    for t in tokens(text):
        for p in ([t] if stem(t) in have_stems else re.split(r"[-.&]", t)):
            s = stem(p)
            if len(p) < 2 or p.lower() in WORDS or s in FREE_STEMS or s in have_stems or GROUP_OF.get(s, set()) & have_groups:
                continue
            missing.append(p)
    if missing:
        why.append("the reports do not support the word" + ("s " if len(missing) > 1 else " ") + ", ".join(f'"{w}"' for w in missing))
    claims = loaded(sources)
    bare = [t for t in tokens(QUOTED.sub(" ", text)) if stem(t) in claims]
    if bare:
        why.append("the reports only use " + ", ".join(f"'{w}'" for w in bare) + " in quote marks, as someone's claim; keep the quote marks or leave it out")
    if jobs:
        figs = {n for n in numbers(text) if n >= 5 and not 1990 <= n <= 2040}
        if figs and float(jobs) not in figs and not re.search(r"\d(?:st|nd|rd|th)?\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)", text, re.I):
            why.append(f"the job figure should be {jobs:,}")
        hits = [s for s in sources if float(jobs) in numbers(s)]
        if float(jobs) in figs and hits and all(HEDGE.search(s) for s in hits) and not HEDGE.search(text):
            why.append(f'the reports qualify {jobs:,}, for example with "up to", "about" or "at risk"; keep that')
    # words that flip or soften a claim have to be the reports' own words, and cannot be dropped
    said = {t.lower() for t in tokens(src)}
    flips = [t for t in tokens(text) if FLIP.match(t) and t.lower() not in said]
    if flips:
        why.append("the reports do not use the word " + ", ".join(f'"{w}"' for w in flips))
    if sources and all(DOUBT.search(s) for s in sources) and not DOUBT.search(text):
        why.append(f'the reports are not certain; keep "{DOUBT.search(sources[0]).group(0).lower()}"')
    if re.search(r"[!?]", text):
        why.append("no exclamation or question marks")
    return why
