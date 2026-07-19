import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { settingsTable, stocksTable, stockMetricsTable, chatSessionsTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { logger } from "../lib/logger";

const router: IRouter = Router();

interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

interface StoredMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

interface HermesConfig {
  enabled: boolean;
  endpoint_url: string;
  auth_token: string;
  timeout_ms: number;
  model_name: string;
  tenant_id: string;
}

async function getHermesConfig(): Promise<HermesConfig | null> {
  const [s] = await db.select().from(settingsTable).where(eq(settingsTable.id, "default"));
  if (!s) return null;
  const hc = (s.hermesConfig as Record<string, unknown>) || {};
  if (!hc.enabled || !hc.endpoint_url) return null;
  return {
    enabled: (hc.enabled as boolean) ?? false,
    endpoint_url: (hc.endpoint_url as string) ?? "",
    auth_token: (hc.auth_token as string) ?? "",
    timeout_ms: (hc.timeout_ms as number) ?? 30000,
    model_name: (hc.model_name as string) || "hermes",
    tenant_id: (hc.tenant_id as string) || "default",
  };
}

function buildSessionKey(tenantId: string, sessionId: string): string {
  return `pirs:chat:${tenantId}:default_user:${sessionId}`;
}

function buildHermesHeaders(hc: HermesConfig, sessionKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
    "X-Hermes-Session-Key": sessionKey,
    "Idempotency-Key": uuidv4(),
  };
  if (hc.auth_token) headers["Authorization"] = `Bearer ${hc.auth_token}`;
  return headers;
}

async function getStockContext(code: string): Promise<string> {
  const [stock] = await db.select().from(stocksTable).where(eq(stocksTable.code, code));
  const [metrics] = await db.select().from(stockMetricsTable).where(eq(stockMetricsTable.code, code));

  if (!stock) return "";

  const parts: string[] = [
    `股票：${stock.name}（${stock.code}）`,
    `市场：${stock.market}，行业：${stock.industry}`,
  ];

  if (metrics) {
    const fmt = (v: number | null | undefined, unit = "", mult = 1) =>
      v != null ? `${(v * mult).toFixed(2)}${unit}` : "N/A";

    parts.push("核心财务指标：");
    parts.push(`  PE(TTM): ${fmt(metrics.peTtm, "x")}`);
    parts.push(`  PB: ${fmt(metrics.pb, "x")}`);
    parts.push(`  PS: ${fmt(metrics.ps, "x")}`);
    parts.push(`  ROE: ${fmt(metrics.roe, "%", 100)}`);
    parts.push(`  毛利率: ${fmt(metrics.grossMargin, "%", 100)}`);
    parts.push(`  净利率: ${fmt(metrics.netMargin, "%", 100)}`);
    parts.push(`  营收同比: ${fmt(metrics.revenueYoy, "%", 100)}`);
    parts.push(`  净利同比: ${fmt(metrics.profitYoy, "%", 100)}`);
    parts.push(`  市值: ${fmt(metrics.marketCap, "亿元")}`);
    parts.push(`  股价: ${fmt(metrics.price, "元")}`);
    if (metrics.dividendYield != null) {
      parts.push(`  股息率: ${fmt(metrics.dividendYield, "%", 100)}`);
    }
    if (metrics.debtToEquity != null) {
      parts.push(`  资产负债率: ${fmt(metrics.debtToEquity, "%", 100)}`);
    }
  }

  return parts.join("\n");
}

// POST /chat — SSE streaming chat via Hermes
router.post("/chat", async (req, res): Promise<void> => {
  const { messages, stock_code, metric_context } = req.body as {
    messages: ChatMessage[];
    stock_code?: string;
    metric_context?: string;
  };

  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: "messages array is required" });
    return;
  }

  const hc = await getHermesConfig();
  if (!hc) {
    res.status(200).json({ error: "no_llm_configured" });
    return;
  }

  // Set SSE headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const sendEvent = (data: object) => {
    try { res.write(`data: ${JSON.stringify(data)}\n\n`); } catch { /* client gone */ }
  };

  const abortController = new AbortController();
  const fetchSignal = AbortSignal.any([abortController.signal, AbortSignal.timeout(hc.timeout_ms)]);
  req.on("close", () => abortController.abort());

  const heartbeat = setInterval(() => {
    try { res.write(": keep-alive\n\n"); } catch { /* ignore */ }
  }, 15_000);

  try {
    // Build system prompt with stock context
    let systemPrompt = `你是一个专业的A股投资研究助手，具备财务分析、估值、行业研究等能力。请用中文回答，分析时要有数据支撑，逻辑清晰，直接给出有价值的判断，避免空话套话。`;

    if (stock_code) {
      const stockCtx = await getStockContext(stock_code);
      if (stockCtx) systemPrompt += `\n\n当前分析标的：\n${stockCtx}`;
    }
    if (metric_context) {
      systemPrompt += `\n\n用户关注的具体指标：${metric_context}`;
    }

    const inputMessages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      ...messages,
    ];

    const sessionKey = buildSessionKey(hc.tenant_id, stock_code || "general");
    const baseUrl = hc.endpoint_url.replace(/\/$/, "");
    // Try Runs API first, fall back to Responses API
    const runsUrl = `${baseUrl}/v1/runs`;
    const responsesUrl = `${baseUrl}/v1/responses`;
    const body = JSON.stringify({ model: hc.model_name, input: inputMessages, stream: true });

    let upstream: globalThis.Response;
    try {
      const first = await fetch(runsUrl, { method: "POST", headers: buildHermesHeaders(hc, sessionKey), body, signal: fetchSignal });
      if (first.status === 404 || first.status === 405 || first.status === 501) {
        upstream = await fetch(responsesUrl, { method: "POST", headers: buildHermesHeaders(hc, sessionKey), body, signal: fetchSignal });
      } else {
        upstream = first;
      }
    } catch {
      upstream = await fetch(responsesUrl, { method: "POST", headers: buildHermesHeaders(hc, sessionKey), body, signal: fetchSignal });
    }

    if (!upstream.ok) {
      const errText = await upstream.text();
      sendEvent({ type: "error", message: `Hermes 返回错误 ${upstream.status}: ${errText}` });
      clearInterval(heartbeat);
      res.end();
      return;
    }

    const reader = upstream.body?.getReader();
    if (!reader) {
      sendEvent({ type: "error", message: "No response body from Hermes" });
      clearInterval(heartbeat);
      res.end();
      return;
    }

    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(":") || trimmed === "data: [DONE]") continue;
        if (!trimmed.startsWith("data: ")) continue;
        try {
          const ev = JSON.parse(trimmed.slice(6)) as Record<string, unknown>;
          // OpenAI Responses API format
          if (ev.type === "response.output_text.delta") {
            sendEvent({ type: "delta", content: ev.delta as string });
          } else if (ev.type === "response.completed" || ev.type === "response.done") {
            sendEvent({ type: "done" });
          }
          // OpenAI Chat Completions format
          else if (ev.choices) {
            const choices = ev.choices as Array<{ delta?: { content?: string }; finish_reason?: string }>;
            const delta = choices[0]?.delta?.content;
            if (delta) sendEvent({ type: "delta", content: delta });
            if (choices[0]?.finish_reason === "stop") sendEvent({ type: "done" });
          }
        } catch { /* skip malformed */ }
      }
    }

    sendEvent({ type: "done" });
    res.end();
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      sendEvent({ type: "done" });
    } else {
      logger.error({ err }, "Chat/Hermes stream error");
      sendEvent({ type: "error", message: `流式输出错误：${err instanceof Error ? err.message : String(err)}` });
    }
    res.end();
  } finally {
    clearInterval(heartbeat);
  }
});

// GET /chat/check — check if Hermes is configured
router.get("/chat/check", async (_req, res): Promise<void> => {
  const hc = await getHermesConfig();
  res.json({ configured: !!hc, model_label: hc?.model_name || null });
});

// GET /chat/sessions — list all chat sessions ordered by most recent
router.get("/chat/sessions", async (_req, res): Promise<void> => {
  try {
    const sessions = await db
      .select({
        id: chatSessionsTable.id,
        reportId: chatSessionsTable.reportId,
        stockCode: chatSessionsTable.stockCode,
        createdAt: chatSessionsTable.createdAt,
        updatedAt: chatSessionsTable.updatedAt,
      })
      .from(chatSessionsTable)
      .orderBy(desc(chatSessionsTable.updatedAt));
    res.json(sessions);
  } catch (err) {
    logger.error({ err }, "Failed to list chat sessions");
    res.status(500).json({ error: "Failed to list sessions" });
  }
});

// GET /chat/sessions/by-report/:reportId — load session for a report
router.get("/chat/sessions/by-report/:reportId", async (req, res): Promise<void> => {
  const { reportId } = req.params;
  try {
    const [session] = await db
      .select()
      .from(chatSessionsTable)
      .where(eq(chatSessionsTable.reportId, reportId));
    if (!session) {
      res.json({ messages: [] });
      return;
    }
    res.json({
      id: session.id,
      reportId: session.reportId,
      stockCode: session.stockCode,
      messages: (session.messages as StoredMessage[]) || [],
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    });
  } catch (err) {
    logger.error({ err }, "Failed to get chat session");
    res.status(500).json({ error: "Failed to get session" });
  }
});

// PUT /chat/sessions/by-report/:reportId — upsert session messages
router.put("/chat/sessions/by-report/:reportId", async (req, res): Promise<void> => {
  const { reportId } = req.params;
  const { messages, stock_code } = req.body as {
    messages: StoredMessage[];
    stock_code?: string;
  };

  if (!Array.isArray(messages)) {
    res.status(400).json({ error: "messages array is required" });
    return;
  }

  try {
    const [existing] = await db
      .select({ id: chatSessionsTable.id })
      .from(chatSessionsTable)
      .where(eq(chatSessionsTable.reportId, reportId));

    if (existing) {
      await db
        .update(chatSessionsTable)
        .set({
          messages: messages as unknown as typeof chatSessionsTable.messages,
          stockCode: stock_code,
          updatedAt: new Date(),
        })
        .where(eq(chatSessionsTable.reportId, reportId));
    } else {
      await db.insert(chatSessionsTable).values({
        reportId,
        stockCode: stock_code,
        messages: messages as unknown as typeof chatSessionsTable.messages,
      });
    }

    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "Failed to save chat session");
    res.status(500).json({ error: "Failed to save session" });
  }
});

// DELETE /chat/sessions/by-report/:reportId — delete session for a report
router.delete("/chat/sessions/by-report/:reportId", async (req, res): Promise<void> => {
  const { reportId } = req.params;
  try {
    await db
      .delete(chatSessionsTable)
      .where(eq(chatSessionsTable.reportId, reportId));
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "Failed to delete chat session");
    res.status(500).json({ error: "Failed to delete session" });
  }
});

export default router;
