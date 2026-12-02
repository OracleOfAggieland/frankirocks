/**
 * The opening greeting (owner, Nov 30: "make Franki talk first when turned on. He should say something natural but
 * also useful based on what he knows about the user."). On a call's open, before the owner speaks, Franki says a short
 * hello the voice model words from one note code wrote: the owner's part of the day and at most two things they told
 * Franki (`core/opening.ts`). It is the open's last choice of a first line:
 *
 *   1. a forget's acknowledgment, 2. the swap line, 3. the first meeting's line (all in the open's transaction, as
 *      before), 4. this greeting, admitted in the same transaction. A greeting keeps the slot (owner, Dec 1: "You
 *      never start a conversation with a human without a greeting"): a Moment that is due (a wish, the takeout offer)
 *      is said at the call's first quiet moment, by the state route's idle whisper. 5. Only an open that may not
 *      greet (a typed open, a reconnect, the switch off) still takes delivery's opening Moment as its first line.
 *
 * Nothing is stored for it: no row counts greetings and no cap applies, since the owner asked for the call. What was
 * said is the assistant Turn its transcript receipt writes, as for any reply.
 */
import { type Hasher, type ID, type OpenSurface, type OpenerLine, type RuleInput, type Session, type W, msFromTs, openingNoteText, openingWhen, pickOpeners } from "@franki/core";
import type { Env } from "./config/env";
import { sessionHadCall } from "./meet";
import { LIVE_STATUSES } from "./sessions";

/**
 * On unless FRANKI_SPEAK_FIRST is "off": the switch that turns the greeting off without a code change. The first
 * meeting's line, the swap line, a forget's acknowledgment and delivery's opening Moment don't read it.
 */
export function speakFirstOn(env: Env = process.env): boolean {
  return env.FRANKI_SPEAK_FIRST !== "off";
}

/** A Session replaced while live, with a call and talk this recent, is a call being reconnected, not one turned on. */
export const OPENING_RESUME_MS = 120_000;

/** The turn a greeting is said as: one per Session. */
export const openingTurnId = (hasher: Pick<Hasher, "id">, sessionId: string): ID => hasher.id(["opening", sessionId]) as ID;

/** The greeting's one note. */
export const openingNoteId = (hasher: Pick<Hasher, "id">, sessionId: string): ID => hasher.id(["note", "opening", sessionId]) as ID;

export interface OpeningConditions {
  /** The open's surface (`openSurface`): a typed open has nobody to hear a greeting. */
  surface: OpenSurface;
  /** A forget acknowledgment was taken on this open. */
  acked: boolean;
  /** The open inherited a Session (a narrowed audience or a swap): it says the swap line or nothing. */
  inherited: boolean;
  audience: string;
  /** The new Session's crisis modifier is set. */
  crisis: boolean;
  /** The owner's hold runs (`holdCarried`): care first, no cheerful hello. */
  held: boolean;
  /** The open takes over a call that was just in use (`resumesCall`). */
  resumed: boolean;
}

/**
 * Whether this open greets, the switch and the lines ahead of it aside: a call's open, private with nothing inherited,
 * no acknowledgment taken, no crisis or hold, and not a reconnect.
 */
export const mayGreet = (c: OpeningConditions): boolean => c.surface === "call" && !c.acked && !c.inherited && c.audience === "private" && !c.crisis && !c.held && !c.resumed;

/**
 * Whether the Session this open replaces was a call in use moments ago: still live (the owner did not hang it up), it
 * had a call, and its last turn is inside `OPENING_RESUME_MS`. Then the open is a reconnect after a dropped connection
 * (or a reload mid-call), and a second hello would land in the middle of a conversation. A Session whose call never
 * connected doesn't count, so a retry after a failed start still greets.
 */
export function resumesCall(prior: Pick<Session, "status" | "callId" | "registeredCallIds" | "lastTurnAt"> | null, opsNow: number): boolean {
  return prior !== null && LIVE_STATUSES.includes(prior.status) && sessionHadCall(prior) && opsNow - msFromTs(prior.lastTurnAt) < OPENING_RESUME_MS;
}

/** The Server_Rule input of the greeting: a typed shape with no call, as the first meeting's line has. */
export const openingRule: RuleInput = {
  source: "typed",
  transcript: "final",
  judge: "typed",
  parse: { kind: "none" },
  regexMatch: false,
  audience: "private",
  narrowedHere: false,
  callLive: false,
  parseGap: false,
  noteSens: "S0",
  wordsPer2s: true,
  allFinal: true,
  toolParseCommitted: false,
  wave: "B",
  opening: true,
};

const NOTE_ROOT_KEYS_MAX = 128;
const NOTE_DEPENDS_MAX = 256;

/**
 * The greeting's note: S0, unprompted, carrying the lineage of every line it quotes, so a forget of one reaches it. The
 * picks turn with the Session; a pick whose lineage would not fit the note is left out, last first.
 */
export function openingNote(x: { hasher: Pick<Hasher, "id">; sessionId: string; openers: readonly OpenerLine[]; worldNow: number; zone: string; expiresAt: string }): W {
  let picks = pickOpeners(x.openers, x.sessionId);
  const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];
  const lineage = () => ({ rootKeys: uniq(picks.flatMap((p) => p.rootKeys)), dependsOn: uniq(picks.flatMap((p) => p.dependsOn)) });
  while (picks.length > 0 && (lineage().rootKeys.length > NOTE_ROOT_KEYS_MAX || lineage().dependsOn.length > NOTE_DEPENDS_MAX)) picks = picks.slice(0, -1);
  const { rootKeys, dependsOn } = lineage();
  return {
    noteId: openingNoteId(x.hasher, x.sessionId),
    rev: 1,
    kind: "truth",
    text: openingNoteText(openingWhen(x.worldNow, x.zone), picks.map((p) => p.text)),
    rootKeys,
    dependsOn,
    sens: "S0",
    expiresAt: x.expiresAt,
    unprompted: true,
    momentId: null,
    tokens: [],
  };
}
