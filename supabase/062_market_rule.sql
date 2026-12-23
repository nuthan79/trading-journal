-- ===================================================================
--  Migration 062 — the user's own market rule, for the Dashboard gauge
--
--    market_rule       show the gauge? Off unless the user turns it on:
--                      it is one person's rule, not advice to everybody.
--    market_rule_line  how far the Smallcap 250 must stand above its
--                      20-day average, in %, before the rule says to
--                      press. 2 unless changed in Setup.
--
--  The app reads both with those same fallbacks and sends them only when
--  they are changed, so it can be deployed before or after this is run.
--
--  Safe to re-run.
-- ===================================================================

alter table public.profiles
  add column if not exists market_rule      boolean not null default false,
  add column if not exists market_rule_line numeric not null default 2;

comment on column public.profiles.market_rule is
  'Show the market rule gauge on the Dashboard. Off by default; India book only.';
comment on column public.profiles.market_rule_line is
  'The line in %: Smallcap 250 at or above this far over its 20 SMA reads as press, below as trade light.';

-- Check: two rows, boolean/false and numeric/2.
-- select column_name, data_type, column_default from information_schema.columns
--  where table_schema = 'public' and table_name = 'profiles'
--    and column_name in ('market_rule', 'market_rule_line') order by 1;
