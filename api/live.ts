/**
 * GET /api/live: Calgary Transit's three live feeds, cut down to campus.
 *
 * Browsers cannot read the City's feeds (no CORS, 700 kB each time), so this fetches them, keeps
 * what matters here and answers in world metres. One file on purpose: every other file in `api/`
 * would become a web address of its own.
 */

export interface Alert {
  routes: string[];
  stops: string[];
  /** Plain text, never HTML. */
  text: string;
}

export interface Live {
  /** When the City made this data, Unix milliseconds. */
  at: number;
  /** Trip number, bus number, world x and z, for every bus inside the campus rectangle. */
  buses: [trip: number, bus: string, x: number, z: number][];
  /**
   * Predicted departures by trip number: position in the trip of the first stop (from 1), Unix
   * seconds there, then the seconds from each stop to the next.
   */
  trips: Record<string, number[]>;
  /** Trip numbers that will not run. */
  cancelled: number[];
  alerts: Alert[];
}

const FEEDS = { positions: "am7c-qe3u", updates: "gs4m-mdc2", alerts: "jhgn-ynqj" };
type Feeds = Record<keyof typeof FEEDS, Uint8Array>;

/** Routes that stop on campus, the same as `routes` in data/city/transit.json. */
export const CAMPUS_ROUTES = ["8", "9", "19", "20", "38", "53", "65", "82", "90", "104", "108", "201", "303"];
/** The campus rectangle of data/geo.py in world metres, plus the 150 m that route lines continue. */
const AREA = { minX: -1400, maxX: 750, minZ: -900, maxZ: 1000 };
const DAY = 86400;

// Protobuf: 50 lines of our own instead of a library, because we read a dozen fields and write none.

type Message = Map<number, (number | Uint8Array)[]>;

/** One message as field number -> values. Throws RangeError when the bytes make no sense. */
export function decode(bytes: Uint8Array): Message {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const message: Message = new Map();
  let at = 0;
  const varint = () => {
    let value = 0;
    for (let shift = 0; shift < 70; shift += 7) {
      const byte = view.getUint8(at++);
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new RangeError("number too long");
  };
  while (at < bytes.length) {
    const tag = varint();
    let value: number | Uint8Array;
    switch (tag % 8) {
      case 0: value = varint(); break;
      case 1: value = view.getFloat64(at, true); at += 8; break;
      case 5: value = view.getFloat32(at, true); at += 4; break;
      case 2: {
        const end = varint() + at;
        if (end > bytes.length) throw new RangeError("field runs past the end");
        value = bytes.subarray(at, end);
        at = end;
        break;
      }
      default: throw new RangeError("unknown kind of field");
    }
    const field = Math.floor(tag / 8);
    const values = message.get(field);
    if (values) values.push(value);
    else message.set(field, [value]);
  }
  return message;
}

function number(message: Message | undefined, field: number): number | undefined {
  const value = message?.get(field)?.[0];
  return typeof value === "number" ? value : undefined;
}

function text(message: Message | undefined, field: number): string | undefined {
  const value = message?.get(field)?.[0];
  return value instanceof Uint8Array ? new TextDecoder().decode(value) : undefined;
}

function parts(message: Message | undefined, field: number): Message[] {
  return (message?.get(field) ?? []).filter((v) => v instanceof Uint8Array).map(decode);
}

const part = (message: Message | undefined, field: number): Message | undefined => parts(message, field)[0];

/** Longitude and latitude to world metres: transverse Mercator on GRS 80, meridian 114 W, as in data/geo.py. */
export function toWorld(lon: number, lat: number): [x: number, z: number] {
  const a = 6378137, f = 1 / 298.257222101, scale = 0.9999, radians = Math.PI / 180;
  const e2 = f * (2 - f), e4 = e2 * e2, e6 = e4 * e2, ep2 = e2 / (1 - e2);
  const phi = lat * radians, sin = Math.sin(phi), cos = Math.cos(phi), tan = sin / cos;
  const n = a / Math.sqrt(1 - e2 * sin * sin), t = tan * tan, c = ep2 * cos * cos, b = (lon + 114) * radians * cos;
  const meridian = a * ((1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi
    - ((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi)
    + ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi) - ((35 * e6) / 3072) * Math.sin(6 * phi));
  const east = scale * n * (b + ((1 - t + c) * b ** 3) / 6 + ((5 - 18 * t + t * t + 72 * c - 58 * ep2) * b ** 5) / 120);
  const north = scale * (meridian + n * tan * ((b * b) / 2 + ((5 - t + 9 * c + 4 * c * c) * b ** 4) / 24
    + ((61 - 58 * t + t * t + 600 * c - 330 * ep2) * b ** 6) / 720));
  return [east + 9050, 5660200 - north];
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function plainText(html: string): string {
  return html
    .replace(/<li[^>]*>/gi, "- ").replace(/<\/(p|li|div|ul|h\d)>|<br[^>]*>/gi, "\n").replace(/<[^>]*>/g, "")
    .replace(/&(\w+);/g, (all, name: string) => ENTITIES[name] ?? all)
    .replace(/&#(\d{1,6});/g, (_, code: string) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
    .split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

/** Throws when the positions or predictions are empty or damaged. */
export function condense(feeds: Feeds): Live {
  const [positions, updates] = [feeds.positions, feeds.updates].map(decode);
  const made = Math.min(...[positions, updates].map((feed) => number(part(feed, 1), 3) ?? NaN));
  if (!made) throw new RangeError("a feed has no time");
  const live: Live = { at: made * 1000, buses: [], trips: {}, cancelled: [], alerts: [] };

  for (const entity of parts(positions, 2)) {
    const vehicle = part(entity, 4), place = part(vehicle, 2);
    const trip = Number(text(part(vehicle, 1), 1)), lat = number(place, 1), lon = number(place, 2);
    if (!trip || !lat || !lon) continue;
    const [x, z] = toWorld(lon, lat);
    if (x < AREA.minX || x > AREA.maxX || z < AREA.minZ || z > AREA.maxZ) continue;
    live.buses.push([trip, text(part(vehicle, 8), 1) ?? "", Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
  }

  for (const entity of parts(updates, 2)) {
    const update = part(entity, 3), info = part(update, 1), trip = Number(text(info, 1));
    if (!trip) continue;
    if (number(info, 4) === 3) live.cancelled.push(trip);
    if (!CAMPUS_ROUTES.includes(text(info, 5) ?? "")) continue;
    const row: number[] = [];
    let next = 0, last = 0;
    for (const stop of parts(update, 2)) {
      const position = number(stop, 1), time = number(part(stop, 3), 2) ?? number(part(stop, 2), 2);
      // Times must follow each other stop by stop. Whatever comes after a gap uses the last known delay.
      if (!position || !time || (next && position !== next)) break;
      // From 18:00 to midnight in Calgary the City's predictions carry tomorrow's date.
      const seconds = Math.max(last, time - DAY * Math.round((time - made) / DAY));
      row.push(...(next ? [seconds - last] : [position, seconds]));
      next = position + 1;
      last = seconds;
    }
    if (row.length) live.trips[trip] = row;
  }

  live.alerts = readAlerts(feeds.alerts, made);
  return live;
}

/** Alerts are a bonus: a damaged alert feed never hides the buses. */
function readAlerts(bytes: Uint8Array, now: number): Alert[] {
  try {
    return parts(decode(bytes), 2).flatMap((entity) => {
      const alert = part(entity, 5), periods = parts(alert, 1), about = parts(alert, 5);
      const current = !periods.length || periods.some((p) => (number(p, 1) ?? 0) <= now && now <= (number(p, 2) || Infinity));
      const routes = [...new Set(about.map((a) => text(a, 2) ?? ""))].filter((r) => CAMPUS_ROUTES.includes(r));
      const [title, body] = [10, 11].map((field) => plainText(text(part(part(alert, field), 1), 1) ?? ""));
      if (!current || !routes.length || !(title || body)) return [];
      const stops = [...new Set(about.flatMap((a) => (routes.includes(text(a, 2) ?? "") && text(a, 5)) || []))];
      return [{ routes, stops, text: [title, body].filter(Boolean).join("\n").slice(0, 1200) }];
    });
  } catch {
    return [];
  }
}

async function download(id: string): Promise<Uint8Array> {
  const response = await fetch(`https://data.calgary.ca/download/${id}/application%2Foctet-stream`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`${id} answered ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Older answers would put buses in the wrong place, so they are not worth sending. */
const OLDEST = 10 * 60 * 1000;
let last: Live | null = null;

export async function GET(): Promise<Response> {
  let fresh = true;
  try {
    const [positions, updates, alerts] = await Promise.all([
      download(FEEDS.positions), download(FEEDS.updates), download(FEEDS.alerts).catch(() => new Uint8Array()),
    ]);
    last = condense({ positions, updates, alerts });
  } catch {
    fresh = false;
  }
  if (!last || Date.now() - last.at > OLDEST) {
    return Response.json({ error: "Calgary Transit's live data is not available right now" }, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "30" } });
  }
  return Response.json(last, {
    headers: {
      "Cache-Control": fresh ? "public, s-maxage=20" : "public, s-maxage=5",
      "X-Data-Age": String(Math.max(0, Math.round((Date.now() - last.at) / 1000))),
    },
  });
}
