import { pgTable, text, timestamp, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const alertsTable = pgTable("alerts", {
  id: text("id").primaryKey(),
  code: text("code").notNull(),
  stockName: text("stock_name").notNull(),
  level: text("level").notNull().default("blue"),
  signalType: text("signal_type").notNull(),
  description: text("description").notNull(),
  source: text("source").notNull().default("system"),
  isRead: boolean("is_read").notNull().default(false),
  needsResearch: boolean("needs_research").notNull().default(false),
  pushedByAgent: boolean("pushed_by_agent").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  readAt: timestamp("read_at", { withTimezone: true }),
});

export const insertAlertSchema = createInsertSchema(alertsTable).omit({ createdAt: true });
export type InsertAlert = z.infer<typeof insertAlertSchema>;
export type Alert = typeof alertsTable.$inferSelect;
