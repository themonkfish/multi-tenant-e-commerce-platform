create table if not exists public.platform_tenant_webhooks (
  id uuid primary key,
  tenant_id uuid not null,
  host_id uuid not null,
  url text not null,
  secret_ref text not null,
  events text[] not null,
  active boolean not null default true,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  foreign key (tenant_id, host_id)
    references public.platform_tenants (id, host_id) on delete cascade,
  unique (tenant_id)
);

create table if not exists public.platform_tenant_webhook_deliveries (
  id uuid primary key,
  tenant_id uuid not null,
  host_id uuid not null,
  webhook_id uuid not null,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null,
  attempts integer not null default 0,
  last_status_code integer,
  last_error text,
  next_retry_at timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  foreign key (tenant_id, host_id)
    references public.platform_tenants (id, host_id) on delete cascade,
  foreign key (webhook_id)
    references public.platform_tenant_webhooks (id) on delete cascade
);

create index if not exists tenant_webhook_deliveries_tenant_created_idx
  on public.platform_tenant_webhook_deliveries (tenant_id, created_at desc);

alter table public.platform_tenant_webhooks enable row level security;
alter table public.platform_tenant_webhook_deliveries enable row level security;
revoke all on public.platform_tenant_webhooks,
  public.platform_tenant_webhook_deliveries from anon, authenticated;
grant all on public.platform_tenant_webhooks,
  public.platform_tenant_webhook_deliveries to service_role;
