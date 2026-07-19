import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { groupsTable, groupStocksTable } from "@workspace/db";
import { eq, desc, and } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";

const router: IRouter = Router();

async function enrichGroup(group: typeof groupsTable.$inferSelect) {
  const stocks = await db.select().from(groupStocksTable).where(eq(groupStocksTable.groupId, group.id));
  return {
    id: group.id,
    name: group.name,
    type: group.type,
    description: group.description || null,
    color: group.color || null,
    stocks: stocks.map((s) => s.code),
    created_at: group.createdAt.toISOString(),
    updated_at: group.updatedAt.toISOString(),
  };
}

router.get("/groups", async (_req, res): Promise<void> => {
  const groups = await db.select().from(groupsTable).orderBy(groupsTable.name);
  const enriched = await Promise.all(groups.map(enrichGroup));
  res.json(enriched);
});

router.post("/groups", async (req, res): Promise<void> => {
  const { name, type = "custom", description, color, stocks = [] } = req.body;
  if (!name) {
    res.status(400).json({ error: "name is required" });
    return;
  }

  const id = uuidv4();
  const [group] = await db.insert(groupsTable).values({ id, name, type, description, color }).returning();

  if (stocks.length > 0) {
    await db.insert(groupStocksTable).values(stocks.map((code: string) => ({ groupId: id, code })));
  }

  res.status(201).json(await enrichGroup(group));
});

router.get("/groups/:id", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const [group] = await db.select().from(groupsTable).where(eq(groupsTable.id, id));
  if (!group) {
    res.status(404).json({ error: "Group not found" });
    return;
  }
  res.json(await enrichGroup(group));
});

router.put("/groups/:id", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const { name, description, color } = req.body;

  const [group] = await db.select().from(groupsTable).where(eq(groupsTable.id, id));
  if (!group) {
    res.status(404).json({ error: "Group not found" });
    return;
  }

  const updates: Partial<typeof group> = { updatedAt: new Date() };
  if (name != null) updates.name = name;
  if (description !== undefined) updates.description = description;
  if (color !== undefined) updates.color = color;

  const [updated] = await db.update(groupsTable).set(updates).where(eq(groupsTable.id, id)).returning();
  res.json(await enrichGroup(updated));
});

router.delete("/groups/:id", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const [group] = await db.select().from(groupsTable).where(eq(groupsTable.id, id));
  if (!group) {
    res.status(404).json({ error: "Group not found" });
    return;
  }

  await db.delete(groupStocksTable).where(eq(groupStocksTable.groupId, id));
  await db.delete(groupsTable).where(eq(groupsTable.id, id));
  res.json({ success: true, message: "Group deleted" });
});

router.post("/groups/:id/stocks/:code", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const code = Array.isArray(req.params.code) ? req.params.code[0] : req.params.code;

  const [group] = await db.select().from(groupsTable).where(eq(groupsTable.id, id));
  if (!group) {
    res.status(404).json({ error: "Group not found" });
    return;
  }

  const [existing] = await db
    .select()
    .from(groupStocksTable)
    .where(and(eq(groupStocksTable.groupId, id), eq(groupStocksTable.code, code)));

  if (!existing) {
    await db.insert(groupStocksTable).values({ groupId: id, code });
  }

  res.json({ success: true, message: "Stock added to group" });
});

router.delete("/groups/:id/stocks/:code", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const code = Array.isArray(req.params.code) ? req.params.code[0] : req.params.code;

  await db
    .delete(groupStocksTable)
    .where(and(eq(groupStocksTable.groupId, id), eq(groupStocksTable.code, code)));

  res.json({ success: true, message: "Stock removed from group" });
});

export default router;
