// Brief 030 phase two, part A: delivery's choice on the wire, through the Gate inside `chooseNow`.
import { type CoreEpoch, IDLE_SILENCE_MS, type Moment, PERMIT_TTL_MS, isOpeningGreeting } from "@franki/core";
import { testId } from "@franki/core/testing";
import { describe, expect, it } from "vitest";
import { paths } from "../store/paths";
import { callRoute, patchRecord, testRig } from "../testing/fakes";
import { meetAlreadyHappened } from "../testing/meet";
import { NO_GREETING_ENV } from "../testing/opening";
import { resetAs } from "../testing/seed";
import { momentsOf, ofKind } from "../time/testing";
import { openRoute } from "./open";
import { stateRoute } from "./state";

const UID = "owner-1";
const ZONE = "America/Chicago";
const NOW = "2026-11-03T12:00:00.000Z";
const openBody = (n: number | string) => ({
  requestId: testId(`open${n}`),
  initiator: "user",
  previousSessionId: null,
  clientZone: ZONE,
  visitId: testId("visit-v1"),
});

async function clone(env?: Record<string, string>) {
  const rig = testRig(env);
  await resetAs(rig, UID, "v1", "r1", ZONE);
  // Brief 052 (M-1): a sample visit now meets Franki first; this test is about the line after, so the meeting is over.
  await meetAlreadyHappened(rig.store, UID, rig.deps.hasher);
  return rig;
}

describe("delivery on open", () => {
  it("a seeded clone's open greets: the wish that is due waits for a quiet moment, and the open renders no Moment", async () => {
    const rig = await clone();
    const res = await callRoute(rig, openRoute, openBody(1));
    expect(res.status).toBe(200);
    expect(isOpeningGreeting(res.body.proactive)).toBe(true);
    expect(res.body.proactive.permit.momentIds).toEqual([]);
    // Delivery's tick ran, so the wish stands ready; nothing chose or rendered it.
    const [[, wish]] = ofKind(await momentsOf(rig, UID), "wish") as [[string, Moment]];
    expect(wish.rendered).toBeNull();
  });

  it("an open that may not greet says the wish first, as the Proactive, with a proactive Permit for that moment", async () => {
    const rig = await clone(NO_GREETING_ENV);
    const res = await callRoute(rig, openRoute, openBody(1));
    expect(res.status).toBe(200);
    const [[wishId, wish]] = ofKind(await momentsOf(rig, UID), "wish") as [[string, Moment]];
    expect(res.body.proactive).toMatchObject({ permit: { kind: "proactive", momentIds: [wishId] }, cards: [] });
    expect(res.body.proactive.whisper.text).toBe("Good luck at 2 PM: Tessellate Labs final interview.");
    expect(res.body.proactive.permit.stamp.sessionId).toBe(res.body.sessionId);
    expect(wish.rendered).not.toBeNull();
  });

  it("a replayed open (a lost answer) carries the open's own stored answer: the same greeting, never a Moment", async () => {
    const rig = await clone();
    const first = await callRoute(rig, openRoute, openBody(1));
    expect(isOpeningGreeting(first.body.proactive)).toBe(true);
    const again = await callRoute(rig, openRoute, openBody(1));
    expect(again.status).toBe(200);
    expect(again.body.sessionId).toBe(first.body.sessionId);
    expect(again.body.proactive).toEqual(first.body.proactive);
  });

  it("with the greeting off, a replayed open never carries the Moment: the line is never sent twice from one render", async () => {
    const rig = await clone(NO_GREETING_ENV);
    const first = await callRoute(rig, openRoute, openBody(1));
    expect(first.body.proactive).toMatchObject({ permit: { kind: "proactive" }, whisper: { kind: "moment" } });
    const again = await callRoute(rig, openRoute, openBody(1));
    expect(again.body.sessionId).toBe(first.body.sessionId);
    expect(again.body.proactive).toBeNull();
  });

  it("a blocked open says nothing", async () => {
    const rig = await clone();
    await patchRecord<CoreEpoch>(rig.store, UID, paths.core(UID, "epoch"), { barrier: { opId: testId("forget"), phase: "fence", startedAt: NOW, deadline: NOW, queuedOps: [] } });
    const res = await callRoute(rig, openRoute, openBody(2));
    expect(res.body).toMatchObject({ state: "blocked", proactive: null });
  });

  it("an open with nothing due, the greeting off, answers proactive: null", async () => {
    const rig = testRig(NO_GREETING_ENV);
    // Brief 052: past the first meeting, which would otherwise say its line here.
    await meetAlreadyHappened(rig.store, UID, rig.deps.hasher);
    const res = await callRoute(rig, openRoute, { ...openBody(3), visitId: null });
    expect(res.body).toMatchObject({ state: "connecting", proactive: null });
  });
});

describe("delivery as an idle whisper (the state route)", () => {
  const poll = (rig: ReturnType<typeof testRig>, open: { body: any }) => {
    const d = open.body.deck;
    return callRoute(rig, stateRoute, {
      sessionId: open.body.sessionId,
      generation: 1,
      seen: { epoch: d.epoch, policyRev: d.policyRev, bundleRev: d.bundleRev, rulesRev: d.rulesRev },
      ackStamp: null,
      speechStartedOpsAt: null,
    });
  };

  it("nothing before IDLE_SILENCE_MS of quiet; then the leased moment, once per Permit", async () => {
    const rig = await clone();
    const open = await callRoute(rig, openRoute, openBody(1));
    // The open carries the greeting; the wish that is due waits behind it.
    expect(isOpeningGreeting(open.body.proactive)).toBe(true);
    rig.clock.advance(IDLE_SILENCE_MS - 1_000);
    expect((await poll(rig, open)).body.proactive).toBeNull();
    // Past the open's Permit and 8 s of quiet, the wish is offered as an idle whisper.
    rig.clock.advance(PERMIT_TTL_MS);
    const idle = await poll(rig, open);
    expect(idle.body.proactive).toMatchObject({ permit: { kind: "proactive" }, whisper: { text: "Good luck at 2 PM: Tessellate Labs final interview." } });
    // The next poll, under that Permit, sends nothing again.
    rig.clock.advance(1_000);
    expect((await poll(rig, open)).body.proactive).toBeNull();
  });
});
