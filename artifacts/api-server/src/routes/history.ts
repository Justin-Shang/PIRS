import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { historyTable } from "@workspace/db";
import { eq, desc, and, sql } from "drizzle-orm";

const router: IRouter = Router();

router.get("/history", async (req, res): Promise<void> => {
  const { code, type, limit = "50", offset = "0" } = req.query;

  const conditions = [];
  if (code) conditions.push(eq(historyTable.code, code as string));
  if (type) conditions.push(eq(historyTable.type, type as string));

  const [{ count }] = await db
    .select({ count: sql<number>`cast(count(*) as int)` })
    .from(historyTable)
    .where(conditions.length > 0 ? and(...conditions) : undefined);

  const items = await db
    .select()
    .from(historyTable)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(historyTable.createdAt))
    .limit(parseInt(limit as string))
    .offset(parseInt(offset as string));

  res.json({
    total: count ?? 0,
    items: items.map((h) => ({
      id: h.id,
      type: h.type,
      code: h.code || null,
      stock_name: h.stockName || null,
      description: h.description,
      triggered_by: h.triggeredBy,
      research_id: h.researchId || null,
      created_at: h.createdAt.toISOString(),
      metadata: h.metadata || {},
    })),
  });
});

export default router;
