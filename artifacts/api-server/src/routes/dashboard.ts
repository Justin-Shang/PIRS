import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { watchlistTable, alertsTable, candidatesTable, researchReportsTable } from "@workspace/db";
import { eq, sql, desc, and } from "drizzle-orm";

const router: IRouter = Router();

router.get("/dashboard", async (_req, res): Promise<void> => {
  const [watchlistCount] = await db
    .select({ count: sql<number>`cast(count(*) as int)` })
    .from(watchlistTable);
  const [candidateCount] = await db
    .select({ count: sql<number>`cast(count(*) as int)` })
    .from(candidatesTable);

  const alerts = await db
    .select()
    .from(alertsTable)
    .orderBy(desc(alertsTable.createdAt))
    .limit(50);

  const unreadCount = alerts.filter((a) => !a.isRead).length;
  const alertSummary = {
    red: alerts.filter((a) => a.level === "red").length,
    yellow: alerts.filter((a) => a.level === "yellow").length,
    blue: alerts.filter((a) => a.level === "blue").length,
  };

  const watchlist = await db.select().from(watchlistTable);
  const watchlistByStatus = {
    improving: watchlist.filter((w) => w.status === "improving").length,
    stable: watchlist.filter((w) => w.status === "stable").length,
    deteriorating: watchlist.filter((w) => w.status === "deteriorating").length,
  };

  const recentResearch = await db
    .select()
    .from(researchReportsTable)
    .orderBy(desc(researchReportsTable.createdAt))
    .limit(5);

  const agentPushesToday = alerts.filter((a) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return a.pushedByAgent && new Date(a.createdAt) >= today;
  }).length;

  res.json({
    watchlist_count: watchlistCount?.count ?? 0,
    candidate_count: candidateCount?.count ?? 0,
    unread_alert_count: unreadCount,
    alert_summary: alertSummary,
    recent_alerts: alerts.slice(0, 10).map(formatAlert),
    watchlist_by_status: watchlistByStatus,
    recent_research: recentResearch.map(formatResearch),
    agent_pushes_today: agentPushesToday,
  });
});

function formatAlert(a: typeof alertsTable.$inferSelect) {
  return {
    id: a.id,
    code: a.code,
    stock_name: a.stockName,
    level: a.level,
    signal_type: a.signalType,
    description: a.description,
    source: a.source,
    is_read: a.isRead,
    needs_research: a.needsResearch,
    pushed_by_agent: a.pushedByAgent,
    created_at: a.createdAt.toISOString(),
    read_at: a.readAt?.toISOString() || null,
  };
}

function formatResearch(r: typeof researchReportsTable.$inferSelect) {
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

export default router;
export { formatAlert, formatResearch };
