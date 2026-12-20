"""Fetch quarterly hiring and pay indicators by industry from the ABS (SDMX API).

Three official series, all national, by ANZSIC industry division:
  * Job Vacancies (dataflow ABS:JV), original, private and public sectors.
  * Filled jobs from the Labour Account (ABS:LABOUR_ACCT_Q, measure M12),
    seasonally adjusted.
  * Wage Price Index (ABS:WPI), annual percentage change in total hourly
    rates of pay excluding bonuses, original, private and public sectors.
The three releases come out on different days, so each has its own latest quarter.
"""
import csv
import io
from datetime import datetime, timezone

from common import DATA, http_get, save_json

BASE = "https://data.api.abs.gov.au/rest/data/"
START = "2023-Q1"
URLS = {
    "vacancies": BASE + "ABS,JV,1.0.0/M1.7..10.AUS.Q?startPeriod=" + START,
    "filled_jobs": BASE + "ABS,LABOUR_ACCT_Q,1.0.0/M12.AUS..20.Q?startPeriod=" + START,
    "wages": BASE + "ABS,WPI/3.THRPEB.7..10.AUS.Q?startPeriod=" + START,
}
IND_COL = {"vacancies": "INDUSTRY", "filled_jobs": "LABOURACCT_IND", "wages": "INDUSTRY"}
SOURCES = {
    "vacancies": {
        "name": "ABS, Job Vacancies, Australia",
        "url": "https://www.abs.gov.au/statistics/labour/jobs/job-vacancies-australia/latest-release",
        "note": "Job vacancies, thousands, original series, private and public sectors. "
                "Reference months are February, May, August and November.",
    },
    "filled_jobs": {
        "name": "ABS, Labour Account Australia",
        "url": "https://www.abs.gov.au/statistics/labour/labour-accounts/labour-account-australia/latest-release",
        "note": "Filled jobs, thousands, seasonally adjusted. A person with two jobs counts twice.",
    },
    "wages": {
        "name": "ABS, Wage Price Index, Australia",
        "url": "https://www.abs.gov.au/statistics/economy/price-indexes-and-inflation/wage-price-index-australia/latest-release",
        "note": "Annual percentage change in total hourly rates of pay excluding bonuses, original "
                "series, private and public sectors. It tracks pay for the same jobs, so it is not "
                "moved by people changing jobs.",
    },
}
# ANZSIC division -> (name, the dashboard's industry group, used for colour)
DIVISIONS = {
    "A": ("Agriculture, forestry and fishing", "other"),
    "B": ("Mining", "resources"),
    "C": ("Manufacturing", "manufacturing"),
    "D": ("Electricity, gas, water and waste", "resources"),
    "E": ("Construction", "transport"),
    "F": ("Wholesale trade", "retail"),
    "G": ("Retail trade", "retail"),
    "H": ("Accommodation and food services", "retail"),
    "I": ("Transport, postal and warehousing", "transport"),
    "J": ("Information media and telecommunications", "tech"),
    "K": ("Financial and insurance services", "finance"),
    "L": ("Rental, hiring and real estate", "other"),
    "M": ("Professional, scientific and technical", "finance"),
    "N": ("Administrative and support services", "other"),
    "O": ("Public administration and safety", "public"),
    "P": ("Education and training", "public"),
    "Q": ("Health care and social assistance", "health"),
    "R": ("Arts and recreation", "other"),
    "S": ("Other services", "other"),
}
TOTALS = {"TOT", "TOTAL"}


def _series(kind):
    text = http_get(URLS[kind], headers={"Accept": "application/vnd.sdmx.data+csv;labels=id"})
    out = {}
    for row in csv.DictReader(io.StringIO(text)):
        code = row[IND_COL[kind]]
        code = "TOT" if code in TOTALS else code
        if (code in DIVISIONS or code == "TOT") and row["OBS_VALUE"]:
            out.setdefault(code, {})[row["TIME_PERIOD"]] = float(row["OBS_VALUE"])
    if "TOT" not in out:
        raise RuntimeError(f"ABS returned no {kind} data")
    return out


def _year_ago(q):
    return f"{int(q[:4]) - 1}{q[4:]}"


def _level(series, latest):
    """Latest level with its change on the same quarter a year earlier."""
    cur, prev = series.get(latest), series.get(_year_ago(latest))
    if cur is None:
        return None
    out = {"value": round(cur, 1), "history": [[q, round(v, 1)] for q, v in sorted(series.items())]}
    if prev:
        out["change"] = round(cur - prev, 1)
        out["change_pct"] = round((cur - prev) / prev * 100, 1)
    return out


def fetch():
    vac, jobs, wage = _series("vacancies"), _series("filled_jobs"), _series("wages")
    latest = {"vacancies": max(vac["TOT"]), "filled_jobs": max(jobs["TOT"]), "wages": max(wage["TOT"])}

    def row(code):
        w = wage.get(code, {})
        return {
            "vacancies": _level(vac.get(code, {}), latest["vacancies"]),
            "filled_jobs": _level(jobs.get(code, {}), latest["filled_jobs"]),
            "wages": ({"value": round(w[latest["wages"]], 1),
                       "history": [[q, round(v, 1)] for q, v in sorted(w.items())]}
                      if latest["wages"] in w else None),
        }

    return {
        "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "latest": latest,
        "sources": SOURCES,
        "all_industries": row("TOT"),
        "industries": [{"code": c, "name": n, "group": g, **row(c)} for c, (n, g) in DIVISIONS.items()],
    }


if __name__ == "__main__":
    save_json(DATA / "industry.json", fetch())
    print("industry indicators refreshed")
