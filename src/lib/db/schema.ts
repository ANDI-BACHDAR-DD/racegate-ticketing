import { bigint, boolean, integer, jsonb, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";

// The SQL migrations in supabase/migrations are the source of truth, including what Drizzle cannot express:
// the quota checks, the composite foreign keys and the row-level security policies.
export const racegate = pgSchema("racegate");

export const eventStatus = racegate.enum("event_status", ["DRAFT", "PUBLISHED", "CLOSED"]);
export const discountType = racegate.enum("discount_type", ["PERCENTAGE", "FIXED_IDR"]);
export const registrationStatus = racegate.enum("registration_status", ["PENDING_PAYMENT", "CONFIRMED", "EXPIRED", "CANCELLED"]);

export type EventStatus = (typeof eventStatus.enumValues)[number];
export type RegistrationStatus = (typeof registrationStatus.enumValues)[number];

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
// Rupiah fit comfortably in a JavaScript number, and the database caps every price far lower.
const rupiah = (name: string) => bigint(name, { mode: "number" });

export const profiles = racegate.table("profiles", {
  id: uuid("id").primaryKey(),
  email: text("email").notNull(),
  fullName: text("full_name").notNull(),
  demoResetAt: timestamp("demo_reset_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const events = racegate.table("events", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizerId: uuid("organizer_id").notNull(),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  location: text("location").notNull(),
  eventDate: timestamp("event_date", { withTimezone: true }).notNull(),
  description: text("description").notNull().default(""),
  bannerUrl: text("banner_url"),
  status: eventStatus("status").notNull().default("DRAFT"),
  timezone: text("timezone").notNull().default("Asia/Jakarta"),
  isDemo: boolean("is_demo").notNull().default(false),
  createdAt: createdAt(),
});

export const categories = racegate.table("race_categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull(),
  name: text("name").notNull(),
  bibPrefix: text("bib_prefix").notNull(),
  distanceKm: integer("distance_km").notNull(),
  elevationGainM: integer("elevation_gain_m").notNull().default(0),
  cutOffHours: integer("cut_off_hours").notNull(),
  totalQuota: integer("total_quota").notNull(),
  confirmedCount: integer("confirmed_count").notNull().default(0),
  regularPriceIdr: rupiah("regular_price_idr").notNull(),
  earlyBirdPriceIdr: rupiah("early_bird_price_idr").notNull(),
  earlyBirdQuota: integer("early_bird_quota").notNull().default(0),
  requiresQualifier: boolean("requires_qualifier").notNull().default(false),
  createdAt: createdAt(),
});

export const promoCodes = racegate.table("promo_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull(),
  code: text("code").notNull(),
  discountType: discountType("discount_type").notNull(),
  discountValue: rupiah("discount_value").notNull(),
  maxUses: integer("max_uses").notNull(),
  usedCount: integer("used_count").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: createdAt(),
});

export const registrations = racegate.table("registrations", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull(),
  categoryId: uuid("category_id").notNull(),
  promoCodeId: uuid("promo_code_id"),
  ticketCode: text("ticket_code").notNull().unique(),
  bibNumber: text("bib_number"),
  runnerName: text("runner_name"),
  runnerEmail: text("runner_email"),
  runnerPhone: text("runner_phone"),
  emergencyContactName: text("emergency_contact_name"),
  emergencyContactPhone: text("emergency_contact_phone"),
  bloodType: text("blood_type"),
  jerseySize: text("jersey_size"),
  qualifierUrl: text("qualifier_url"),
  amountPaidIdr: rupiah("amount_paid_idr").notNull(),
  earlyBird: boolean("early_bird").notNull().default(false),
  status: registrationStatus("status").notNull().default("PENDING_PAYMENT"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  qrToken: text("qr_token"),
  checkedInAt: timestamp("checked_in_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const webhookEvents = racegate.table("webhook_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  provider: text("provider").notNull().default("MIDTRANS"),
  externalTransactionId: text("external_transaction_id").notNull(),
  transactionStatus: text("transaction_status").notNull(),
  orderId: text("order_id").notNull(),
  payload: jsonb("payload").notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
});
