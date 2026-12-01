// The opening greeting on the call (owner, Nov 30: Franki speaks first when turned on). An open answer's `proactive`
// with one `truth` note under a `postCommitControl` / `ack` Permit is the call's first reply: the model words a hello
// from the Head, the greeting's task and that note, with no input and no tools. A Fixed_Line in the same slot is still
// said exactly, and the Permit's hash still binds the greeting.
// Titles read `<FROM> + <event> -> <TO> (<why>)`.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { payloadHash } from "../admission";
import { type Hasher, canonicalJSON } from "../ids";
import { openingNoteText } from "../opening";
import { tsFromMs } from "../schema/primitives";
import type { Deck, Permit, Proactive, Stamp, W } from "../schema/wire";
import type { Infer } from "../schema/v";
import { sampleHead, testId } from "../testing/samples";
import { MEET_LINE, OPENING_INSTRUCTION, ackNote, sayExactly } from "./lines";
import { type RealtimeServerEvent, type VoiceCommand, type VoiceEvent, type VoiceState, initialVoiceState, isOpeningGreeting, step } from "./machine";

const hasher: Hasher = {
  id: (parts) => createHash("sha256").update(canonicalJSON(parts)).digest("base64url"),
  sha256: (bytes) => createHash("sha256").update(bytes).digest("hex"),
};
const T = Date.UTC(2026, 10, 30, 18);
const SID = testId("session");
const TURN = testId("opening-turn");
const NOTE_TEXT = openingNoteText("Monday evening", ["The owner wants to grow a small garden on the moon by next spring."]);

function deckAt(issued: number): Deck {
  return { epoch: 1, policyRev: 1, generation: 1, bundleRev: 1, rulesRev: 1, issuedAt: tsFromMs(issued), expiresAt: tsFromMs(issued + 60_000), head: sampleHead(), whispers: [], noteWaiting: false, turns: [], cards: [], activePlanId: null };
}
const ss = (d: Deck) => ({ sessionId: SID, epoch: d.epoch, policyRev: d.policyRev, bundleRev: d.bundleRev, rulesRev: d.rulesRev, generation: d.generation });
const ackAt = (d: Deck, at: number) => ({ stamp: ss(d), issuedOpsAt: tsFromMs(at), expiresOpsAt: tsFromMs(at + 2500) });

const greetingNote = (at: number): W => ({ noteId: testId("opening-note"), rev: 1, kind: "truth", text: NOTE_TEXT, rootKeys: [], dependsOn: [], sens: "S0", expiresAt: tsFromMs(at + 10_000), unprompted: true, momentId: null, tokens: [] });

/** The open's `proactive` as the server builds it: one note under the Permit `admitRule` gives the `opening` row. */
function proactiveOf(whisper: W, deck: Deck, at: number): Infer<typeof Proactive> {
  const stamp: Stamp = { ...ss(deck), turnId: TURN };
  const approvedPayloadHash = payloadHash({ stamp, head: deck.head, notes: [whisper], turns: deck.turns, audioIds: [], toolOutput: null }, hasher);
  const permit: Permit = { permitId: testId("opening-permit"), stamp, kind: "postCommitControl", scope: "ack", approvedPayloadHash, noteIds: [whisper.noteId], momentIds: [], expiresAt: tsFromMs(at + 10_000) };
  return { turnId: TURN, permit, whisper, cards: [] };
}

function firstCall(whisperAt: (at: number) => W) {
  let st: VoiceState = initialVoiceState({ transcribeModel: "test-transcribe-model" }, "America/Chicago");
  let now = T;
  const log: VoiceCommand[] = [];
  const ev = (event: VoiceEvent, dt = 0) => {
    now += dt;
    const r = step(st, event, now);
    st = r.state;
    log.push(...r.commands);
    return r.commands;
  };
  const rt = (event: RealtimeServerEvent, dt = 0) => ev({ type: "realtime", event, freshId: testId(`fresh-${log.length}`) }, dt);
  ev({ type: "callPressed", zone: "America/Chicago" });
  const deck = deckAt(now + 200);
  ev({ type: "openOk", response: { sessionId: SID, generation: 1, deck, state: "connecting", ack: ackAt(deck, now + 200), proactive: proactiveOf(whisperAt(now + 200), deck, now + 200), audience: "private" } }, 200);
  ev({ type: "channelOpen" }, 300);
  const atAck = ev({ type: "stateOk", response: { stamp: ss(deck), state: "LISTENING", deck: deckAt(now + 100), ack: ackAt(deck, now + 100), barrierReceiptId: null, proactive: null, audience: null } }, 100);
  return { st: () => st, ev, rt, log, atAck };
}

const creates = (cmds: VoiceCommand[]) => cmds.flatMap((x) => (x.kind === "send" && x.event.type === "response.create" ? [x.event] : []));

describe("the opening greeting on the call", () => {
  it("CONNECTING + stateOk (ack matches) -> HELD, then one reply the model words: the Head, the greeting's task and the note, no input, no tools", () => {
    const c = firstCall(greetingNote);
    const verify = c.atAck.find((x) => x.kind === "verifyPermit");
    expect(c.st()).toMatchObject({ phase: "HELD", proactive: null });
    if (verify?.kind !== "verifyPermit") throw new Error("no verifyPermit");
    const said = creates(c.ev({ type: "permitChecked", permitId: verify.permitId, hash: payloadHash(verify.payload, hasher) }));
    expect(said).toHaveLength(1);
    const response = said[0]!.response as { instructions: string; input: unknown[]; tools: unknown[]; tool_choice?: string; conversation: string; metadata: Record<string, string> };
    expect(response.input).toEqual([]);
    expect(response.tools).toEqual([]);
    expect(response.tool_choice).toBeUndefined();
    expect(response.conversation).toBe("none");
    expect(response.instructions.startsWith(sampleHead().text)).toBe(true);
    expect(response.instructions).toContain(OPENING_INSTRUCTION);
    expect(response.instructions.endsWith(`\n\nNotes:\n- ${NOTE_TEXT}`)).toBe(true);
    // Not a Fixed_Line: nothing tells the model to say the note's words exactly.
    expect(response.instructions).not.toContain("Say exactly this");
    expect(response.metadata).toMatchObject({ purpose: "speech", turnId: TURN, noteIds: testId("opening-note") });
  });

  it("SPEAKING + response.done -> LISTENING, with the hello's words in one transcript receipt for the greeting's turn", () => {
    const c = firstCall(greetingNote);
    const verify = c.atAck.find((x) => x.kind === "verifyPermit");
    if (verify?.kind !== "verifyPermit") throw new Error("no verifyPermit");
    c.ev({ type: "permitChecked", permitId: verify.permitId, hash: payloadHash(verify.payload, hasher) });
    const meta = { purpose: "speech", turnId: TURN, generation: "1", noteIds: testId("opening-note") };
    c.rt({ type: "response.created", response: { id: "resp_1", metadata: meta } }, 20);
    c.rt({ type: "output_audio_buffer.started", response_id: "resp_1" }, 200);
    c.rt({ type: "response.output_audio_transcript.done", response_id: "resp_1", transcript: "Evening, Jeffrey! How's the moon garden coming along?" }, 900);
    const done = c.rt({ type: "response.done", response: { id: "resp_1", metadata: meta } }, 10);
    c.rt({ type: "output_audio_buffer.stopped", response_id: "resp_1" }, 10);
    const transcripts = [...c.log, ...done].flatMap((x) => (x.kind === "receipt" && x.body.kind === "transcript" ? [x.body] : []));
    expect(transcripts.length).toBeGreaterThan(0);
    expect(transcripts[0]).toMatchObject({ stamp: expect.objectContaining({ turnId: TURN }), responseId: "resp_1", text: "Evening, Jeffrey! How's the moon garden coming along?" });
    expect(c.st().phase).toBe("LISTENING");
    // The greeting's Permit is not a `proactive` one: no `admitted` receipt goes out for it.
    expect(c.log.some((x) => x.kind === "receipt" && x.body.kind === "admitted")).toBe(false);
  });

  it("CONNECTING + stateOk with a greeting whose hash doesn't match -> nothing is said (the Permit check still binds it)", () => {
    const c = firstCall(greetingNote);
    const verify = c.atAck.find((x) => x.kind === "verifyPermit");
    if (verify?.kind !== "verifyPermit") throw new Error("no verifyPermit");
    expect(creates(c.ev({ type: "permitChecked", permitId: verify.permitId, hash: "0".repeat(64) }))).toEqual([]);
  });

  it("a Fixed_Line in the same slot is still said exactly: only a `truth` note makes a greeting", () => {
    const c = firstCall((at) => ackNote(MEET_LINE, testId("meet-note"), tsFromMs(at + 10_000)));
    const verify = c.atAck.find((x) => x.kind === "verifyPermit");
    if (verify?.kind !== "verifyPermit") throw new Error("no verifyPermit");
    const said = creates(c.ev({ type: "permitChecked", permitId: verify.permitId, hash: payloadHash(verify.payload, hasher) }));
    expect(said[0]).toMatchObject({ response: expect.objectContaining({ tools: [], instructions: sayExactly(MEET_LINE) }) });
  });

  it("isOpeningGreeting: the Permit's kind and scope, a truth note, no moment and no source", () => {
    const deck = deckAt(T);
    const greeting = proactiveOf(greetingNote(T), deck, T);
    expect(isOpeningGreeting(greeting)).toBe(true);
    expect(isOpeningGreeting(proactiveOf(ackNote(MEET_LINE, testId("meet-note"), tsFromMs(T + 10_000)), deck, T))).toBe(false);
    expect(isOpeningGreeting({ ...greeting, permit: { ...greeting.permit, kind: "proactive" } })).toBe(false);
    expect(isOpeningGreeting({ ...greeting, permit: { ...greeting.permit, scope: "reply" } })).toBe(false);
    expect(isOpeningGreeting({ ...greeting, whisper: { ...greeting.whisper, kind: "moment", momentId: testId("moment") } })).toBe(false);
    expect(isOpeningGreeting({ ...greeting, source: "webSearch", asks: false })).toBe(false);
  });
});
