-- RaceGate shares Supabase Auth with other apps, so it adds no trigger on auth.users for sign-ups. The profile is
-- made the first time someone opens the dashboard, by this function.
create function racegate_private.ensure_profile(p_user uuid, p_email text, p_name text) returns void
language sql security definer set search_path = '' as $$
  insert into racegate.profiles (id, email, full_name)
  values (p_user, lower(p_email), left(coalesce(nullif(trim(p_name), ''), split_part(p_email, '@', 1)), 80))
  on conflict (id) do nothing;
$$;

-- Everyone who presses the demo button shares one account. Without this, a visitor could change its password or
-- email and lock out the next one. (The other apps in this project guard their own demo accounts the same way.)
create function racegate_private.protect_demo_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(old.raw_app_meta_data ->> 'app', '') = 'racegate' and coalesce(old.raw_app_meta_data ->> 'demo', '') = 'true' and (
       new.encrypted_password is distinct from old.encrypted_password
    or new.email              is distinct from old.email
    or coalesce(new.email_change, '') <> ''
    or coalesce(new.phone_change, '') <> '') then
    raise exception 'The demo account cannot be changed';
  end if;
  return new;
end $$;
create trigger racegate_protect_demo_user before update on auth.users
  for each row execute function racegate_private.protect_demo_user();

revoke execute on function racegate_private.ensure_profile(uuid, text, text), racegate_private.protect_demo_user() from public;
grant execute on function racegate_private.ensure_profile(uuid, text, text) to racegate_app;
grant usage on schema racegate_private to supabase_auth_admin;
grant execute on function racegate_private.protect_demo_user() to supabase_auth_admin;
