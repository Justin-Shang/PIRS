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

function maskSecret(key: string) {
  return key.slice(0, 8) + "..." + key.slice(-4);
}

async function formatSettings(s: typeof settingsTable.$inferSelect) {
  const apiKeys = await db.select().from(apiKeysTable).where(isNull(apiKeysTable.revokedAt));
  const hc = (s.hermesConfig as Record<string, unknown>) || {};
  const dsc = (s.dataSourceConfig as Record<string, unknown>) || {};
  return {
    llm_models: (s.llmModels as unknown[]) || [],
    hermes_config: {
      enabled:      (hc.enabled      as boolean)  ?? false,
      endpoint_url: (hc.endpoint_url as string)   ?? "",
      auth_token:   (hc.auth_token   as string)
                      ? maskSecret(hc.auth_token as string)
                      : "",
      timeout_ms:   (hc.timeout_ms   as number)   ?? 30000,
      description:  (hc.description  as string)   ?? "",
      model_name:   (hc.model_name   as string)   ?? "tongtianxiao",
      tenant_id:    (hc.tenant_id    as string)   ?? "default",
      wiki_url:     (hc.wiki_url     as string)   ?? "",
      wiki_token:   (hc.wiki_token   as string)
                      ? maskSecret(hc.wiki_token as string)
                      : "",
    },
    data_source_config: {
      type:                (dsc.type                as string) || "none",
      custom_endpoint:     (dsc.custom_endpoint     as string) || "",
      custom_token:        (dsc.custom_token        as string) ? maskSecret(dsc.custom_token as string) : "",
      custom_method:       (dsc.custom_method       as string) || "GET",
      custom_metrics_path: (dsc.custom_metrics_path as string) || "",
    },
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
  const { llm_models, hermes_config, data_source_config, cron_watchlist_refresh, cron_screening, default_screening_framework_id } = req.body;

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (llm_models != null) updates.llmModels = llm_models;

  if (data_source_config != null) {
    const [existing] = await db.select().from(settingsTable).where(eq(settingsTable.id, "default"));
    const prev = (existing?.dataSourceConfig as Record<string, unknown>) || {};

    const isUnchangedSecret = (submitted: unknown, stored: unknown): boolean => {
      if (!submitted) return true;
      if (!stored) return false;
      return String(submitted) === maskSecret(String(stored));
    };

    updates.dataSourceConfig = {
      ...prev,
      ...data_source_config,
      custom_token: isUnchangedSecret(data_source_config.custom_token, prev.custom_token)
        ? (prev.custom_token ?? "")
        : data_source_config.custom_token,
    };
  }
  if (cron_watchlist_refresh != null) updates.cronWatchlistRefresh = cron_watchlist_refresh;
  if (cron_screening != null) updates.cronScreening = cron_screening;
  if (default_screening_framework_id !== undefined) updates.defaultScreeningFrameworkId = default_screening_framework_id;
  if (hermes_config != null) {
    // Merge with existing to preserve auth_token and wiki_token if not re-submitted.
    // maskKey() produces "<8 chars>...<4 chars>", so we detect a masked value by comparing
    // against maskKey(storedValue). If the submitted value is empty or matches the masked
    // placeholder, keep the previously stored real value.
    const [existing] = await db.select().from(settingsTable).where(eq(settingsTable.id, "default"));
    const prev = (existing?.hermesConfig as Record<string, unknown>) || {};

    const isUnchangedSecret = (submitted: unknown, stored: unknown): boolean => {
      if (!submitted) return true;                               // empty → keep stored
      if (!stored) return false;                                 // no stored value → accept submitted
      return String(submitted) === maskKey(String(stored));      // submitted equals masked form of stored → keep stored
    };

    updates.hermesConfig = {
      ...prev,
      ...hermes_config,
      auth_token: isUnchangedSecret(hermes_config.auth_token, prev.auth_token)
        ? (prev.auth_token ?? "")
        : hermes_config.auth_token,
      wiki_token: isUnchangedSecret(hermes_config.wiki_token, prev.wiki_token)
        ? (prev.wiki_token ?? "")
        : hermes_config.wiki_token,
    };
  }

  const [updated] = await db.update(settingsTable).set(updates).where(eq(settingsTable.id, "default")).returning();
  res.json(await formatSettings(updated));
});

// Lightweight URL reachability probe (DNS + TCP level, no auth)
// Used by the frontend onBlur to give early feedback before saving.
router.post("/settings/url-probe", async (req, res): Promise<void> => {
  const { url } = req.body as { url?: string };
  if (!url || typeof url !== "string") {
    res.status(400).json({ ok: false, error: "缺少 url 参数" });
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    res.status(400).json({ ok: false, error: "URL 格式无效" });
    return;
  }

  // Only probe http/https
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    res.status(400).json({ ok: false, error: "仅支持 http/https" });
    return;
  }

  const start = Date.now();
  try {
    const response = await fetch(parsed.toString(), {
      method: "HEAD",
      signal: AbortSignal.timeout(5000),
    });
    const latency = Date.now() - start;
    // Any HTTP response (even 4xx/5xx) means the host is reachable
    res.json({ ok: true, latency_ms: latency, status: response.status });
  } catch (err: unknown) {
    const latency = Date.now() - start;
    const msg = err instanceof Error ? err.message : String(err);
    // Distinguish DNS/network failure from timeout
    const isTimeout = msg.includes("timeout") || msg.includes("abort") || msg.toLowerCase().includes("timed out");
    res.json({
      ok: false,
      latency_ms: latency,
      error: isTimeout ? "连接超时（5s），请检查地址或网络" : `无法连接：${msg}`,
    });
  }
});

// Test connection to Hermes endpoint
router.post("/settings/hermes/test", async (_req, res): Promise<void> => {
  const [s] = await db.select().from(settingsTable).where(eq(settingsTable.id, "default"));
  const hc = (s?.hermesConfig as Record<string, unknown>) || {};

  if (!hc.endpoint_url) {
    res.status(400).json({ ok: false, error: "未配置 Hermes 端点 URL" });
    return;
  }

  const url = `${String(hc.endpoint_url).replace(/\/$/, "")}/health`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (hc.auth_token) headers["Authorization"] = `Bearer ${hc.auth_token}`;

  const start = Date.now();
  try {
    const response = await fetch(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(10000),
    });
    const latency = Date.now() - start;
    if (response.ok) {
      let body: unknown = null;
      try { body = await response.json(); } catch {}
      res.json({ ok: true, latency_ms: latency, status: response.status, body });
    } else {
      res.json({ ok: false, latency_ms: latency, status: response.status, error: `HTTP ${response.status}` });
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.json({ ok: false, latency_ms: Date.now() - start, error: msg });
  }
});

// Lightweight reachability probe for a Wiki URL
// Accepts url in request body so users can test before saving.
router.post("/settings/wiki/test", async (req, res): Promise<void> => {
  const { url: wikiUrl } = req.body as { url?: string };

  if (!wikiUrl || typeof wikiUrl !== "string" || !wikiUrl.trim()) {
    res.status(400).json({ ok: false, error: "缺少 url 参数" });
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(wikiUrl.trim());
  } catch {
    res.status(400).json({ ok: false, error: "Wiki URL 格式无效" });
    return;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    res.status(400).json({ ok: false, error: "仅支持 http/https" });
    return;
  }

  const start = Date.now();
  try {
    const response = await fetch(parsed.toString(), {
      method: "HEAD",
      signal: AbortSignal.timeout(5000),
    });
    const latency = Date.now() - start;
    // Any HTTP response means the host is reachable
    res.json({ ok: true, latency_ms: latency, status: response.status });
  } catch (err: unknown) {
    const latency = Date.now() - start;
    const msg = err instanceof Error ? err.message : String(err);
    const isTimeout = msg.includes("timeout") || msg.includes("abort") || msg.toLowerCase().includes("timed out");
    res.json({
      ok: false,
      latency_ms: latency,
      error: isTimeout ? "连接超时（5s），请检查地址或网络" : `无法连接：${msg}`,
    });
  }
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
