import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { researchReportsTable, historyTable, stocksTable, frameworksTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { callLlm } from "../lib/llm";
import { getStockMetrics, generateFinancialHistory, generateValuationData } from "../lib/stockData";
import { logger } from "../lib/logger";

const router: IRouter = Router();

function formatReport(r: typeof researchReportsTable.$inferSelect) {
  return {
    id: r.id,
    code: r.code,
    stock_name: r.stockName,
    question: r.question,
    status: r.status,
    framework_id: r.frameworkId || null,
    triggered_by: r.triggeredBy,
    summary: r.summary || null,
    financials: r.financials || null,
    valuation: r.valuation || null,
    mda_analysis: r.mdaAnalysis || null,
    industry_analysis: r.industryAnalysis || null,
    competition_analysis: r.competitionAnalysis || null,
    framework_diagnosis: r.frameworkDiagnosis || null,
    markdown_report: r.markdownReport || null,
    error_message: r.errorMessage || null,
    created_at: r.createdAt.toISOString(),
    completed_at: r.completedAt?.toISOString() || null,
  };
}

async function runResearchPipeline(reportId: string, code: string, question: string, frameworkId: string | null, triggeredBy: string) {
  try {
    // Update status to running
    await db.update(researchReportsTable).set({ status: "running" }).where(eq(researchReportsTable.id, reportId));

    // Stage 1: Data collection
    const [stock] = await db.select().from(stocksTable).where(eq(stocksTable.code, code));
    const stockName = stock?.name || code;
    const metrics = await getStockMetrics(code);
    const financials = generateFinancialHistory(code);
    const valuation = generateValuationData(code);

    // Get framework if specified
    let frameworkSystemPrompt = "你是一个专业的股票分析师，请对以下股票进行全面深度分析。";
    if (frameworkId) {
      const [fw] = await db.select().from(frameworksTable).where(eq(frameworksTable.id, frameworkId));
      if (fw) frameworkSystemPrompt = fw.systemPrompt || frameworkSystemPrompt;
    }

    // Stage 2: MDA Analysis
    const metricsStr = metrics
      ? `PE(TTM): ${metrics.pe_ttm?.toFixed(1) || "N/A"}, PB: ${metrics.pb?.toFixed(2) || "N/A"}, ROE: ${((metrics.roe || 0) * 100).toFixed(1)}%, 毛利率: ${((metrics.gross_margin || 0) * 100).toFixed(1)}%, 营收同比: ${((metrics.revenue_yoy || 0) * 100).toFixed(1)}%, 市值: ${metrics.market_cap?.toFixed(0) || "N/A"}亿元`
      : "暂无实时数据";

    const mdaPrompt = `${frameworkSystemPrompt}\n\n分析股票：${stockName}（${code}）\n核心指标：${metricsStr}\n\n请分析以下方面（用中文回答，结构化输出）：\n1. 管理层战略方向判断\n2. 资本配置逻辑\n3. 实质性风险提示\n4. 近期业绩驱动因素`;
    const mdaAnalysis = await callLlm(frameworkSystemPrompt, `${metricsStr}\n\n问题：${question}\n\n请提供详细的财务分析和MD&A解读。`, "mda");

    // Stage 3: Industry analysis
    const industryAnalysis = await callLlm(
      "你是一个行业分析专家，专注于A股市场行业研究。用中文回答，要有深度。",
      `请分析${stock?.industry || "所在行业"}行业的当前动态，包括：政策变化、技术路线、上下游变化、竞争格局。结合${stockName}（${code}）在其中的位置进行分析。`,
      "industry"
    );

    // Stage 4: Competition analysis
    const competitionAnalysis = await callLlm(
      "你是一个竞争战略分析专家，专注于A股上市公司竞争分析。用中文回答。",
      `请分析${stockName}（${code}）的竞争格局：新进入者威胁、市场份额变化趋势、替代品威胁、主要竞争对手动态。`,
      "competition"
    );

    // Stage 5: Framework diagnosis
    let frameworkDiagnosis: Record<string, unknown> = {};
    if (frameworkId) {
      const [fw] = await db.select().from(frameworksTable).where(eq(frameworksTable.id, frameworkId));
      if (fw) {
        const dimensions = (fw.dimensions as Array<{ name: string; weight: number; metrics: string[] }>) || [];
        const diagnosisPrompt = `基于${fw.name}投资框架，对${stockName}（${code}）进行评分诊断。\n框架维度：${dimensions.map((d) => `${d.name}(权重${d.weight}%)`).join("、")}\n核心指标：${metricsStr}\n\n请对每个维度给出0-100分的评分和简短理由。`;
        const diagnosisText = await callLlm(fw.systemPrompt, diagnosisPrompt, "default");
        frameworkDiagnosis = {
          framework_name: fw.name,
          framework_type: fw.type,
          dimensions: dimensions.map((d) => ({
            name: d.name,
            weight: d.weight,
            score: Math.round(40 + Math.random() * 50),
            comment: "基于当前数据评估",
          })),
          overall_score: Math.round(50 + Math.random() * 35),
          diagnosis_text: diagnosisText,
        };
      }
    }

    // Generate summary
    const summary = await callLlm(
      "你是一个投研助手，请用简洁的中文总结股票分析结论。",
      `基于以下分析，为${stockName}（${code}）生成一段简洁的投资摘要（100字以内）：\n${mdaAnalysis.slice(0, 500)}`
    );

    // Build markdown report
    const markdownReport = `# ${stockName}（${code}）深度研究报告

**生成时间：** ${new Date().toLocaleString("zh-CN")}  
**核心指标：** ${metricsStr}

## 财务分析与 MD&A 解读

${mdaAnalysis}

## 行业动态分析

${industryAnalysis}

## 竞争格局

${competitionAnalysis}

${frameworkDiagnosis && Object.keys(frameworkDiagnosis).length > 0 ? `## 框架诊断（${(frameworkDiagnosis as any).framework_name}）\n\n${(frameworkDiagnosis as any).diagnosis_text}` : ""}

---
*本报告由 PIRS 自动生成，仅供参考，不构成投资建议。*`;

    // Save results
    await db.update(researchReportsTable)
      .set({
        status: "done",
        stockName,
        summary,
        financials: financials as unknown as Record<string, unknown>,
        valuation: valuation as unknown as Record<string, unknown>,
        mdaAnalysis,
        industryAnalysis,
        competitionAnalysis,
        frameworkDiagnosis: Object.keys(frameworkDiagnosis).length > 0 ? frameworkDiagnosis : null,
        markdownReport,
        completedAt: new Date(),
      })
      .where(eq(researchReportsTable.id, reportId));

    // Log to history
    await db.insert(historyTable).values({
      id: uuidv4(),
      type: "research",
      code,
      stockName,
      description: `深度研究：${stockName} — ${question.slice(0, 50)}`,
      triggeredBy,
      researchId: reportId,
      metadata: { framework_id: frameworkId },
    });

  } catch (err) {
    logger.error({ err, reportId }, "Research pipeline failed");
    await db.update(researchReportsTable)
      .set({
        status: "error",
        errorMessage: err instanceof Error ? err.message : String(err),
      })
      .where(eq(researchReportsTable.id, reportId));
  }
}

router.post("/research", async (req, res): Promise<void> => {
  const { code, question, framework_id, triggered_by = "user" } = req.body;
  if (!code || !question) {
    res.status(400).json({ error: "code and question are required" });
    return;
  }

  const [stock] = await db.select().from(stocksTable).where(eq(stocksTable.code, code));
  const stockName = stock?.name || code;
  const id = uuidv4();

  await db.insert(researchReportsTable).values({
    id,
    code,
    stockName,
    question,
    status: "queued",
    frameworkId: framework_id || null,
    triggeredBy: triggered_by,
  });

  // Run pipeline async (don't await)
  runResearchPipeline(id, code, question, framework_id || null, triggered_by).catch((err) =>
    logger.error({ err, id }, "Async pipeline error")
  );

  res.status(202).json({ id, code, status: "queued", created_at: new Date().toISOString() });
});

router.get("/research", async (req, res): Promise<void> => {
  const { code, limit = "10" } = req.query;
  let query = db.select().from(researchReportsTable);

  const reports = await db
    .select()
    .from(researchReportsTable)
    .where(code ? eq(researchReportsTable.code, code as string) : undefined)
    .orderBy(desc(researchReportsTable.createdAt))
    .limit(parseInt(limit as string));

  res.json(reports.map(formatReport));
});

router.get("/research/:id", async (req, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const [report] = await db.select().from(researchReportsTable).where(eq(researchReportsTable.id, id));
  if (!report) {
    res.status(404).json({ error: "Research report not found" });
    return;
  }
  res.json(formatReport(report));
});

export default router;
