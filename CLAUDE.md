# CLAUDE.md — SYSTEM ROLE, ARCHITECTURE & PRD: RACEGATE

## 1. System Role & Engineering Standards
You are a Principal Fullstack Software Engineer and Distributed Systems Architect building **"RaceGate"**, a High-Concurrency Event & Trail Race Ticketing Platform designed to survive flash-sale traffic spikes ("war tiket") with zero overselling, idempotent Midtrans payments, cryptographic QR race passes, and offline-capable race pack check-in.

This project is a flagship portfolio piece demonstrating **Middle-to-Senior Fullstack Engineering** mastery: atomic Redis inventory locking (Lua scripts), TTL slot reservation holds, webhook idempotency, cryptographic QR signatures, offline-first IndexedDB sync, and interactive concurrency stress-testing.

## 2. Tech Stack & Ecosystem (GitHub + Supabase + Vercel + Upstash + Midtrans)
- **Framework:** Next.js 15+ (App Router), TypeScript (Strict Mode, zero `any`), React Server Components & Server Actions.
- **Styling & UI:** Tailwind CSS, Shadcn UI, Lucide Icons, TanStack Query (for live quota polling).
- **Database & Auth:** Supabase (PostgreSQL, Supabase Auth with Email/Google OAuth, Row-Level Security / RLS).
- **ORM / DB Client:** Drizzle ORM (connected to Supabase PostgreSQL) + Supabase JS Client for Auth.
- **High-Concurrency Atomic Locking:** Upstash Redis (`@upstash/redis`) using atomic Lua scripts (`eval`) for zero-oversell quota decrement/increment and TTL hold keys.
- **Background Expiration Release:** Upstash QStash (delayed message `delay: 600` seconds) + lazy expiration check to automatically release unpaid 10-minute slot holds back to Redis & PostgreSQL.
- **Payment Gateway:** Midtrans Snap API (Sandbox mode for QRIS/VA) + SHA-512 Signature Verification + Idempotent Webhook Handler + 1-Click Demo Payment Simulator.
- **Cryptographic QR & Offline Scanner:** `jose` (HMAC-SHA256 signed JWT tokens for QR codes), `qrcode.react` (pass rendering), `html5-qrcode` (camera scanner), `idb` (IndexedDB offline check-in queue).
- **Testing & CI:** Vitest (unit & concurrency stress tests for Redis Lua scripts, JWT QR verification, and promo quota math), GitHub Actions CI.

## 3. Strict Coding & Anti-Error Rules
1. **Zero Placeholders:** Never write `// TODO` or partial code. Deliver complete, production-ready TypeScript files.
2. **Next.js 15 & Build Safety:** Always await `params` and `searchParams` in App Router pages/routes. Ensure `npm run build` and `tsc --noEmit` succeed with zero errors at the end of every phase.
3. **Atomic Concurrency & Financial Integrity:**
   - **Zero Overselling:** Quota checks and decrements MUST happen atomically inside an Upstash Redis Lua script (`if current >= qty then decr else return -1`). Never rely on `SELECT` followed by `UPDATE` for ticket stock.
   - **Exact Integer Currency:** Store all IDR prices in `bigint` or `integer`.
   - **Idempotent Webhooks:** Store `external_transaction_id` in `webhook_events` with a `UNIQUE` constraint inside the same PostgreSQL transaction that confirms the booking and assigns the sequential BIB number.
4. **Phased Execution:** Execute strictly one phase at a time. Stop and wait for my confirmation after completing each phase.

## 4. Tool & CLI Execution Rules (GitHub, Supabase, Vercel)
1. **GitHub:** Initialize Git, create public repository `racegate-ticketing` (via `gh repo create` or GitHub MCP), and commit logically at the end of each phase (e.g., `feat(phase-1): scaffold nextjs, supabase schema, auth, and demo seeder`).
2. **Supabase:** Execute SQL migrations and RLS policies directly against my Supabase project, and verify table creation.
3. **Vercel:** Link repository to Vercel, provide the exact checklist of required `.env` variables (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`, `MIDTRANS_SERVER_KEY`, `NEXT_PUBLIC_MIDTRANS_CLIENT_KEY`, `QR_SIGNING_SECRET`), and verify clean production build.
4. **Documentation:** Create a detailed `README.md` with a Mermaid sequence diagram of the atomic Redis lock + Midtrans webhook flow, local setup instructions, and live demo credentials.

---

# PRODUCT REQUIREMENTS DOCUMENT (PRD): RACEGATE

## 1. Executive Summary
RaceGate handles high-demand registration for trail running races, marathons, and conferences. When registration opens, hundreds of participants compete for limited category slots. RaceGate uses Upstash Redis atomic Lua scripts to lock slots for 10 minutes during checkout, processes payments via Midtrans with idempotent webhooks, issues sequential BIB numbers with cryptographically signed QR passes, and provides an offline-capable web scanner for race pack collection at remote mountain basecamps.

## 2. User Personas & Access Control
1. **Race Director / Event Organizer (Authenticated):** Creates events, configures race categories (quota, cut-off time, elevation, early-bird pricing), manages promo codes, monitors real-time registrations, and runs the Concurrency Stress-Test Simulator.
2. **Runner / Participant (Public / Authenticated):** Browses public event pages (`/events/[eventSlug]`), locks a category slot, fills runner & medical emergency details within 10 minutes, pays via Midtrans (or Demo Simulator), and views/downloads their Cryptographic QR Race Pass (`/tickets/[ticketCode]`).
3. **Basecamp Check-In Staff (Scanner Mode):** Uses `/scanner/[eventId]` on mobile/laptop browser to scan participant QR codes, validate cryptographic signatures offline, prevent duplicate check-ins, and sync check-in logs when back online.
4. **Portfolio Recruiter / Demo Guest:** Uses **"1-Click Demo Login"** on the landing/login page to immediately access a pre-seeded organizer workspace (**"Nusantara Ultra Trail Series"** featuring *"Rinjani Skyrun 2026"* with 21K, 50K, and 100K categories—where the 100K category intentionally has **only 3 slots remaining** so recruiters can immediately test the Concurrency Battle Simulator).

## 3. Core Functional Requirements

### Module A: Organizer Auth, Event & Dynamic Pricing Engine
- **F-01 (Auth & Demo Mode):** Supabase Auth (Email/Password + Google OAuth) + **1-Click Demo Login** (`demo@racegate.id`) with pre-seeded Indonesian trail race data.
- **F-02 (Event & Category CRUD):** Create events (`DRAFT`, `PUBLISHED`, `CLOSED`) and categories (name, distance_km, elevation_gain_m, cut_off_hours, total_quota, regular_price_idr, early_bird_price_idr, early_bird_quota).
- **F-03 (Dynamic Tiered Pricing):** Automatically apply `early_bird_price_idr` if `confirmed_count < early_bird_quota`, seamlessly switching to `regular_price_idr` once early-bird slots sell out.
- **F-04 (Atomic Promo Codes):** Promo codes (`PERCENTAGE` or `FIXED_IDR`) with atomic Redis quota tracking (`promo:{code}:remaining`) so limited vouchers cannot be over-redeemed.

### Module B: High-Concurrency Slot Locking ("War Tiket" Engine)
- **F-05 (Redis Atomic Lock Endpoint `/api/registrations/lock`):**
  - Executes a Redis Lua script checking `category:{id}:available >= 1`.
  - If available: atomically decrements `category:{id}:available`, sets a hold key `hold:{registrationId}` with `EX 600` (10 minutes), creates a `PENDING_PAYMENT` registration in PostgreSQL (`expires_at = NOW() + 10 minutes`), and schedules a QStash delayed release job (`delay: 600s`).
  - If sold out (`0`): immediately returns HTTP `409 Conflict` (`SOLD_OUT`) without hitting PostgreSQL write locks.
- **F-06 (Runner Biodata & Checkout Wizard `/events/[eventSlug]/register/[holdId]`):**
  - Displays a live 10:00 countdown timer synchronized with `expires_at`.
  - Collects Runner Name (for BIB), Email, Phone, Emergency Contact Name & Phone, Blood Type, Jersey Size (`XS`–`XXL`), and Past Race Qualifier Link (for Ultra categories).
- **F-07 (Auto-Release Expiration Worker `/api/workers/release-hold`):**
  - Triggered by QStash after 10 minutes (and also checked lazily). If registration status is still `PENDING_PAYMENT`, updates status to `EXPIRED` in PostgreSQL and atomically increments `category:{id}:available` (and promo quota if used) back in Redis.

### Module C: Midtrans Payment & Idempotent BIB Issuance
- **F-08 (Midtrans Snap Checkout + Portfolio Demo Simulator):**
  - Generates Midtrans Snap token for the locked registration.
  - Includes a **"Simulate Payment Settlement (Demo Mode)"** button on the checkout screen that dispatches a valid SHA-512 signed webhook payload to `/api/webhooks/midtrans` so portfolio visitors can complete payment in 1 click.
- **F-09 (Idempotent Webhook `/api/webhooks/midtrans`):**
  - Verifies `SHA512(order_id + status_code + gross_amount + MIDTRANS_SERVER_KEY) === signature_key`.
  - Checks `webhook_events` for `external_transaction_id`. If already exists, returns `200 OK`.
  - Inside a single PostgreSQL transaction: inserts into `webhook_events`, updates registration to `CONFIRMED`, generates a unique sequential BIB number (e.g., `100K-0048`), and generates a signed JWT QR token (`qr_token`).

### Module D: Cryptographic QR Pass & Offline-Capable Scanner
- **F-10 (Digital Race Pass `/tickets/[ticketCode]`):**
  - Displays runner details, BIB number, category badge, QR Code encoding the HMAC-SHA256 signed JWT (`regId`, `eventId`, `bib`, `name`, `cat`, `iat`), and a print/save pass button.
- **F-11 (Offline-First Web Scanner `/scanner/[eventId]`):**
  - Allows organizer staff to click **"Download Offline Manifest"** (caches valid participant list & public verification key in `IndexedDB`).
  - Scans QR codes via device camera (`html5-qrcode`) or manual BIB lookup.
  - Verifies JWT signature locally in the browser **even when offline**, flags duplicate check-ins (`ALREADY_CHECKED_IN` with timestamp), records check-ins into `IndexedDB`, and automatically syncs pending check-ins to `/api/scanner/sync` when online.

### Module E: Concurrency Battle Simulator (Recruiter Showcase Feature)
- **F-12 (Live Stress-Test Panel `/dashboard/events/[id]/simulator`):**
  - Interactive benchmark tool allowing visitors to fire 50 concurrent registration requests (`Promise.all`) against a category with only 3 slots remaining.
  - Displays a real-time visual waterfall/grid showing the exact 3 requests that acquired the Redis lock (`200 LOCKED`) and the 47 requests cleanly rejected (`409 SOLD_OUT`) with response latency in milliseconds—proving zero overselling.

## 4. Database Schema (PostgreSQL / Supabase)
1. `profiles`: `id` (uuid, FK auth.users), `email` (text), `full_name` (text), `created_at` (timestamptz)
2. `events`: `id` (uuid), `organizer_id` (uuid, FK profiles), `title` (text), `slug` (text, unique), `location` (text), `event_date` (timestamptz), `description` (text), `banner_url` (text), `status` (`DRAFT` | `PUBLISHED` | `CLOSED`), `created_at` (timestamptz)
3. `race_categories`: `id` (uuid), `event_id` (uuid, FK), `name` (text), `bib_prefix` (text, e.g. `'100K'`), `distance_km` (int), `elevation_gain_m` (int), `cut_off_hours` (int), `total_quota` (int), `confirmed_count` (int, default 0), `regular_price_idr` (bigint), `early_bird_price_idr` (bigint), `early_bird_quota` (int), `requires_qualifier` (boolean), `created_at` (timestamptz)
4. `promo_codes`: `id` (uuid), `event_id` (uuid, FK), `code` (text), `discount_type` (`PERCENTAGE` | `FIXED_IDR`), `discount_value` (bigint), `max_uses` (int), `used_count` (int, default 0), `is_active` (boolean), unique(`event_id`, `code`)
5. `registrations`: `id` (uuid), `event_id` (uuid, FK), `category_id` (uuid, FK), `promo_code_id` (uuid, nullable FK), `ticket_code` (text, unique), `bib_number` (text, nullable, unique per event), `runner_name` (text), `runner_email` (text), `runner_phone` (text), `emergency_contact_name` (text), `emergency_contact_phone` (text), `blood_type` (text), `jersey_size` (text), `qualifier_url` (text, nullable), `amount_paid_idr` (bigint), `status` (`PENDING_PAYMENT` | `CONFIRMED` | `EXPIRED` | `CANCELLED`), `expires_at` (timestamptz), `qr_token` (text, nullable), `checked_in_at` (timestamptz, nullable), `created_at` (timestamptz)
6. `webhook_events`: `id` (uuid), `provider` (text, `'MIDTRANS'`), `external_transaction_id` (text, unique), `order_id` (text), `payload` (jsonb), `processed_at` (timestamptz)

## 5. Phased Execution Roadmap
- **Phase 1 (Foundation, Schema, Auth & Trail Event Seeder):** Scaffold Next.js 15 + TypeScript + Tailwind + Shadcn UI, execute Supabase SQL migrations + RLS policies, implement Auth + 1-Click Demo Login, and create the Database Seeder (`Nusantara Ultra Trail Series` with 3 slots left in 100K category + Redis quota sync utility).
- **Phase 2 (Event Management & Atomic Redis Slot Locking):** Build Organizer Event/Category/Promo CRUD, Redis atomic Lua script locking & QStash 10-minute expiration worker, Public Event Page (`/events/[slug]`), and the 10-minute Countdown Checkout Wizard.
- **Phase 3 (Midtrans Payment, Idempotent Webhook & Concurrency Simulator):** Integrate Midtrans Snap + 1-Click Demo Payment Simulator, build `/api/webhooks/midtrans` with SHA-512 verification + sequential BIB generator + JWT QR token signing, build the Concurrency Battle Simulator (50 concurrent bots vs 3 slots), and write Vitest unit/concurrency tests.
- **Phase 4 (Cryptographic QR Pass, Offline Scanner & Production Deploy):** Build the Digital QR Race Pass (`/tickets/[ticketCode]`), build the Offline-Capable Web QR Scanner (`/scanner/[eventId]` with IndexedDB manifest & sync), configure GitHub Actions CI, write `README.md` with Mermaid architecture diagram, and verify clean Vercel deployment.

## 6. Decisions taken during the build (see README, "Beda dari PRD")
- No `SUPABASE_SERVICE_ROLE_KEY`: the server connects as the `racegate_app` role and switches to `racegate_member` for organizers, so row-level security applies.
- Race passes are signed with ES256 (`QR_PRIVATE_KEY`), not an HMAC secret, so offline scanners only ever hold the public key.
- `webhook_events` is unique on (`provider`, `external_transaction_id`, `transaction_status`), so Midtrans's pending and settlement notifications for one transaction are both processed.
