#!/usr/bin/env python3
"""
Fetch A-share stock metrics via AKShare.
Usage: python3 akshare_fetch.py <code>
  code: 6-digit A-share code, e.g. "000001"
Output: JSON object with available metrics, null for unavailable fields.
"""
import sys
import json
import datetime

def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: akshare_fetch.py <6-digit-code>"}))
        sys.exit(1)

    code = sys.argv[1].strip().lstrip("0").zfill(6)  # normalize to 6 digits

    try:
        import akshare as ak
    except ImportError:
        print(json.dumps({"error": "akshare not installed"}))
        sys.exit(1)

    result = {
        "pe_ttm": None, "pb": None, "ps": None,
        "roe": None, "gross_margin": None, "net_margin": None,
        "revenue_yoy": None, "profit_yoy": None,
        "dividend_yield": None, "market_cap": None,
        "price": None, "price_change_pct": None,
        "name": None, "industry": None,
    }

    # ── 1. Basic info (market cap, industry, name) ──────────────────────────
    try:
        info = ak.stock_individual_info_em(symbol=code)
        # info is a DataFrame: columns ["item", "value"]
        info_dict = dict(zip(info.iloc[:, 0].tolist(), info.iloc[:, 1].tolist()))
        result["name"] = str(info_dict.get("股票简称", "")).strip() or None
        result["industry"] = str(info_dict.get("行业", "")).strip() or None
        # 总市值 is in 元, convert to 亿
        mv_str = str(info_dict.get("总市值", ""))
        if mv_str and mv_str not in ("--", ""):
            try:
                result["market_cap"] = round(float(mv_str) / 1e8, 2)
            except Exception:
                pass
    except Exception:
        pass

    # ── 2. PE / PB time series ───────────────────────────────────────────────
    try:
        lg = ak.stock_a_lg_indicator(symbol=code)
        # DataFrame with columns: trade_date, pe, pe_ttm, pb, ps, ps_ttm, dv_ratio, dv_ttm, total_mv
        if lg is not None and len(lg) > 0:
            last = lg.iloc[-1]
            def safe_float(val):
                try:
                    v = float(val)
                    return round(v, 4) if v == v else None  # NaN check
                except Exception:
                    return None
            result["pe_ttm"]        = safe_float(last.get("pe_ttm"))
            result["pb"]            = safe_float(last.get("pb"))
            result["ps"]            = safe_float(last.get("ps_ttm"))
            result["dividend_yield"] = safe_float(last.get("dv_ttm"))
            # total_mv in 亿 already
            mv = safe_float(last.get("total_mv"))
            if mv is not None:
                result["market_cap"] = round(mv / 1e8, 2)
    except Exception:
        pass

    # ── 3. Real-time quote (price, change) ──────────────────────────────────
    try:
        spot = ak.stock_zh_a_spot_em()
        row = spot[spot["代码"] == code]
        if not row.empty:
            r = row.iloc[0]
            def sf(c):
                try: return round(float(r[c]), 4)
                except Exception: return None
            result["price"]           = sf("最新价")
            result["price_change_pct"] = sf("涨跌幅")
    except Exception:
        pass

    # ── 4. Financial ratios (ROE, margins, YoY) ─────────────────────────────
    try:
        fin = ak.stock_financial_abstract_ths(symbol=code, indicator="按年度")
        if fin is not None and len(fin) > 0:
            last = fin.iloc[0]  # most recent year first
            def sff(col):
                try:
                    v = str(last.get(col, "")).replace("%", "")
                    return round(float(v) / 100, 4)
                except Exception: return None
            result["roe"]          = sff("净资产收益率")
            result["gross_margin"] = sff("毛利率")
            result["net_margin"]   = sff("净利率")
            result["revenue_yoy"]  = sff("营收同比增长率")
            result["profit_yoy"]   = sff("净利润同比增长率")
    except Exception:
        pass

    print(json.dumps(result))

if __name__ == "__main__":
    main()
