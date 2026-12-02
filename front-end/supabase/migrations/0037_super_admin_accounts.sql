create or replace function public.create_platform_super_admin(
  p_admin_id uuid,
  p_admin_email text,
  p_password_hash text,
  p_totp_secret_ciphertext text,
  p_recovery_code_hashes text[],
  p_created_at timestamptz,
  p_audit_id uuid,
  p_audit_actor_id text,
  p_audit_action text,
  p_audit_resource_type text,
  p_audit_resource_id text,
  p_audit_created_at timestamptz
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.platform_super_admins
    where lower(email) = lower(p_admin_email)
  ) then
    return false;
  end if;

  insert into public.platform_super_admins (
    id,
    email,
    password_hash,
    totp_secret_ciphertext,
    recovery_code_hashes,
    created_at
  ) values (
    p_admin_id,
    lower(p_admin_email),
    p_password_hash,
    p_totp_secret_ciphertext,
    p_recovery_code_hashes,
    p_created_at
  );

  insert into public.platform_audit_log (
    id, actor_id, scope, action, resource_type, resource_id, created_at
  ) values (
    p_audit_id,
    p_audit_actor_id,
    '{"kind":"platform","id":"platform"}'::jsonb,
    p_audit_action,
    p_audit_resource_type,
    p_audit_resource_id,
    p_audit_created_at
  );
  return true;
end;
$$;

create or replace function public.reset_platform_super_admin_account(
  p_admin_id uuid,
  p_password_hash text,
  p_totp_secret_ciphertext text,
  p_recovery_code_hashes text[],
  p_audit_id uuid,
  p_audit_actor_id text,
  p_audit_action text,
  p_audit_resource_type text,
  p_audit_resource_id text,
  p_audit_created_at timestamptz
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected_rows integer;
begin
  update public.platform_super_admins
  set password_hash = p_password_hash,
      totp_secret_ciphertext = p_totp_secret_ciphertext,
      recovery_code_hashes = p_recovery_code_hashes
  where id = p_admin_id;
  get diagnostics affected_rows = row_count;
  if affected_rows = 0 then
    return false;
  end if;

  insert into public.platform_audit_log (
    id, actor_id, scope, action, resource_type, resource_id, created_at
  ) values (
    p_audit_id,
    p_audit_actor_id,
    '{"kind":"platform","id":"platform"}'::jsonb,
    p_audit_action,
    p_audit_resource_type,
    p_audit_resource_id,
    p_audit_created_at
  );
  return true;
end;
$$;

create or replace function public.delete_platform_super_admin(
  p_admin_id uuid,
  p_audit_id uuid,
  p_audit_actor_id text,
  p_audit_action text,
  p_audit_resource_type text,
  p_audit_resource_id text,
  p_audit_created_at timestamptz
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_count integer;
begin
  if not exists (
    select 1
    from public.platform_super_admins
    where id = p_admin_id
  ) then
    return 'not_found';
  end if;

  select count(*)
  into account_count
  from public.platform_super_admins;
  if account_count <= 1 then
    return 'last_account';
  end if;

  delete from public.platform_super_admins
  where id = p_admin_id;

  insert into public.platform_audit_log (
    id, actor_id, scope, action, resource_type, resource_id, created_at
  ) values (
    p_audit_id,
    p_audit_actor_id,
    '{"kind":"platform","id":"platform"}'::jsonb,
    p_audit_action,
    p_audit_resource_type,
    p_audit_resource_id,
    p_audit_created_at
  );
  return 'deleted';
end;
$$;

revoke all on function public.create_platform_super_admin(
  uuid, text, text, text, text[], timestamptz,
  uuid, text, text, text, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.create_platform_super_admin(
  uuid, text, text, text, text[], timestamptz,
  uuid, text, text, text, text, timestamptz
) to service_role;

revoke all on function public.reset_platform_super_admin_account(
  uuid, text, text, text[], uuid, text, text, text, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.reset_platform_super_admin_account(
  uuid, text, text, text[], uuid, text, text, text, text, timestamptz
) to service_role;

revoke all on function public.delete_platform_super_admin(
  uuid, uuid, text, text, text, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.delete_platform_super_admin(
  uuid, uuid, text, text, text, text, timestamptz
) to service_role;
