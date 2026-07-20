import { Router, type IRouter, type Request, type Response as ExpressResponse } from "express";
import { db } from "@workspace/db";
import {
  settingsTable,
  hermesConversationsTable,
  hermesMessagesTable,
  researchReportsTable,
} from "@workspace/db";
import { eq, asc, desc } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { logger } from "../lib/logger";

const router: IRouter = Router();

// Track active SSE streams so we can abort them on stop
const activeStreams = new Map<string, AbortController>();
// Track active Hermes run IDs so we can cancel them server-side
const activeRunIds = new Map<string, string>();

interface HermesConfig {
  enabled: boolean;
  endpoint_url: string;
  auth_token: string;
  timeout_ms: number;
  model_name: string;
  tenant_id: string;
}

type HermesConfigResult =
  | { ok: true; config: HermesConfig }
  | { ok: false; error: "hermes_not_configured" | "hermes_config_invalid"; detail: string };

async function getHermesConfig(): Promise<HermesConfigResult> {
  const [s] = await db.select().from(settingsTable).where(eq(settingsTable.id, "default"));
  if (!s) return { ok: false, error: "hermes_not_configured", detail: "未找到设置记录" };

  const hc = (s.hermesConfig as Record<string, unknown>) || {};
  if (!hc.enabled) return { ok: false, error: "hermes_not_configured", detail: "Hermes 未启用" };

  const endpointUrl = ((hc.endpoint_url as string) ?? "").trim();
  if (!endpointUrl) {
    return { ok: false, error: "hermes_config_invalid", detail: "缺少 Agent 端点地址（endpoint_url）" };
  }
  try {
    new URL(endpointUrl);
  } catch {
    return { ok: false, error: "hermes_config_invalid", detail: "Agent 端点地址格式无效，请检查 URL" };
  }

  const authToken = ((hc.auth_token as string) ?? "").trim();
  if (!authToken) {
    return { ok: false, error: "hermes_config_invalid", detail: "缺少鉴权 Token（auth_token）" };
  }

  return {
    ok: true,
    config: {
      enabled: true,
      endpoint_url: endpointUrl,
      auth_token: authToken,
      timeout_ms: (hc.timeout_ms as number) ?? 30000,
      model_name: (hc.model_name as string) || "tongtianxiao",
      tenant_id: (hc.tenant_id as string) || "default",
    },
  };
}

function buildSessionKey(tenantId: string, userId: string, conversationId: string): string {
  return `tongtianxiao:web:${tenantId}:${userId}:${conversationId}`;
}

/**
 * Rotate a session key by appending (or replacing) a `:r<uuid8>` suffix.
 * This forces Hermes to treat the conversation as a brand-new session,
 * busting any server-side cache keyed on the old session string.
 */
function rotateSessionKey(currentKey: string): string {
  // Strip any existing rotation suffix before appending a fresh one
  const base = currentKey.replace(/:r[0-9a-f]{8}$/, "");
  return `${base}:r${uuidv4().slice(0, 8)}`;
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

/**
 * Build the Wiki push tool description to inject into every Hermes session.
 * This tells Hermes it can write research reports to the configured Wiki.
 */
function buildWikiToolPrompt(pirsBaseUrl: string): string {
  return `# 可用工具：写入 Wiki

你可以主动将研究报告或分析内容推送到 Wiki 知识库。当用户要求归档报告、写入 Wiki 或分享研究成果时，请调用以下接口：

## POST ${pirsBaseUrl}/wiki/push

**鉴权：** 在请求头中携带 PIRS Agent API Key：
\`Authorization: Bearer <PIRS_AGENT_API_KEY>\`

**请求体（JSON）：**

方式一：直接推送已有研究报告（推荐）：
\`\`\`json
{
  "report_id": "<报告ID>"
}
\`\`\`

方式二：推送自定义内容：
\`\`\`json
{
  "title": "报告标题",
  "content": "Markdown 格式的正文内容"
}
\`\`\`

**注意事项：**
- PIRS Agent API Key 由管理员在 PIRS 设置页「Hermes Agent API Keys」处生成并提供给你
- 推送成功时返回 \`{"ok": true}\`，失败时返回 \`{"ok": false, "error": "..."}\`
- 如果用户未明确要求，不要自动推送；仅在用户确认后执行推送`;
}

// ─── Report context truncation constants ───────────────────────────────────
/** Total character budget for the entire report context block injected into the system prompt. */
const REPORT_CONTEXT_BUDGET = 12_000;
/** Per-section character caps when the overall budget is tight. */
const SECTION_CAPS = {
  summary: 1_500,
  financials: 2_000,
  valuation: 1_500,
  mdaAnalysis: 2_000,
  industryAnalysis: 1_500,
  competitionAnalysis: 1_500,
  markdownReport: 4_000,
} as const;

/**
 * Truncate a text section to `maxChars`, appending a note with the section
 * name so the AI can cite which section was cut.
 */
function truncateSection(text: string, maxChars: number, sectionLabel: string): string {
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars) + `\n\n[「${sectionLabel}」内容已截断，仅展示前 ${maxChars} 字符]`;
}

/**
 * Build a context block from a research report to inject into Hermes as a system message.
 * Sections are added in priority order (summary first, full report last) and each section
 * is capped so the total stays within REPORT_CONTEXT_BUDGET characters.
 */
async function buildReportContext(reportId: string): Promise<string | null> {
  const [report] = await db
    .select()
    .from(researchReportsTable)
    .where(eq(researchReportsTable.id, reportId));

  if (!report) return null;

  const header = [
    `# 研究报告上下文（已更新）`,
    `> **重要：** 以下是当前对话关联的研究报告。如果此前对话中曾引用过其他报告，请完全忽略旧报告内容，以本报告为准。`,
    `**股票：** ${report.stockName}（${report.code}）`,
    `**问题：** ${report.question}`,
  ].join("\n");

  const footer = `\n---\n以上是用户当前关联的研究报告（旧报告上下文已作废）。回答时请标注所引用的章节名称（如「摘要」「财务数据」等）。`;

  // Priority-ordered sections: higher priority sections consume budget first.
  type SectionEntry = { label: string; content: string; cap: number };
  const sections: SectionEntry[] = [];

  if (report.summary) {
    sections.push({ label: "摘要", content: report.summary, cap: SECTION_CAPS.summary });
  }
  if (report.financials) {
    const text = JSON.stringify(report.financials, null, 2);
    sections.push({ label: "财务数据", content: text, cap: SECTION_CAPS.financials });
  }
  if (report.valuation) {
    const text = JSON.stringify(report.valuation, null, 2);
    sections.push({ label: "估值数据", content: text, cap: SECTION_CAPS.valuation });
  }
  if (report.mdaAnalysis) {
    sections.push({ label: "管理层讨论与分析", content: report.mdaAnalysis, cap: SECTION_CAPS.mdaAnalysis });
  }
  if (report.industryAnalysis) {
    sections.push({ label: "行业分析", content: report.industryAnalysis, cap: SECTION_CAPS.industryAnalysis });
  }
  if (report.competitionAnalysis) {
    sections.push({ label: "竞争分析", content: report.competitionAnalysis, cap: SECTION_CAPS.competitionAnalysis });
  }
  if (report.markdownReport) {
    sections.push({ label: "完整研究报告", content: report.markdownReport, cap: SECTION_CAPS.markdownReport });
  }

  // Compute remaining budget after fixed header/footer overhead.
  let remaining = REPORT_CONTEXT_BUDGET - header.length - footer.length;
  const includedSections: string[] = [];
  const skippedSectionLabels: string[] = [];

  for (const { label, content, cap } of sections) {
    // Section markdown overhead: "\n## <label>\n" ≈ label.length + 6
    const overhead = label.length + 6;
    if (remaining <= overhead + 50) {
      // No meaningful space left — note the omitted section.
      skippedSectionLabels.push(label);
      continue;
    }
    const effectiveCap = Math.min(cap, remaining - overhead);
    const body = truncateSection(content, effectiveCap, label);
    includedSections.push(`\n## ${label}\n${body}`);
    remaining -= overhead + body.length;
  }

  const parts: string[] = [header, ...includedSections];

  if (skippedSectionLabels.length > 0) {
    parts.push(`\n> **注：** 因上下文长度限制，以下章节未能纳入本次注入：${skippedSectionLabels.join("、")}。如需查看，请直接询问具体内容。`);
  }

  parts.push(footer);

  return parts.join("\n");
}

// GET /tongtianxiao/reports — list completed research reports for picker
router.get("/tongtianxiao/reports", async (_req: Request, res: ExpressResponse): Promise<void> => {
  try {
    const reports = await db
      .select({
        id: researchReportsTable.id,
        code: researchReportsTable.code,
        stockName: researchReportsTable.stockName,
        question: researchReportsTable.question,
        status: researchReportsTable.status,
        createdAt: researchReportsTable.createdAt,
      })
      .from(researchReportsTable)
      .where(eq(researchReportsTable.status, "completed"))
      .orderBy(desc(researchReportsTable.createdAt));
    res.json(reports);
  } catch (err) {
    logger.error({ err }, "Failed to list reports");
    res.status(500).json({ error: "Failed to list reports" });
  }
});

// POST /tongtianxiao/conversations — create a new conversation
router.post("/tongtianxiao/conversations", async (req: Request, res: ExpressResponse): Promise<void> => {
  try {
    const hcResult = await getHermesConfig();
    const conversationId = uuidv4();
    const userId = "default_user";
    const tenantId = (hcResult.ok ? hcResult.config.tenant_id : null) || "default";
    const hermesSessionKey = buildSessionKey(tenantId, userId, conversationId);
    const title = (req.body?.title as string) || "新对话";
    const reportId = (req.body?.reportId as string) || null;

    // If a reportId is given, fetch its stock info to enrich the conversation
    let stockCode: string | null = null;
    let stockName: string | null = null;
    let resolvedTitle = title;

    if (reportId) {
      const [report] = await db
        .select({
          code: researchReportsTable.code,
          stockName: researchReportsTable.stockName,
          question: researchReportsTable.question,
        })
        .from(researchReportsTable)
        .where(eq(researchReportsTable.id, reportId));

      if (report) {
        stockCode = report.code;
        stockName = report.stockName;
        if (title === "新对话") {
          resolvedTitle = `${report.stockName} · ${report.question}`.slice(0, 50);
        }
      }
    }

    const [conv] = await db
      .insert(hermesConversationsTable)
      .values({
        id: conversationId,
        title: resolvedTitle,
        hermesSessionKey,
        reportId,
        stockCode,
        stockName,
      })
      .returning();

    res.status(201).json({
      conversationId: conv.id,
      title: conv.title,
      reportId: conv.reportId,
      stockCode: conv.stockCode,
      stockName: conv.stockName,
    });
  } catch (err) {
    logger.error({ err }, "Failed to create conversation");
    res.status(500).json({ error: "Failed to create conversation" });
  }
});

// GET /tongtianxiao/conversations — list all conversations
router.get("/tongtianxiao/conversations", async (_req: Request, res: ExpressResponse): Promise<void> => {
  try {
    const convs = await db
      .select({
        id: hermesConversationsTable.id,
        title: hermesConversationsTable.title,
        status: hermesConversationsTable.status,
        reportId: hermesConversationsTable.reportId,
        stockCode: hermesConversationsTable.stockCode,
        stockName: hermesConversationsTable.stockName,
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

// PATCH /tongtianxiao/conversations/:id — update report association
router.patch("/tongtianxiao/conversations/:id", async (req: Request, res: ExpressResponse): Promise<void> => {
  const id = String(req.params.id);
  try {
    const [conv] = await db
      .select()
      .from(hermesConversationsTable)
      .where(eq(hermesConversationsTable.id, id));
    if (!conv) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }

    // Accept reportId (or null to remove), stockCode, stockName from body
    const { reportId } = req.body as { reportId?: string | null };

    // If reportId is provided (or explicitly null), resolve stock info
    let stockCode: string | null = conv.stockCode;
    let stockName: string | null = conv.stockName;
    let resolvedReportId: string | null = conv.reportId;

    if ("reportId" in req.body) {
      resolvedReportId = reportId ?? null;
      if (resolvedReportId) {
        const [report] = await db
          .select({ code: researchReportsTable.code, stockName: researchReportsTable.stockName })
          .from(researchReportsTable)
          .where(eq(researchReportsTable.id, resolvedReportId));
        if (report) {
          stockCode = report.code;
          stockName = report.stockName;
        }
      } else {
        // Removing report association
        stockCode = null;
        stockName = null;
      }
    }

    // If reportId is actually changing, rotate the Hermes session key so the
    // server-side session cache is busted. Without this, Hermes may still serve
    // the old report context even though we inject a fresh system message.
    const reportIsChanging = "reportId" in req.body && resolvedReportId !== conv.reportId;
    let newSessionKey = conv.hermesSessionKey;
    if (reportIsChanging) {
      newSessionKey = rotateSessionKey(conv.hermesSessionKey);
      logger.info(
        {
          conversationId: id,
          oldReportId: conv.reportId,
          newReportId: resolvedReportId,
          oldSessionKey: conv.hermesSessionKey,
          newSessionKey,
        },
        "Rotated Hermes session key on report switch to bust server-side cache"
      );
    }

    const [updated] = await db
      .update(hermesConversationsTable)
      .set({
        reportId: resolvedReportId,
        stockCode,
        stockName,
        // Reset injection flag so next turn re-injects the new report context
        reportContextInjected: false,
        // Clear lastResponseId so Hermes starts a fresh session with no continuity
        // from the previous report's conversation chain. Without this, Hermes may
        // still have the old report cached server-side via previous_response_id.
        lastResponseId: null,
        // Use the rotated session key (or unchanged key if report didn't change)
        hermesSessionKey: newSessionKey,
        updatedAt: new Date(),
      })
      .where(eq(hermesConversationsTable.id, id))
      .returning();

    // Persist a system message so the switch event is visible in the message history
    const switchLabel = resolvedReportId
      ? (stockName ? `${stockName}（${stockCode}）` : (stockCode || resolvedReportId))
      : null;
    const switchContent = switchLabel
      ? `已切换关联报告：${switchLabel}`
      : "已解除报告关联";
    await db.insert(hermesMessagesTable).values({
      conversationId: id,
      role: "system",
      content: switchContent,
    });

    res.json({
      id: updated.id,
      reportId: updated.reportId,
      stockCode: updated.stockCode,
      stockName: updated.stockName,
      switchMessage: switchContent,
    });
  } catch (err) {
    logger.error({ err }, "Failed to update conversation");
    res.status(500).json({ error: "Failed to update conversation" });
  }
});

// POST /tongtianxiao/conversations/:id/research-pending — persist a "research triggered" system message
router.post("/tongtianxiao/conversations/:id/research-pending", async (req: Request, res: ExpressResponse): Promise<void> => {
  const id = String(req.params.id);
  try {
    const [conv] = await db
      .select({ id: hermesConversationsTable.id })
      .from(hermesConversationsTable)
      .where(eq(hermesConversationsTable.id, id));
    if (!conv) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }

    const { stockCode, stockName } = req.body as { stockCode?: string; stockName?: string };
    const codeLabel = stockCode || "该股票";
    const content = `已触发 **${codeLabel}** 的研究分析，预计 5 分钟完成，完成后将自动关联到本次对话…`;
    const [msg] = await db
      .insert(hermesMessagesTable)
      .values({ conversationId: id, role: "system", content })
      .returning();

    res.status(201).json({ id: msg.id, content });
  } catch (err) {
    logger.error({ err }, "Failed to persist research-pending message");
    res.status(500).json({ error: "Failed to persist message" });
  }
});

// POST /tongtianxiao/conversations/:id/research-complete — persist a "research done" system message
// If pendingMessageId is provided, the existing pending message is updated in-place rather than
// inserting a new row, keeping the timeline clean and enabling refresh-safe display.
router.post("/tongtianxiao/conversations/:id/research-complete", async (req: Request, res: ExpressResponse): Promise<void> => {
  const id = String(req.params.id);
  try {
    const [conv] = await db
      .select({ id: hermesConversationsTable.id })
      .from(hermesConversationsTable)
      .where(eq(hermesConversationsTable.id, id));
    if (!conv) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }

    const { stockName, stockCode, pendingMessageId, durationMs } = req.body as {
      stockName?: string;
      stockCode?: string;
      pendingMessageId?: string;
      durationMs?: number;
    };
    const stockLabel = stockName
      ? `${stockName}（${stockCode || ""}）`
      : (stockCode || "该股票");

    let durationSuffix = "";
    if (typeof durationMs === "number" && durationMs > 0) {
      const totalSecs = Math.round(durationMs / 1000);
      const mins = Math.floor(totalSecs / 60);
      const secs = totalSecs % 60;
      durationSuffix = mins > 0
        ? ` · 耗时 ${mins} 分 ${secs} 秒`
        : ` · 耗时 ${secs} 秒`;
    }

    const content = `已完成 ${stockLabel} 的研究并关联到本次对话${durationSuffix}`;

    let msgId: string;
    if (pendingMessageId) {
      // Update the existing pending message in-place so the DB row survives as research-done
      await db
        .update(hermesMessagesTable)
        .set({ content })
        .where(eq(hermesMessagesTable.id, pendingMessageId));
      msgId = pendingMessageId;
    } else {
      // Fallback: insert a new row (for callers that don't supply a pendingMessageId)
      const [msg] = await db
        .insert(hermesMessagesTable)
        .values({ conversationId: id, role: "system", content })
        .returning();
      msgId = msg.id;
    }

    res.status(201).json({ id: msgId, content });
  } catch (err) {
    logger.error({ err }, "Failed to persist research-complete message");
    res.status(500).json({ error: "Failed to persist message" });
  }
});

// GET /tongtianxiao/conversations/:id — get single conversation (for report banner)
router.get("/tongtianxiao/conversations/:id", async (req: Request, res: ExpressResponse): Promise<void> => {
  const id = String(req.params.id);
  try {
    const [conv] = await db
      .select()
      .from(hermesConversationsTable)
      .where(eq(hermesConversationsTable.id, id));
    if (!conv) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }
    res.json(conv);
  } catch (err) {
    logger.error({ err }, "Failed to get conversation");
    res.status(500).json({ error: "Failed to get conversation" });
  }
});

// GET /tongtianxiao/conversations/:id/messages — list messages
router.get("/tongtianxiao/conversations/:id/messages", async (req: Request, res: ExpressResponse): Promise<void> => {
  const id = String(req.params.id);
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

// POST /tongtianxiao/conversations/:id/stream — SSE streaming chat via Runs API
router.post("/tongtianxiao/conversations/:id/stream", async (req: Request, res: ExpressResponse): Promise<void> => {
  const conversationId = String(req.params.id);
  const { message } = req.body as { message: string };

  if (!message?.trim()) {
    res.status(400).json({ error: "message is required" });
    return;
  }

  const hcResult = await getHermesConfig();
  if (!hcResult.ok) {
    res.status(400).json({ error: hcResult.error, detail: hcResult.detail });
    return;
  }
  const hc = hcResult.config;

  // Fetch conversation to get session key and report association
  const [conv] = await db
    .select()
    .from(hermesConversationsTable)
    .where(eq(hermesConversationsTable.id, conversationId));

  if (!conv) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }

  // Verify the stored session key is still consistent with the current config's
  // tenant_id. If tenant_id changed the stored key will no longer start with the
  // canonical base, so we rebuild it. We deliberately preserve any `:r<nonce>`
  // rotation suffix that was appended by a report-switch (PATCH) — that suffix
  // forces Hermes to treat the conversation as a new session and must not be
  // stripped here.
  const userId = "default_user";
  const canonicalBase = buildSessionKey(hc.tenant_id, userId, conversationId);
  if (!conv.hermesSessionKey.startsWith(canonicalBase)) {
    // tenant_id changed (or legacy key format) — rebuild from scratch
    logger.info(
      { conversationId, oldKey: conv.hermesSessionKey, newKey: canonicalBase },
      "Hermes session key rebuilt due to tenant_id/config change"
    );
    await db
      .update(hermesConversationsTable)
      .set({ hermesSessionKey: canonicalBase })
      .where(eq(hermesConversationsTable.id, conversationId));
    conv.hermesSessionKey = canonicalBase;
  }
  // else: stored key already matches canonical base (may carry a rotation suffix
  // from a recent report switch — leave it intact so the new session is used).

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
  // Combine user-abort with a hard timeout so slow/unresponsive Hermes never hangs forever
  const timeoutSignal = AbortSignal.timeout(hc.timeout_ms);
  const fetchSignal = AbortSignal.any([abortController.signal, timeoutSignal]);
  activeStreams.set(conversationId, abortController);

  // Keep-alive heartbeat — prevents proxy/browser from closing a slow stream
  const heartbeat = setInterval(() => {
    try { res.write(": keep-alive\n\n"); } catch { /* ignore */ }
  }, 15_000);

  // Fetch message history for context
  const history = await db
    .select()
    .from(hermesMessagesTable)
    .where(eq(hermesMessagesTable.conversationId, conversationId))
    .orderBy(asc(hermesMessagesTable.createdAt));

  const inputMessages: Array<{ role: "user" | "assistant" | "system"; content: string }> = history.map((m) => ({
    role: m.role as "user" | "assistant",
    content: m.content,
  }));

  // If this conversation is linked to a research report and context hasn't been injected yet
  // (either first turn, or report was switched via PATCH which resets reportContextInjected),
  // inject it as a system message.
  if (conv.reportId && !conv.reportContextInjected) {
    const reportContext = await buildReportContext(conv.reportId);
    if (reportContext) {
      // Prepend as system message for Runs/Responses API
      inputMessages.unshift({ role: "system", content: reportContext });
      logger.info({ conversationId, reportId: conv.reportId }, "Injected research report context into Hermes request");
      // Mark as injected so subsequent turns don't re-inject
      await db
        .update(hermesConversationsTable)
        .set({ reportContextInjected: true })
        .where(eq(hermesConversationsTable.id, conversationId));
      conv.reportContextInjected = true;
    }
  }

  // Always inject wiki push tool description so Hermes knows it can write to Wiki.
  // Placed as the first system message so it is always visible regardless of conversation length.
  const pirsBaseUrl = process.env.REPLIT_DEV_DOMAIN
    ? `https://${process.env.REPLIT_DEV_DOMAIN}/api`
    : `${hc.endpoint_url.replace(/\/v1.*$/, "")}/api`; // best-effort fallback
  inputMessages.unshift({ role: "system", content: buildWikiToolPrompt(pirsBaseUrl) });

  // Try Runs API first, fall back to Responses API
  const baseUrl = hc.endpoint_url.replace(/\/$/, "");
  const runsUrl = `${baseUrl}/v1/runs`;
  const responsesUrl = `${baseUrl}/v1/responses`;

  const requestBody = {
    model: hc.model_name,
    input: inputMessages,
    stream: true,
    ...(conv.lastResponseId ? { previous_response_id: conv.lastResponseId } : {}),
  };

  let assistantContent = "";
  let lastResponseId = "";

  // Handle client disconnect — only abort local stream; do NOT clear activeRunIds
  // here because a concurrent /stop request may still need it to cancel the Hermes run.
  req.on("close", () => {
    const ctrl = activeStreams.get(conversationId);
    if (ctrl) {
      ctrl.abort();
      activeStreams.delete(conversationId);
    }
  });

  try {
    // Attempt Runs API first, fall back to Responses API on 404/405/501
    let upstream: globalThis.Response;
    let useRunsApi = false;

    try {
      const firstAttempt = await fetch(runsUrl, {
        method: "POST",
        headers: buildHermesHeaders(hc, conv.hermesSessionKey),
        body: JSON.stringify(requestBody),
        signal: fetchSignal,
      });

      if (firstAttempt.status === 404 || firstAttempt.status === 405 || firstAttempt.status === 501) {
        // Runs API not available — fall back to Responses API
        upstream = await fetch(responsesUrl, {
          method: "POST",
          headers: buildHermesHeaders(hc, conv.hermesSessionKey),
          body: JSON.stringify(requestBody),
          signal: fetchSignal,
        });
        useRunsApi = false;
      } else {
        upstream = firstAttempt;
        useRunsApi = firstAttempt.ok;
      }
    } catch {
      // Network error on runs endpoint — fall back
      upstream = await fetch(responsesUrl, {
        method: "POST",
        headers: buildHermesHeaders(hc, conv.hermesSessionKey),
        body: JSON.stringify(requestBody),
        signal: fetchSignal,
      });
      useRunsApi = false;
    }

    if (!upstream.ok) {
      const errText = await upstream.text();
      sendEvent({ type: "error", message: `Hermes 返回错误 ${upstream.status}: ${errText}` });
      clearInterval(heartbeat);
      res.end();
      activeStreams.delete(conversationId);
      return;
    }

    logger.info({ conversationId, useRunsApi }, "Hermes API selected");

    const reader = upstream.body?.getReader();
    if (!reader) {
      sendEvent({ type: "error", message: "No response body from Hermes" });
      clearInterval(heartbeat);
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
        if (!trimmed.startsWith("data: ")) continue;

        try {
          const json = JSON.parse(trimmed.slice(6)) as Record<string, unknown>;
          const eventType = json.type as string | undefined;

          // ── Runs API events ──
          if (useRunsApi) {
            // Extract run_id for cancellation from various event shapes
            if (typeof json.run_id === "string" && !activeRunIds.has(conversationId)) {
              activeRunIds.set(conversationId, json.run_id);
            }

            if (
              eventType === "run.created" ||
              eventType === "run.queued" ||
              eventType === "thread.run.created" ||
              eventType === "thread.run.queued"
            ) {
              const runId =
                (json.id as string | undefined) ||
                ((json.run as Record<string, unknown> | undefined)?.id as string | undefined) ||
                ((json.data as Record<string, unknown> | undefined)?.id as string | undefined);
              if (runId) activeRunIds.set(conversationId, runId);
              sendEvent({ type: "run_status", status: "queued" });

            } else if (
              eventType === "run.in_progress" ||
              eventType === "thread.run.in_progress"
            ) {
              sendEvent({ type: "run_status", status: "in_progress" });

            } else if (
              eventType === "tool_call_started" ||
              eventType === "thread.run.step.created"
            ) {
              const tc = (json.tool_call as Record<string, unknown> | undefined) || {};
              const stepDetails = (json.step_details as Record<string, unknown> | undefined) || {};
              const firstCall = ((stepDetails.tool_calls as unknown[] | undefined)?.[0] as Record<string, unknown> | undefined) || {};
              const fn = (firstCall.function as Record<string, unknown> | undefined) || {};

              const toolName = String(tc.name || fn.name || json.name || "工具调用");
              const callId = String(tc.id || firstCall.id || json.id || uuidv4());
              const rawInput = tc.arguments || fn.arguments || json.input || "";
              const toolInput = typeof rawInput === "string" ? rawInput : JSON.stringify(rawInput);

              sendEvent({ type: "tool_started", callId, name: toolName, input: toolInput });

            } else if (
              eventType === "tool_call_done" ||
              eventType === "tool_call_completed" ||
              eventType === "thread.run.step.completed"
            ) {
              const tc = (json.tool_call as Record<string, unknown> | undefined) || {};
              const stepDetails = (json.step_details as Record<string, unknown> | undefined) || {};
              const firstCall = ((stepDetails.tool_calls as unknown[] | undefined)?.[0] as Record<string, unknown> | undefined) || {};

              const callId = String(tc.id || firstCall.id || json.id || "");
              const rawOutput = tc.output || firstCall.output || json.output || "";
              const toolOutput = typeof rawOutput === "string" ? rawOutput : JSON.stringify(rawOutput);

              sendEvent({ type: "tool_done", callId, output: toolOutput });

            } else if (
              eventType === "output_text.delta" ||
              eventType === "thread.message.delta"
            ) {
              const delta =
                (json.delta as string | undefined) ||
                (((json.data as Record<string, unknown> | undefined)?.delta as Record<string, unknown> | undefined)
                  ?.content as unknown[] | undefined)?.[0] &&
                  (((((json.data as Record<string, unknown>)?.delta as Record<string, unknown>)
                    ?.content as unknown[])[0]) as Record<string, unknown>)?.text &&
                  ((((((json.data as Record<string, unknown>)?.delta as Record<string, unknown>)
                    ?.content as unknown[])[0]) as Record<string, unknown>).text as Record<string, unknown>).value as string ||
                "";
              if (delta) {
                assistantContent += delta;
                sendEvent({ type: "delta", content: delta });
              }

            } else if (
              eventType === "run.completed" ||
              eventType === "thread.run.completed" ||
              eventType === "run.done"
            ) {
              lastResponseId = String(
                (json.id as string | undefined) ||
                ((json.run as Record<string, unknown> | undefined)?.id as string | undefined) ||
                ""
              );

            } else if (eventType === "run.failed" || eventType === "thread.run.failed") {
              const errMsg = String(
                ((json.last_error as Record<string, unknown> | undefined)?.message) ||
                json.error ||
                "运行失败"
              );
              sendEvent({ type: "error", message: `Hermes 运行失败: ${errMsg}` });

            } else if (eventType === "run.cancelled" || eventType === "thread.run.cancelled") {
              // Will be handled as stopped when stream ends
            }
          }

          // ── Responses API events (fallback) ──
          if (!useRunsApi) {
            if (eventType === "response.output_text.delta") {
              const delta = json.delta as string | undefined;
              if (delta) {
                assistantContent += delta;
                sendEvent({ type: "delta", content: delta });
              }
            } else if (eventType === "response.completed" || eventType === "response.done") {
              lastResponseId = String(
                ((json.response as Record<string, unknown> | undefined)?.id as string | undefined) ||
                json.id ||
                ""
              );
            } else if (eventType === "response.thinking.delta") {
              const thinking = json.delta as string | undefined;
              if (thinking) {
                sendEvent({ type: "thinking", content: thinking });
              }
            } else if (eventType === "tool_call" || eventType === "response.tool_call") {
              // Legacy tool event format
              sendEvent({
                type: "tool_started",
                callId: uuidv4(),
                name: String(json.name || "工具调用"),
                input: JSON.stringify(json),
              });
            } else if (
              eventType === "response.output_text.done" ||
              eventType === "message_stop"
            ) {
              // done signals — no action needed
            } else if (json.choices) {
              // OpenAI-compatible chat completion format fallback
              const choices = json.choices as Array<{ delta?: { content?: string } }>;
              const delta = choices[0]?.delta?.content;
              if (delta) {
                assistantContent += delta;
                sendEvent({ type: "delta", content: delta });
              }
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
      // Client or stop button aborted the stream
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
      sendEvent({
        type: "error",
        message: `流式输出错误：${err instanceof Error ? err.message : String(err)}`,
      });
    }
    res.end();
  } finally {
    clearInterval(heartbeat);
    activeStreams.delete(conversationId);
    activeRunIds.delete(conversationId);
  }
});

// POST /tongtianxiao/conversations/:id/reset-session — force a new Hermes session (busts server-side cache)
router.post("/tongtianxiao/conversations/:id/reset-session", async (req: Request, res: ExpressResponse): Promise<void> => {
  const id = String(req.params.id);
  try {
    const [conv] = await db
      .select()
      .from(hermesConversationsTable)
      .where(eq(hermesConversationsTable.id, id));
    if (!conv) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }

    const newSessionKey = rotateSessionKey(conv.hermesSessionKey);

    await db
      .update(hermesConversationsTable)
      .set({
        hermesSessionKey: newSessionKey,
        // Clear response chain so Hermes doesn't pull old cached context
        lastResponseId: null,
        // Force re-injection of current report context on next turn
        reportContextInjected: false,
        updatedAt: new Date(),
      })
      .where(eq(hermesConversationsTable.id, id));

    // Persist a system message so the reset event is visible in message history after refresh
    const [resetMsg] = await db
      .insert(hermesMessagesTable)
      .values({ conversationId: id, role: "system", content: "会话已手动重置" })
      .returning();

    logger.info(
      { conversationId: id, oldKey: conv.hermesSessionKey, newKey: newSessionKey },
      "Hermes session manually reset via reset-session endpoint"
    );

    res.json({ ok: true, newSessionKey, messageId: resetMsg.id });
  } catch (err) {
    logger.error({ err }, "Failed to reset session");
    res.status(500).json({ error: "Failed to reset session" });
  }
});

// POST /tongtianxiao/conversations/:id/stop — stop an active stream + cancel server-side run
router.post("/tongtianxiao/conversations/:id/stop", async (req: Request, res: ExpressResponse): Promise<void> => {
  const conversationId = String(req.params.id);

  // Cancel server-side run if we have a run_id
  const runId = activeRunIds.get(conversationId);
  if (runId) {
    try {
      const hcResult = await getHermesConfig();
      if (hcResult.ok) {
        const hc = hcResult.config;
        const cancelUrl = `${hc.endpoint_url.replace(/\/$/, "")}/v1/runs/${runId}/cancel`;
        const cancelHeaders: Record<string, string> = { "Content-Type": "application/json" };
        if (hc.auth_token) cancelHeaders["Authorization"] = `Bearer ${hc.auth_token}`;

        const cancelResp = await fetch(cancelUrl, {
          method: "POST",
          headers: cancelHeaders,
          body: JSON.stringify({}),
        });
        logger.info({ conversationId, runId, status: cancelResp.status }, "Hermes run cancel requested");
      }
    } catch (err) {
      logger.warn({ err, conversationId, runId }, "Failed to cancel Hermes run");
    }
    activeRunIds.delete(conversationId);
  }

  // Also abort the local fetch stream
  const ctrl = activeStreams.get(conversationId);
  if (ctrl) {
    ctrl.abort();
    activeStreams.delete(conversationId);
  }

  res.json({ ok: true, runId: runId || null });
});

// GET /tongtianxiao/check — check if Hermes is configured and enabled
router.get("/tongtianxiao/check", async (_req: Request, res: ExpressResponse): Promise<void> => {
  const result = await getHermesConfig();
  if (result.ok) {
    res.json({ configured: true, enabled: true });
  } else {
    res.json({ configured: false, enabled: false, error: result.error, detail: result.detail });
  }
});

export default router;
