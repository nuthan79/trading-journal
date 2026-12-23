/**
 * Who is signed in, asked once at start-up — with an end to the wait.
 *
 * The app showed "Starting up" until getSession() answered, and nothing else
 * could clear it: a call that failed or never came back left that screen up
 * for good.
 *
 * NO ANSWER IS NOT "SIGNED OUT". The person may well be signed in, so a
 * failure or a timeout reports `onStuck` and nothing more. Only a real answer
 * reaches `onReady`, whenever it comes.
 *
 * TWO WAYS THE LIBRARY SAYS "SIGNED OUT" WHEN IT MEANS "NO CONNECTION", both
 * read from its source. An expired token it cannot refresh over a dead
 * network RESOLVES with a null session and an AuthRetryableFetchError, and
 * the first auth event then carries null too. Neither is believed here. A
 * SIGNED_OUT event is: that one means the stored session is gone.
 *
 * Returns the cleanup.
 */
export const BOOT_LIMIT_MS = 8000;

export function startSession(auth, { onReady, onStuck, onEvent = () => {}, limitMs = BOOT_LIMIT_MS }) {
  let alive = true, answered = false;

  const ready = (session) => {
    if (!alive) return;
    answered = true;
    clearTimeout(timer);
    onReady(session);
  };
  const stuck = () => { if (alive && !answered) onStuck(); };
  const timer = setTimeout(stuck, limitMs);

  const { data: sub } = auth.onAuthStateChange((event, session) => {
    if (!alive) return;
    onEvent(event);
    if (session || event === "SIGNED_OUT") ready(session);
  });

  Promise.resolve()
    .then(() => auth.getSession())
    .then(({ data, error }) => {
      if (error?.name === "AuthRetryableFetchError") stuck();
      else ready(data?.session ?? null);
    })
    .catch(stuck);

  return () => {
    alive = false;
    clearTimeout(timer);
    sub.subscription.unsubscribe();
  };
}
