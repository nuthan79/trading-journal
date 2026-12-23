-- 061 · Best and worst point of a trade, in per cent from entry.
--
-- mfe_r and mae_r (041) are in R, so they exist only where the trader
-- recorded a stop. A percentage needs no stop at all, only the entry price
-- and the daily closes, so these three cover the trades whose stop was
-- assumed on import. They never feed an R figure.
--
-- pct_to separates "read, nothing to say" from "not read yet": a date with
-- both figures null means the price history was read and could not be lined up
-- with the trade's own prices (a split that is on one side and not the other).
--
-- The app works without these columns until this runs, so there is no wrong
-- order to deploy and migrate.

alter table public.trades
  add column if not exists best_pct  numeric,
  add column if not exists worst_pct numeric,
  add column if not exists pct_to    date;

comment on column public.trades.best_pct is
  'Best daily close while held, as % from entry in the direction of the trade. Entry day excluded. Never reads the stop. See pricePath in lib/path.js.';
comment on column public.trades.worst_pct is
  'Worst daily close while held, as % from entry in the direction of the trade. Entry day excluded. Never reads the stop.';
comment on column public.trades.pct_to is
  'Last session read for best_pct and worst_pct. Null means not read yet.';

-- Verify (three rows):
-- select column_name, data_type from information_schema.columns
--  where table_name = 'trades' and column_name in ('best_pct','worst_pct','pct_to');
