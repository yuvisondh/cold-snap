/** The one view of the evening: MacKimmie Tower from the roofs in the east, the mountains and the setting sun behind it. */
export const VIEW = { at: "255,22,62", look: "20,28,118", fov: 52, sharp: 2 };
/** The part of the far view that the near picture shows: left, top, width and height as shares. */
export const NEAR = [0.42, 0.3, 0.38, 0.38];
const SEASONS = {
  snow: { weather: "cold", day: "2027-01-07T12:40-07:00", gold: "2027-01-07T16:10-07:00", dusk: "2027-01-07T17:10-07:00", night: "2027-01-07T21:00-07:00" },
  july: { weather: "clear", day: "2026-07-15T17:00-06:00", gold: "2026-07-15T20:50-06:00", dusk: "2026-07-15T22:05-06:00", night: "2026-07-15T23:50-06:00" },
};
export const shots = (season) => {
  const { weather, day, gold, dusk, night } = SEASONS[season], of = (file, time, more = {}) => ({ ...VIEW, weather, time, file: `${season}-${file}.png`, ...more });
  const dark = (file, more) => [of(`${file}-dark`, night, { ...more, lamps: 0 }), of(`${file}-lit`, night, { ...more, lamps: 1, rooms: `${season}-${file}-rooms.png` })];
  return [of("day", day), of("gold", gold), of("dusk", dusk), ...dark("far"), ...dark("near", { region: NEAR })];
};
/** Where MacKimmie Tower stands in the far picture, the same way. */
export const TOWER = [0.594, 0.335, 0.12, 0.3];
