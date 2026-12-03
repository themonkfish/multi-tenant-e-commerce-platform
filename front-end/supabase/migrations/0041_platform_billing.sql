create table if not exists public.platform_billing_records (
  host_id uuid primary key references public.platform_hosts (id) on delete cascade,
  customer_id text,
  subscription_id text,
  status text not null check (status in (
    'none',
    'trialing',
    'active',
    'past_due',
    'unpaid',
    'incomplete',
    'incomplete_expired',
    'paused',
    'canceled'
  )),
  cancel_at_period_end boolean not null default false,
  current_period_end timestamptz,
  last_invoice_id text,
  last_invoice_status text check (
    last_invoice_status is null or last_invoice_status in (
      'draft',
      'open',
      'paid',
      'uncollectible',
      'void'
    )
  ),
  updated_at timestamptz not null
);

alter table public.platform_billing_records enable row level security;
revoke all on public.platform_billing_records from anon, authenticated;
grant all on public.platform_billing_records to service_role;
