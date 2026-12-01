// The opening greeting's pure parts (owner, Nov 30: Franki speaks first when turned on): which Memory lines may be
// asked after, how two are picked, the owner's part of the day, the note's words, and the Server_Rule row.
import { describe, expect, it } from "vitest";
import { serverRule, type RuleInput } from "./admission";
import { compileHead, headOpeners, type HeadMemory } from "./head";
import { OPENER_LINE_CHARS, OPENER_MAX, OPENER_POOL, type OpenerLine, dayPart, openerTier, openingNoteText, openingWhen, pickOpeners } from "./opening";
import type { Au } from "./schema/primitives";
import type { Evidence, Memory } from "./schema/records";
import { sampleCoreDocs, sampleEC, sampleEvidence, sampleMemory, sampleSnapshot, testId } from "./testing";

const EVIDENCE: [string, Evidence][] = [[testId("ev"), sampleEvidence()]];
const NOW = Date.UTC(2026, 10, 30, 18);
const OTHER = testId("entity-other");

function row(n: string | number, o: Partial<Memory> = {}): HeadMemory {
  const memory = sampleMemory({
    key: testId(`k-${n}`),
    predicate: "goal",
    kind: "goal",
    subjectId: "self",
    args: { domain: "other" },
    value: { kind: "text", text: `thing ${n}` },
    assertedAt: "2026-11-20T12:00:00.000Z",
    ...o,
  });
  return { id: testId(`m-${n}`), memory };
}

const compile = (memories: readonly HeadMemory[], audience: Au = "private") => {
  const input = { memories, ec: sampleEC(), snapshot: sampleSnapshot({ memories: memories.map((m) => [m.id, m.memory] as [string, Memory]), evidence: EVIDENCE }), rules: sampleCoreDocs().rules, clock: { worldClock: { now: NOW, zone: "America/Chicago" }, opsClock: { now: NOW } }, audience };
  const r = compileHead(input);
  if (!r.ok) throw new Error("head over budget");
  return { ...r, openers: headOpeners(input) };
};

const line = (n: number, o: Partial<OpenerLine> = {}): OpenerLine => ({ id: testId(`m-${n}`), rev: 1, text: `Line ${n}.`, rootKeys: [], dependsOn: [], predicate: "goal", assertedAt: "2026-11-20T12:00:00.000Z", ...o });

describe("openerTier: what the greeting may ask after", () => {
  it("a goal, commitment, event or habit the owner told about themselves at S0 comes first; an episode, a fact or their work next", () => {
    for (const predicate of ["goal", "commitment", "event", "habit"] as const) expect(openerTier(sampleMemory({ predicate, subjectId: "self", sens: "S0", sourceClass: "U" }))).toBe(0);
    for (const predicate of ["episode", "fact", "employment.role"] as const) expect(openerTier(sampleMemory({ predicate, subjectId: "self", sens: "S0", sourceClass: "C" }))).toBe(1);
  });

  it("never S1 or S2, never own-source, third-party or inferred, never about someone else", () => {
    const told = { predicate: "goal" as const, subjectId: "self", sens: "S0" as const, sourceClass: "U" as const };
    expect(openerTier(sampleMemory({ ...told, sens: "S1" }))).toBeNull();
    expect(openerTier(sampleMemory({ ...told, sens: "S2" }))).toBeNull();
    for (const sourceClass of ["O", "T", "M"] as const) expect(openerTier(sampleMemory({ ...told, sourceClass }))).toBeNull();
    expect(openerTier(sampleMemory({ ...told, subjectId: OTHER }))).toBeNull();
  });

  it("never a name, a person, a home, a preference, a handling note, an allergy, a guess or a loop", () => {
    for (const predicate of ["identity.name", "identity.alias", "person.relation", "person.life", "employment.status", "place.residence", "preference.food", "preference.schedule", "preference.style", "handling", "allergy", "recommendation", "care", "hypothesis", "bit", "story", "loop"] as const) {
      expect(openerTier(sampleMemory({ predicate, subjectId: "self", sens: "S0", sourceClass: "U" }))).toBeNull();
    }
  });
});

describe("headOpeners, beside the Head", () => {
  it("lists the lines that may be asked after, tier first and newest first, as the Head words them", () => {
    const fact = row("fact", { predicate: "fact", kind: "fact", args: { topic: "home", label: null }, assertedAt: "2026-11-29T12:00:00.000Z" });
    const older = row("old-goal", { assertedAt: "2026-11-10T12:00:00.000Z" });
    const newer = row("new-goal", { assertedAt: "2026-11-25T12:00:00.000Z" });
    const r = compile([fact, older, newer]);
    expect(r.openers.map((o) => o.id)).toEqual([newer.id, older.id, fact.id]);
    for (const o of r.openers) {
      expect(r.lines.some((l) => l.ref?.id === o.id && l.text === `- ${o.text}`)).toBe(true);
      expect(o.text.startsWith("- ")).toBe(false);
    }
  });

  it("at most OPENER_POOL lines, and none outside a private audience", () => {
    const many = Array.from({ length: OPENER_POOL + 3 }, (_, i) => row(`g${i}`, { assertedAt: `2026-11-${String(10 + i).padStart(2, "0")}T12:00:00.000Z` }));
    expect(compile(many).openers).toHaveLength(OPENER_POOL);
    expect(compile(many, "company").openers).toEqual([]);
    expect(compile(many, "unknown").openers).toEqual([]);
  });

  it("leaves out S1, a line about someone else, a class the owner didn't tell, and a line the Head's filter refused", () => {
    const ok = row("ok");
    const r = compile([ok, row("s1", { sens: "S1" }), row("other", { subjectId: OTHER }), row("own", { sourceClass: "O" }), row("history", { status: "history" }), row("s2", { sens: "S2" })]);
    expect(r.openers.map((o) => o.id)).toEqual([ok.id]);
  });

  it("carries the Memory's lineage, so a forget of it reaches the note", () => {
    const m = row("lineage", { rootKeys: [testId("rk-1")] });
    const [o] = compile([m]).openers;
    expect(o).toMatchObject({ id: m.id, rev: m.memory.rev, rootKeys: m.memory.rootKeys, dependsOn: m.memory.dependsOn, predicate: "goal" });
  });

  it("adds nothing to the Head's text", () => {
    const m = row("same");
    const r = compile([m]);
    expect(r.head.sections.find((s) => s.id === "openers")?.tokens).toBe(0);
  });
});

describe("pickOpeners", () => {
  const pool = Array.from({ length: OPENER_POOL }, (_, i) => line(i));

  it("takes at most two of the pool, the same two for the same Session", () => {
    const a = pickOpeners(pool, "session-a");
    expect(a).toHaveLength(OPENER_MAX);
    expect(pickOpeners([...pool].reverse(), "session-a")).toEqual(a);
    for (const p of a) expect(pool).toContainEqual(p);
    expect(new Set(a.map((p) => p.id)).size).toBe(a.length);
  });

  it("turns with the Session: over many calls every line of the pool gets picked", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) for (const p of pickOpeners(pool, `session-${i}`)) seen.add(p.id);
    expect(seen.size).toBe(pool.length);
  });

  it("an empty pool gives nothing, a pool of one gives that one", () => {
    expect(pickOpeners([], "s")).toEqual([]);
    expect(pickOpeners([line(1)], "s")).toEqual([line(1)]);
  });
});

describe("the owner's part of the day", () => {
  it("5 to 12 morning, 12 to 17 afternoon, 17 to 22 evening, the rest night", () => {
    expect([4, 5, 11, 12, 16, 17, 21, 22, 0].map(dayPart)).toEqual(["night", "morning", "morning", "afternoon", "afternoon", "evening", "evening", "night", "night"]);
  });

  it("reads the hour in the owner's zone, not UTC", () => {
    const at = Date.UTC(2026, 10, 30, 23, 30); // Monday 23:30 UTC
    expect(openingWhen(at, "UTC")).toBe("Monday night");
    expect(openingWhen(at, "America/Chicago")).toBe("Monday evening"); // 17:30
    expect(openingWhen(at, "Asia/Tokyo")).toBe("Tuesday morning"); // 08:30
  });
});

describe("openingNoteText", () => {
  it("with nothing to ask after, says only when it is", () => {
    expect(openingNoteText("Monday evening", [])).toBe("It is Monday evening for the owner. Nothing is listed to ask after.");
  });

  it("quotes each line, with no quote mark or line break of its own, cut to its share", () => {
    const text = openingNoteText("Monday evening", ['The owner said "hello"\nand left.', "x".repeat(OPENER_LINE_CHARS + 50)]);
    expect(text).toBe(`It is Monday evening for the owner. The owner told you this earlier, and you may ask after one of them: "The owner said hello and left." or "${"x".repeat(OPENER_LINE_CHARS)}"`);
    expect(text.length).toBeLessThanOrEqual(1024);
  });
});

describe("the Server_Rule's opening row", () => {
  const base: RuleInput = { source: "typed", transcript: "final", judge: "typed", parse: { kind: "none" }, regexMatch: false, audience: "private", narrowedHere: false, callLive: false, parseGap: false, noteSens: "S0", wordsPer2s: true, allFinal: true, toolParseCommitted: false, wave: "B", opening: true };

  it("private: a postCommitControl Permit of scope ack, S0 notes only, no Fixed_Line, cutting nothing", () => {
    expect(serverRule(base)).toEqual({ kind: "permit", permit: "postCommitControl", scope: "ack", notes: "S0", line: null, swap: "none", cut: false, reasons: [] });
  });

  it("any other audience holds", () => {
    for (const audience of ["company", "unknown"] as const) expect(serverRule({ ...base, audience })).toMatchObject({ kind: "hold", reasons: ["audience"] });
  });

  it("a call closed by narrowing still speaks no more, and the first meeting's line still goes first", () => {
    expect(serverRule({ ...base, narrowedHere: true })).toMatchObject({ kind: "hold", blocked: true });
    expect(serverRule({ ...base, meetLine: "Hi, I'm Franki. I'm here to make your life easier. What should I call you?" })).toMatchObject({ kind: "permit", scope: "ack", notes: "none" });
  });

  it("without the flag, the same input gets no such Permit", () => {
    const { opening: _opening, ...plain } = base;
    expect(serverRule(plain)).toMatchObject({ kind: "permit", permit: "recoveryOnly" });
  });
});
