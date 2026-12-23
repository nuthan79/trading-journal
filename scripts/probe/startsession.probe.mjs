import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq } from "./harness.mjs";
import { startSession, BOOT_LIMIT_MS } from "@/lib/startSession";

/**
 * "STARTING UP", FOR GOOD. Only a getSession() that answered could clear that
 * screen. And the trap in fixing it: an unanswered question must not come out
 * as "signed out", which would show the sign-in form to someone signed in.
 */
const SRC = path.resolve(fileURLToPath(new URL("../../src", import.meta.url)));
const layout = readFileSync(path.join(SRC, "app/(app)/layout.jsx"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ME = { user: { id: "me" } };

function run(getSession, limitMs = 40) {
  const log = [];
  let fire, unsubscribed = 0;
  const stop = startSession({
    getSession,
    onAuthStateChange: (cb) => { fire = cb; return { data: { subscription: { unsubscribe: () => { unsubscribed += 1; } } } }; },
  }, {
    onReady: (s) => log.push(s ? `in:${s.user.id}` : "out"),
    onStuck: () => log.push("stuck"),
    onEvent: (e) => log.push(`event:${e}`),
    limitMs,
  });
  return { log, stop, fire: (e, s) => fire(e, s), unsubscribed: () => unsubscribed };
}
const never = () => new Promise(() => {});

test("an answer starts the app, signed in or out, and the limit never fires", async () => {
  const a = run(async () => ({ data: { session: ME } }));
  const b = run(async () => ({ data: { session: null }, error: null }));
  await sleep(80);
  eq(a.log.join(), "in:me"); eq(b.log.join(), "out");
});

test("a rejection is stuck, not signed out", async () => {
  const a = run(async () => { throw new Error("network"); }, 5000);
  const b = run(() => { throw new Error("at once"); }, 5000);
  await sleep(10);
  eq(a.log.join(), "stuck"); eq(b.log.join(), "stuck");
  a.stop(); b.stop();
});

test("a call that never returns is given up on at the limit", async () => {
  const a = run(never);
  await sleep(10); eq(a.log.join(), "", "not before it");
  await sleep(60); eq(a.log.join(), "stuck");
  eq(BOOT_LIMIT_MS, 8000);
});

test("a refresh that could not connect is stuck too, though it resolves with null", async () => {
  /* What auth-js really returns for an expired token on a dead network, and
     the null INITIAL_SESSION it sends with it. */
  const a = run(async () => ({ data: { session: null }, error: { name: "AuthRetryableFetchError" } }), 5000);
  a.fire("INITIAL_SESSION", null);
  await sleep(10);
  eq(a.log.join(), "event:INITIAL_SESSION,stuck");
  a.stop();
});

test("a refresh token that is really dead is signed out", async () => {
  const a = run(async () => ({ data: { session: null }, error: { name: "AuthApiError" } }));
  await sleep(10);
  eq(a.log.join(), "out");
  const b = run(never);
  b.fire("SIGNED_OUT", null);
  eq(b.log.join(), "event:SIGNED_OUT,out");
});

test("a late answer carries on, from either call", async () => {
  let answer;
  const a = run(() => new Promise((r) => { answer = r; }));
  await sleep(60); answer({ data: { session: ME } }); await sleep(5);
  eq(a.log.join(), "stuck,in:me");
  const b = run(never);
  await sleep(60); b.fire("TOKEN_REFRESHED", ME);
  eq(b.log.join(), "stuck,event:TOKEN_REFRESHED,in:me");
});

test("an event that answers first clears the limit", async () => {
  const a = run(never);
  a.fire("INITIAL_SESSION", ME);
  await sleep(80);
  eq(a.log.join(), "event:INITIAL_SESSION,in:me");
});

test("unmounting clears the timer, unsubscribes, and ignores what comes later", async () => {
  let answer;
  const a = run(() => new Promise((r) => { answer = r; }));
  await sleep(5);
  a.stop(); answer({ data: { session: ME } }); a.fire("SIGNED_IN", ME);
  await sleep(80);
  eq(a.log.join(), ""); eq(a.unsubscribed(), 1);
});

test("the timer is cleared, not just ignored", async () => {
  const real = [globalThis.setTimeout, globalThis.clearTimeout];
  const pending = new Set();
  globalThis.setTimeout = (f, ms) => { const id = real[0](f, ms); pending.add(id); return id; };
  globalThis.clearTimeout = (id) => { pending.delete(id); real[1](id); };
  try {
    const a = run(async () => ({ data: { session: ME } }), 5000);
    await new Promise((r) => real[0](r, 5));
    eq(pending.size, 0, "on success");
    a.stop();
    run(never, 5000).stop();
    eq(pending.size, 0, "on unmount");
  } finally { [globalThis.setTimeout, globalThis.clearTimeout] = real; }
});

test("stuck shows a way out, and is decided before the sign-in form", () => {
  ok(/onStuck: \(\) => setBootStuck\(true\),/.test(layout), "stuck does not mark the app booted");
  eq((layout.match(/setBooted\(true\)/g) || []).length, 1, "only an answer does");
  const gate = layout.slice(layout.indexOf("if (!booted) {"), layout.indexOf("if (!session) {"));
  ok(gate.length > 0 && gate.length < 1500, "the start-up gate comes first");
  ok(/Still connecting/.test(gate) && /window\.location\.reload\(\)\}>Try again/.test(gate));
  ok(!/SignInCard|Landing/.test(gate.replace(/\/\/.*$/gm, "")));
});
