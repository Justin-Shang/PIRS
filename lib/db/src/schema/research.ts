import { pgTable, text, timestamp, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const researchReportsTable = pgTable("research_reports", {
  id: text("id").primaryKey(),
  code: text("code").notNull(),
  stockName: text("stock_name").notNull(),
  question: text("question").notNull(),
  status: text("status").notNull().default("queued"),
  frameworkId: text("framework_id"),
  triggeredBy: text("triggered_by").notNull().default("user"),
  summary: text("summary"),
  financials: jsonb("financials"),
  valuation: jsonb("valuation"),
  mdaAnalysis: text("mda_analysis"),
  industryAnalysis: text("industry_analysis"),
  competitionAnalysis: text("competition_analysis"),
  frameworkDiagnosis: jsonb("framework_diagnosis"),
  markdownReport: text("markdown_report"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

export const insertResearchSchema = createInsertSchema(researchReportsTable).omit({ createdAt: true });
export type InsertResearch = z.infer<typeof insertResearchSchema>;
export type ResearchReport = typeof researchReportsTable.$inferSelect;
