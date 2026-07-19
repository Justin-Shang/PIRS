#!/usr/bin/env python3
"""
Fetch A-share stock metrics via BaoStock.
Usage: python3 baostock_fetch.py <code>
  code: 6-digit A-share code, e.g. "000001"
Output: JSON object with available metrics, null for unavailable fields.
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

def get_latest_quarter():
    today = datetime.date.today()
    year = today.year
    month = today.month
    if month <= 3:
        return year - 1, 4
    elif month <= 6:
        return year, 1
    elif month <= 9:
        return year, 2
    else:
        return year, 3

def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: baostock_fetch.py <6-digit-code>"}))
        sys.exit(1)

    raw_code = sys.argv[1].strip().zfill(6)
    bs_code = to_bs_code(raw_code)
    year, quarter = get_latest_quarter()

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
        # Distinguish network errors from auth errors
        net_keywords = ("ConnectionError", "timeout", "connect", "network", "refused")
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
            row = rs.get_row_data()
            fields = rs.fields
            info = dict(zip(fields, row))
            result["name"]     = info.get("code_name", "").strip() or None
            result["industry"] = info.get("industry", "").strip() or None

        # ── Latest daily data (price, PE, PB) ─────────────────────────────
        end_date = datetime.date.today().strftime("%Y-%m-%d")
        start_date = (datetime.date.today() - datetime.timedelta(days=10)).strftime("%Y-%m-%d")
        rs = bs.query_history_k_data_plus(
            bs_code,
            "date,close,peTTM,pbMRQ,psTTM,dividendYieldRatio",
            start_date=start_date, end_date=end_date,
            frequency="d", adjustflag="3",
        )
        rows = []
        while rs.error_code == "0" and rs.next():
            rows.append(dict(zip(rs.fields, rs.get_row_data())))
        if rows:
            last = rows[-1]
            result["price"]         = safe_float(last.get("close"))
            result["pe_ttm"]        = safe_float(last.get("peTTM"))
            result["pb"]            = safe_float(last.get("pbMRQ"))
            result["ps"]            = safe_float(last.get("psTTM"))
            result["dividend_yield"] = safe_float(last.get("dividendYieldRatio"))

        # ── Profit/quality data ────────────────────────────────────────────
        rs = bs.query_profit_data(code=bs_code, year=year, quarter=quarter)
        if rs.error_code == "0" and rs.next():
            row = dict(zip(rs.fields, rs.get_row_data()))
            result["roe"]          = safe_float(row.get("roeAvg"))
            result["gross_margin"] = safe_float(row.get("grossProfitMargin"))
            result["net_margin"]   = safe_float(row.get("netProfitMargin"))

        # ── Growth data ────────────────────────────────────────────────────
        rs = bs.query_growth_data(code=bs_code, year=year, quarter=quarter)
        if rs.error_code == "0" and rs.next():
            row = dict(zip(rs.fields, rs.get_row_data()))
            result["revenue_yoy"] = safe_float(row.get("YOYRevenue"))
            result["profit_yoy"]  = safe_float(row.get("YOYNI"))

    finally:
        bs.logout()

    print(json.dumps(result))

if __name__ == "__main__":
    main()
