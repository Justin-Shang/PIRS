import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { settingsTable, researchReportsTable, wikiPushHistoryTable } from "@workspace/db";
import { eq, desc, and, gte, like, sql } from "drizzle-orm";
import { apiKeyAuth } from "../middlewares/apiKeyAuth";
import { logger } from "../lib/logger";

const router: IRouter = Router();

/** How many hours back to check for duplicate pushes */
const DUPLICATE_WINDOW_HOURS = 24;

/** Shared push logic: resolve content and push to the configured wiki URL */
async function pushToWiki(opts: {
  report_id?: string;
  title?: string;
  content?: string;
  pushed_by?: string;
  skip_duplicate_check?: boolean;
}): Promise<{ ok: boolean; status?: number; body?: unknown; error?: string; duplicate?: boolean }> {
  const [s] = await db.select().from(settingsTable).where(eq(settingsTable.id, "default"));
  const hc = (s?.hermesConfig as Record<string, unknown>) || {};

  const wikiUrl = hc.wiki_url as string | undefined;
  if (!wikiUrl) {
    return { ok: false, error: "未配置 Wiki Endpoint URL，请先在设置页填写" };
  }

  let title = opts.title;
  let content = opts.content;

  if (opts.report_id) {
    const [report] = await db
      .select()
      .from(researchReportsTable)
      .where(eq(researchReportsTable.id, opts.report_id));

    if (!report) {
      return { ok: false, error: `找不到报告 ID: ${opts.report_id}` };
    }
    if (!report.markdownReport) {
      return { ok: false, error: "报告尚未生成完成，无法推送" };
    }

    title = title || `${report.stockName || report.code} 深度研究报告`;
    content = report.markdownReport;

    // Duplicate check: has this report been pushed successfully in the last 24h?
    if (!opts.skip_duplicate_check) {
      const windowStart = new Date(Date.now() - DUPLICATE_WINDOW_HOURS * 60 * 60 * 1000);
      const [recent] = await db
        .select()
        .from(wikiPushHistoryTable)
        .where(
          and(
            eq(wikiPushHistoryTable.reportId, opts.report_id),
            eq(wikiPushHistoryTable.status, "success"),
            gte(wikiPushHistoryTable.pushedAt, windowStart),
          ),
        )
        .limit(1);

      if (recent) {
        return {
          ok: false,
          duplicate: true,
          error: `该报告在 ${DUPLICATE_WINDOW_HOURS} 小时内已推送过（${recent.pushedAt.toLocaleString("zh-CN")}），请确认是否需要重复推送`,
        };
      }
    }
  }

  if (!title || !content) {
    return { ok: false, error: "必须提供 report_id 或同时提供 title 和 content" };
  }

  const pushedBy = opts.pushed_by || "user";
  const payload = {
    title,
    content,
    source: "pirs",
    pushed_at: new Date().toISOString(),
  };

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const wikiToken = hc.wiki_token as string | undefined;
  if (wikiToken) {
    headers["Authorization"] = `Bearer ${wikiToken}`;
  }

  try {
    const response = await fetch(wikiUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });

    let body: unknown = null;
    const ct = response.headers.get("content-type") || "";
    try {
      body = ct.includes("application/json") ? await response.json() : await response.text();
    } catch {}

    if (response.ok) {
      // Record successful push
      if (opts.report_id) {
        await db.insert(wikiPushHistoryTable).values({
          reportId: opts.report_id,
          reportTitle: title,
          pushedBy,
          status: "success",
        });
      }
      return { ok: true, status: response.status, body };
    } else {
      // Record failed push
      if (opts.report_id) {
        await db.insert(wikiPushHistoryTable).values({
          reportId: opts.report_id,
          reportTitle: title,
          pushedBy,
          status: "error",
          errorMessage: `Wiki 端返回 HTTP ${response.status}`,
        });
      }
      return { ok: false, status: response.status, body, error: `Wiki 端返回 HTTP ${response.status}` };
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error({ err, wikiUrl }, "Wiki push failed");
    // Record failed push
    if (opts.report_id) {
      await db.insert(wikiPushHistoryTable).values({
        reportId: opts.report_id,
        reportTitle: title,
        pushedBy,
        status: "error",
        errorMessage: msg,
      });
    }
    return { ok: false, error: msg };
  }
}

/**
 * POST /api/wiki/push
 * API-Key authenticated endpoint for Hermes to call.
 * Body: { report_id?: string, title?: string, content?: string, skip_duplicate_check?: boolean }
 */
router.post("/wiki/push", apiKeyAuth, async (req, res): Promise<void> => {
  const { report_id, title, content, skip_duplicate_check } = req.body || {};
  const result = await pushToWiki({ report_id, title, content, pushed_by: "hermes", skip_duplicate_check });

  if (!result.ok) {
    res.status(result.status && result.status >= 400 ? result.status : 400).json(result);
    return;
  }
  res.json(result);
});

/**
 * POST /api/wiki/push-ui
 * Session-authenticated endpoint for the frontend (no API key required).
 * Body: { report_id?: string, title?: string, content?: string, skip_duplicate_check?: boolean }
 */
router.post("/wiki/push-ui", async (req, res): Promise<void> => {
  const { report_id, title, content, skip_duplicate_check } = req.body || {};
  const result = await pushToWiki({ report_id, title, content, pushed_by: "user", skip_duplicate_check });

  if (!result.ok) {
    res.status(result.status && result.status >= 400 ? result.status : 400).json(result);
    return;
  }
  res.json(result);
});

/**
 * GET /api/wiki/push-history
 * Returns push records across all reports (most recent first).
 * Query params:
 *   limit  - max rows to return (default 20, max 100)
 *   offset - number of rows to skip for pagination (default 0)
 *   q      - case-insensitive substring filter on report_title
 *   status - filter by status: "success" | "error"
 */
router.get("/wiki/push-history", async (req, res): Promise<void> => {
  const limit = Math.min(parseInt((req.query.limit as string) || "20", 10) || 20, 100);
  const offset = Math.max(parseInt((req.query.offset as string) || "0", 10) || 0, 0);
  const q = (req.query.q as string | undefined)?.trim() || "";
  const statusFilter = req.query.status as string | undefined;

  try {
    // Build where conditions
    const conditions = [];
    if (q) {
      conditions.push(like(wikiPushHistoryTable.reportTitle, `%${q}%`));
    }
    if (statusFilter === "success" || statusFilter === "error") {
      conditions.push(eq(wikiPushHistoryTable.status, statusFilter));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    // Fetch records with filters
    const records = await db
      .select()
      .from(wikiPushHistoryTable)
      .where(whereClause)
      .orderBy(desc(wikiPushHistoryTable.pushedAt))
      .limit(limit)
      .offset(offset);

    // Get total count for pagination metadata
    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(wikiPushHistoryTable)
      .where(whereClause);

    res.json({
      records: records.map((r) => ({
        id: r.id,
        report_id: r.reportId,
        report_title: r.reportTitle,
        pushed_by: r.pushedBy,
        pushed_at: r.pushedAt.toISOString(),
        status: r.status,
        error_message: r.errorMessage || null,
      })),
      total,
      offset,
      limit,
    });
  } catch (err) {
    logger.error({ err }, "Failed to fetch global wiki push history");
    res.status(500).json({ error: "Failed to fetch push history" });
  }
});

/**
 * GET /api/wiki/push-history/:report_id
 * Returns the push history for a specific report (most recent first).
 */
router.get("/wiki/push-history/:report_id", async (req, res): Promise<void> => {
  const { report_id } = req.params;
  try {
    const records = await db
      .select()
      .from(wikiPushHistoryTable)
      .where(eq(wikiPushHistoryTable.reportId, report_id))
      .orderBy(desc(wikiPushHistoryTable.pushedAt))
      .limit(20);

    res.json(
      records.map((r) => ({
        id: r.id,
        report_id: r.reportId,
        report_title: r.reportTitle,
        pushed_by: r.pushedBy,
        pushed_at: r.pushedAt.toISOString(),
        status: r.status,
        error_message: r.errorMessage || null,
      })),
    );
  } catch (err) {
    logger.error({ err }, "Failed to fetch wiki push history");
    res.status(500).json({ error: "Failed to fetch push history" });
  }
});

export default router;
