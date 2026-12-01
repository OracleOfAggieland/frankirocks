/**
 * The opening greeting (owner, Nov 30: "make Franki talk first when turned on… something natural but also useful based
 * on what he knows about the user"). Pure: every function here reads only its arguments.
 *
 * Code picks what may be raised and the voice model only words it (memory-spec §3 The Head: "Openers, ≤2, S0 only"):
 *   - `openerPool` (called by `headOpeners`, over the lines that already passed the Head's own filter) keeps what the
 *     owner told Franki about their own life at S0: goals, commitments, events and habits first, then episodes, facts
 *     and their work, newest first. Nothing about another person, nothing S1 or S2, nothing third-party or inferred,
 *     and nothing that names someone who died (G15).
 *   - `pickOpeners` takes at most two of the pool, turning with the Session so two calls rarely open on the same thing.
 *   - `openingNoteText` words the one note the greeting's Permit carries: the owner's local part of the day and the
 *     picked lines, quoted. The model is told to raise at most one of them (`OPENING_INSTRUCTION`).
 */
import type { Memory } from "./schema/records";
import type { W } from "./schema/wire";
import { civilDay, civilHour } from "./time";
import { quoteSafe } from "./voice/lines";

/** Spec §3: at most two openers. */
export const OPENER_MAX = 2;
/** The newest candidates the picks turn among. */
export const OPENER_POOL = 6;
/** One opener line's share of the note (`W.text` holds 1,024 characters). */
export const OPENER_LINE_CHARS = 240;

/** What the owner is working toward or has coming up, then what happened and what they do. Anything else is never raised. */
const OPENER_TIER: Partial<Record<Memory["predicate"], number>> = {
  goal: 0,
  commitment: 0,
  event: 0,
  habit: 0,
  episode: 1,
  fact: 1,
  "employment.role": 1,
};

/** One line the greeting may raise, with the lineage its note carries. */
export interface OpenerLine {
  /** The Memory's ID and revision. */
  id: string;
  rev: number;
  /** The Head's own line for it, renames applied, without the list dash. */
  text: string;
  rootKeys: W["rootKeys"];
  dependsOn: W["dependsOn"];
  predicate: Memory["predicate"];
  assertedAt: string;
}

/**
 * Whether a Memory that already passed the Head's filter may be raised in the greeting: told by the owner (class U or
 * C), S0, about the owner, and of a kind worth asking after.
 */
export function openerTier(m: Memory): number | null {
  if (m.sens !== "S0" || (m.sourceClass !== "U" && m.sourceClass !== "C") || m.subjectId !== "self") return null;
  return OPENER_TIER[m.predicate] ?? null;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The pool in its fixed order: tier, then newest told, then ID; at most `OPENER_POOL`. */
export function openerPool(candidates: readonly { line: OpenerLine; tier: number }[]): OpenerLine[] {
  return [...candidates]
    .sort((a, b) => a.tier - b.tier || cmp(b.line.assertedAt, a.line.assertedAt) || cmp(a.line.id, b.line.id))
    .slice(0, OPENER_POOL)
    .map((c) => c.line);
}

/** FNV-1a over UTF-16 code units: a stable shuffle key, nothing more. */
function mix(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** At most two of the pool, ordered by a key of the seed (the Session) and the Memory, so the picks turn call by call. */
export function pickOpeners(pool: readonly OpenerLine[], seed: string): OpenerLine[] {
  return [...pool].sort((a, b) => mix(`${seed}:${a.id}`) - mix(`${seed}:${b.id}`) || cmp(a.id, b.id)).slice(0, OPENER_MAX);
}

export type DayPart = "morning" | "afternoon" | "evening" | "night";

/** 5 to 12 is morning, 12 to 17 afternoon, 17 to 22 evening, the rest night. */
export function dayPart(hour: number): DayPart {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 22) return "evening";
  return "night";
}

/** "Monday evening" for the owner, from the world clock and their zone. */
export function openingWhen(worldNowMs: number, zone: string): string {
  return `${civilDay(worldNowMs, zone).weekday} ${dayPart(civilHour(worldNowMs, zone))}`;
}

/** The text of the greeting's one note: when it is for the owner, and the lines the model may ask after, quoted. */
export function openingNoteText(when: string, lines: readonly string[]): string {
  const lead = `It is ${when} for the owner.`;
  if (lines.length === 0) return `${lead} Nothing is listed to ask after.`;
  const quoted = lines.map((l) => `"${quoteSafe(l).slice(0, OPENER_LINE_CHARS)}"`).join(" or ");
  return `${lead} The owner told you this earlier, and you may ask after one of them: ${quoted}`;
}
