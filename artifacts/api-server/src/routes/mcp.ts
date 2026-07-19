/**
 * PIRS Stock Data — MCP Server (Streamable HTTP, stateless)
 *
 * Endpoint: POST /api/mcp
 *
 * Tools exposed:
 *   search_stocks        – search A-share stocks by code / name (local DB)
 *   get_local_metrics    – read latest metrics from local DB (fast, may be stale)
 *   get_stock_data       – fetch live metrics; source: auto | tushare | akshare | baostock
 *   fetch_tushare        – explicit Tushare fetch (uses stored token)
 *   fetch_akshare        – explicit AKShare fetch (Python venv)
 *   fetch_baostock       – explicit BaoStock fetch (Python venv)
 *
 * Authentication: Bearer <API-key>  (same keys used for Hermes server-to-server)
 */

import { Router } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { searchStocks, getStockMetrics } from "../lib/stockData.js";
import { TushareProvider } from "../lib/providers/tushare.js";
import { AKShareProvider } from "../lib/providers/akshare.js";
import { BaoStockProvider } from "../lib/providers/baostock.js";
import { getActiveProvider, getDataSourceConfig } from "../lib/providers/index.js";
import { logger } from "../lib/logger.js";

// ── helpers ───────────────────────────────────────────────────────────────────

function text(t: string) {
  return { content: [{ type: "text" as const, text: t }] };
}
function errorText(t: string) {
  return { content: [{ type: "text" as const, text: t }], isError: true as const };
}

// ── server factory (one per request in stateless mode) ────────────────────────

function createMcpServer(): McpServer {
  const server = new McpServer({
    name: "PIRS Stock Data",
    version: "1.0.0",
  });

  // ── 1. search_stocks ────────────────────────────────────────────────────────
  server.tool(
    "search_stocks",
    "在本地数据库中按代码或名称搜索 A 股股票，返回匹配列表（最多 20 条）。",
    {
      query: z.string().min(1).describe("搜索关键词，支持股票代码（如 000001）或名称（如 平安）"),
    },
    async ({ query }) => {
      try {
        const results = await searchStocks(query);
        return text(JSON.stringify(results, null, 2));
      } catch (err) {
        return errorText(`搜索失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  // ── 2. get_local_metrics ───────────────────────────────────────────────────
  server.tool(
    "get_local_metrics",
    "从本地数据库读取股票财务指标（不调用外部 API，速度快，数据可能不是实时的）。",
    {
      code: z.string().describe("6 位 A 股股票代码，如 000001"),
    },
    async ({ code }) => {
      try {
        const m = await getStockMetrics(code.padStart(6, "0"));
        if (!m) return text(`未找到股票 ${code} 的本地数据，可先调用 get_stock_data 拉取并写入。`);
        return text(JSON.stringify(m, null, 2));
      } catch (err) {
        return errorText(`查询失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  // ── 3. get_stock_data (auto | tushare | akshare | baostock) ────────────────
  server.tool(
    "get_stock_data",
    [
      "获取股票实时财务指标（PE、PB、PS、ROE、毛利率、净利率、营收同比、净利同比、市值、股价等）。",
      "source 参数：",
      "  auto      — 使用系统设置页面配置的数据源",
      "  tushare   — Tushare Pro（需在系统设置中配置 Token）",
      "  akshare   — AKShare（免费，无需 Token）",
      "  baostock  — BaoStock（免费，无需 Token）",
    ].join("\n"),
    {
      code: z.string().describe("6 位 A 股股票代码"),
      source: z
        .enum(["auto", "tushare", "akshare", "baostock"])
        .optional()
        .default("auto")
        .describe("数据来源，默认 auto"),
    },
    async ({ code, source }) => {
      const padded = code.padStart(6, "0");
      try {
        let provider;
        if (source === "tushare") {
          const cfg = await getDataSourceConfig();
          if (!cfg.tushare_token)
            return errorText("未配置 Tushare Token，请在系统设置 → A 股数据源中填写。");
          provider = new TushareProvider(cfg.tushare_token);
        } else if (source === "akshare") {
          provider = new AKShareProvider();
        } else if (source === "baostock") {
          provider = new BaoStockProvider();
        } else {
          provider = await getActiveProvider();
          if (!provider)
            return errorText(
              "系统未配置数据源，请在设置页面选择 Tushare / AKShare / BaoStock 后重试。",
            );
        }

        const metrics = await provider.fetchMetrics(padded);
        if (!metrics)
          return text(`数据源未返回 ${code} 的有效数据，请核对股票代码或换用其他数据源。`);
        return text(JSON.stringify(metrics, null, 2));
      } catch (err) {
        return errorText(`数据获取失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  // ── 4. fetch_tushare ───────────────────────────────────────────────────────
  server.tool(
    "fetch_tushare",
    "直接调用 Tushare Pro API 获取股票财务指标（需在系统设置中已配置 Token）。",
    {
      code: z.string().describe("6 位 A 股股票代码"),
    },
    async ({ code }) => {
      const cfg = await getDataSourceConfig();
      if (!cfg.tushare_token)
        return errorText("未配置 Tushare Token，请在系统设置 → A 股数据源中填写。");
      try {
        const m = await new TushareProvider(cfg.tushare_token).fetchMetrics(code.padStart(6, "0"));
        if (!m) return text(`Tushare 未返回 ${code} 的数据。`);
        return text(JSON.stringify(m, null, 2));
      } catch (err) {
        return errorText(`Tushare 调用失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  // ── 5. fetch_akshare ───────────────────────────────────────────────────────
  server.tool(
    "fetch_akshare",
    "通过 AKShare（免费开源库）获取 A 股股票财务指标，无需 Token。首次调用约 10–30 秒。",
    {
      code: z.string().describe("6 位 A 股股票代码"),
    },
    async ({ code }) => {
      try {
        const m = await new AKShareProvider().fetchMetrics(code.padStart(6, "0"));
        if (!m) return text(`AKShare 未返回 ${code} 的数据。`);
        return text(JSON.stringify(m, null, 2));
      } catch (err) {
        return errorText(`AKShare 调用失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  // ── 6. fetch_baostock ──────────────────────────────────────────────────────
  server.tool(
    "fetch_baostock",
    "通过 BaoStock（免费数据平台）获取 A 股股票财务与行情指标，无需 Token。",
    {
      code: z.string().describe("6 位 A 股股票代码"),
    },
    async ({ code }) => {
      try {
        const m = await new BaoStockProvider().fetchMetrics(code.padStart(6, "0"));
        if (!m) return text(`BaoStock 未返回 ${code} 的数据。`);
        return text(JSON.stringify(m, null, 2));
      } catch (err) {
        return errorText(`BaoStock 调用失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  return server;
}

// ── Express router ────────────────────────────────────────────────────────────

const router = Router();

/**
 * POST /mcp  — MCP Streamable HTTP (stateless)
 * Accepts MCP JSON-RPC messages; responds with JSON or SSE stream.
 * Auth: Bearer <API-key>  (handled by dualAuth upstream in app.ts)
 */
router.post("/mcp", async (req, res): Promise<void> => {
  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
    res.on("finish", async () => {
      try { await transport.close(); } catch { /* ignore */ }
      try { await server.close(); } catch { /* ignore */ }
    });
  } catch (err) {
    logger.error({ err }, "MCP request failed");
    if (!res.headersSent) res.status(500).json({ error: "Internal MCP error" });
  }
});

/**
 * GET /mcp  — server info / capability card (no auth required in practice,
 * dualAuth is upstream so it is protected, but returns a human-readable summary).
 */
router.get("/mcp", (_req, res): void => {
  res.json({
    name: "PIRS Stock Data MCP Server",
    version: "1.0.0",
    transport: "streamable-http",
    endpoint: "POST /api/mcp",
    tools: [
      { name: "search_stocks",     description: "按代码/名称搜索 A 股（本地 DB）" },
      { name: "get_local_metrics", description: "读取本地 DB 中的股票指标（快）" },
      { name: "get_stock_data",    description: "拉取实时指标，source=auto/tushare/akshare/baostock" },
      { name: "fetch_tushare",     description: "Tushare Pro（需配置 Token）" },
      { name: "fetch_akshare",     description: "AKShare 免费数据" },
      { name: "fetch_baostock",    description: "BaoStock 免费数据" },
    ],
    auth: "Bearer <API-key>  (generate in Settings → API Keys)",
  });
});

export default router;
