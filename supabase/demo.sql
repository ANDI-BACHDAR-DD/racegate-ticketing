-- Membuat akun demo bersama. Jalankan sekali, setelah migrasi:
--   psql "$ADMIN_DATABASE_URL" -v demo_password_hash="'<hash bcrypt dari DEMO_PASSWORD>'" -f supabase/demo.sql
-- Event demonya dibuat oleh aplikasi saat tombol demo pertama kali ditekan (src/lib/demo/reset.ts).
with new_user as (
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', 'demo@racegate.id',
          :demo_password_hash, now(), '{"provider":"email","providers":["email"],"demo":true,"app":"racegate"}', '{"full_name":"Nusantara Ultra Trail Series"}',
          now(), now(), '', '', '', '')
  returning id, email
)
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select id::text, id, jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true), 'email', now(), now(), now() from new_user;
