export interface StockMetrics {
  pe_ttm?: number | null;
  pb?: number | null;
  ps?: number | null;
  roe?: number | null;
  gross_margin?: number | null;
  net_margin?: number | null;
  revenue_yoy?: number | null;
  profit_yoy?: number | null;
  operating_cashflow?: number | null;
  debt_to_equity?: number | null;
  dividend_yield?: number | null;
  dividend_consecutive_years?: number | null;
  market_cap?: number | null;
  price?: number | null;
  price_change_pct?: number | null;
}

export interface StockBasicInfo {
  code: string;
  name: string;
  market: string;
  industry: string;
  sector?: string;
}

export interface IStockDataProvider {
  /** Fetch live financial metrics for a stock code (6-digit A-share code) */
  fetchMetrics(code: string): Promise<StockMetrics | null>;
  /** Fetch basic info (name, industry). Optional - return null if unsupported. */
  fetchBasicInfo?(code: string): Promise<StockBasicInfo | null>;
}

export type DataSourceType = "none" | "tushare" | "akshare" | "baostock" | "custom_api" | "hermes";

export interface DataSourceConfig {
  type: DataSourceType;
  tushare_token?: string;
  custom_endpoint?: string;
  custom_token?: string;
  custom_method?: "GET" | "POST";
  custom_metrics_path?: string;   // JSONPath-style key mapping, e.g. "data.metrics"
}
