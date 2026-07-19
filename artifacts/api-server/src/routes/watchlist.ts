import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import {
  watchlistTable,
  stocksTable,
  stockMetricsTable,
  alertsTable,
  groupStocksTable,
  historyTable,
} from "@workspace/db";
import { eq, desc, sql, inArray } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { formatAlert } from "./dashboard";

const router: IRouter = Router();

router.get("/watchlist", async (_req, res): Promise<void> => {
  const items = await db.select().from(watchlistTable).orderBy(desc(watchlistTable.addedAt));

  const enriched = await Promise.all(
    items.map(async (item) => {
      const [metrics] = await db
        .select()
        .from(stockMetricsTable)
        .where(eq(stockMetricsTable.code, item.code));

      const allAlerts = await db
        .select()
        .from(alertsTable)
        .where(eq(alertsTable.code, item.code))
        .orderBy(desc(alertsTable.createdAt))
        .limit(10);

      const unread = allAlerts.filter((a) => !a.isRead);
      const latestLevel = unread.length > 0 ? unread[0].level : null;

      const groupMemberships = await db
        .select()
        .from(groupStocksTable)
        .where(eq(groupStocksTable.code, item.code));

      return {
        code: item.code,
        name: item.name,
        market: item.market,
        industry: item.industry,
        status: item.status,
        latest_alert_level: latestLevel,
        alert_count: unread.length,
        metrics: metrics
          ? {
              code: item.code,
              name: item.name,
              pe_ttm: metrics.peTtm || null,
              pb: metrics.pb || null,
              ps: metrics.ps || null,
              roe: metrics.roe || null,
              gross_margin: metrics.grossMargin || null,
              net_margin: metrics.netMargin || null,
              revenue_yoy: metrics.revenueYoy || null,
              profit_yoy: metrics.profitYoy || null,
              operating_cashflow: metrics.operatingCashflow || null,
              debt_to_equity: metrics.debtToEquity || null,
              dividend_yield: metrics.dividendYield || null,
              dividend_consecutive_years: metrics.dividendConsecutiveYears || null,
              market_cap: metrics.marketCap || null,
              price: metrics.price || null,
              price_change_pct: metrics.priceChangePct || null,
              updated_at: metrics.updatedAt.toISOString(),
            }
          : null,
        added_at: item.addedAt.toISOString(),
        notes: item.notes || null,
        tags: item.tags || [],
        group_ids: groupMemberships.map((g) => g.groupId),
      };
    })
  );

  res.json(enriched);
});

router.post("/watchlist", async (req, res): Promise<void> => {
  const { code, notes, group_ids = [], tags = [] } = req.body;
  if (!code) {
    res.status(400).json({ error: "code is required" });
    return;
  }

  const [stock] = await db.select().from(stocksTable).where(eq(stocksTable.code, code));
  const name = stock?.name || code;
  const market = stock?.market || "主板";
  const industry = stock?.industry || "未分类";

  const [existing] = await db.select().from(watchlistTable).where(eq(watchlistTable.code, code));
  if (existing) {
    res.status(409).json({ error: "Stock already in watchlist" });
    return;
  }

  await db.insert(watchlistTable).values({
    code,
    name,
    market,
    industry,
    status: "stable",
    notes: notes || null,
    tags: tags,
  });

  // Add to groups
  if (group_ids.length > 0) {
    await db.insert(groupStocksTable).values(
      group_ids.map((gid: string) => ({ groupId: gid, code }))
    );
  }

  // Log history
  await db.insert(historyTable).values({
    id: uuidv4(),
    type: "watchlist_action",
    code,
    stockName: name,
    description: `加入关注池：${name}（${code}）`,
    triggeredBy: "user",
    metadata: { action: "add" },
  });

  const [item] = await db.select().from(watchlistTable).where(eq(watchlistTable.code, code));
  res.status(201).json({
    code: item.code,
    name: item.name,
    market: item.market,
    industry: item.industry,
    status: item.status,
    latest_alert_level: null,
    alert_count: 0,
    metrics: null,
    added_at: item.addedAt.toISOString(),
    notes: item.notes || null,
    tags: item.tags || [],
    group_ids: group_ids,
  });
});

router.delete("/watchlist/:code", async (req, res): Promise<void> => {
  const code = Array.isArray(req.params.code) ? req.params.code[0] : req.params.code;
  const [item] = await db.select().from(watchlistTable).where(eq(watchlistTable.code, code));
  if (!item) {
    res.status(404).json({ error: "Stock not in watchlist" });
    return;
  }

  await db.delete(watchlistTable).where(eq(watchlistTable.code, code));

  await db.insert(historyTable).values({
    id: uuidv4(),
    type: "watchlist_action",
    code,
    stockName: item.name,
    description: `移出关注池：${item.name}（${code}）`,
    triggeredBy: "user",
    metadata: { action: "remove" },
  });

  res.json({ success: true, message: "Removed from watchlist" });
});

export default router;
