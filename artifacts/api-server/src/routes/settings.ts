import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { settingsTable, apiKeysTable } from "@workspace/db";
import { eq, isNull } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import crypto from "crypto";

const router: IRouter = Router();

async function getOrCreateSettings() {
  const [settings] = await db.select().from(settingsTable).where(eq(settingsTable.id, "default"));
  if (!settings) {
    const [created] = await db.insert(settingsTable).values({ id: "default" }).returning();
    return created;
  }
  return settings;
}

function maskKey(key: string) {
  return key.slice(0, 8) + "..." + key.slice(-4);
}

async function formatSettings(s: typeof settingsTable.$inferSelect) {
  const apiKeys = await db.select().from(apiKeysTable).where(isNull(apiKeysTable.revokedAt));
  return {
    llm_models: (s.llmModels as unknown[]) || [],
    tushare_token: s.tushareToken ? maskKey(s.tushareToken) : null,
    cron_watchlist_refresh: s.cronWatchlistRefresh,
    cron_screening: s.cronScreening,
    api_keys: apiKeys
      .filter((k) => k.keyValue)
      .map((k) => ({
        key_prefix: k.keyPrefix,
        key_value: k.keyValue,
        created_at: k.createdAt.toISOString(),
        label: k.label || null,
      })),
    default_screening_framework_id: s.defaultScreeningFrameworkId || null,
  };
}

router.get("/settings", async (_req, res): Promise<void> => {
  const settings = await getOrCreateSettings();
  res.json(await formatSettings(settings));
});

router.put("/settings", async (req, res): Promise<void> => {
  await getOrCreateSettings();
  const { llm_models, tushare_token, cron_watchlist_refresh, cron_screening, default_screening_framework_id } = req.body;

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (llm_models != null) updates.llmModels = llm_models;
  if (tushare_token !== undefined) updates.tushareToken = tushare_token;
  if (cron_watchlist_refresh != null) updates.cronWatchlistRefresh = cron_watchlist_refresh;
  if (cron_screening != null) updates.cronScreening = cron_screening;
  if (default_screening_framework_id !== undefined) updates.defaultScreeningFrameworkId = default_screening_framework_id;

  const [updated] = await db.update(settingsTable).set(updates).where(eq(settingsTable.id, "default")).returning();
  res.json(await formatSettings(updated));
});

router.post("/settings/api-keys", async (req, res): Promise<void> => {
  const { label } = req.body || {};
  const rawKey = `pirs_${uuidv4().replace(/-/g, "")}`;
  const keyPrefix = rawKey.slice(0, 12);
  const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex");

  await db.insert(apiKeysTable).values({ keyPrefix, keyHash, keyValue: rawKey, label: label || null });

  res.status(201).json({
    key: rawKey,
    key_prefix: keyPrefix,
    key_value: rawKey,
    created_at: new Date().toISOString(),
  });
});

router.delete("/settings/api-keys/:key", async (req, res): Promise<void> => {
  const key = Array.isArray(req.params.key) ? req.params.key[0] : req.params.key;
  const keyPrefix = key.slice(0, 12);

  await db.update(apiKeysTable).set({ revokedAt: new Date() }).where(eq(apiKeysTable.keyPrefix, keyPrefix));
  res.json({ success: true, message: "API key revoked" });
});

export default router;
