import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { settingsTable, stocksTable, stockMetricsTable, chatSessionsTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import axios from "axios";
import { logger } from "../lib/logger";

const router: IRouter = Router();

interface LlmModelConfig {
  id: string;
  label: string;
  provider: string;
  model_name: string;
  api_key: string;
  api_base_url?: string | null;
  temperature: number;
  max_tokens: number;
  task_bindings: string[];
}

interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

interface StoredMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

async function getModelForTask(task: string): Promise<LlmModelConfig | null> {
  const [settings] = await db.select().from(settingsTable).where(eq(settingsTable.id, "default"));
  if (!settings) return null;
  const models = (settings.llmModels as LlmModelConfig[]) || [];
  const taskModel = models.find((m) => m.task_bindings.includes(task));
  if (taskModel) return taskModel;
  const defaultModel = models.find((m) => m.task_bindings.includes("default"));
  if (defaultModel) return defaultModel;
  return models[0] || null;
}

function getBaseUrl(model: LlmModelConfig): string {
  if (model.api_base_url) return model.api_base_url;
  const providerMap: Record<string, string> = {
    deepseek: "https://api.deepseek.com/v1",
    openai: "https://api.openai.com/v1",
    anthropic: "https://api.anthropic.com/v1",
    "openai-compatible": "https://api.openai.com/v1",
  };
  return providerMap[model.provider.toLowerCase()] || "https://api.deepseek.com/v1";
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

// POST /chat — SSE streaming chat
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

  // Check LLM config
  const model = await getModelForTask("chat");
  if (!model) {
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
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    // Build system prompt
    let systemPrompt = `你是一个专业的A股投资研究助手，具备财务分析、估值、行业研究等能力。请用中文回答，分析时要有数据支撑，逻辑清晰，直接给出有价值的判断，避免空话套话。`;

    if (stock_code) {
      const stockCtx = await getStockContext(stock_code);
      if (stockCtx) {
        systemPrompt += `\n\n当前分析标的：\n${stockCtx}`;
      }
    }

    if (metric_context) {
      systemPrompt += `\n\n用户关注的具体指标：${metric_context}`;
    }

    const llmMessages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      ...messages,
    ];

    const baseUrl = getBaseUrl(model);

    const response = await axios.post(
      `${baseUrl}/chat/completions`,
      {
        model: model.model_name,
        messages: llmMessages,
        temperature: model.temperature,
        max_tokens: model.max_tokens,
        stream: true,
      },
      {
        headers: {
          Authorization: `Bearer ${model.api_key}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        responseType: "stream",
        timeout: 120000,
      }
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stream = response.data as any as import("stream").Readable;
    let buffer = "";

    stream.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed === "data: [DONE]") continue;
        if (!trimmed.startsWith("data: ")) continue;

        try {
          const json = JSON.parse(trimmed.slice(6));
          const delta = json.choices?.[0]?.delta?.content;
          if (delta) {
            sendEvent({ type: "delta", content: delta });
          }
        } catch {
          // skip malformed chunks
        }
      }
    });

    stream.on("end", () => {
      sendEvent({ type: "done" });
      res.end();
    });

    stream.on("error", (err: Error) => {
      logger.error({ err }, "LLM stream error");
      sendEvent({ type: "error", message: `流式输出错误：${err.message}` });
      res.end();
    });

    // Handle client disconnect
    req.on("close", () => {
      stream.destroy();
    });
  } catch (err) {
    logger.error({ err }, "Chat endpoint error");
    let message = "LLM 调用失败，请检查配置。";
    if (axios.isAxiosError(err)) {
      message = `LLM 调用失败：${err.response?.data?.error?.message || err.message}`;
    }
    sendEvent({ type: "error", message });
    res.end();
  }
});

// GET /chat/check — check if LLM is configured for chat
router.get("/chat/check", async (_req, res): Promise<void> => {
  const model = await getModelForTask("chat");
  res.json({ configured: !!model, model_label: model?.label || null });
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
