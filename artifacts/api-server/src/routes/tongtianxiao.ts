import { Router, type IRouter, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { settingsTable, hermesConversationsTable, hermesMessagesTable } from "@workspace/db";
import { eq, asc, desc } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { logger } from "../lib/logger";

const router: IRouter = Router();

// Track active SSE streams so we can abort them on stop
const activeStreams = new Map<string, AbortController>();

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
    model_name: (hc.model_name as string) || "tongtianxiao",
    tenant_id: (hc.tenant_id as string) || "default",
  };
}

function buildSessionKey(tenantId: string, userId: string, conversationId: string): string {
  return `tongtianxiao:web:${tenantId}:${userId}:${conversationId}`;
}

// POST /tongtianxiao/conversations — create a new conversation
router.post("/tongtianxiao/conversations", async (req: Request, res: Response): Promise<void> => {
  try {
    const hc = await getHermesConfig();
    const conversationId = uuidv4();
    const userId = "default_user";
    const tenantId = hc?.tenant_id || "default";
    const hermesSessionKey = buildSessionKey(tenantId, userId, conversationId);
    const title = (req.body?.title as string) || "新对话";

    const [conv] = await db
      .insert(hermesConversationsTable)
      .values({ id: conversationId, title, hermesSessionKey })
      .returning();

    res.status(201).json({ conversationId: conv.id, title: conv.title });
  } catch (err) {
    logger.error({ err }, "Failed to create conversation");
    res.status(500).json({ error: "Failed to create conversation" });
  }
});

// GET /tongtianxiao/conversations — list all conversations
router.get("/tongtianxiao/conversations", async (_req: Request, res: Response): Promise<void> => {
  try {
    const convs = await db
      .select({
        id: hermesConversationsTable.id,
        title: hermesConversationsTable.title,
        status: hermesConversationsTable.status,
        createdAt: hermesConversationsTable.createdAt,
        updatedAt: hermesConversationsTable.updatedAt,
      })
      .from(hermesConversationsTable)
      .orderBy(desc(hermesConversationsTable.updatedAt));
    res.json(convs);
  } catch (err) {
    logger.error({ err }, "Failed to list conversations");
    res.status(500).json({ error: "Failed to list conversations" });
  }
});

// GET /tongtianxiao/conversations/:id/messages — list messages
router.get("/tongtianxiao/conversations/:id/messages", async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  try {
    const messages = await db
      .select()
      .from(hermesMessagesTable)
      .where(eq(hermesMessagesTable.conversationId, id))
      .orderBy(asc(hermesMessagesTable.createdAt));
    res.json(messages);
  } catch (err) {
    logger.error({ err }, "Failed to list messages");
    res.status(500).json({ error: "Failed to list messages" });
  }
});

// POST /tongtianxiao/conversations/:id/stream — SSE streaming chat
router.post("/tongtianxiao/conversations/:id/stream", async (req: Request, res: Response): Promise<void> => {
  const { id: conversationId } = req.params;
  const { message } = req.body as { message: string };

  if (!message?.trim()) {
    res.status(400).json({ error: "message is required" });
    return;
  }

  const hc = await getHermesConfig();
  if (!hc) {
    res.status(400).json({ error: "hermes_not_configured" });
    return;
  }

  // Fetch conversation to get session key
  const [conv] = await db
    .select()
    .from(hermesConversationsTable)
    .where(eq(hermesConversationsTable.id, conversationId));

  if (!conv) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }

  // Persist user message
  await db.insert(hermesMessagesTable).values({
    conversationId,
    role: "user",
    content: message.trim(),
  });

  // Update conversation title from first message if still default
  if (conv.title === "新对话") {
    const shortTitle = message.trim().slice(0, 40);
    await db
      .update(hermesConversationsTable)
      .set({ title: shortTitle, updatedAt: new Date() })
      .where(eq(hermesConversationsTable.id, conversationId));
  } else {
    await db
      .update(hermesConversationsTable)
      .set({ updatedAt: new Date() })
      .where(eq(hermesConversationsTable.id, conversationId));
  }

  // Set SSE headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const sendEvent = (data: object) => {
    try {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    } catch {
      // client already disconnected
    }
  };

  const abortController = new AbortController();
  activeStreams.set(conversationId, abortController);

  // Fetch load history for context
  const history = await db
    .select()
    .from(hermesMessagesTable)
    .where(eq(hermesMessagesTable.conversationId, conversationId))
    .orderBy(asc(hermesMessagesTable.createdAt));

  const inputMessages = history.map((m) => ({
    role: m.role as "user" | "assistant",
    content: m.content,
  }));

  const endpointUrl = `${hc.endpoint_url.replace(/\/$/, "")}/v1/responses`;
  const requestBody = {
    model: hc.model_name,
    input: inputMessages,
    stream: true,
    ...(conv.lastResponseId ? { previous_response_id: conv.lastResponseId } : {}),
  };

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  if (hc.auth_token) headers["Authorization"] = `Bearer ${hc.auth_token}`;
  headers["X-Hermes-Session-Key"] = conv.hermesSessionKey;
  headers["Idempotency-Key"] = uuidv4();

  let assistantContent = "";
  let lastResponseId = "";

  try {
    const upstream = await fetch(endpointUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(requestBody),
      signal: abortController.signal,
    });

    if (!upstream.ok) {
      const errText = await upstream.text();
      sendEvent({ type: "error", message: `Hermes 返回错误 ${upstream.status}: ${errText}` });
      res.end();
      activeStreams.delete(conversationId);
      return;
    }

    const reader = upstream.body?.getReader();
    if (!reader) {
      sendEvent({ type: "error", message: "No response body from Hermes" });
      res.end();
      activeStreams.delete(conversationId);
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
        if (!trimmed) continue;
        if (trimmed === "data: [DONE]") continue;
        if (!trimmed.startsWith("data: ")) {
          // Forward non-data lines as-is (e.g. event: lines)
          continue;
        }

        try {
          const json = JSON.parse(trimmed.slice(6));

          // Handle Hermes response events
          const eventType = json.type as string | undefined;

          if (eventType === "response.output_text.delta") {
            const delta = json.delta as string;
            if (delta) {
              assistantContent += delta;
              sendEvent({ type: "delta", content: delta });
            }
          } else if (eventType === "response.completed" || eventType === "response.done") {
            lastResponseId = json.response?.id || json.id || "";
          } else if (eventType === "response.thinking.delta") {
            const thinking = json.delta as string;
            if (thinking) {
              sendEvent({ type: "thinking", content: thinking });
            }
          } else if (eventType === "tool_call" || eventType === "response.tool_call") {
            sendEvent({ type: "tool", content: JSON.stringify(json) });
          } else if (
            eventType === "response.output_text.done" ||
            eventType === "message_stop"
          ) {
            // done signals
          } else if (json.choices) {
            // OpenAI-compatible format fallback
            const delta = json.choices[0]?.delta?.content;
            if (delta) {
              assistantContent += delta;
              sendEvent({ type: "delta", content: delta });
            }
          }
        } catch {
          // skip malformed chunks
        }
      }
    }

    // Persist assistant message and update conversation
    if (assistantContent) {
      await db.insert(hermesMessagesTable).values({
        conversationId,
        role: "assistant",
        content: assistantContent,
      });
    }

    if (lastResponseId) {
      await db
        .update(hermesConversationsTable)
        .set({ lastResponseId, updatedAt: new Date() })
        .where(eq(hermesConversationsTable.id, conversationId));
    }

    sendEvent({ type: "done" });
    res.end();
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      // Client stopped the stream
      if (assistantContent) {
        await db.insert(hermesMessagesTable).values({
          conversationId,
          role: "assistant",
          content: assistantContent + " [已停止]",
        });
      }
      sendEvent({ type: "stopped" });
    } else {
      logger.error({ err }, "Hermes stream error");
      sendEvent({ type: "error", message: `流式输出错误：${err instanceof Error ? err.message : String(err)}` });
    }
    res.end();
  } finally {
    activeStreams.delete(conversationId);
  }

  // Handle client disconnect
  req.on("close", () => {
    const ctrl = activeStreams.get(conversationId);
    if (ctrl) {
      ctrl.abort();
      activeStreams.delete(conversationId);
    }
  });
});

// POST /tongtianxiao/conversations/:id/stop — stop an active stream
router.post("/tongtianxiao/conversations/:id/stop", async (req: Request, res: Response): Promise<void> => {
  const { id: conversationId } = req.params;
  const ctrl = activeStreams.get(conversationId);
  if (ctrl) {
    ctrl.abort();
    activeStreams.delete(conversationId);
  }
  res.json({ ok: true });
});

// GET /tongtianxiao/check — check if Hermes is configured and enabled
router.get("/tongtianxiao/check", async (_req: Request, res: Response): Promise<void> => {
  const hc = await getHermesConfig();
  res.json({ configured: !!hc, enabled: hc?.enabled ?? false });
});

export default router;
