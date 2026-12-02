create or replace function public.reset_platform_super_admin_credentials(
  p_email text,
  p_password_hash text,
  p_totp_secret_ciphertext text,
  p_recovery_code_hashes text[],
  p_audit_id uuid,
  p_audit_actor_id text,
  p_audit_action text,
  p_audit_resource_type text,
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
  where lower(email) = lower(p_email);

  get diagnostics affected_rows = row_count;
  if affected_rows = 0 then
    return false;
  end if;

  insert into public.platform_audit_log (
    id,
    actor_id,
    scope,
    action,
    resource_type,
    created_at
  ) values (
    p_audit_id,
    p_audit_actor_id,
    '{"kind":"platform","id":"platform"}'::jsonb,
    p_audit_action,
    p_audit_resource_type,
    p_audit_created_at
  );

  return true;
end;
$$;

revoke all on function public.reset_platform_super_admin_credentials(
  text, text, text, text[], uuid, text, text, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.reset_platform_super_admin_credentials(
  text, text, text, text[], uuid, text, text, text, timestamptz
) to service_role;
