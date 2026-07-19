#!/usr/bin/env python3
"""
Fetch A-share stock metrics via AKShare (v1.18+).
Usage: python3 akshare_fetch.py <code>
  code: 6-digit A-share code, e.g. "600519"
Output: JSON object with available metrics, null for unavailable fields.

Network requirement: requires outbound access to East Money (stock_zh_a_spot_em,
stock_individual_info_em) and Sina Finance (stock_financial_analysis_indicator).
These endpoints may be unreachable from some hosted environments (e.g. Replit
sandbox). Deploy to a server with China network access for live data.
"""
import sys
import json
import datetime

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

    # ── 1. Basic info (name, industry, market cap) ──────────────────────────
    # Calls East Money API
    try:
        info = ak.stock_individual_info_em(symbol=code)
        info_dict = dict(zip(info.iloc[:, 0].tolist(), info.iloc[:, 1].tolist()))
        result["name"]     = str(info_dict.get("股票简称", "")).strip() or None
        result["industry"] = str(info_dict.get("行业", "")).strip() or None
        mv_str = str(info_dict.get("总市值", ""))
        if mv_str and mv_str not in ("--", ""):
            result["market_cap"] = safe_float(mv_str, 1 / 1e8)
    except Exception as e:
        errors.append(f"stock_individual_info_em: {e}")

    # ── 2. Real-time quote + PE/PB/PS (East Money spot data) ────────────────
    # stock_zh_a_spot_em() returns all A-share stocks with valuation columns.
    # Columns include: 代码, 最新价, 涨跌幅, 市盈率-动态, 市净率, 量比, 总市值 etc.
    try:
        spot = ak.stock_zh_a_spot_em()
        row = spot[spot["代码"] == code]
        if not row.empty:
            r = row.iloc[0]
            result["price"]            = safe_float(r.get("最新价"))
            result["price_change_pct"] = safe_float(r.get("涨跌幅"))
            # PE column name varies by AKShare version; try both
            pe_val = r.get("市盈率-动态") or r.get("市盈率TTM") or r.get("动态市盈率")
            result["pe_ttm"]           = safe_float(pe_val)
            result["pb"]               = safe_float(r.get("市净率"))
            mv_raw = r.get("总市值")
            if mv_raw is not None and result["market_cap"] is None:
                result["market_cap"]   = safe_float(mv_raw, 1 / 1e8)
    except Exception as e:
        errors.append(f"stock_zh_a_spot_em: {e}")

    # ── 3. Financial ratios (ROE, margins, YoY) — Sina Finance ──────────────
    # stock_financial_analysis_indicator replaced the old stock_a_lg_indicator
    # (which was removed in AKShare ≥1.10). Takes plain 6-digit code.
    try:
        fin = ak.stock_financial_analysis_indicator(symbol=code, start_year="2020")
        if fin is not None and len(fin) > 0:
            # DataFrame indexed by date; most recent is first column
            # Typical index names (Chinese): 净资产收益率, 销售毛利率, 销售净利率,
            # 营业收入增长率, 净利润增长率
            def get_ratio(label_candidates):
                for lbl in label_candidates:
                    if lbl in fin.index:
                        raw = fin.loc[lbl].iloc[0]
                        v = safe_float(raw)
                        # Values are already in % form (e.g. 31.2 means 31.2%)
                        # Normalise to decimal
                        return round(v / 100, 4) if v is not None else None
                return None

            result["roe"]          = get_ratio(["净资产收益率(摊薄)(%)"])
            result["gross_margin"] = get_ratio(["销售毛利率(%)"])
            result["net_margin"]   = get_ratio(["销售净利率(%)"])
            result["revenue_yoy"]  = get_ratio(["营业收入增长率(%)"])
            result["profit_yoy"]   = get_ratio(["净利润增长率(%)"])
    except Exception as e:
        errors.append(f"stock_financial_analysis_indicator: {e}")

    # ── 4. Supplementary financials — THS (同花顺) abstract ─────────────────
    # Fills any gaps left by step 3; stock_financial_abstract_ths exists in v1.18
    if any(result[k] is None for k in ["roe", "gross_margin", "net_margin"]):
        try:
            fin2 = ak.stock_financial_abstract_ths(symbol=code, indicator="按年度")
            if fin2 is not None and len(fin2) > 0:
                last = fin2.iloc[0]

                def sff(col):
                    raw = str(last.get(col, "")).replace("%", "").strip()
                    v = safe_float(raw)
                    return round(v / 100, 4) if v is not None else None

                if result["roe"] is None:
                    result["roe"]          = sff("净资产收益率")
                if result["gross_margin"] is None:
                    result["gross_margin"] = sff("毛利率")
                if result["net_margin"] is None:
                    result["net_margin"]   = sff("净利率")
                if result["revenue_yoy"] is None:
                    result["revenue_yoy"]  = sff("营收同比增长率")
                if result["profit_yoy"] is None:
                    result["profit_yoy"]   = sff("净利润同比增长率")
        except Exception as e:
            errors.append(f"stock_financial_abstract_ths: {e}")

    # Surface errors only if ALL metrics are still null (total failure)
    all_null = all(v is None for v in result.values())
    if all_null and errors:
        # Check if failures look like network errors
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
