"""Reading a headline: how many jobs, how certain, and whether it reports a cut at all.

Only headlines are collected, so every rule here works on one headline at a time.
tests/headlines.json holds real headlines with the right reading; run pipeline/check_headlines.py after a change.
"""
import re

NOUN = r"(?:jobs?|staff|roles?|positions?|workers?|employees|workforce|public servants|redundancies|people)"
_VERB = r"(?:cuts?|cutting|axe[sd]?|axing|slash(?:es|ed|ing)?|sheds?|shedding|sack(?:s|ed|ing)?|eliminat\w+)"
CUT = re.compile(
    r"redundan|job cuts?|job loss|jobs cull|lay-?offs?|laid off|lays? off|retrench|downsiz|headcount|"
    r"workforce reduction|stood down|restructur|\bcull|"
    rf"\b{_VERB}\b.{{0,45}}\b{NOUN}\b|"
    rf"\bscraps?\b(?:\s+[\w,.'’-]+){{0,3}}?\s+{NOUN}\b|"          # "scraps 100 jobs", not "scraps insurance for big tech workers"
    rf"\b{NOUN}\b.{{0,40}}\b(?:axed|cut|slashed|sacked|redundant|to go|lost|gone|culled|at risk|on the line|in limbo)\b|"
    rf"\b(?:closure|to close|closes|closing|shuts?|shutting|collaps\w+|administration|liquidation|receivership)\b.{{0,70}}\b{NOUN}\b|"
    rf"\b{NOUN}\b.{{0,70}}\b(?:closure|to close|closes|closing|shuts?|collaps\w+|administration|liquidation)\b", re.I)

# These count only for employers in companies.json: the words alone are too loose.
OFFSHORE = re.compile(
    rf"\b(?:offshor\w*|outsourc\w*)\b.{{0,60}}\b{NOUN}\b|\b{NOUN}\b.{{0,60}}\b(?:offshor\w*|outsourc\w*)\b|"
    r"\b(?:ships?|sends?|sent|moves?|moved|moving|shifts?|shifting)\b.{0,60}\bto (?:india|the philippines|philippines|vietnam|manila)\b", re.I)
_SITE = r"(?:brewery|plants?|factory|factories|smelter|refinery|mine|mill|steelworks|furnace|chain|retailer|centres|stores)"
CLOSE = re.compile(
    r"\bcollapses\b|\benters? (?:voluntary )?(?:administration|liquidation|receivership)\b|"
    r"\b(?:goes|go|plunges|plunged|falls) into (?:voluntary )?(?:administration|liquidation|receivership)\b|"
    r"\benters? administration\b|\bofficially enters liquidation\b|\bclosing down\b|"
    rf"\b{_SITE}\b.{{0,60}}\b(?:to close|set to close|to shut|closes for good|fails for good)\b|"
    rf"\bto close\b.{{0,40}}\b{_SITE}\b|\bends \d+-year history\b", re.I)

# The headline mentions cuts, but it is about something else.
ASIDE = re.compile(
    r"\bcompo\b|\bcompensation\b|\bsue[sd]?\b|\bsuing\b|unfair dismissal|office days|\bappoints?\b|\bdeparts\b|"
    r"opens up on|tells employers|warns against|most and least likely|\bfined?\b|\b(?:un|il)legally (?:sack|outsourc)|unlawfully sack|"
    r"illegally outsourc|parliamentary inquiry|\bpreens\b|C-suite|payments amid|\bnext chapter\b|fraud climbs|\bglitch|"
    r"what the fate of|oil traders leave|takeover talks|price drop announcement|"
    r"\boffshore (?:roles|workforce|support staff|staff)\b.{0,40}\b(?:cuts?|ai|agents?)\b|swaps offshore|agents to replace|"
    r"\bbiggest .{0,20}collapses\b|\bboss defends\b|\bstaff perks\b|\bprofit surges\b|stands by pricing|targets \$\d", re.I)

RISK = re.compile(r"\bat risk\b|\bon the line\b|in (?:doubt|jeopardy|limbo)\b|\bunder threat\b|\bthreat(?:en\w*|s)?\b|\bcould\b|"
                  r"\bmay\b|\bmight\b|\bfears?\b|\bmulls?\b|\bconsider\w*\b|\bweighs?\b|\beyes\b|\bhangs? over\b|\bbrace\b|\bif\b", re.I)
DENIED = re.compile(r"\bden(?:y|ies|ied)\b|\brules? out\b|\bruled out\b|\brefutes?\b|\bno plans?\b", re.I)
REVERSED = re.compile(r"\bbackflips?\b|\bwalks? back\b|\bwithdraws?\b|\babandons?\b|\bbacks? down\b|\bpulls restructure\b|"
                      r"\bscraps? restructure\b|\brestructure axed\b|\breverses?\b", re.I)
GLOBAL_FIG = re.compile(r"\b(global|globally|worldwide|world-wide|around the world)\b", re.I)
VAGUE = re.compile(r"\b(dozens|scores|hundreds|thousands)\b", re.I)

_N = r"\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?k?"
_UNIT = r"(?!\s*(?:%|per ?cent|pc\b|m\b|bn\b|million|billion|stores|branches|shops|sites|years?|days?|months?|weeks?|hours?|courses|subjects))"
NUM = re.compile(rf"(?<![$\w.])({_N})\b{_UNIT}\+?\s+(?:[\w'’-]+\s+){{0,3}}?(?:{NOUN}|job cuts|job losses|lay-?offs|sackings)\b", re.I)
NUM_VERB = re.compile(
    rf"\b(?:{_VERB}|lays? off|laid off|loses?|losing)\s+(?:up to |nearly |almost |about |around |more than |over |another )?"
    rf"(?<![$\w.])({_N}){_UNIT}\b", re.I)
_MONTH = r"(?:january|february|march|april|may|june|july|august|september|october|november|december)"
DATES = re.compile(rf"\b\d{{1,2}}(?:st|nd|rd|th)?\s+{_MONTH}\b|\b{_MONTH}\s+\d{{1,2}}\b(?!,\d)|\bby 20\d\d\b", re.I)
NAMES = re.compile(r"\b(?:Channel|Network|Top|Big|Ten|Triple|ASX)\s+\d+\b")
# A running total, not one announcement: "job cuts surpass 1,000 for 2026".
TALLY = re.compile(r"\bsurpass\w*\b|\btally\b|\bso far this year\b|\bfor 20\d\d\b|\bsince (?:20\d\d|" + _MONTH + r")\b|\bin mere months\b", re.I)
OPEN = re.compile(r"\b(?:won['’]?t|doesn['’]?t|not|refuses to|can['’]?t) rule out\b", re.I)        # the opposite of a denial
HIRING = re.compile(r"\bhir(?:e|es|ing)\b|\brecruit\w*\b|\bnew jobs\b|\bcreat\w+\b.{0,20}\bjobs\b|\bsaved?\b.{0,20}\bjobs\b", re.I)


def parse_num(s, before_noun=False):
    plain = s.lower().replace(",", "")
    v = float(plain[:-1]) * 1000 if plain.endswith("k") else float(plain)
    if not 5 <= v <= 60000:
        return None
    if "," not in s and 1990 <= v <= 2040 and not (before_noun and v == 2000):
        return None         # a year: "2025 job cuts"
    return int(v)


def job_figures(title):
    """The numbers of jobs a headline gives, each once."""
    if TALLY.search(title) or denied(title):
        return []
    title = NAMES.sub("", DATES.sub(" ", title))
    out = {parse_num(m.group(1), before_noun=True) for m in NUM.finditer(title)}
    out |= {parse_num(m.group(1)) for m in NUM_VERB.finditer(title)}
    return sorted(n for n in out if n)


def denied(title):
    return bool(DENIED.search(OPEN.sub(" ", title)))


SHUTS = re.compile(r"\b(?:to|will) (?:close|shut)\b|\b(?:closes|shuts)\b|\bstores (?:closed|shut)\b", re.I)
INSOLVENT = re.compile(r"\badministration\b|\breceivership\b|\bcollaps", re.I)


def insolvent_only(title):
    """The employer is insolvent, and the headline says nothing about jobs yet."""
    return bool(INSOLVENT.search(title)) and not CUT.search(title) and not SHUTS.search(title)


def certain(title):
    return not RISK.search(title)


# --- themes ---------------------------------------------------------------------------------------------------
AI = "AI & automation"
AI_DENIED = re.compile(
    r"rules? out ai|not (?:a result of|about|due to|because of|driven by|linked to|down to|to blame)\b.{0,30}\b(?:ai|artificial)|"
    r"(?:n['’]t|\bnot) (?:about |a result of (?:our adoption of )?)?['’\"]?(?:.{0,24})\bai\b|\bai not to blame|not ai[- ]driven", re.I)


def themes(titles, table, own_names):
    """Themes in at least one headline, or in two when ten or more outlets wrote about it. Returns (themes, ai)."""
    strip = re.compile("|".join(re.escape(n) for n in sorted(own_names, key=len, reverse=True)), re.I) if own_names else None
    count, no_ai = {}, 0
    for t in titles:
        s = strip.sub(" ", t) if strip else t
        for name, pattern in table.items():
            if not re.search(pattern, s, re.I):
                continue
            if name == AI and OPEN.search(t):
                continue
            if name == AI and AI_DENIED.search(OPEN.sub(" ", t)):
                no_ai += 1
                continue
            count[name] = count.get(name, 0) + 1
    need = 2 if len(titles) >= 10 else 1
    kept = [k for k in table if count.get(k, 0) >= need]
    ai = None
    if AI in kept:
        ai = "disputed" if no_ai else "linked"
    elif no_ai:
        ai = "denied"
    return kept[:4] if AI not in kept[4:] else [AI, *kept[:3]], ai


def plain(title):
    """The same story on two mastheads has the same plain title."""
    return re.sub(r"[^a-z0-9]+", " ", title.lower()).strip()
