// The opening greeting on the open (owner, Nov 30: "make Franki talk first when turned on… something natural but also
// useful based on what he knows about the user"). A call's open carries a hello the model words from one S0 note code
// wrote; every line the open already had goes first, delivery's opening Moment replaces it, and a typed open, a
// narrowed or held call, a reconnect and the switch get none.
import { type CoreState, FORGET_ACK_TEXTS, IDLE_SILENCE_MS, type Ledger, MEET_LINE, type Memory, PERMIT_TTL_MS, type Session, type Turn, type W, idParts, isOpeningGreeting, openingWhen, payloadHash, tsFromMs } from "@franki/core";
import { testId } from "@franki/core/testing";
import { describe, expect, it } from "vitest";
import { fakeForgetResolve } from "./forget/resolve-port";
import { KISSES_FIXTURE_ID } from "./seed/kisses";
import { ANON, DEMO_FIXTURES, VISITOR, demoRig, resetDemo } from "./testing/demo-fixture";
import { OPENING_RESUME_MS, mayGreet, openingNote, openingTurnId, resumesCall, speakFirstOn } from "./opening";
import { ok } from "./openai/fake";
import { completed } from "./openai/responses";
import { openRoute } from "./routes/open";
import { receiptRoute } from "./routes/receipt";
import { stateRoute } from "./routes/state";
import { turnRoute } from "./routes/turn";
import { paths } from "./store/paths";
import { decisionAnswer } from "./testing/decisions";
import { commitUserTurnForTest, insertMemoryForTest } from "./testing/extract-fixtures";
import { TEST_ENV, type TestRig, callRoute, patchRecord, settle, testRig } from "./testing/fakes";
import { meetAlreadyHappened } from "./testing/meet";
import { resetAs } from "./testing/seed";
import { asrTurn, currentVisit } from "./testing/session-fixtures";

const UID = "owner-1";
const ZONE = "America/Chicago";

type OpenBody = {
  sessionId: string;
  state: string;
  audience: string | null;
  deck: { epoch: number; policyRev: number; bundleRev: number; rulesRev: number; head: { text: string }; turns: unknown[] };
  proactive: { turnId: string; permit: { permitId: string; kind: string; scope: string; noteIds: string[]; momentIds: string[]; approvedPayloadHash: string; stamp: Record<string, unknown> }; whisper: W; cards: unknown[] } | null;
};

const open = async (r: TestRig, label: string, o: { previousSessionId?: string | null; surface?: "call" | "typed"; visitId?: string | null } = {}): Promise<OpenBody> =>
  (
    await callRoute(r, openRoute, {
      requestId: testId(label),
      initiator: "user",
      previousSessionId: o.previousSessionId ?? null,
      clientZone: ZONE,
      visitId: o.visitId === undefined ? await currentVisit(r) : o.visitId,
      ...(o.surface === undefined ? {} : { surface: o.surface }),
    })
  ).body;
const post = (r: TestRig, body: unknown) => settle(callRoute(r, turnRoute, body), r.clock, r.timers).then((x) => x.value);
const stampOf = (body: OpenBody) => ({ sessionId: body.sessionId, epoch: body.deck.epoch, policyRev: body.deck.policyRev, bundleRev: body.deck.bundleRev, rulesRev: body.deck.rulesRev, generation: 1 });
const greeting = (body: OpenBody) => (body.proactive !== null && isOpeningGreeting(body.proactive as never) ? body.proactive : null);
/** The browser's state poll on the open's Session; its `proactive` is the idle whisper, when one is due. */
const poll = async (r: TestRig, body: OpenBody, as?: { token: unknown }): Promise<{ proactive: OpenBody["proactive"] }> =>
  (
    await callRoute(
      r,
      stateRoute,
      { sessionId: body.sessionId, generation: 1, seen: { epoch: body.deck.epoch, policyRev: body.deck.policyRev, bundleRev: body.deck.bundleRev, rulesRev: body.deck.rulesRev }, ackStamp: null, speechStartedOpsAt: null },
      as as never,
    )
  ).body;

/** A rig past the first meeting, so the open has no line of its own ahead of the greeting. */
async function rig(env: Record<string, string> = TEST_ENV): Promise<TestRig> {
  const r = testRig(env);
  r.openai.always("responses.create", ok(completed("All right.")));
  r.openai.always("realtime.calls.hangup", ok(null));
  await meetAlreadyHappened(r.store, UID, r.deps.hasher);
  return r;
}

/** Saves something the owner said the way an extract does: a Memory over the owner's committed turn (class U). */
async function tell(r: TestRig, label: string, text: string, overrides: Partial<Memory> = {}): Promise<string> {
  const turn = await commitUserTurnForTest(r.store, UID, testId(`told-${label}`), text, r.clock, r.deps.hasher);
  return insertMemoryForTest(
    r.store,
    UID,
    turn,
    r.deps.hasher,
    { predicate: "goal", kind: "goal", subjectId: "self", args: { domain: "other" }, value: { kind: "text", text }, key: r.deps.hasher.id(["test-key", "goal", label]), ...overrides },
    label,
  );
}

/** The Session the open made got a call (the browser registered one). */
const called = (r: TestRig, body: { sessionId: string }, label: string) =>
  patchRecord<Session>(r.store, UID, paths.session(UID, body.sessionId), { status: "active", registeredCallIds: [`rtc_${label}`], callId: `rtc_${label}` });

const decisions = async (r: TestRig) =>
  (await r.store.query<Ledger>(UID, { collection: paths.collection(UID, "ledger"), where: [{ field: "kind", op: "==", value: "decision" }], orderBy: { field: "at", dir: "desc" }, limit: 100 })).filter((d) => d.data.kind === "decision" && d.data.payload.purpose === "answer");

describe("the opening greeting on /api/session/open", () => {
  it("a call's open carries the greeting: one S0 truth note under a postCommitControl Permit of scope ack, bound to the Deck", async () => {
    const r = await rig();
    const body = await open(r, "o1");
    expect(body).toMatchObject({ state: "connecting", audience: "private" });
    const g = greeting(body);
    expect(g).not.toBeNull();
    expect(g!.turnId).toBe(openingTurnId(r.deps.hasher, body.sessionId));
    expect(g!.permit).toMatchObject({ kind: "postCommitControl", scope: "ack", noteIds: [g!.whisper.noteId], momentIds: [] });
    expect(g!.permit.stamp).toMatchObject({ ...stampOf(body), turnId: g!.turnId });
    expect(g!.whisper).toMatchObject({ kind: "truth", sens: "S0", unprompted: true, momentId: null, rootKeys: [], dependsOn: [] });
    expect(g!.whisper.text).toBe(`It is ${openingWhen(r.clock.read().worldClock.now, ZONE)} for the owner. Nothing is listed to ask after.`);
    expect(g!.cards).toEqual([]);
    expect(g!.permit.approvedPayloadHash).toBe(payloadHash({ stamp: g!.permit.stamp as never, head: body.deck.head as never, notes: [g!.whisper], turns: [], audioIds: [], toolOutput: null }, r.deps.hasher));
    // One answer decision, keyed by the Permit, citing the greeting's turn.
    const rows = await decisions(r);
    expect(rows.map((d) => d.id)).toEqual([g!.permit.permitId]);
    expect(rows[0]!.data).toMatchObject({ state: "complete", payload: { acceptedRefs: [{ type: "turn", id: g!.turnId, parentId: body.sessionId }, expect.objectContaining({ type: "ledger" })], audience: "private" } });
  });

  it("the note quotes what the owner told Franki about themselves at S0, at most two lines, with their lineage", async () => {
    const r = await rig();
    const moon = await tell(r, "moon", "I want to grow a small garden on the moon by next spring.");
    const cook = await tell(r, "cook", "I'd like to learn to cook something.");
    const body = await open(r, "o1");
    const g = greeting(body)!;
    expect(g.whisper.text).toContain("you may ask after one of them:");
    expect(g.whisper.text).toContain("garden on the moon");
    expect(g.whisper.text).toContain("learn to cook");
    for (const id of [moon, cook]) {
      const m = (await r.store.get<Memory>(UID, paths.memory(UID, id)))!.data;
      for (const k of m.rootKeys) expect(g.whisper.rootKeys).toContain(k);
      for (const d of m.dependsOn) expect(g.whisper.dependsOn).toContain(d);
    }
    // Everything the note quotes is already a line of the Head it rides with.
    expect(body.deck.head.text).toContain("garden on the moon");
    expect(body.deck.head.text).toContain("learn to cook");
  });

  it("never quotes S1, a line about someone else, or a class the owner didn't tell", async () => {
    const r = await rig();
    await tell(r, "s1", "I want to pay off the secret loan.", { sens: "S1" });
    await tell(r, "other", "Tobias wants a telescope.", { subjectId: testId("entity-tobias") });
    await tell(r, "own", "A bank row says a refund came.", { sourceClass: "O" });
    await tell(r, "fine", "I want to read more this winter.");
    const g = greeting(await open(r, "o1"))!;
    expect(g.whisper.text).toContain("read more this winter");
    for (const never of ["secret loan", "telescope", "refund"]) expect(g.whisper.text).not.toContain(never);
    expect(g.whisper.sens).toBe("S0");
  });

  it("the picks turn with the Session: over several calls more than two different lines are offered, never more than two at once", async () => {
    const r = await rig();
    const told = ["run a marathon", "learn the cello", "paint the fence", "visit Lisbon", "write a song"];
    for (const [i, t] of told.entries()) await tell(r, `g${i}`, `I want to ${t}.`);
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) {
      const g = greeting(await open(r, `o${i}`))!;
      const quoted = told.filter((t) => g.whisper.text.includes(t));
      expect(quoted.length).toBeGreaterThan(0);
      expect(quoted.length).toBeLessThanOrEqual(2);
      for (const q of quoted) seen.add(q);
    }
    expect(seen.size).toBeGreaterThan(2);
  });

  it("a typed open gets no greeting: nobody would hear it", async () => {
    const r = await rig();
    expect((await open(r, "o1", { surface: "typed" })).proactive).toBeNull();
  });

  it("FRANKI_SPEAK_FIRST=off: no greeting, and nothing else about the open changes", async () => {
    const r = await rig({ ...TEST_ENV, FRANKI_SPEAK_FIRST: "off" });
    const body = await open(r, "o1");
    expect(body).toMatchObject({ state: "connecting", audience: "private", proactive: null });
    expect(await decisions(r)).toEqual([]);
    expect(speakFirstOn({})).toBe(true);
    expect(speakFirstOn({ FRANKI_SPEAK_FIRST: "on" })).toBe(true);
    expect(speakFirstOn({ FRANKI_SPEAK_FIRST: "off" })).toBe(false);
  });

  it("the first meeting's line goes first on a new account; once the name is on file the next open greets", async () => {
    const r = testRig();
    r.openai.always("realtime.calls.hangup", ok(null));
    const first = await open(r, "o1");
    expect(first.proactive?.whisper.text).toBe(MEET_LINE);
    expect(greeting(first)).toBeNull();
    await called(r, first, "o1");
    await tell(r, "name", "Call me Matt.", { predicate: "identity.name", kind: "fact", args: {} as never, value: { kind: "text", text: "Matt" } });
    // The owner hung up, then turned Franki on again.
    await patchRecord<Session>(r.store, UID, paths.session(UID, first.sessionId), { status: "closed", closedAt: tsFromMs(r.clock.read().opsClock.now), registeredCallIds: [] });
    const second = await open(r, "o2");
    expect(greeting(second)).not.toBeNull();
    expect(second.deck.head.text).toContain("You're talking with Matt.");
  });

  it("a forget's acknowledgment goes first: the fresh call after a forget says it, not a greeting", async () => {
    const r = await rig();
    const target = await tell(r, "pip", "My dog is called Pip.", { predicate: "fact", kind: "fact", args: { topic: "home", label: null } as never });
    r.deps.forgetResolve = fakeForgetResolve(() => ({ resolution: "exact", remove: [], candidateIds: [target], entityIds: [], topicKeys: [], needsMore: false, clarification: null }));
    const first = await open(r, "o1");
    await called(r, first, "o1");
    r.openai.script("decisions.create", ok(decisionAnswer({ forget: 0.95 })));
    const res = await post(r, { ...asrTurn(stampOf(first), 1, "forget what I told you", [{ itemId: "item_f", commitSeq: 1 }], "final", "f"), judge: "H" });
    expect(res.body.status).toBe("blocked");
    let fresh: OpenBody | null = null;
    for (let i = 0; i < 20 && fresh === null; i++) {
      const o = await open(r, `fresh-${i}`, { previousSessionId: first.sessionId });
      if (o.state === "connecting") fresh = o;
      else {
        await r.sched.runAll();
        r.clock.advance(1_000);
      }
    }
    expect(fresh).not.toBeNull();
    expect(fresh!.proactive).not.toBeNull();
    expect(FORGET_ACK_TEXTS as readonly string[]).toContain(fresh!.proactive!.whisper.text);
    expect(greeting(fresh!)).toBeNull();
  });

  it("no greeting inside the owner's hold (care first)", async () => {
    const r = await rig();
    const first = await open(r, "o0");
    expect(greeting(first)).not.toBeNull();
    await patchRecord<CoreState>(r.store, UID, paths.core(UID, "state"), { modifiers: { ...(await r.store.get<CoreState>(UID, paths.core(UID, "state")))!.data.modifiers, crisis: tsFromMs(r.clock.read().worldClock.now) } });
    expect((await open(r, "o1")).proactive).toBeNull();
  });

  it("a reconnect gets none: the open replaces a live Session that had a call and talk in the last two minutes", async () => {
    const r = await rig();
    const first = await open(r, "o1");
    expect(greeting(first)).not.toBeNull();
    await called(r, first, "o1");
    r.clock.advance(30_000);
    const again = await open(r, "o2", { previousSessionId: first.sessionId });
    expect(again.state).toBe("connecting");
    expect(again.proactive).toBeNull();
  });

  it("turned on again greets again: after a hang-up, after two quiet minutes, or when the earlier call never connected", async () => {
    // The owner hung up: the earlier Session is closed.
    const hung = await rig();
    const a = await open(hung, "o1");
    await called(hung, a, "o1");
    await patchRecord<Session>(hung.store, UID, paths.session(UID, a.sessionId), { status: "closed", closedAt: tsFromMs(hung.clock.read().opsClock.now), registeredCallIds: [] });
    expect(greeting(await open(hung, "o2", { previousSessionId: a.sessionId }))).not.toBeNull();

    // Still live, but nothing was said for longer than the resume window.
    const quiet = await rig();
    const b = await open(quiet, "o1");
    await called(quiet, b, "o1");
    quiet.clock.advance(OPENING_RESUME_MS + 1_000);
    expect(greeting(await open(quiet, "o2", { previousSessionId: b.sessionId }))).not.toBeNull();

    // The earlier open never got a call (the microphone was refused): its greeting was never heard.
    const refused = await rig();
    const c = await open(refused, "o1");
    refused.clock.advance(5_000);
    expect(greeting(await open(refused, "o2", { previousSessionId: c.sessionId }))).not.toBeNull();
  });

  it("a Moment that is due never takes the greeting's place: the open greets, and the call's first quiet moment says the Moment", async () => {
    const r = testRig();
    await resetAs(r, UID, "v1", "r1", ZONE);
    await meetAlreadyHappened(r.store, UID, r.deps.hasher);
    const body = { requestId: testId("open1"), initiator: "user", previousSessionId: null, clientZone: ZONE, visitId: testId("visit-v1") };
    const first = (await callRoute(r, openRoute, body)).body as OpenBody;
    // The sample visit's wish is due, and the open still carries the hello.
    expect(greeting(first)).not.toBeNull();
    expect(first.proactive!.permit).toMatchObject({ kind: "postCommitControl", momentIds: [] });
    expect(first.proactive!.whisper.text).not.toContain("Good luck");
    // A replayed open (a lost answer) carries the same greeting.
    const again = (await callRoute(r, openRoute, body)).body as OpenBody;
    expect(again.sessionId).toBe(first.sessionId);
    expect(again.proactive).toEqual(first.proactive);
    // Nothing more while the hello is being said.
    r.clock.advance(IDLE_SILENCE_MS - 1_000);
    expect((await poll(r, first)).proactive).toBeNull();
    // Quiet after it: the state route says the wish that waited.
    r.clock.advance(PERMIT_TTL_MS);
    expect((await poll(r, first)).proactive).toMatchObject({ permit: { kind: "proactive" }, whisper: { kind: "moment", text: "Good luck at 2 PM: Tessellate Labs final interview." } });
  });

  it("an open that may not greet still takes the Moment that is due as its line (the greeting off)", async () => {
    const r = testRig({ ...TEST_ENV, FRANKI_SPEAK_FIRST: "off" });
    await resetAs(r, UID, "v1", "r1", ZONE);
    await meetAlreadyHappened(r.store, UID, r.deps.hasher);
    const first = (await callRoute(r, openRoute, { requestId: testId("open1"), initiator: "user", previousSessionId: null, clientZone: ZONE, visitId: testId("visit-v1") })).body as OpenBody;
    expect(first.proactive).toMatchObject({ permit: { kind: "proactive" }, whisper: { kind: "moment", text: "Good luck at 2 PM: Tessellate Labs final interview." } });
  });
  it("what Franki said is stored from its transcript receipt, as the assistant's Turn of that Session", async () => {
    const r = await rig();
    const body = await open(r, "o1");
    const g = greeting(body)!;
    await called(r, body, "o1");
    const res = await callRoute(r, receiptRoute, {
      requestId: testId("rcpt1"),
      stamp: g.permit.stamp,
      responseId: "resp_1",
      kind: "transcript",
      momentIds: [],
      noteIds: [],
      pendingId: null,
      permitKind: null,
      text: "Evening! What can I help you with?",
    });
    expect(res.body).toMatchObject({ accepted: true });
    const turn = (await r.store.get<Turn>(UID, paths.turn(UID, body.sessionId, r.deps.hasher.id(idParts.assistantTurn(body.sessionId, "resp_1")))))!.data;
    expect(turn).toMatchObject({ role: "assistant", text: "Evening! What can I help you with?", sourceClass: "M" });
  });
});

describe("the opening greeting on a Kiroween Demo visit", () => {
  it("the visitor's first call opens on a hello to Jeffrey; the takeout offer waits for the first quiet moment and is said once", async () => {
    const { rig: r } = demoRig();
    const f = DEMO_FIXTURES.find((x) => x.id === KISSES_FIXTURE_ID)!;
    expect((await resetDemo(r, f.id, 1, ZONE)).status).toBe(200);
    await settle(r.sched.runAll(), r.clock, r.timers);
    const openDemo = async (label: string, previousSessionId: string | null = null) =>
      (await callRoute(r, openRoute, { requestId: testId(label), initiator: "user", previousSessionId, clientZone: ZONE, visitId: await currentVisit(r, VISITOR) }, { token: ANON })).body as OpenBody;
    // A line said in full: admitted, played, and its words in the transcript receipt.
    const hear = async (line: NonNullable<OpenBody["proactive"]>, n: number) => {
      const rc = (extra: Record<string, unknown>) =>
        callRoute(r, receiptRoute, { requestId: testId(`demo-rc-${n}-${String(extra.kind ?? "said")}`), stamp: line.permit.stamp, responseId: `resp_demo_${n}`, kind: "transcript", momentIds: [], noteIds: [], pendingId: null, permitKind: null, text: null, ...extra }, { token: ANON });
      await rc({ kind: "admitted", momentIds: line.permit.momentIds, noteIds: line.permit.noteIds, permitKind: "proactive" });
      await rc({ kind: "playbackStarted", momentIds: line.permit.momentIds });
      await rc({ momentIds: line.permit.momentIds, text: line.whisper.text });
    };
    const first = await openDemo("demo-1");
    expect(first.state).toBe("connecting");
    // The call opens on the hello, never on the offer: the note is the weekday and what Jeffrey told Franki.
    const g = greeting(first)!;
    expect(g).not.toBeNull();
    expect(g.permit.momentIds).toEqual([]);
    expect(g.whisper.text).not.toContain("$186");
    expect(g.whisper.text).toContain("you may ask after one of them:");
    // The Head names him, and tells the model to say the first name only.
    expect(first.deck.head.text).toContain("You're talking with Jeffrey Kisses.");
    expect(first.deck.head.text).toContain("say only the first name");
    // Every quoted line is one of the persona's own told lines in the Head.
    const quoted = g.whisper.text.split('"').filter((_, i) => i % 2 === 1);
    expect(quoted.length).toBeGreaterThan(0);
    for (const q of quoted) expect(first.deck.head.text).toContain(q);
    // Quiet after the hello: the state route says the takeout offer, worded by code.
    r.clock.advance(PERMIT_TTL_MS + IDLE_SILENCE_MS);
    const offer = (await poll(r, first, { token: ANON })).proactive!;
    expect(offer).toMatchObject({ permit: { kind: "proactive" }, whisper: { kind: "moment" } });
    expect(offer.whisper.text).toContain("$186 on takeout");
    await hear(offer, 1);
    // Heard once: the next quiet moment doesn't say it again.
    r.clock.advance(PERMIT_TTL_MS + IDLE_SILENCE_MS);
    expect((await poll(r, first, { token: ANON })).proactive?.whisper.text ?? "").not.toContain("$186 on takeout");
    // The next call opens on a hello again.
    await patchRecord<Session>(r.store, VISITOR, paths.session(VISITOR, first.sessionId), { status: "closed", closedAt: tsFromMs(r.clock.read().opsClock.now) });
    const second = await openDemo("demo-2", first.sessionId);
    expect(greeting(second)).not.toBeNull();
    expect(second.proactive!.whisper.text).not.toContain("$186");
  });
});
describe("the greeting's conditions and note, alone", () => {
  const base = { surface: "call" as const, acked: false, inherited: false, audience: "private", crisis: false, held: false, resumed: false };

  it("mayGreet: every condition must hold", () => {
    expect(mayGreet(base)).toBe(true);
    expect(mayGreet({ ...base, surface: "typed" })).toBe(false);
    expect(mayGreet({ ...base, acked: true })).toBe(false);
    expect(mayGreet({ ...base, inherited: true })).toBe(false);
    expect(mayGreet({ ...base, audience: "company" })).toBe(false);
    expect(mayGreet({ ...base, audience: "unknown" })).toBe(false);
    expect(mayGreet({ ...base, crisis: true })).toBe(false);
    expect(mayGreet({ ...base, held: true })).toBe(false);
    expect(mayGreet({ ...base, resumed: true })).toBe(false);
  });

  it("resumesCall: live, with a call, and a turn inside the window", () => {
    const now = Date.UTC(2026, 10, 30, 18);
    const live = { status: "active" as const, callId: "rtc_1", registeredCallIds: ["rtc_1"], lastTurnAt: tsFromMs(now - 10_000) };
    expect(resumesCall(live, now)).toBe(true);
    expect(resumesCall({ ...live, status: "closing" }, now)).toBe(true);
    expect(resumesCall(null, now)).toBe(false);
    expect(resumesCall({ ...live, status: "closed" }, now)).toBe(false);
    expect(resumesCall({ ...live, callId: null, registeredCallIds: [] }, now)).toBe(false);
    expect(resumesCall({ ...live, lastTurnAt: tsFromMs(now - OPENING_RESUME_MS) }, now)).toBe(false);
  });

  it("openingNote: a pick whose lineage would not fit the note is left out, and the note stays within the wire's bounds", () => {
    const r = testRig();
    const big = (n: number, keys: number) => ({ id: testId(`m-${n}`), rev: 1, text: `Line ${n}.`, rootKeys: Array.from({ length: keys }, (_, i) => testId(`rk-${n}-${i}`)), dependsOn: [`e:${testId(`ev-${n}`)}`], predicate: "goal" as const, assertedAt: "2026-11-20T12:00:00.000Z" });
    const note = openingNote({ hasher: r.deps.hasher, sessionId: testId("s"), openers: [big(1, 100), big(2, 100)] as never, worldNow: Date.UTC(2026, 10, 30, 18), zone: "UTC", expiresAt: tsFromMs(Date.UTC(2026, 10, 30, 18) + 10_000) });
    expect(note.rootKeys.length).toBeLessThanOrEqual(128);
    expect(note.dependsOn.length).toBeLessThanOrEqual(256);
    expect([...note.text.matchAll(/"Line \d\."/gu)]).toHaveLength(1);
    expect(note.text.length).toBeLessThanOrEqual(1024);
  });
});
