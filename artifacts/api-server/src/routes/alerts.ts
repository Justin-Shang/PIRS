import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { alertsTable, historyTable } from "@workspace/db";
import { eq, desc, and } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";

const router: IRouter = Router();

function formatAlert(a: typeof alertsTable.$inferSelect) {
  return {
    id: a.id,
    code: a.code,
    stock_name: a.stockName,
    level: a.level,
    signal_type: a.signalType,
    description: a.description,
    source: a.source,
    is_read: a.isRead,
    needs_research: a.needsResearch,
    pushed_by_agent: a.pushedByAgent,
    created_at: a.createdAt.toISOString(),
    read_at: a.readAt?.toISOString() || null,
  };
}

router.get("/alerts", async (req, res): Promise<void> => {
  const { code, level, unread_only, limit = "50" } = req.query;

  let query = db.select().from(alertsTable);
  const conditions = [];
  if (code) conditions.push(eq(alertsTable.code, code as string));
  if (level) conditions.push(eq(alertsTable.level, level as string));
  if (unread_only === "true") conditions.push(eq(alertsTable.isRead, false));

  const alerts = await db
    .select()
    .from(alertsTable)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(alertsTable.createdAt))
    .limit(parseInt(limit as string));

  res.json(alerts.map(formatAlert));
});

router.post("/alerts", async (req, res): Promise<void> => {
  const { code, stock_name, level, signal_type, description, source, pushed_by_agent = false } = req.body;

  if (!code || !stock_name || !level || !signal_type || !description || !source) {
    res.status(400).json({ error: "Missing required fields" });
    return;
  }

  // Dedup: same code+signal_type in last 24h
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const existing = await db
    .select()
    .from(alertsTable)
    .where(and(eq(alertsTable.code, code), eq(alertsTable.signalType, signal_type)));

  const recentDup = existing.find((a) => new Date(a.createdAt) > yesterday);
  if (recentDup) {
    res.status(409).json({ error: "Duplicate alert within 24h window" });
    return;
  }

  const id = uuidv4();
  const [alert] = await db
    .insert(alertsTable)
    .values({
      id,
      code,
      stockName: stock_name,
      level,
      signalType: signal_type,
      description,
      source,
      pushedByAgent: pushed_by_agent,
    })
    .returning();

  // Log to history
  await db.insert(historyTable).values({
    id: uuidv4(),
    type: "alert",
    code,
    stockName: stock_name,
    description: `告警：${stock_name} — ${description}`,
    triggeredBy: pushed_by_agent ? "agent" : "user",
    metadata: { alert_id: id, level, signal_type },
  });

  res.status(201).json(formatAlert(alert));
});

router.patch("/alerts/:id", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const { is_read, needs_research } = req.body;

  const [alert] = await db.select().from(alertsTable).where(eq(alertsTable.id, id));
  if (!alert) {
    res.status(404).json({ error: "Alert not found" });
    return;
  }

  const updates: Record<string, unknown> = {};
  if (is_read != null) {
    updates.isRead = is_read;
    if (is_read) updates.readAt = new Date();
  }
  if (needs_research != null) updates.needsResearch = needs_research;

  const [updated] = await db.update(alertsTable).set(updates).where(eq(alertsTable.id, id)).returning();
  res.json(formatAlert(updated));
});

export default router;
