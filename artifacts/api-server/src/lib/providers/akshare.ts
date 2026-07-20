import { IStockDataProvider, StockMetrics } from "./types.js";
import { runPythonScript } from "./python.js";
import { logger } from "../logger.js";

export class AKShareProvider implements IStockDataProvider {
  async fetchMetrics(code: string): Promise<StockMetrics | null> {
    try {
      const raw = await runPythonScript("akshare_fetch.py", [code.padStart(6, "0")], 120000);
      if (raw.error) {
        logger.warn({ error: raw.error }, "AKShare script error");
        return null;
      }
      return raw as unknown as StockMetrics;
    } catch (err) {
      logger.error({ err }, "AKShare fetchMetrics failed");
      return null;
    }
  }
}
