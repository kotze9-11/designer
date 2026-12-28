-- DM workouts. Paste into Supabase > SQL Editor > New query, press Run. Safe to run more than once.
-- One private record per person: workout log, weights, ticks, week plan and settings.

create table if not exists public.workout_data (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null check (pg_column_size(data) < 3000000),
  updated_at timestamptz not null default now()
);
alter table public.workout_data enable row level security;
revoke all on public.workout_data from anon;
grant select, insert, update, delete on public.workout_data to authenticated;

drop policy if exists "Own workout data" on public.workout_data;
create policy "Own workout data" on public.workout_data for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
