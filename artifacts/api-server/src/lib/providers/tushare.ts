import { IStockDataProvider, StockMetrics } from "./types.js";
import { logger } from "../logger.js";

const TUSHARE_API = "https://api.tushare.pro";

function toTsCode(code: string): string {
  const c = code.padStart(6, "0");
  if (c.startsWith("6") || c.startsWith("9")) return `${c}.SH`;
  return `${c}.SZ`;
}

async function callTushare(token: string, apiName: string, params: Record<string, string>, fields: string): Promise<Record<string, unknown>[]> {
  const resp = await fetch(TUSHARE_API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_name: apiName, token, params, fields }),
    signal: AbortSignal.timeout(15000),
  });
  if (!resp.ok) throw new Error(`Tushare HTTP ${resp.status}`);
  const json = await resp.json() as { code: number; msg: string; data?: { fields: string[]; items: unknown[][] } };
  if (json.code !== 0) throw new Error(`Tushare error ${json.code}: ${json.msg}`);
  const { fields: cols, items } = json.data!;
  return items.map(row => Object.fromEntries(cols.map((k, i) => [k, row[i]])));
}

export class TushareProvider implements IStockDataProvider {
  constructor(private token: string) {}

  async fetchMetrics(code: string): Promise<StockMetrics | null> {
    const tsCode = toTsCode(code);
    const result: StockMetrics = {};

    try {
      // daily_basic: price, PE, PB, PS, market cap, dividend
      const daily = await callTushare(this.token, "daily_basic", { ts_code: tsCode, trade_date: "" },
        "ts_code,close,pe_ttm,pb,ps_ttm,dv_ratio,total_mv,circ_mv");
      if (daily.length > 0) {
        const d = daily[0];
        const sf = (v: unknown) => v != null && v !== "" ? Number(v) : null;
        result.price      = sf(d.close);
        result.pe_ttm     = sf(d.pe_ttm);
        result.pb         = sf(d.pb);
        result.ps         = sf(d.ps_ttm);
        result.dividend_yield = d.dv_ratio != null ? Number(d.dv_ratio) / 100 : null;
        result.market_cap = d.total_mv != null ? Math.round(Number(d.total_mv) / 100) / 100 : null; // 万元 → 亿
      }
    } catch (err) {
      logger.warn({ err }, "Tushare daily_basic failed");
    }

    try {
      // fina_indicator: ROE, gross/net margin, YoY growth
      const fina = await callTushare(this.token, "fina_indicator",
        { ts_code: tsCode, period: "", start_date: "", end_date: "" },
        "ts_code,end_date,roe_dt,grossprofit_margin,netprofit_margin,op_income_yoy,netprofit_yoy,debt_to_assets");
      if (fina.length > 0) {
        const f = fina[0];
        const sf = (v: unknown) => v != null && v !== "" ? Number(v) : null;
        result.roe          = f.roe_dt != null ? Number(f.roe_dt) / 100 : null;
        result.gross_margin = f.grossprofit_margin != null ? Number(f.grossprofit_margin) / 100 : null;
        result.net_margin   = f.netprofit_margin   != null ? Number(f.netprofit_margin)   / 100 : null;
        result.revenue_yoy  = f.op_income_yoy  != null ? Number(f.op_income_yoy)  / 100 : null;
        result.profit_yoy   = f.netprofit_yoy   != null ? Number(f.netprofit_yoy)   / 100 : null;
        result.debt_to_equity = sf(f.debt_to_assets);
      }
    } catch (err) {
      logger.warn({ err }, "Tushare fina_indicator failed");
    }

    return Object.keys(result).length > 0 ? result : null;
  }
}
