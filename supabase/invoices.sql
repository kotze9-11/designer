-- My invoices. Paste into Supabase > SQL Editor > New query, press Run. Safe to run more than once.
-- Each person can only see and change their own invoices.

create table if not exists public.invoice_docs (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  col text not null check (col in ('settings','invoices','clients','items','expenses')),
  id text not null check (length(id) between 1 and 80),
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, col, id)
);
alter table public.invoice_docs enable row level security;
revoke all on public.invoice_docs from anon;
grant select, insert, update, delete on public.invoice_docs to authenticated;

drop policy if exists "Own invoice records" on public.invoice_docs;
create policy "Own invoice records" on public.invoice_docs for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
