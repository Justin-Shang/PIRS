import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { settingsTable, researchReportsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { apiKeyAuth } from "../middlewares/apiKeyAuth";
import { logger } from "../lib/logger";

const router: IRouter = Router();

/** Shared push logic: resolve content and push to the configured wiki URL */
async function pushToWiki(opts: {
  report_id?: string;
  title?: string;
  content?: string;
}): Promise<{ ok: boolean; status?: number; body?: unknown; error?: string }> {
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
  }

  if (!title || !content) {
    return { ok: false, error: "必须提供 report_id 或同时提供 title 和 content" };
  }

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
      return { ok: true, status: response.status, body };
    } else {
      return { ok: false, status: response.status, body, error: `Wiki 端返回 HTTP ${response.status}` };
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error({ err, wikiUrl }, "Wiki push failed");
    return { ok: false, error: msg };
  }
}

/**
 * POST /api/wiki/push
 * API-Key authenticated endpoint for Hermes to call.
 * Body: { report_id?: string, title?: string, content?: string }
 */
router.post("/wiki/push", apiKeyAuth, async (req, res): Promise<void> => {
  const { report_id, title, content } = req.body || {};
  const result = await pushToWiki({ report_id, title, content });

  if (!result.ok) {
    res.status(result.status && result.status >= 400 ? result.status : 400).json(result);
    return;
  }
  res.json(result);
});

/**
 * POST /api/wiki/push-ui
 * Session-authenticated endpoint for the frontend (no API key required).
 * Body: { report_id?: string, title?: string, content?: string }
 */
router.post("/wiki/push-ui", async (req, res): Promise<void> => {
  const { report_id, title, content } = req.body || {};
  const result = await pushToWiki({ report_id, title, content });

  if (!result.ok) {
    res.status(result.status && result.status >= 400 ? result.status : 400).json(result);
    return;
  }
  res.json(result);
});

export default router;
