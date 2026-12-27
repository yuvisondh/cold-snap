/** The university day: how many people are outside, and how many of them are changing classes. Plain numbers. */

export interface Moment {
  /** 0 Sunday to 6 Saturday. */
  day: number;
  /** Minutes since midnight. */
  minute: number;
  month: number;
  date: number;
}

/** Alberta stays on UTC-6 all year. */
const OFFSET = -6 * 3600_000;

export function calgary(time: number): Moment {
  const there = new Date(time + OFFSET);
  return { day: there.getUTCDay(), minute: ((time + OFFSET) % 86_400_000) / 60_000, month: there.getUTCMonth() + 1, date: there.getUTCDate() };
}

/** Share of a full term's people who are on campus on this date. */
export function season({ month, date }: Moment): number {
  const day = month * 100 + date;
  if (day >= 1223 || day <= 102) return 0.12; // the campus is closed
  if (day >= 1210 || day <= 108) return 0.4; // exams
  if (day >= 215 && day <= 221) return 0.4; // reading week
  if (day >= 1108 && day <= 1114) return 0.5;
  if (day >= 416 && day <= 505) return 0.5;
  if (day >= 506 && day <= 831) return 0.34; // spring and summer classes
  return 1;
}

interface Break {
  end: number;
  start: number;
}
/** Monday, Wednesday and Friday: 50 minutes on the hour. Tuesday and Thursday: 75 minutes. */
const SHORT: Break[] = Array.from({ length: 10 }, (_, i) => ({ end: (8 + i) * 60 + 50, start: (9 + i) * 60 }));
const LONG: Break[] = Array.from({ length: 7 }, (_, i) => ({ end: 8 * 60 + 75 + i * 90, start: 8 * 60 + 90 + i * 90 }));
const NONE: Break[] = [];

/** Minutes at which classes end and start. */
export const breaks = (day: number): readonly Break[] => (day === 1 || day === 3 || day === 5 ? SHORT : day === 2 || day === 4 ? LONG : NONE);

/** Rises from 0 to 1 between two minutes and falls again between two others. */
function swell(minute: number, from: number, full: number, drain: number, gone: number): number {
  return Math.max(Math.min((minute - from) / (full - from), (gone - minute) / (gone - drain), 1), 0);
}

/** 0 to 1: how much of a class change is under way. It swells quickly once classes end and drains until just after the next start. */
export function changeover({ day, minute }: Moment): number {
  let most = day >= 1 && day <= 5 ? swell(minute, 7 * 60 + 25, 7 * 60 + 45, 7 * 60 + 58, 8 * 60 + 5) : 0; // first classes
  const all = breaks(day);
  for (let i = 0; i < all.length; i++) {
    const { end, start } = all[i]!;
    most = Math.max(most, swell(minute, end, end + 3, start - 2, start + 5));
  }
  return most;
}

/** Points of an ordinary day: minute, share of people walking around between class changes. */
const WEEKDAY: [number, number][] = [[0, 0.03], [90, 0.01], [330, 0.01], [420, 0.12], [480, 0.24], [600, 0.32], [720, 0.42], [810, 0.38], [960, 0.32], [1050, 0.3], [1140, 0.16], [1290, 0.09], [1380, 0.05], [1440, 0.03]];
const WEEKEND: [number, number][] = [[0, 0.03], [120, 0.01], [480, 0.02], [600, 0.08], [780, 0.14], [1020, 0.13], [1200, 0.07], [1380, 0.04], [1440, 0.03]];

/** People who arrive by train and bus in the morning, and who wait for one to go home in the afternoon. */
const ARRIVE: [number, number][] = [[0, 0.03], [360, 0.05], [450, 0.7], [530, 1], [600, 0.7], [720, 0.4], [900, 0.25], [1080, 0.2], [1320, 0.08], [1440, 0.03]];
const LEAVE: [number, number][] = [[0, 0.06], [90, 0.01], [360, 0.04], [480, 0.16], [660, 0.3], [780, 0.45], [900, 0.8], [1000, 1], [1080, 0.8], [1200, 0.45], [1320, 0.3], [1440, 0.06]];

function along(line: [number, number][], minute: number): number {
  const next = line.findIndex(([m]) => m > minute);
  const [a, b] = [line[next - 1]!, line[next]!];
  return a[1] + ((b[1] - a[1]) * (minute - a[0])) / (b[0] - a[0]);
}

/** 0 to 1: how many people get off trains and buses here, and how many wait to get on. */
export function commute(moment: Moment): { off: number; on: number } {
  const share = season(moment) * (moment.day === 0 || moment.day === 6 ? 0.35 : 1);
  return { off: along(ARRIVE, moment.minute) * share, on: along(LEAVE, moment.minute) * share };
}

/** 0 to 1: people outside, as a share of the most the campus ever shows. */
export function busy(moment: Moment, feelsLike = 5, rain = 0): number {
  const calm = along(moment.day === 0 || moment.day === 6 ? WEEKEND : WEEKDAY, moment.minute);
  const evening = moment.minute > 17 * 60 ? 0.55 : 1;
  const share = Math.max(calm, calm * 0.4 + changeover(moment) * 0.85 * evening) * season(moment);
  // In bitter cold people take the connected buildings instead.
  const cold = feelsLike > -10 ? 1 : Math.max(0.35, 1 + (feelsLike + 10) * 0.032);
  return Math.min(share * cold * (1 - 0.4 * rain), 1);
}

/** 0 to 1: how late the people still walking are for a class that is starting. */
export function late({ day, minute }: Moment): number {
  for (const { start } of breaks(day)) if (minute > start - 3 && minute < start + 5) return Math.min((minute - start + 3) / 4, 1);
  return 0;
}
