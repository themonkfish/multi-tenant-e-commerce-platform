create table if not exists public.platform_host_staff (
  id uuid primary key,
  host_id uuid not null references public.platform_hosts(id) on delete cascade,
  email text not null,
  password_hash text not null,
  permissions text[] not null,
  active boolean not null default true,
  created_at timestamptz not null,
  unique (host_id, email)
);

create index if not exists platform_host_staff_host_created_idx
  on public.platform_host_staff (host_id, created_at);

alter table public.platform_host_staff enable row level security;
revoke all on public.platform_host_staff from anon, authenticated;
grant all on public.platform_host_staff to service_role;
