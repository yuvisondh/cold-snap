/** Times, distances and weather as short plain text. Calgary keeps UTC-6 all year. */

const HOUR = 3_600_000;
const OFFSET = -6 * HOUR;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WINDS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

/** A date whose getUTC… methods read as Calgary's wall clock. */
export const calgary = (ms: number): Date => new Date(ms + OFFSET);
/** The same calendar day in Calgary at another hour, and optionally in another month. */
export function calgaryAt(ms: number, hour: number, month = calgary(ms).getUTCMonth()): number {
  const d = calgary(ms);
  const last = new Date(Date.UTC(d.getUTCFullYear(), month + 1, 0)).getUTCDate();
  return Date.UTC(d.getUTCFullYear(), month, Math.min(d.getUTCDate(), last)) + hour * HOUR - OFFSET;
}

export function clock(ms: number): string {
  const d = calgary(ms);
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

export function day(ms: number): string {
  const d = calgary(ms);
  return `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}
export const monthName = (month: number): string => MONTHS[month]!;

export function minutes(seconds: number): string {
  if (seconds < 45) return "Under 1 min";
  const m = Math.round(seconds / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Whole minutes on foot, never none. */
export const onFoot = (seconds: number): number => Math.round(Math.max(60, seconds) / 60);
/** Walking time in as few letters as possible. */
export const walk = (seconds: number): string => (seconds < 20 ? "Here" : minutes(Math.max(60, seconds)));
/** 1st, 2nd, 3rd, 11th. */
export const ordinal = (n: number): string => `${n}${(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? "th" : ["th", "st", "nd", "rd"][n % 10]}`;

export function metres(m: number): string {
  if (m < 20) return `${Math.max(1, Math.round(m))} m`;
  return m < 995 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}

/** 1:48.3, as on a finish board. Cut, never rounded up. */
export function raceTime(ms: number): string {
  const tenths = Math.max(0, Math.floor(ms / 100));
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
}

/** Behind is +0.8, ahead is −0.8. */
export function gap(ms: number): string {
  const tenths = Math.trunc(ms / 100) / 10;
  return `${tenths < 0 ? "−" : "+"}${Math.abs(tenths).toFixed(1)}`;
}

export function degrees(t: number): string {
  const r = Math.round(t);
  return `${r < 0 ? "−" : ""}${Math.abs(r)}°`;
}

/** Time until a departure: "Now", "4 min", or the clock when it is more than an hour away. */
export function due(at: number, now: number): string {
  const m = Math.floor((at - now) / 60_000);
  return m < 1 ? "Now" : m <= 60 ? `${m} min` : clock(at);
}

/** The departures after the next one: "then 25 and 40 min". */
export function thenDue(times: number[], now: number): string {
  const said = times.map((at) => due(at, now));
  if (!said.length) return "";
  const minutesOnly = said.every((s) => s.endsWith(" min"));
  return `then ${said.map((s, i) => (minutesOnly && i < said.length - 1 ? s.replace(" min", "") : s)).join(" and ")}`;
}

export function ago(at: number, now: number): string {
  const m = Math.round((now - at) / 60_000);
  if (m < 2) return "just now";
  if (m < 90) return `${m} min ago`;
  return m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

export const compass = (from: number): string => WINDS[Math.round((((from % 360) + 360) % 360) / 45) % 8]!;
export const percent = (share: number): string => `${Math.round(share * 100)}%`;
/** Metres per second as km/h, the unit on Canadian forecasts. */
export const wind = (speed: number): string => `${Math.round(speed * 3.6)} km/h`;
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
