-- 060 · save_marks — every price from one refresh, saved in one request.
--
-- Prices came back in a single call and were then written one row at a time:
-- nineteen saves on every load of a nineteen-position book.
--
-- SECURITY INVOKER, so it runs as the signed-in user and every row level
-- security policy still applies. user_id is in the WHERE as well.
--
-- It can write the six price-mark columns and nothing else. The columns are
-- named here, so whatever the request carries, an entry, stop, exit, quantity
-- or charge cannot be reached.
--
-- prev_close, day_high and day_low ARE cleared when a quote lacks them: they
-- belong to the price beside them, and an old one would be measured against a
-- new day (032). peak_mark is never cleared (048).
--
-- The app saves row by row until this exists, so there is no wrong order to
-- deploy and migrate. Safe to re-run.

create or replace function public.save_marks(p_marks jsonb)
returns table (
  id uuid, last_price numeric, last_price_at timestamptz,
  prev_close numeric, day_high numeric, day_low numeric, peak_mark numeric
)
language sql
volatile
security invoker
set search_path = public
as $$
  update public.trades as t
     set last_price    = m.last_price,
         last_price_at = m.last_price_at,
         prev_close    = m.prev_close,
         day_high      = m.day_high,
         day_low       = m.day_low,
         peak_mark     = coalesce(m.peak_mark, t.peak_mark)
    from jsonb_to_recordset(p_marks) as m(
           id uuid, last_price numeric, last_price_at timestamptz,
           prev_close numeric, day_high numeric, day_low numeric, peak_mark numeric)
   where t.id = m.id
     and t.user_id = auth.uid()
     and m.last_price is not null
  returning t.id, t.last_price, t.last_price_at, t.prev_close, t.day_high, t.day_low, t.peak_mark;
$$;

revoke all on function public.save_marks(jsonb) from public, anon;
grant execute on function public.save_marks(jsonb) to authenticated;

-- Verify: security_definer false, anon false, signed_in true.
-- select p.prosecdef as security_definer,
--        has_function_privilege('anon', p.oid, 'execute') as anon,
--        has_function_privilege('authenticated', p.oid, 'execute') as signed_in
--   from pg_proc p
--  where p.oid = 'public.save_marks(jsonb)'::regprocedure;
