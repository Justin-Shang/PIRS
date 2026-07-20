#!/usr/bin/env python3
"""
Fetch A-share stock metrics via AKShare (v1.18+).
Usage: python3 akshare_fetch.py <code>
  code: 6-digit A-share code, e.g. "600519"
Output: JSON object with available metrics, null for unavailable fields.

AKShare API notes (verified 2026-07, v1.18.63):
  stock_value_em(symbol)
    → historical valuation DataFrame, sorted oldest→newest.
    Columns: 数据日期, 当日收盘价, 当日涨跌幅, 总市值, 流通市值,
             PE(TTM), PE(静), 市净率, 市销率, PEG值, 市现率, 总股本, 流通股本
    当日涨跌幅 is already in percentage form (e.g. 0.91 = 0.91%).
    总市值 is in yuan → divide by 1e8 for 亿元.

  stock_financial_abstract_ths(symbol, indicator="按报告期")
    → quarterly financials from 同花顺, sorted oldest→newest (~5s, single request).
    Columns include: 报告期, 净利润同比增长率, 营业总收入同比增长率,
                     销售净利率, 销售毛利率, 净资产收益率
    Values are strings like "32.53%" → strip % → float → divide by 100 → decimal.

  stock_info_a_code_name()
    → static code→name mapping, no external request; used for stock name only.

  BROKEN in v1.18.63 (do NOT use):
    stock_individual_info_em  — ConnectionError (东方财富源)
    stock_zh_a_hist           — ConnectionError (同上)
    stock_financial_analysis_indicator — returns 0 rows
"""
import sys
import json
import warnings
warnings.filterwarnings("ignore")


def safe_float(val, scale=1.0):
    try:
        v = float(str(val).strip().replace("%", "").replace(",", ""))
        result = round(v * scale, 4)
        return None if result != result else result  # NaN guard
    except Exception:
        return None


def parse_pct_str(val):
    """Parse a percentage string like '32.53%' → 0.3253 (decimal)."""
    try:
        v = float(str(val).strip().replace("%", "").replace(",", ""))
        result = round(v / 100, 4)
        return None if result != result else result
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

    # ── 1. Stock name from static mapping (no network request) ───────────────
    try:
        name_df = ak.stock_info_a_code_name()
        if name_df is not None and len(name_df) > 0:
            cols = name_df.columns.tolist()
            code_col, name_col = cols[0], cols[1] if len(cols) > 1 else None
            if name_col:
                match = name_df[name_df[code_col].astype(str).str.strip() == code]
                if len(match) > 0:
                    result["name"] = str(match.iloc[0][name_col]).strip() or None
    except Exception as e:
        errors.append(f"stock_info_a_code_name: {e}")

    # ── 2. Valuation & price via stock_value_em ───────────────────────────────
    # Returns full history sorted oldest→newest; take the last row for latest values.
    # 当日涨跌幅 is already in % form (e.g. 0.91 = 0.91%) — no scaling needed.
    # 总市值 is in yuan → scale by 1/1e8 to get 亿元.
    try:
        val_df = ak.stock_value_em(symbol=code)
        if val_df is not None and len(val_df) > 0:
            last = val_df.iloc[-1]
            result["price"]            = safe_float(last.get("当日收盘价"))
            result["price_change_pct"] = safe_float(last.get("当日涨跌幅"))
            result["pe_ttm"]           = safe_float(last.get("PE(TTM)"))
            result["pb"]               = safe_float(last.get("市净率"))
            result["ps"]               = safe_float(last.get("市销率"))
            result["market_cap"]       = safe_float(last.get("总市值"), scale=1 / 1e8)
    except Exception as e:
        errors.append(f"stock_value_em: {e}")

    # ── 3. Financial ratios via stock_financial_abstract_ths ─────────────────
    # 按报告期: quarterly data sorted oldest→newest; last row = most recent period.
    # ~5s single request. Values are strings like "32.53%" → parse_pct_str → decimal.
    try:
        fin_df = ak.stock_financial_abstract_ths(symbol=code, indicator="按报告期")
        if fin_df is not None and len(fin_df) > 0:
            recent = fin_df.iloc[-1]
            result["roe"]          = parse_pct_str(recent.get("净资产收益率"))
            result["gross_margin"] = parse_pct_str(recent.get("销售毛利率"))
            result["net_margin"]   = parse_pct_str(recent.get("销售净利率"))
            result["revenue_yoy"]  = parse_pct_str(recent.get("营业总收入同比增长率"))
            result["profit_yoy"]   = parse_pct_str(recent.get("净利润同比增长率"))
    except Exception as e:
        errors.append(f"stock_financial_abstract_ths: {e}")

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
        print(json.dumps({"error": f"所有数据源均失败{hint}",
                          "details": [str(e) for e in errors[:3]]}))
        sys.exit(1)

    print(json.dumps(result))


if __name__ == "__main__":
    main()
