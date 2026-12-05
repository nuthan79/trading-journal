/**
 * Run `fn` over every item at the same time, a few in flight at once, and
 * keep what came back — in the order the items were given.
 *
 * WHY. Refresh prices saved each position's new mark one after another: 23
 * open positions on a US book took 23 round trips of ~175 ms, four seconds of
 * the seven the button took, all of it waiting. The saves are independent
 * rows, so they can be in flight together.
 *
 * ONE BAD ROW STILL FAILS ALONE. A call that throws or rejects is reported to
 * `onError` and left out; every other result is kept. `fn` returning null or
 * undefined means "nothing to keep" and is dropped quietly.
 *
 * At most `limit` at once: a big book is not a hundred simultaneous requests
 * from one tab, and the database's pool is shared by every user.
 */
export async function atOnce(items = [], fn, { limit = 8, onError = () => {} } = {}) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i], i);
      } catch (err) {
        out[i] = undefined;
        onError(err, items[i]);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out.filter((v) => v != null);
}
