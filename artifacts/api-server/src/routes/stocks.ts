import { Router, type IRouter } from "express";
import { searchStocks, getStockMetrics } from "../lib/stockData.js";
import { getActiveProvider } from "../lib/providers/index.js";
import { db } from "@workspace/db";
import { stocksTable, stockMetricsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "../lib/logger.js";

const router: IRouter = Router();

router.get("/stocks/search", async (req, res): Promise<void> => {
  const q = (req.query.q as string) || "";
  if (!q || q.length < 1) { res.json([]); return; }
  const results = await searchStocks(q);
  res.json(results);
});

router.get("/stocks/:code/metrics", async (req, res): Promise<void> => {
  const code = Array.isArray(req.params.code) ? req.params.code[0] : req.params.code;
  const metrics = await getStockMetrics(code);
  if (!metrics) { res.status(404).json({ error: "Stock not found" }); return; }
  res.json(metrics);
});

// POST /stocks/:code/sync — pull fresh metrics from the configured data provider
router.post("/stocks/:code/sync", async (req, res): Promise<void> => {
  const code = (Array.isArray(req.params.code) ? req.params.code[0] : req.params.code).padStart(6, "0");

  const provider = await getActiveProvider();
  if (!provider) {
    res.status(400).json({ error: "no_provider", message: "未配置数据源，请在设置页面配置后重试。" });
    return;
  }

  try {
    const metrics = await provider.fetchMetrics(code);
    if (!metrics) {
      res.status(502).json({ error: "provider_empty", message: "数据源未返回有效数据，请检查股票代码是否正确。" });
      return;
    }

    // Upsert stock_metrics row
    const now = new Date();
    const [existing] = await db.select({ code: stockMetricsTable.code })
      .from(stockMetricsTable).where(eq(stockMetricsTable.code, code));

    const metricsRow = {
      peTtm:          metrics.pe_ttm      ?? null,
      pb:             metrics.pb          ?? null,
      ps:             metrics.ps          ?? null,
      roe:            metrics.roe         ?? null,
      grossMargin:    metrics.gross_margin ?? null,
      netMargin:      metrics.net_margin  ?? null,
      revenueYoy:     metrics.revenue_yoy ?? null,
      profitYoy:      metrics.profit_yoy  ?? null,
      operatingCashflow: metrics.operating_cashflow ?? null,
      debtToEquity:   metrics.debt_to_equity ?? null,
      dividendYield:  metrics.dividend_yield ?? null,
      dividendConsecutiveYears: metrics.dividend_consecutive_years ?? null,
      marketCap:      metrics.market_cap  ?? null,
      price:          metrics.price       ?? null,
      priceChangePct: metrics.price_change_pct ?? null,
      updatedAt:      now,
    };

    if (existing) {
      await db.update(stockMetricsTable).set(metricsRow).where(eq(stockMetricsTable.code, code));
    } else {
      // Ensure stock row exists first
      const [stock] = await db.select().from(stocksTable).where(eq(stocksTable.code, code));
      if (!stock) {
        res.status(404).json({ error: "not_found", message: `股票 ${code} 不在本地数据库中，请先添加到观察列表。` });
        return;
      }
      await db.insert(stockMetricsTable).values({ code, ...metricsRow });
    }

    logger.info({ code }, "Stock metrics synced from provider");
    res.json({ ok: true, code, updated_at: now.toISOString(), metrics });
  } catch (err) {
    logger.error({ err, code }, "Stock sync failed");
    res.status(500).json({ error: "sync_failed", message: `同步失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// POST /stocks/sync/batch — sync all watchlist stocks
router.post("/stocks/sync/batch", async (req, res): Promise<void> => {
  const provider = await getActiveProvider();
  if (!provider) {
    res.status(400).json({ error: "no_provider", message: "未配置数据源" });
    return;
  }

  const { codes } = req.body as { codes?: string[] };
  let targets: string[] = codes ?? [];

  if (targets.length === 0) {
    // Default: all stocks in the DB
    const all = await db.select({ code: stocksTable.code }).from(stocksTable);
    targets = all.map(s => s.code);
  }

  const results: { code: string; ok: boolean; error?: string }[] = [];
  for (const code of targets) {
    try {
      const metrics = await provider.fetchMetrics(code.padStart(6, "0"));
      if (!metrics) { results.push({ code, ok: false, error: "no_data" }); continue; }

      const now = new Date();
      const metricsRow = {
        peTtm: metrics.pe_ttm ?? null, pb: metrics.pb ?? null, ps: metrics.ps ?? null,
        roe: metrics.roe ?? null, grossMargin: metrics.gross_margin ?? null,
        netMargin: metrics.net_margin ?? null, revenueYoy: metrics.revenue_yoy ?? null,
        profitYoy: metrics.profit_yoy ?? null, operatingCashflow: metrics.operating_cashflow ?? null,
        debtToEquity: metrics.debt_to_equity ?? null, dividendYield: metrics.dividend_yield ?? null,
        dividendConsecutiveYears: metrics.dividend_consecutive_years ?? null,
        marketCap: metrics.market_cap ?? null, price: metrics.price ?? null,
        priceChangePct: metrics.price_change_pct ?? null, updatedAt: now,
      };

      const [existing] = await db.select({ code: stockMetricsTable.code })
        .from(stockMetricsTable).where(eq(stockMetricsTable.code, code));
      if (existing) {
        await db.update(stockMetricsTable).set(metricsRow).where(eq(stockMetricsTable.code, code));
      } else {
        await db.insert(stockMetricsTable).values({ code, ...metricsRow });
      }
      results.push({ code, ok: true });
    } catch (err) {
      results.push({ code, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  const succeeded = results.filter(r => r.ok).length;
  res.json({ ok: true, total: results.length, succeeded, failed: results.length - succeeded, results });
});

export default router;
