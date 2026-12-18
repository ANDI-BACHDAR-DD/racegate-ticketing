-- Access model, the same as the other apps in this project but with roles of its own:
--   racegate_app     the server's login role: sign-up, public event pages, the slot lock, webhooks, the demo reset.
--   racegate_member  no login. The server switches to it (SET LOCAL ROLE) for every query made for a signed-in
--                    organizer, and row-level security decides which rows that person may see.
--   anon, authenticated  Supabase's browser roles get nothing. The schema is not exposed through the Data API,
--                    and even if it were, these roles have no grants on it.
do $$ begin
  if not exists (select from pg_roles where rolname = 'racegate_member') then create role racegate_member nologin; end if;
  if not exists (select from pg_roles where rolname = 'racegate_app') then create role racegate_app login noinherit; end if;
end $$;
grant racegate_member to racegate_app;

revoke all on schema racegate, racegate_private from public;
grant usage on schema racegate, racegate_private to racegate_app, racegate_member;

create function racegate_private.uid() returns uuid language sql stable set search_path = '' as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;

-- SECURITY DEFINER, so policies on child tables can ask about the event without running the events policy again.
create function racegate_private.organizes(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from racegate.events where id = p_event and organizer_id = racegate_private.uid())
$$;

-- Counts one hit and says whether the caller is still within the limit.
create function racegate_private.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean language sql security definer set search_path = '' as $$
  insert into racegate_private.rate_limits as r (key, window_start)
  values (p_key, to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds))
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning r.hits <= p_limit;
$$;

alter table racegate.profiles          enable row level security;
alter table racegate.events            enable row level security;
alter table racegate.race_categories   enable row level security;
alter table racegate.promo_codes       enable row level security;
alter table racegate.registrations     enable row level security;
alter table racegate.webhook_events    enable row level security;
alter table racegate_private.rate_limits enable row level security;

-- Signed-in organizers ------------------------------------------------------------------------------------------
grant select on racegate.profiles, racegate.events, racegate.race_categories, racegate.promo_codes,
  racegate.registrations to racegate_member;
grant update (full_name) on racegate.profiles to racegate_member;
-- An organizer manages their own events, categories and promo codes. confirmed_count and used_count are not in the
-- column list: only the server changes them, inside the transaction that confirms a payment.
grant insert (organizer_id, title, slug, location, event_date, description, banner_url, status),
      update (title, slug, location, event_date, description, banner_url, status), delete on racegate.events to racegate_member;
grant insert (event_id, name, bib_prefix, distance_km, elevation_gain_m, cut_off_hours, total_quota, regular_price_idr,
              early_bird_price_idr, early_bird_quota, requires_qualifier),
      update (name, bib_prefix, distance_km, elevation_gain_m, cut_off_hours, total_quota, regular_price_idr,
              early_bird_price_idr, early_bird_quota, requires_qualifier), delete on racegate.race_categories to racegate_member;
grant insert (event_id, code, discount_type, discount_value, max_uses, is_active),
      update (code, discount_type, discount_value, max_uses, is_active), delete on racegate.promo_codes to racegate_member;

create policy own_read on racegate.profiles for select to racegate_member using (id = (select racegate_private.uid()));
create policy own_update on racegate.profiles for update to racegate_member
  using (id = (select racegate_private.uid())) with check (id = (select racegate_private.uid()));

create policy organizer_all on racegate.events for all to racegate_member
  using (organizer_id = (select racegate_private.uid())) with check (organizer_id = (select racegate_private.uid()));
create policy organizer_all on racegate.race_categories for all to racegate_member
  using (racegate_private.organizes(event_id)) with check (racegate_private.organizes(event_id));
create policy organizer_all on racegate.promo_codes for all to racegate_member
  using (racegate_private.organizes(event_id)) with check (racegate_private.organizes(event_id));
-- Registrations hold medical and emergency details: only the organizer of that event may read them.
create policy organizer_read on racegate.registrations for select to racegate_member
  using (racegate_private.organizes(event_id));

-- The server --------------------------------------------------------------------------------------------------
grant select, insert, update, delete on racegate.profiles, racegate.events, racegate.race_categories,
  racegate.promo_codes, racegate.registrations to racegate_app;
-- The webhook log is append-only for the server. Its one delete is the demo reset, limited below to demo orders.
grant select, insert, delete on racegate.webhook_events to racegate_app;
grant select, insert, update, delete on racegate_private.rate_limits to racegate_app;

create policy server_all on racegate.profiles        for all to racegate_app using (true) with check (true);
create policy server_all on racegate.events          for all to racegate_app using (true) with check (true);
create policy server_all on racegate.race_categories for all to racegate_app using (true) with check (true);
create policy server_all on racegate.promo_codes     for all to racegate_app using (true) with check (true);
create policy server_all on racegate.registrations   for all to racegate_app using (true) with check (true);
create policy server_read on racegate.webhook_events   for select to racegate_app using (true);
create policy server_insert on racegate.webhook_events for insert to racegate_app with check (true);
create policy server_demo_delete on racegate.webhook_events for delete to racegate_app using (exists (
  select 1 from racegate.registrations r join racegate.events e on e.id = r.event_id
  where r.ticket_code = webhook_events.order_id and e.is_demo
));
create policy server_all on racegate_private.rate_limits for all to racegate_app using (true) with check (true);

revoke execute on all functions in schema racegate_private from public;
grant execute on function racegate_private.uid(), racegate_private.organizes(uuid) to racegate_app, racegate_member;
grant execute on function racegate_private.hit_rate_limit(text, integer, integer) to racegate_app;
