/**
 * Civil-time formatting from a supplied instant (pure; no clock reads). Used for `core/counters.day` and the Head
 * `now` section, which state absolute dates in an IANA zone (R26.7).
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (f === undefined) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "long" });
    formatters.set(zone, f);
  }
  return f;
}

export interface CivilDay {
  /** `YYYY-MM-DD` in the zone. */
  date: string;
  /** English weekday name, e.g. "Tuesday". */
  weekday: string;
}

/** The civil date and weekday of `ms` (integer milliseconds) in `zone`. */
export function civilDay(ms: number, zone: string): CivilDay {
  const parts = partsFormatter(zone).formatToParts(new Date(ms));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, weekday: get("weekday") };
}

const hourFormatters = new Map<string, Intl.DateTimeFormat>();

/** The civil hour (0 to 23) of `ms` in `zone`. Pure: it reads only its arguments. */
export function civilHour(ms: number, zone: string): number {
  let f = hourFormatters.get(zone);
  if (f === undefined) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", hourCycle: "h23" });
    hourFormatters.set(zone, f);
  }
  const hour = Number(f.formatToParts(new Date(ms)).find((p) => p.type === "hour")?.value ?? "0");
  return Number.isFinite(hour) ? hour % 24 : 0;
}
