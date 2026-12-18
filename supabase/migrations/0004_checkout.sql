-- Phase 2: the slot lock and the organizer's event editor.

-- Whether a registration got the early-bird price. Counted together with confirmed runners, so that concurrent holds
-- cannot sell more early-bird places than the category offers.
alter table racegate.registrations add column early_bird boolean not null default false;

-- Race day is shown in the event's own time (a Lombok race starts at 05.00 WITA, not 04.00 WIB).
alter table racegate.events add column timezone text not null default 'Asia/Jakarta'
  check (timezone in ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));
grant insert (timezone), update (timezone) on racegate.events to racegate_member;
