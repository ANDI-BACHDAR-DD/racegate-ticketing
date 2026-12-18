-- RaceGate lives in its own schemas, next to other apps in the same Supabase project.
-- Money is whole rupiah in bigint. Quotas are enforced twice: Redis decides who gets a slot during a flash sale, and
-- the checks below make sure PostgreSQL can never record more confirmed runners than a category has places.

create schema racegate;
create schema racegate_private;

create type racegate.event_status        as enum ('DRAFT', 'PUBLISHED', 'CLOSED');
create type racegate.discount_type       as enum ('PERCENTAGE', 'FIXED_IDR');
create type racegate.registration_status as enum ('PENDING_PAYMENT', 'CONFIRMED', 'EXPIRED', 'CANCELLED');

create table racegate.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  email         text not null check (email = lower(email) and char_length(email) <= 254),
  full_name     text not null check (char_length(full_name) between 1 and 80),
  -- Set only on the shared demo account: when its events were last rebuilt.
  demo_reset_at timestamptz,
  created_at    timestamptz not null default now()
);

create table racegate.events (
  id           uuid primary key default gen_random_uuid(),
  -- Restrict: an organizer with paid registrations is never removed by accident.
  organizer_id uuid not null references racegate.profiles (id) on delete restrict,
  title        text not null check (char_length(title) between 3 and 120),
  -- The public page lives at /events/{slug}.
  slug         text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  location     text not null check (char_length(location) between 2 and 160),
  event_date   timestamptz not null,
  description  text not null default '' check (char_length(description) <= 5000),
  banner_url   text check (banner_url ~ '^https://' and char_length(banner_url) <= 500),
  status       racegate.event_status not null default 'DRAFT',
  is_demo      boolean not null default false,
  created_at   timestamptz not null default now()
);
create index events_organizer on racegate.events (organizer_id);

create table racegate.race_categories (
  id                   uuid primary key default gen_random_uuid(),
  event_id             uuid not null references racegate.events (id) on delete cascade,
  name                 text not null check (char_length(name) between 2 and 80),
  -- BIB numbers read {prefix}-{4 digits}, e.g. 100K-0042.
  bib_prefix           text not null check (bib_prefix ~ '^[A-Z0-9]{1,6}$'),
  distance_km          integer not null check (distance_km between 1 and 500),
  elevation_gain_m     integer not null default 0 check (elevation_gain_m between 0 and 20000),
  cut_off_hours        integer not null check (cut_off_hours between 1 and 200),
  total_quota          integer not null check (total_quota between 1 and 9999),
  -- Raised by one, row-locked, each time a payment settles. Its new value is the runner's BIB sequence number.
  confirmed_count      integer not null default 0,
  regular_price_idr    bigint not null check (regular_price_idr between 0 and 100000000),
  early_bird_price_idr bigint not null check (early_bird_price_idr between 0 and 100000000),
  early_bird_quota     integer not null default 0,
  requires_qualifier   boolean not null default false,
  created_at           timestamptz not null default now(),
  -- The last line of defence against overselling, whatever happens in Redis.
  check (confirmed_count between 0 and total_quota),
  check (early_bird_quota between 0 and total_quota),
  check (early_bird_price_idr <= regular_price_idr),
  unique (event_id, bib_prefix),
  -- Lets registrations point at (category, event) together, so a registration can never mix two events.
  unique (id, event_id)
);

create table racegate.promo_codes (
  id             uuid primary key default gen_random_uuid(),
  event_id       uuid not null references racegate.events (id) on delete cascade,
  code           text not null check (code ~ '^[A-Z0-9]{3,20}$'),
  discount_type  racegate.discount_type not null,
  discount_value bigint not null check (discount_value > 0),
  max_uses       integer not null check (max_uses between 1 and 100000),
  used_count     integer not null default 0,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  check (used_count between 0 and max_uses),
  check (discount_type <> 'PERCENTAGE' or discount_value between 1 and 100),
  unique (event_id, code),
  unique (id, event_id)
);

create table racegate.registrations (
  id                      uuid primary key default gen_random_uuid(),
  event_id                uuid not null references racegate.events (id) on delete cascade,
  category_id             uuid not null,
  promo_code_id           uuid,
  -- Printed on the pass and used as the Midtrans order id. Random, so ticket URLs cannot be guessed.
  ticket_code             text not null unique check (ticket_code ~ '^RG-[A-Z0-9]{10}$'),
  bib_number              text check (bib_number ~ '^[A-Z0-9]{1,6}-[0-9]{4}$'),
  -- The runner fills these in during the 10-minute hold, so they may be empty until the registration is confirmed.
  runner_name             text check (char_length(runner_name) between 2 and 60),
  runner_email            text check (runner_email = lower(runner_email) and char_length(runner_email) <= 254),
  runner_phone            text check (runner_phone ~ '^\+[0-9]{8,15}$'),
  emergency_contact_name  text check (char_length(emergency_contact_name) between 2 and 60),
  emergency_contact_phone text check (emergency_contact_phone ~ '^\+[0-9]{8,15}$'),
  blood_type              text check (blood_type ~ '^(A|B|AB|O)[+-]?$'),
  jersey_size             text check (jersey_size in ('XS', 'S', 'M', 'L', 'XL', 'XXL')),
  qualifier_url           text check (qualifier_url ~ '^https://' and char_length(qualifier_url) <= 500),
  -- The price at the moment the slot was locked: early bird or regular, minus any promo.
  amount_paid_idr         bigint not null check (amount_paid_idr >= 0),
  status                  racegate.registration_status not null default 'PENDING_PAYMENT',
  expires_at              timestamptz not null,
  qr_token                text,
  checked_in_at           timestamptz,
  created_at              timestamptz not null default now(),
  foreign key (category_id, event_id) references racegate.race_categories (id, event_id) on delete cascade,
  -- No action (checked at the end of the statement), so deleting an event can cascade to both promo codes and
  -- registrations. Deleting a promo code that runners already used is still refused.
  foreign key (promo_code_id, event_id) references racegate.promo_codes (id, event_id),
  unique (event_id, bib_number),
  check (status <> 'CONFIRMED' or (bib_number is not null and qr_token is not null and runner_name is not null
    and runner_email is not null and runner_phone is not null and emergency_contact_name is not null
    and emergency_contact_phone is not null and blood_type is not null and jersey_size is not null)),
  check (checked_in_at is null or status = 'CONFIRMED')
);
create index registrations_category on racegate.registrations (category_id, status);
create index registrations_event on racegate.registrations (event_id, status);
create index registrations_open_holds on racegate.registrations (expires_at) where status = 'PENDING_PAYMENT';

-- Midtrans sends one notification per status change of a transaction (pending, then settlement), and may repeat each
-- one. The key is therefore the transaction and its status: a repeat is ignored, the next status still gets through.
create table racegate.webhook_events (
  id                      uuid primary key default gen_random_uuid(),
  provider                text not null default 'MIDTRANS' check (provider = 'MIDTRANS'),
  external_transaction_id text not null check (char_length(external_transaction_id) <= 100),
  transaction_status      text not null check (char_length(transaction_status) <= 40),
  order_id                text not null check (char_length(order_id) <= 128),
  payload                 jsonb not null,
  processed_at            timestamptz not null default now(),
  unique (provider, external_transaction_id, transaction_status)
);
create index webhook_events_order on racegate.webhook_events (order_id);

create table racegate_private.rate_limits (
  key          text not null,
  window_start timestamptz not null,
  hits         integer not null default 1,
  primary key (key, window_start)
);
