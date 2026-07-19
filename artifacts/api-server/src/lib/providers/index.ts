import { db } from "@workspace/db";
import { settingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { IStockDataProvider, DataSourceConfig } from "./types.js";
import { TushareProvider } from "./tushare.js";
import { AKShareProvider } from "./akshare.js";
import { BaoStockProvider } from "./baostock.js";
import { CustomApiProvider } from "./custom.js";
import { HermesDataProvider } from "./hermes.js";
import { logger } from "../logger.js";

export { type StockMetrics, type DataSourceConfig, type DataSourceType } from "./types.js";

export async function getDataSourceConfig(): Promise<DataSourceConfig> {
  const [s] = await db.select().from(settingsTable).where(eq(settingsTable.id, "default"));
  if (!s) return { type: "none" };

  const dsc = (s.dataSourceConfig as Record<string, unknown>) || {};
  const type = (dsc.type as DataSourceConfig["type"]) || "none";

  // Backwards-compat: if no dataSourceConfig set but tushareToken exists, use tushare
  if (type === "none" && s.tushareToken) {
    return { type: "tushare", tushare_token: s.tushareToken };
  }

  return {
    type,
    tushare_token:       (dsc.tushare_token       as string) || undefined,
    custom_endpoint:     (dsc.custom_endpoint     as string) || undefined,
    custom_token:        (dsc.custom_token        as string) || undefined,
    custom_method:       (dsc.custom_method       as "GET" | "POST") || "GET",
    custom_metrics_path: (dsc.custom_metrics_path as string) || undefined,
  };
}

export function createProvider(cfg: DataSourceConfig): IStockDataProvider | null {
  switch (cfg.type) {
    case "tushare":
      if (!cfg.tushare_token) { logger.warn("Tushare provider: missing token"); return null; }
      return new TushareProvider(cfg.tushare_token);
    case "akshare":
      return new AKShareProvider();
    case "baostock":
      return new BaoStockProvider();
    case "custom_api":
      if (!cfg.custom_endpoint) { logger.warn("Custom API provider: missing endpoint"); return null; }
      return new CustomApiProvider(cfg);
    case "hermes":
      return new HermesDataProvider();
    case "none":
    default:
      return null;
  }
}

export async function getActiveProvider(): Promise<IStockDataProvider | null> {
  const cfg = await getDataSourceConfig();
  return createProvider(cfg);
}
