/** Weather and hour for pictures on foot. The address sets both only for a fixed camera. */
const clear = { cloudCover: 0.15, snowDepth: 0, wetness: 0, precipitation: "none" };
const snow = { temperature: -9, feelsLike: -14, cloudCover: 0.3, snowDepth: 0.2, wetness: 0, precipitation: "none" };
const SCENES = {
  snow: ["2027-01-15T12:30-07:00", snow],
  cold: ["2027-01-15T12:30-07:00", { ...snow, temperature: -28, feelsLike: -37 }],
  july: ["2026-07-15T15:00-06:00", { ...clear, temperature: 24, feelsLike: 24 }],
  october: ["2026-10-10T16:30-06:00", { ...clear, temperature: 9, feelsLike: 7, cloudCover: 0.5, wetness: 0.8 }],
  night: ["2027-01-15T21:00-07:00", snow],
  "july-night": ["2026-07-15T23:30-06:00", { ...clear, temperature: 14, feelsLike: 14 }],
};

/** The leaderboard's answer on a day with this weather, so that the race of the day fits the picture. */
export async function dayOf(page, name) {
  if (!name) return;
  const weather = { windSpeed: 2, windFrom: 290, intensity: 0, ...SCENES[name][1] };
  await page.route("**/api/scores**", (route) => route.fulfill({ json: { day: "", number: 1, weather, top: [], friends: [] } }));
}

/** Changes both and waits until the snow and the light have followed. Without a name the page keeps today's own. */
export async function setScene(page, name) {
  if (!name) return;
  const [time, weather] = SCENES[name];
  await page.evaluate(([at, wish]) => { window.world.time = at; window.world.weatherWish = { ...window.world.weather, ...wish }; }, [Date.parse(time), weather]);
  await page.waitForTimeout(6000);
}
