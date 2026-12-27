-- Customer orders for My invoices. Run invoices.sql first.
-- Paste into Supabase > SQL Editor > New query, press Run. Safe to run more than once.

-- One private order link per customer.
create table if not exists public.order_links (
  key text primary key check (length(key) between 24 and 80),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  client_id text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, client_id)
);

-- Orders that came in. Only the "orders" server function can add them.
create table if not exists public.orders (
  id uuid primary key,
  no bigint generated always as identity,
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null,
  client_name text not null default '',
  items jsonb not null,
  note text not null default '',
  po text not null default '',
  status text not null default 'new' check (status in ('new','approved','declined')),
  invoice_id text,
  created_at timestamptz not null default now()
);
create index if not exists orders_user_time on public.orders (user_id, created_at desc);

alter table public.order_links enable row level security;
alter table public.orders enable row level security;
revoke all on public.order_links, public.orders from anon, authenticated;
grant select, insert, update, delete on public.order_links to authenticated;
grant select, delete on public.orders to authenticated;
grant update (status, invoice_id) on public.orders to authenticated;
grant select on public.order_links, public.invoice_docs to service_role;
grant select, insert on public.orders to service_role;

drop policy if exists "Own order links" on public.order_links;
create policy "Own order links" on public.order_links for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Read own orders" on public.orders;
create policy "Read own orders" on public.orders for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Change own orders" on public.orders;
create policy "Change own orders" on public.orders for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Delete own orders" on public.orders;
create policy "Delete own orders" on public.orders for delete to authenticated using ((select auth.uid()) = user_id);
