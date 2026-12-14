-- 059 · stall_state on trades — the "no move" flag on Holdings.
--
-- Fifteen sessions after entry, has the position closed at or past +1R or at
-- or below −1R? Worked out by the path measurement from the same daily bars
-- as is_power (041), and stored beside it because Holdings has no bars of its
-- own. Three answers, never two:
--
--   pending  fewer than fifteen sessions seen, nothing outside ±1R yet
--   stalled  fifteen sessions, every close inside ±1R — flagged on Holdings
--   stirred  some close in the first fifteen reached +1R or −1R
--
-- null means not measured since this column arrived. The app saves paths
-- without it until this runs, so there is no wrong order to deploy and migrate.

alter table public.trades
  add column if not exists stall_state text
  check (stall_state in ('pending', 'stalled', 'stirred'));

comment on column public.trades.stall_state is
  'pending / stalled / stirred: whether the first 15 sessions after entry closed at or past +1R or -1R. See lib/path.js STALL_SESSIONS.';

-- Verify:
-- select column_name, data_type from information_schema.columns
--  where table_name = 'trades' and column_name = 'stall_state';
