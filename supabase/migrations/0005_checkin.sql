-- Phase 4: race pack check-in at the basecamp.

-- Staff check runners in from the organizer's account. The member role may change one column, checked_in_at, and
-- only on rows of its own events (the policy). The table's check constraint already refuses a check-in for a runner
-- who is not CONFIRMED.
grant update (checked_in_at) on racegate.registrations to racegate_member;

create policy organizer_checkin on racegate.registrations for update to racegate_member
  using (racegate_private.organizes(event_id)) with check (racegate_private.organizes(event_id));
