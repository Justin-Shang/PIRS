import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const wikiPushHistoryTable = pgTable("wiki_push_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  reportId: text("report_id").notNull(),
  reportTitle: text("report_title").notNull(),
  pushedBy: text("pushed_by").notNull().default("user"), // 'user' | 'hermes'
  pushedAt: timestamp("pushed_at", { withTimezone: true }).notNull().defaultNow(),
  status: text("status").notNull().default("success"), // 'success' | 'error'
  errorMessage: text("error_message"),
});

export type WikiPushHistory = typeof wikiPushHistoryTable.$inferSelect;
