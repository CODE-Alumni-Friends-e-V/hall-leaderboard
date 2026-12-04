import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import type { AvatarOptions } from "@/lib/avatar";

/** Every place a metric can come from. Also the `source` column's value set. */
export const SOURCES = ["google", "whoop", "apple"] as const;
export type Source = (typeof SOURCES)[number];

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull(),
  /**
   * What other people see: the first name, from the provider's
   * given name at sign-in, or the display name's first word. Editable on /me.
   * Null on rows written before it existed; readers then use the first word.
   */
  firstName: text("first_name"),
  /**
   * Set when the first name is a guess the member should confirm, e.g. the
   * display name looks family name first. /me asks; saving the form clears it.
   */
  firstNameCheck: boolean("first_name_check").notNull().default(false),
  avatarEmoji: text("avatar_emoji").notNull().default("🐣"),
  // Explicit portrait picks from the character builder. Null = seeded portrait.
  avatarOptions: jsonb("avatar_options").$type<AvatarOptions>(),
  // Legacy: superseded by `identities`. Kept nullable so old rows survive the
  // migration; dropped once nothing reads it.
  googleUserId: text("google_user_id").unique(),
  /**
   * Which device wins when two of them report the same day. Null = fall back to
   * connection order. Mirrors how Apple Health resolves competing sources.
   */
  primarySource: text("primary_source").$type<Source>(),
  // No longer read or written (Age Defied was removed); pending deletion.
  birthDate: date("birth_date"),
  /**
   * Supabase Auth user id (UUID) of the verified university Google account.
   * The account anchor: sign in with CODE finds this row from any device.
   * The email itself lives only in Supabase Auth, never in our tables.
   * Null on members who joined before university sign-in existed.
   */
  authId: text("auth_id").unique(),
  /** Can rename, hide and remove members from /admin. Set by hand for the first one. */
  isAdmin: boolean("is_admin").notNull().default(false),
  /**
   * Shown on the TV, the boards and the Hall (joining is being
   * displayed). Admin-only switch for hiding someone without deleting them;
   * a hidden member still sees everything on their own page.
   */
  publicDisplay: boolean("public_display").notNull().default(true),
  publicDisplayAt: timestamp("public_display_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Revocable app sessions; never exposed through Supabase's Data API. */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => ({
    byUser: index("sessions_user_id_idx").on(t.userId),
    byExpiry: index("sessions_expires_at_idx").on(t.expiresAt),
  }),
);

/**
 * One row per (provider, provider account) a user has connected. Sign-in is
 * find-or-create against this table, so any provider can be the login — and a
 * user can hold several.
 */
export const identities = pgTable(
  "identities",
  {
    provider: text("provider").$type<Source>().notNull(),
    providerUserId: text("provider_user_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.provider, t.providerUserId] }),
    byUser: index("identities_user_id_idx").on(t.userId),
  }),
);

export const oauthTokens = pgTable(
  "oauth_tokens",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").$type<Source>().notNull().default("google"),
    // AES-256-GCM encrypted at rest (see lib/crypto.ts)
    refreshToken: text("refresh_token").notNull(),
    accessToken: text("access_token"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    grantedScopes: text("granted_scopes").array().notNull().default([]),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * Set by a provider webhook to say "this member has something new".
     * WHOOP expects a 2XX within about a second, which is far less than a sync
     * takes, so the webhook raises this flag, answers, and pulls straight after
     * the answer. Whichever run claims the connection clears it as it claims
     * (lib/sync.ts claimConnections), so a webhook that arrives while another
     * run holds the connection is picked up by the next run. A pull cut short
     * after claiming is not flagged again: it waits for the lease to expire and
     * then for the next due poll, webhook or daily full sync.
     */
    syncRequestedAt: timestamp("sync_requested_at", { withTimezone: true }),
    /** Every attempt, success or failure. "Last tried" as distinct from "last data". */
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    /** Why the last attempt failed, or null when it succeeded. */
    lastSyncError: text("last_sync_error"),
    /**
     * Held by the run currently syncing this connection. Claimed with one
     * conditional update (lib/sync.ts claimConnections) so overlapping runs
     * never refresh the same token twice; cleared when the attempt is
     * recorded, and reclaimable once it has expired.
     */
    syncLeaseUntil: timestamp("sync_lease_until", { withTimezone: true }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.provider] }),
    // The nudge looks for outstanding webhook requests on every call.
    requested: index("oauth_tokens_sync_requested_idx").on(t.syncRequestedAt).where(sql`sync_requested_at is not null`),
  }),
);

/**
 * Push-only providers (Apple) authenticate with a bearer token instead of OAuth.
 * Only the hash is stored — the token itself is shown once, at pairing.
 */
export const applePairings = pgTable(
  "apple_pairings",
  {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Short code the phone types once to claim its token. Single use. */
  pairCode: text("pair_code").unique(),
  pairCodeExpiresAt: timestamp("pair_code_expires_at", { withTimezone: true }),
  /**
   * SHA-256 of the bearer token, set when the code is redeemed. The raw token
   * is returned exactly once, to the phone, and never stored.
   */
  tokenHash: text("token_hash").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** Last successful ingest — drives the "data is arriving" check on setup. */
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  /** Not used yet: nothing sets or checks it, so tokens do not expire. */
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (t) => ({ byUser: index("apple_pairings_user_id_idx").on(t.userId) }),
);

export const dailyMetrics = pgTable(
  "daily_metrics",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    /** Which device wrote this row. One row per source per day; see resolveRows(). */
    source: text("source").$type<Source>().notNull().default("google"),
    steps: integer("steps"),
    activeZoneMinutes: integer("active_zone_minutes"),
    /**
     * Zone-weighted daily cardio load — the input to the unified day strain
     * (see dayStrain() in lib/scores/strain.ts). Each provider writes its own:
     * Fitbit from the per-zone AZM split, WHOOP by inverting its native day
     * strain (exact round-trip), Apple from exercise minutes. Null on rows
     * synced before this column existed; readers fall back to AZM.
     */
    dayLoad: real("day_load"),
    /**
     * The raw per-zone minutes behind dayLoad, where the provider has them
     * (Fitbit only, today). Kept so the zone weights can be recalibrated
     * later without re-fetching history.
     */
    zoneFatBurnMinutes: integer("zone_fat_burn_minutes"),
    zoneCardioMinutes: integer("zone_cardio_minutes"),
    zonePeakMinutes: integer("zone_peak_minutes"),
    restingHeartRate: integer("resting_heart_rate"),
    sleepMinutes: integer("sleep_minutes"),
    sleepEfficiency: real("sleep_efficiency"),
    deepMinutes: integer("deep_minutes"),
    remMinutes: integer("rem_minutes"),
    /**
     * RMSSD, milliseconds. Fitbit and WHOOP both report this metric.
     * Apple reports SDNN instead — a different measurement on a different
     * scale — so it lives in its own column and is NEVER written here.
     */
    hrvDailyRmssd: real("hrv_daily_rmssd"),
    /** SDNN, milliseconds. Apple Watch only. Not comparable to RMSSD. */
    hrvSdnn: real("hrv_sdnn"),
    breathingRate: real("breathing_rate"),
    vo2maxEstimate: real("vo2max_estimate"),
    /** WHOOP's own 0–21 day strain. Shown on /me; never used for group ranking. */
    strainNative: real("strain_native"),
    /** WHOOP's own 0–100 recovery. Shown on /me; never used for group ranking. */
    recoveryNative: integer("recovery_native"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.date, t.source] }) }),
);

/**
 * Retired with the weekly crowns. The table and
 * its migration stay so no deployment needs a destructive migration; nothing
 * reads or writes it.
 */
export const weeklyHonors = pgTable(
  "weekly_honors",
  {
    weekStart: date("week_start").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    points: integer("points").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ byUser: index("weekly_honors_user_id_idx").on(t.userId) }),
);

export type User = typeof users.$inferSelect;
export type Identity = typeof identities.$inferSelect;
export type OauthTokenRow = typeof oauthTokens.$inferSelect;
export type DailyMetricRow = typeof dailyMetrics.$inferSelect;
export type ApplePairing = typeof applePairings.$inferSelect;
export type WeeklyHonorRow = typeof weeklyHonors.$inferSelect;
