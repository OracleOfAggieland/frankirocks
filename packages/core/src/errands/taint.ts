/**
 * Brief 049 part A, review fix V1: an Errand's lines tainted by the whole run, decided by code from what the planner
 * was SHOWN, never from what it chose to cite. Pure. Runs after `checkErrandResult`.
 *
 * Always:
 *   - a read's class is the lowest-trust of the agent's own and the Evidence's now; its sensitivity the highest;
 *   - a line's sensitivity is the highest over every shown read of the run (and its own refs);
 *   - a line's text is cleaned (`cleanErrandText`, review fix V3); a line empty after cleaning is dropped; a ref the
 *     planner was never shown is dropped from its line, and a line left with none is dropped;
 *   - if any shown read is class T or M and is neither mail with a known sender nor an event on the owner's calendar,
 *     every line is card only;
 *   - otherwise, if the run has shown T or M reads, a line may be spoken in one of two ways, each attributed by code:
 *       * mail: EVERY ref it cites is someone else's mail with a known sender (review fix E9: a line that mixes one
 *         with an own message or an event, or cites none, is card only), attributed to every sender it cites, at
 *         most `ERRAND_ATTRIBUTED_SENDERS_MAX` (more: card only);
 *       * calendar (owner, Nov 30: a calendar answer was card only whenever one event of the week was someone else's
 *         invitation, which is most weeks): EVERY ref it cites is an event, the owner's own or an invitation,
 *         attributed to the calendar (`ERRAND_CALENDAR_ATTRIBUTION`). It must cite an invitation, or every third-party
 *         read the run was shown must be an invitation, so whatever third-party text the line may carry is calendar
 *         text. A line that mixes an event with mail stays card only;
 *   - owner ruling, Nov 19 (lane mail-limits): the mail way holds whether or not the owner has mailed the sender. A
 *     sender is named by the display name the agent kept (it keeps one only for a sender the owner mailed or whose
 *     domain passed DMARC), else by address; a sender with neither a safe name nor a plain address can't be named, so
 *     its line is card only;
 *   - only a run with no shown T or M read speaks its lines as `O`, with no attribution.
 * With `opaque` (a read that could not be registered), every line is card only.
 * Never: reads a clock, a store or a model.
 */
import type { Class, Sens } from "../schema/primitives";
import type { ErrandLine, ErrandRead } from "../schema/records";
import { SAFE_NAME_FALLBACK, safeName } from "../safe-name";
import { civilDay } from "../time";
import { cleanErrandText } from "./clean";
import { ERRAND_LINE_CHARS } from "./limits";
import { ERRAND_CALENDAR_ATTRIBUTION } from "./lines";
import type { CheckedLine, ErrandRefView } from "./result";

/** At most this many senders are named in one spoken line's attribution; a line that cites more is card only. */
export const ERRAND_ATTRIBUTED_SENDERS_MAX = 2;

const TRUST: readonly Class[] = ["U", "C", "O", "T", "M"];
const SENS: readonly Sens[] = ["S0", "S1", "S2"];
const lowerTrust = (a: Class, b: Class): Class => (TRUST.indexOf(b) > TRUST.indexOf(a) ? b : a);
const higherSens = (a: Sens, b: Sens): Sens => (SENS.indexOf(b) > SENS.indexOf(a) ? b : a);
const third = (c: Class) => c === "T" || c === "M";

interface Effective {
  read: ErrandRead;
  cls: Class;
  sens: Sens;
}

/**
 * A read of someone else's mail with a known sender: third-party text that may be spoken, named by its sender. Owner
 * ruling, Nov 19: the sender need not be one the owner has mailed.
 */
const sayableMail = (r: Effective): boolean => third(r.cls) && r.read.source.kind === "mail" && r.read.sender !== null;
/** An event on the owner's calendar: the owner's own, or someone else's invitation. */
const onCalendar = (r: Effective): boolean => r.read.source.kind === "event";
/**
 * Third-party text that may be spoken: mail with a known sender, or (owner, Nov 30) an invitation on the owner's
 * calendar, attributed to the calendar.
 */
const sayableThird = (r: Effective): boolean => sayableMail(r) || (third(r.cls) && onCalendar(r));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A day word for an instant (review fix E5): today, yesterday, a weekday within the last week, else month and day
 * ("Oct 2"); never an ISO date.
 */
export function errandDayWord(atIso: string, nowMs: number, zone: string): string | null {
  const at = Date.parse(atIso);
  if (!Number.isFinite(at)) return null;
  const day = civilDay(at, zone);
  const today = civilDay(nowMs, zone);
  const yesterday = civilDay(nowMs - 86_400_000, zone);
  if (day.date === today.date) return "today";
  if (day.date === yesterday.date) return "yesterday";
  if (nowMs - at < 6 * 86_400_000 && at <= nowMs) return day.weekday;
  const [, m, d] = day.date.split("-").map(Number) as [number, number, number];
  return `${MONTHS[m - 1] ?? ""} ${d}`.trim();
}
const when = errandDayWord;

/** Review fix T5: an address shown as itself only when it is plainly one; else a neutral stand-in. */
const ADDRESS_LABEL = /^[a-z0-9][a-z0-9._%+'-]{0,63}@[a-z0-9](?:[a-z0-9-]{0,62}\.)+[a-z]{2,24}$/;
export const UNKNOWN_ADDRESS_LABEL = "an unknown address";
export const errandAddressLabel = (address: string): string => {
  const a = address.trim().toLowerCase();
  return a.length <= 254 && ADDRESS_LABEL.test(a) ? a : UNKNOWN_ADDRESS_LABEL;
};

/**
 * Owner ruling, Nov 19: a sender by the display name the agent kept when it passes `safeName`, else by address
 * (review fix T5's label). The agent keeps a display name only for a sender the owner mailed or one Gmail
 * authenticated, so a stranger's chosen name is never said for an unchecked domain.
 */
const nameOf = (r: ErrandRead): string => {
  const name = safeName(r.sender?.name ?? (r.source.kind === "mail" ? r.source.from : ""));
  if (name !== SAFE_NAME_FALLBACK || r.sender === null) return name;
  const address = errandAddressLabel(r.sender.address);
  return address === UNKNOWN_ADDRESS_LABEL ? SAFE_NAME_FALLBACK : address;
};
// Review fix V8: one address under two names is two senders, so each is named (or the line is card only).
const keyOf = (r: ErrandRead): string => `${r.sender !== null ? r.sender.address.trim().toLowerCase() : ""}|${nameOf(r)}`;
/** Review fix V8: a sender with neither a safe name nor a plain address cannot be named, so its line is card only. */
const nameable = (r: ErrandRead): boolean => nameOf(r) !== SAFE_NAME_FALLBACK;

/**
 * Code's attribution for the third-party reads a line cites: "From Dana Park, Tuesday:", "From Dana Park and Pat Lee,
 * today:", "From Dana Park (Tuesday) and Pat Lee (today):"; past two senders, "…and others:". Invitations alone are
 * attributed to the owner's calendar. Null with none.
 */
export function errandAttributionFor(reads: readonly ErrandRead[], nowMs: number, zone: string): string | null {
  const mail = reads.filter((r) => r.source.kind === "mail");
  if (mail.length === 0) return reads.length === 0 ? null : ERRAND_CALENDAR_ATTRIBUTION;
  const bySender = new Map<string, ErrandRead>();
  for (const r of mail) if (!bySender.has(keyOf(r))) bySender.set(keyOf(r), r);
  const senders = [...bySender.values()];
  const named = senders.slice(0, ERRAND_ATTRIBUTED_SENDERS_MAX);
  const days = named.map((r) => (r.source.kind === "mail" ? when(r.source.at, nowMs, zone) : null));
  const others = senders.length > ERRAND_ATTRIBUTED_SENDERS_MAX ? " and others" : "";
  if (named.length === 1) return days[0] === null ? `From ${nameOf(named[0]!)}${others}:` : `From ${nameOf(named[0]!)}${others}, ${days[0]}:`;
  const [a, b] = [named[0]!, named[1]!];
  if (days[0] !== null && days[0] === days[1]) return `From ${nameOf(a)}${others === "" ? " and " : ", "}${nameOf(b)}${others}, ${days[0]}:`;
  const part = (r: ErrandRead, d: string | null) => (d === null ? nameOf(r) : `${nameOf(r)} (${d})`);
  return `From ${part(a, days[0]!)}${others === "" ? " and " : ", "}${part(b, days[1]!)}${others}:`;
}

/** The run's lines as they may be said or shown. */
export function taintErrandLines(lines: readonly CheckedLine[], reads: readonly ErrandRead[], views: readonly ErrandRefView[], at: { nowMs: number; zone: string }, opaque = false): ErrandLine[] {
  const view = new Map(views.map((v) => [v.ref, v]));
  const eff = new Map<string, Effective>();
  for (const r of reads) {
    const v = view.get(r.ref);
    const cls = v === undefined || v.cls === null ? r.cls : lowerTrust(r.cls, v.cls);
    const sens = v === undefined || v.cls === null ? r.sens : higherSens(r.sens, v.sens);
    eff.set(r.ref, { read: r, cls, sens });
  }
  const shown = [...eff.values()].filter((e) => e.read.shown);
  const runSens = shown.reduce<Sens>((a, e) => higherSens(a, e.sens), "S0");
  const runCls = shown.reduce<Class>((a, e) => lowerTrust(a, e.cls), "U");
  // `opaque`: a tool read something it could not register, so the planner may have seen text nobody knows.
  const untrusted = opaque || shown.some((e) => third(e.cls) && !sayableThird(e));
  const hasThird = shown.some((e) => third(e.cls));
  // Every third-party read the planner was shown is an invitation on the owner's calendar.
  const thirdAllCalendar = shown.every((e) => !third(e.cls) || onCalendar(e));

  const out: ErrandLine[] = [];
  for (const l of lines) {
    const text = cleanErrandText(l.text).slice(0, ERRAND_LINE_CHARS).trim();
    const cited = l.refs.map((r) => eff.get(r)).filter((e): e is Effective => e !== undefined && e.read.shown);
    if (text.length === 0 || cited.length === 0) continue;
    const refs = cited.map((e) => e.read.ref);
    const sens = cited.reduce<Sens>((a, e) => higherSens(a, e.sens), higherSens(l.sens, runSens));
    const citedThird = cited.filter((e) => third(e.cls));
    if (untrusted || hasThird) {
      // Card only, unless every shown third-party read may be spoken and this line is one of two kinds.
      let speak: boolean;
      let attribution: string | null;
      if (cited.every(onCalendar)) {
        // Owner, Nov 30: a line resting only on the owner's calendar, said as the calendar's. It cites an invitation,
        // or every third-party read of the run is one (so any third-party text it carries is calendar text).
        speak = !untrusted && (citedThird.length > 0 || thirdAllCalendar);
        attribution = speak || citedThird.length > 0 ? ERRAND_CALENDAR_ATTRIBUTION : null;
      } else {
        // Review fix E9: every ref the line cites must be someone's mail, with at most two senders to name; a mix
        // (with an own message, or with an event) is card only.
        const senders = new Set(citedThird.map((e) => keyOf(e.read)));
        speak = !untrusted && citedThird.length > 0 && cited.every(sayableMail) && citedThird.every((e) => nameable(e.read)) && senders.size <= ERRAND_ATTRIBUTED_SENDERS_MAX;
        attribution = errandAttributionFor(citedThird.map((e) => e.read), at.nowMs, at.zone);
      }
      out.push({ text, refs, cls: lowerTrust(cited.reduce<Class>((a, e) => lowerTrust(a, e.cls), l.cls), runCls), sens, attribution, speak });
      continue;
    }
    // No shown third-party read: the run's own records, spoken as O.
    out.push({ text, refs, cls: lowerTrust(l.cls, "O"), sens, attribution: null, speak: true });
  }
  return out;
}
