#!/usr/bin/env python3
"""
Fetch A-share stock metrics via AKShare (v1.18+).
Usage: python3 akshare_fetch.py <code>
  code: 6-digit A-share code, e.g. "600519"
Output: JSON object with available metrics, null for unavailable fields.

AKShare API notes (verified 2026-07):
  stock_zh_a_hist           — per-stock daily OHLCV + 涨跌幅. Fast, no PE/PB.
  stock_financial_analysis_indicator(symbol, start_year)
    Returns DataFrame: rows = reporting periods (oldest→newest), columns = metrics.
    Most recent period = iloc[-1]. Values are already in % form for ratio fields.
    Key columns: 净资产收益率(%), 销售毛利率(%), 销售净利率(%),
                 主营业务收入增长率(%), 净利润增长率(%)
  stock_individual_info_em  — may fail in some env (API format change); optional.
  stock_zh_a_spot_em        — full market snapshot; too slow (timeout risk) → NOT used.
"""
import sys
import json
import datetime
import warnings
warnings.filterwarnings("ignore")

def safe_float(val, scale=1.0):
    try:
        v = float(str(val).strip().replace("%", "").replace(",", ""))
        result = round(v * scale, 4)
        return None if result != result else result  # NaN check
    except Exception:
        return None

def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: akshare_fetch.py <6-digit-code>"}))
        sys.exit(1)

    code = sys.argv[1].strip().zfill(6)

    try:
        import akshare as ak
    except ImportError:
        print(json.dumps({"error": "akshare not installed — run: pip install akshare"}))
        sys.exit(1)

    result = {
        "pe_ttm": None, "pb": None, "ps": None,
        "roe": None, "gross_margin": None, "net_margin": None,
        "revenue_yoy": None, "profit_yoy": None,
        "dividend_yield": None, "market_cap": None,
        "price": None, "price_change_pct": None,
        "name": None, "industry": None,
    }
    errors = []

    # ── 1. Basic info (name, industry) — optional, may fail ─────────────────
    # stock_individual_info_em API format changed across versions; handle gracefully.
    try:
        info = ak.stock_individual_info_em(symbol=code)
        # Handle both old (3-col) and new (2-col) layouts robustly
        info_dict = dict(zip(info.iloc[:, 0].tolist(), info.iloc[:, 1].tolist()))
        result["name"]     = str(info_dict.get("股票简称", "")).strip() or None
        result["industry"] = str(info_dict.get("行业", "")).strip() or None
        mv_str = str(info_dict.get("总市值", ""))
        if mv_str and mv_str not in ("--", "", "None"):
            result["market_cap"] = safe_float(mv_str, 1 / 1e8)
    except Exception as e:
        errors.append(f"stock_individual_info_em: {e}")

    # ── 2. Per-stock daily quote (price, 涨跌幅) ─────────────────────────────
    # stock_zh_a_hist fetches a single stock — fast and reliable.
    # Does NOT include PE/PB; those come from Tushare or BaoStock.
    try:
        today = datetime.date.today()
        end = today.strftime("%Y%m%d")
        start = (today - datetime.timedelta(days=7)).strftime("%Y%m%d")
        hist = ak.stock_zh_a_hist(symbol=code, period="daily",
                                   start_date=start, end_date=end, adjust="")
        if hist is not None and len(hist) > 0:
            last = hist.iloc[-1]
            result["price"]            = safe_float(last.get("收盘"))
            result["price_change_pct"] = safe_float(last.get("涨跌幅"))
    except Exception as e:
        errors.append(f"stock_zh_a_hist: {e}")

    # ── 3. Financial ratios ──────────────────────────────────────────────────
    # stock_financial_analysis_indicator: rows=periods (asc by date), cols=metrics.
    # Most recent period = iloc[-1]. Ratio values are in % form (e.g. 31.2 = 31.2%).
    try:
        # Use current year minus 1 as start to keep result set small and fast
        start_year = str(datetime.date.today().year - 2)
        fin = ak.stock_financial_analysis_indicator(symbol=code, start_year=start_year)
        if fin is not None and len(fin) > 0:
            recent = fin.iloc[-1]  # most recent reporting period

            def get_col(candidates):
                for col in candidates:
                    if col in fin.columns:
                        v = safe_float(recent.get(col))
                        # Values are in % form → convert to decimal
                        return round(v / 100, 4) if v is not None else None
                return None

            result["roe"]          = get_col(["净资产收益率(%)", "加权净资产收益率(%)"])
            # 销售毛利率 returns NaN in current AKShare; use 主营业务利润率 as proxy
            result["gross_margin"] = get_col(["主营业务利润率(%)", "销售毛利率(%)"])
            result["net_margin"]   = get_col(["销售净利率(%)"])
            result["revenue_yoy"]  = get_col(["主营业务收入增长率(%)"])
            result["profit_yoy"]   = get_col(["净利润增长率(%)"])
    except Exception as e:
        errors.append(f"stock_financial_analysis_indicator: {e}")

    # Surface errors only if ALL metrics are still null (total failure)
    all_null = all(v is None for v in result.values())
    if all_null and errors:
        net_keywords = ("ConnectionError", "RemoteDisconnected", "timeout",
                        "ConnectTimeout", "ReadTimeout", "Connection aborted")
        is_network = any(any(kw in str(e) for kw in net_keywords) for e in errors)
        hint = (
            " (网络不可达：请在能访问中国金融 API 的服务器上运行，"
            "如国内/香港 VPS 或已部署的 Autoscale 实例)"
            if is_network else ""
        )
        print(json.dumps({"error": f"所有数据源均失败{hint}", "details": errors[:3]}))
        sys.exit(1)

    print(json.dumps(result))

if __name__ == "__main__":
    main()
