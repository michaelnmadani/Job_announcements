"""Fetch monthly employment by state from the ABS Labour Force dataflow (SDMX API).

Source: ABS Labour Force, Australia (cat. 6202.0), dataflow ABS:LF.
Employed persons (M3) and unemployment rate (M13), persons, all ages.
Seasonally adjusted where published; trend for NT and ACT (ABS does not
publish seasonally adjusted series for the territories).
"""
import csv
import io
from datetime import datetime, timezone

from common import DATA, http_get, save_json

URL = ("https://data.api.abs.gov.au/rest/data/ABS,LF,1.0.0/"
       "M3+M13.3.1599.20+30..M?startPeriod={start}")
REGIONS = {
    "AUS": "Australia", "1": "New South Wales", "2": "Victoria", "3": "Queensland",
    "4": "South Australia", "5": "Western Australia", "6": "Tasmania",
    "7": "Northern Territory", "8": "Australian Capital Territory",
}
CODES = {"AUS": "AUS", "1": "NSW", "2": "VIC", "3": "QLD", "4": "SA",
         "5": "WA", "6": "TAS", "7": "NT", "8": "ACT"}


def fetch(start="2021-12"):
    text = http_get(URL.format(start=start),
                    headers={"Accept": "application/vnd.sdmx.data+csv;labels=id"})
    raw = {}  # (region, tsest, measure) -> {month: value}
    for row in csv.DictReader(io.StringIO(text)):
        if row["REGION"] not in REGIONS or not row["OBS_VALUE"]:
            continue
        key = (row["REGION"], row["TSEST"], row["MEASURE"])
        raw.setdefault(key, {})[row["TIME_PERIOD"]] = float(row["OBS_VALUE"])

    regions = {}
    for rid, name in REGIONS.items():
        basis = "seasonally adjusted" if (rid, "20", "M3") in raw else "trend"
        ts = "20" if basis == "seasonally adjusted" else "30"
        emp, rate = raw.get((rid, ts, "M3"), {}), raw.get((rid, ts, "M13"), {})
        months = sorted(emp)
        series = []
        for prev, cur in zip(months, months[1:]):
            series.append({
                "month": cur,
                "employed": round(emp[cur], 1),              # thousands
                "change": round(emp[cur] - emp[prev], 1),    # thousands, month on month
                "unemployment_rate": round(rate[cur], 2) if cur in rate else None,
            })
        regions[CODES[rid]] = {"name": name, "basis": basis, "series": series}
    if not regions["AUS"]["series"]:
        raise RuntimeError("ABS returned no national data")
    return {
        "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": "Australian Bureau of Statistics, Labour Force, Australia (dataflow ABS:LF)",
        "source_url": "https://www.abs.gov.au/statistics/labour/employment-and-unemployment/labour-force-australia/latest-release",
        "unit": "thousands of employed persons",
        "latest_month": regions["AUS"]["series"][-1]["month"],
        "regions": regions,
    }


if __name__ == "__main__":
    out = fetch()
    save_json(DATA / "employment.json", out)
    print("ABS employment: latest month", out["latest_month"],
          {k: v["series"][-1]["change"] for k, v in out["regions"].items()})
