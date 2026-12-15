#!/usr/bin/env python3
"""Rerun the film's public pool queries using your own CoinGecko API access.

No saved market responses or credentials are included. Results print locally only.
"""
import argparse
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from getpass import getpass
import json
import os
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

QUERIES = [
    {'group': 'featured', 'pool': 'BEIGHTS', 'address': '6g2xFqrfHWJ8rXRG6vDhUey6vSzZryPuLELzZfDc2CHa', 'start': 1797267300, 'end': 1797270900, 'before': 1797270901, 'limit': 100, 'empty': False},
    {'group': 'featured', 'pool': 'BASILISK', 'address': 'EbYamo9t74Pp7wpBei1kdYBq3Veac8GkNgFgAEX1yFG9', 'start': 1797306240, 'end': 1797309840, 'before': 1797309841, 'limit': 100, 'empty': False},
    {'group': 'coverage', 'pool': 'RBECCA/SOL', 'address': '2ezCohyh2pkxmwH9RbAe7XeFNRgyiALccK6ftLCugR6D', 'start': 1797356640, 'end': 1797360240, 'before': 1797360241, 'limit': 100, 'empty': False},
    {'group': 'coverage', 'pool': 'PUMPMA/PUMP', 'address': '2tt8XSzbaAYJvr1uES6TVVszbSAkvDztDHe8K3V8Jy3i', 'start': 1797356760, 'end': 1797360360, 'before': 1797360361, 'limit': 100, 'empty': False},
    {'group': 'coverage', 'pool': 'Web4/SOL', 'address': 'C9RBHedXKEtF3ZAzmZkqSUt6vACinkZNGCMrZHxKNHpH', 'start': 1797356760, 'end': 1797360360, 'before': 1797360361, 'limit': 100, 'empty': False},
    {'group': 'pilot', 'pool': 'UOF / SOL', 'address': '67YdAQamTn3ttTZZ3RU8dnet3edbQ1Z8mAQNU9QQRT2z', 'start': 1797093540, 'end': 1797097140, 'before': 1797097139, 'limit': 60, 'empty': True},
    {'group': 'pilot', 'pool': 'CURSE / SOL', 'address': '9WUCCdtwwx5tEY24wN4CujxfkxAwyZLwgwxDEVUt57Lm', 'start': 1797128460, 'end': 1797132060, 'before': 1797132059, 'limit': 60, 'empty': True},
]


def request_for(row, key, public):
    prefix = ("https://api.geckoterminal.com/api/v2" if public else
              "https://pro-api.coingecko.com/api/v3/onchain")
    query = {"aggregate": 1, "currency": "usd", "limit": row["limit"],
             "before_timestamp": row["before"]}
    if row["empty"]:
        query["include_empty_intervals"] = "true"
    headers = {"Accept": "application/json"}
    if not public:
        headers["x-cg-pro-api-key"] = key
    return Request(f"{prefix}/networks/solana/pools/{row['address']}/ohlcv/minute?"
                   + urlencode(query), headers=headers)


def summarize(row, payload):
    slots = defaultdict(list)
    for candle in payload["data"]["attributes"]["ohlcv_list"]:
        if not isinstance(candle, list) or len(candle) < 6:
            continue
        t, v = candle[0], candle[5]
        if type(t) is int and row["start"] <= t < row["end"] and (t-row["start"]) % 60 == 0:
            slots[t].append(v)
    good = {}
    for t, candidates in slots.items():
        if len(candidates) == 1 and type(candidates[0]) in (int, Decimal):
            v = Decimal(candidates[0])
            if v.is_finite() and v >= 0:
                good[t] = v
    result = {"pool": row["pool"], "usable_minutes": len(good), "checkpoints_usd_cents": None}
    if len(good) == 60:
        total = Decimal(0)
        checkpoints = {}
        for n,t in enumerate(range(row["start"],row["end"],60),1):
            total += good[t]
            if n in (15, 30, 60):
                cents = total * 100
                checkpoints[str(n)] = (int(round(cents)) if row["group"] == "pilot" else
                                        int(cents.quantize(Decimal("1"), rounding=ROUND_HALF_UP)))
        result["checkpoints_usd_cents"] = checkpoints
    return result


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("group", choices=("featured","pilot","coverage"))
    parser.add_argument("--public", action="store_true", help="use GeckoTerminal without a key (featured or coverage)")
    args = parser.parse_args()
    if args.public and args.group == "pilot":
        parser.error("the original pilot used the CoinGecko Pro/Analyst route")
    key = "" if args.public else (os.environ.get("COINGECKO_PRO_API_KEY") or getpass("Your CoinGecko Pro API key: "))
    if not args.public and not key.strip():
        parser.error("no CoinGecko API key supplied")
    opener = build_opener(NoRedirect)
    results = []
    for row in (r for r in QUERIES if r["group"] == args.group):
        try:
            with opener.open(request_for(row, key, args.public),timeout=20) as response:
                results.append(summarize(row, json.load(response,parse_float=Decimal)))
        except HTTPError as e:
            parser.exit(2,f"{row['pool']}: HTTP {e.code}; no recorded result substituted.\n")
        except (URLError, KeyError, TypeError, ValueError) as e:
            parser.exit(2,f"{row['pool']}: request or data unavailable ({type(e).__name__}); no result substituted.\n")
    margin = None
    if len(results) == 2:
        a,b = (r["checkpoints_usd_cents"] for r in results)
        if a is not None and b is not None:
            margin = {m:a[m]-b[m] for m in a}
    print(json.dumps({"group":args.group, "pools":results,"a_minus_b_usd_cents":margin},indent=2))


if __name__ == "__main__":
    main()
