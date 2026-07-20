#!/usr/bin/env python3
"""
Fetch A-share stock metrics via BaoStock.
Usage: python3 baostock_fetch.py <code>
  code: 6-digit A-share code, e.g. "000001"
Output: JSON object with available metrics, null for unavailable fields.

BaoStock field reference (verified 2026-07):
  query_history_k_data_plus: date, close, peTTM, pbMRQ, psTTM
    NOTE: dividendYieldRatio is NOT a valid field (error 10004012) — omitted.
  query_profit_data: roeAvg, npMargin (net), gpMargin (gross)
  query_growth_data: YOYNI (net profit yoy); no revenue yoy field available.
"""
import sys
import json
import datetime

def to_bs_code(code):
    """Convert 6-digit code to BaoStock format: sh.XXXXXX or sz.XXXXXX"""
    c = code.strip().zfill(6)
    if c.startswith(("60", "68", "900", "51", "50")):
        return f"sh.{c}"
    else:
        return f"sz.{c}"

def safe_float(val, divisor=1.0):
    try:
        v = float(str(val).strip())
        return round(v / divisor, 4) if v == v else None
    except Exception:
        return None

def recent_quarters(n=6):
    """Yield (year, quarter) tuples from most recent back, up to n entries."""
    today = datetime.date.today()
    y, m = today.year, today.month
    if m <= 3:   q = 4; y -= 1
    elif m <= 6: q = 1
    elif m <= 9: q = 2
    else:        q = 3
    for _ in range(n):
        yield y, q
        q -= 1
        if q == 0:
            q = 4; y -= 1

def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: baostock_fetch.py <6-digit-code>"}))
        sys.exit(1)

    raw_code = sys.argv[1].strip().zfill(6)
    bs_code = to_bs_code(raw_code)

    try:
        import baostock as bs
    except ImportError:
        print(json.dumps({"error": "baostock not installed"}))
        sys.exit(1)

    result = {
        "pe_ttm": None, "pb": None, "ps": None,
        "roe": None, "gross_margin": None, "net_margin": None,
        "revenue_yoy": None, "profit_yoy": None,
        "dividend_yield": None, "market_cap": None,
        "price": None, "price_change_pct": None,
        "name": None, "industry": None,
    }

    lg = bs.login()
    if lg.error_code != "0":
        net_keywords = ("connectionerror", "timeout", "connect", "network", "refused")
        msg = lg.error_msg or ""
        is_network = any(kw in msg.lower() for kw in net_keywords) or lg.error_code == "-1"
        hint = (
            " (网络不可达：BaoStock 需要访问 baostock.com，"
            "请在能访问中国金融 API 的服务器上运行)"
            if is_network else ""
        )
        print(json.dumps({"error": f"BaoStock 登录失败{hint}: {msg}"}))
        sys.exit(1)

    try:
        # ── Basic stock info ───────────────────────────────────────────────
        rs = bs.query_stock_basic(code=bs_code)
        if rs.error_code == "0" and rs.next():
            info = dict(zip(rs.fields, rs.get_row_data()))
            result["name"]     = info.get("code_name", "").strip() or None
            result["industry"] = info.get("industry", "").strip() or None

        # ── Latest daily data (price, PE, PB, PS) ─────────────────────────
        # NOTE: dividendYieldRatio is NOT a valid k_data field → removed.
        end_date = datetime.date.today().strftime("%Y-%m-%d")
        start_date = (datetime.date.today() - datetime.timedelta(days=10)).strftime("%Y-%m-%d")
        rs = bs.query_history_k_data_plus(
            bs_code,
            "date,close,peTTM,pbMRQ,psTTM",
            start_date=start_date, end_date=end_date,
            frequency="d", adjustflag="3",
        )
        rows = []
        while rs.error_code == "0" and rs.next():
            rows.append(dict(zip(rs.fields, rs.get_row_data())))
        if rows:
            last = rows[-1]
            result["price"]  = safe_float(last.get("close"))
            result["pe_ttm"] = safe_float(last.get("peTTM"))
            result["pb"]     = safe_float(last.get("pbMRQ"))
            result["ps"]     = safe_float(last.get("psTTM"))

        # ── Profit/quality data — walk back quarters until data is found ──────
        # Q reports lag by ~1 quarter; current quarter often has no data yet.
        # Actual field names (verified): roeAvg, npMargin (net), gpMargin (gross)
        for y, q in recent_quarters(6):
            rs = bs.query_profit_data(code=bs_code, year=y, quarter=q)
            if rs.error_code == "0" and rs.next():
                row = dict(zip(rs.fields, rs.get_row_data()))
                result["roe"]          = safe_float(row.get("roeAvg"))
                result["net_margin"]   = safe_float(row.get("npMargin"))
                result["gross_margin"] = safe_float(row.get("gpMargin"))
                break

        # ── Growth data — same quarter fallback ───────────────────────────
        # Actual fields: YOYNI (net profit yoy). YOYRevenue does not exist.
        for y, q in recent_quarters(6):
            rs = bs.query_growth_data(code=bs_code, year=y, quarter=q)
            if rs.error_code == "0" and rs.next():
                row = dict(zip(rs.fields, rs.get_row_data()))
                result["profit_yoy"] = safe_float(row.get("YOYNI"))
                # revenue_yoy: not available in BaoStock growth_data; left as null
                break

    finally:
        bs.logout()

    print(json.dumps(result))

if __name__ == "__main__":
    main()
