import { IStockDataProvider, StockMetrics, DataSourceConfig } from "./types.js";
import { logger } from "../logger.js";

/**
 * Generic HTTP provider.
 * GET/POST to a user-defined endpoint.
 * The endpoint should return a JSON object whose keys map directly to our StockMetrics fields,
 * OR nested under a path like `data.metrics` (configurable via custom_metrics_path).
 *
 * Example response the endpoint might return:
 *   { "pe_ttm": 15.2, "pb": 2.1, "roe": 0.18, ... }
 * OR with nesting:
 *   { "code": "000001", "data": { "pe_ttm": 15.2, ... } }
 *   → set custom_metrics_path = "data"
 */
export class CustomApiProvider implements IStockDataProvider {
  constructor(private cfg: DataSourceConfig) {}

  async fetchMetrics(code: string): Promise<StockMetrics | null> {
    const { custom_endpoint, custom_token, custom_method = "GET", custom_metrics_path } = this.cfg;
    if (!custom_endpoint) return null;

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (custom_token) headers["Authorization"] = `Bearer ${custom_token}`;

    const url = custom_endpoint.replace("{code}", code);

    try {
      const resp = await fetch(url, {
        method: custom_method,
        headers,
        body: custom_method === "POST" ? JSON.stringify({ code }) : undefined,
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      let data = await resp.json() as Record<string, unknown>;

      // Traverse metrics path if configured
      if (custom_metrics_path) {
        for (const key of custom_metrics_path.split(".")) {
          data = (data[key] ?? {}) as Record<string, unknown>;
        }
      }

      const sf = (v: unknown) => (v != null && !isNaN(Number(v))) ? Number(v) : null;

      return {
        pe_ttm:          sf(data.pe_ttm ?? data.pe),
        pb:              sf(data.pb),
        ps:              sf(data.ps ?? data.ps_ttm),
        roe:             sf(data.roe),
        gross_margin:    sf(data.gross_margin ?? data.grossMargin),
        net_margin:      sf(data.net_margin   ?? data.netMargin),
        revenue_yoy:     sf(data.revenue_yoy  ?? data.revenueYoy),
        profit_yoy:      sf(data.profit_yoy   ?? data.profitYoy),
        dividend_yield:  sf(data.dividend_yield ?? data.dividendYield),
        market_cap:      sf(data.market_cap   ?? data.marketCap),
        price:           sf(data.price),
        price_change_pct: sf(data.price_change_pct ?? data.priceChangePct),
      };
    } catch (err) {
      logger.error({ err, url }, "Custom API fetchMetrics failed");
      return null;
    }
  }
}
