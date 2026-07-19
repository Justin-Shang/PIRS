import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { frameworksTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";

const router: IRouter = Router();

function formatFramework(f: typeof frameworksTable.$inferSelect) {
  return {
    id: f.id,
    name: f.name,
    type: f.type,
    description: f.description || null,
    is_builtin: f.isBuiltin,
    hard_filters: (f.hardFilters as unknown[]) || [],
    dimensions: (f.dimensions as unknown[]) || [],
    system_prompt: f.systemPrompt,
    environment: f.environment,
    created_at: f.createdAt.toISOString(),
    updated_at: f.updatedAt.toISOString(),
  };
}

router.get("/frameworks", async (_req, res): Promise<void> => {
  const frameworks = await db.select().from(frameworksTable).orderBy(frameworksTable.createdAt);
  res.json(frameworks.map(formatFramework));
});

router.post("/frameworks", async (req, res): Promise<void> => {
  const { name, type = "custom", description, hard_filters = [], dimensions = [], system_prompt = "", environment = "neutral" } = req.body;
  if (!name) {
    res.status(400).json({ error: "name is required" });
    return;
  }

  const id = uuidv4();
  const [framework] = await db
    .insert(frameworksTable)
    .values({
      id,
      name,
      type,
      description: description || null,
      isBuiltin: false,
      hardFilters: hard_filters,
      dimensions,
      systemPrompt: system_prompt,
      environment,
    })
    .returning();

  res.status(201).json(formatFramework(framework));
});

router.get("/frameworks/:id", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const [framework] = await db.select().from(frameworksTable).where(eq(frameworksTable.id, id));
  if (!framework) {
    res.status(404).json({ error: "Framework not found" });
    return;
  }
  res.json(formatFramework(framework));
});

router.put("/frameworks/:id", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const [framework] = await db.select().from(frameworksTable).where(eq(frameworksTable.id, id));
  if (!framework) {
    res.status(404).json({ error: "Framework not found" });
    return;
  }
  if (framework.isBuiltin) {
    res.status(403).json({ error: "Cannot modify built-in frameworks" });
    return;
  }

  const { name, description, hard_filters, dimensions, system_prompt, environment } = req.body;
  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (name != null) updates.name = name;
  if (description !== undefined) updates.description = description;
  if (hard_filters != null) updates.hardFilters = hard_filters;
  if (dimensions != null) updates.dimensions = dimensions;
  if (system_prompt != null) updates.systemPrompt = system_prompt;
  if (environment != null) updates.environment = environment;

  const [updated] = await db.update(frameworksTable).set(updates).where(eq(frameworksTable.id, id)).returning();
  res.json(formatFramework(updated));
});

router.delete("/frameworks/:id", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const [framework] = await db.select().from(frameworksTable).where(eq(frameworksTable.id, id));
  if (!framework) {
    res.status(404).json({ error: "Framework not found" });
    return;
  }
  if (framework.isBuiltin) {
    res.status(403).json({ error: "Cannot delete built-in frameworks" });
    return;
  }
  await db.delete(frameworksTable).where(eq(frameworksTable.id, id));
  res.json({ success: true, message: "Framework deleted" });
});

export default router;
