-- ===================================================================
--  Migration 058 — a split leaves a record on the trade
--
--  056 made a split adjustment REMEMBERED: split_adjusted_to stops the
--  same 10:1 being applied twice. It does not EXPLAIN anything. The
--  entry price that was ₹2,400 is ₹240 the next morning, and months
--  later, with nothing on the trade saying why, that reads as
--  corrupted data.
--
--  A split is not a trade. It has no entry, no exit, no R and no P&L,
--  and a row in `trades` would be counted by expectancy, win rate and
--  every statistic in the app. It is an event INSIDE a trade, the same
--  shape as a sell tranche — so it gets a table beside trade_exits
--  (007), not a column and not a trade.
--
--  A table and not a jsonb column: one adjustment can cover several
--  splits (they multiply into one factor), and each deserves its own
--  dated row.
--
--  Positions restated before this ran keep split_adjusted_to and get
--  no rows here. Their old figures are gone, and nothing reconstructs
--  them: the app says "restated for a split on <date>" and stops.
--
--  Purely additive. Safe to re-run.
--
--  Supabase → SQL Editor → New query → Run.
-- ===================================================================

create table if not exists public.trade_splits (
  id          uuid primary key default gen_random_uuid(),
  trade_id    uuid not null references public.trades  on delete cascade,
  user_id     uuid not null references auth.users     on delete cascade,

  split_date  date    not null,
  ratio       numeric not null check (ratio > 0),

  /* What the row said before this was applied. Stored rather than
     derived: the adjustment is lossy in the other direction once several
     splits have compounded, and the point of the record is to explain a
     number the user is looking at. */
  was_quantity    numeric,
  was_entry_price numeric,
  was_stop_loss   numeric,

  created_at  timestamptz not null default now()
);

create index if not exists trade_splits_trade_idx on public.trade_splits (trade_id, split_date);

alter table public.trade_splits enable row level security;

drop policy if exists own_rows on public.trade_splits;
create policy own_rows on public.trade_splits for all
  to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- -------------------------------------------------------------------
--  Verify: the table exists, RLS is on, and the one policy is there.
-- -------------------------------------------------------------------
select c.relname                                   as table_name,
       c.relrowsecurity                            as rls_on,
       (select count(*) from pg_policies p
         where p.schemaname = 'public'
           and p.tablename  = 'trade_splits')      as policies,
       (select count(*) from public.trade_splits)  as rows
  from pg_class c
 where c.oid = 'public.trade_splits'::regclass;
