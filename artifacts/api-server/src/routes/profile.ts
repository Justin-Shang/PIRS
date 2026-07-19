import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { userProfileTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const router: IRouter = Router();

async function getOrCreateProfile() {
  const [profile] = await db.select().from(userProfileTable).where(eq(userProfileTable.id, "default"));
  if (!profile) {
    const [created] = await db
      .insert(userProfileTable)
      .values({ id: "default" })
      .returning();
    return created;
  }
  return profile;
}

function formatProfile(p: typeof userProfileTable.$inferSelect) {
  return {
    risk_preference: p.riskPreference,
    focus_industries: p.focusIndustries || [],
    holding_period: p.holdingPeriod,
    default_framework_id: p.defaultFrameworkId || null,
    bio: p.bio || null,
    updated_at: p.updatedAt.toISOString(),
  };
}

router.get("/profile", async (_req, res): Promise<void> => {
  const profile = await getOrCreateProfile();
  res.json(formatProfile(profile));
});

router.put("/profile", async (req, res): Promise<void> => {
  const { risk_preference, focus_industries, holding_period, default_framework_id, bio } = req.body;

  await getOrCreateProfile();

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (risk_preference != null) updates.riskPreference = risk_preference;
  if (focus_industries != null) updates.focusIndustries = focus_industries;
  if (holding_period != null) updates.holdingPeriod = holding_period;
  if (default_framework_id !== undefined) updates.defaultFrameworkId = default_framework_id;
  if (bio !== undefined) updates.bio = bio;

  const [updated] = await db
    .update(userProfileTable)
    .set(updates)
    .where(eq(userProfileTable.id, "default"))
    .returning();

  res.json(formatProfile(updated));
});

export default router;
