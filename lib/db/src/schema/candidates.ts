import { pgTable, text, timestamp, real, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const candidatesTable = pgTable("candidates", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  market: text("market").notNull().default("主板"),
  industry: text("industry").notNull().default("未分类"),
  score: real("score"),
  peTtm: real("pe_ttm"),
  pb: real("pb"),
  roe: real("roe"),
  grossMargin: real("gross_margin"),
  revenueYoy: real("revenue_yoy"),
  marketCap: real("market_cap"),
  frameworkId: text("framework_id"),
  tags: text("tags").array().notNull().default([]),
  screenedAt: timestamp("screened_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertCandidateSchema = createInsertSchema(candidatesTable).omit({ screenedAt: true });
export type InsertCandidate = z.infer<typeof insertCandidateSchema>;
export type Candidate = typeof candidatesTable.$inferSelect;
