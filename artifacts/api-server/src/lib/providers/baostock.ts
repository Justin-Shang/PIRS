import { IStockDataProvider, StockMetrics } from "./types.js";
import { runPythonScript } from "./python.js";
import { logger } from "../logger.js";

export class BaoStockProvider implements IStockDataProvider {
  async fetchMetrics(code: string): Promise<StockMetrics | null> {
    try {
      const raw = await runPythonScript("baostock_fetch.py", [code.padStart(6, "0")], 45000);
      if (raw.error) {
        logger.warn({ error: raw.error }, "BaoStock script error");
        return null;
      }
      return raw as unknown as StockMetrics;
    } catch (err) {
      logger.error({ err }, "BaoStock fetchMetrics failed");
      return null;
    }
  }
}
