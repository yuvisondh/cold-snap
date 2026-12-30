import type { Weather } from "../contracts";

/** The sky in a word or two. */
export function words({ precipitation, intensity, cloudCover, windSpeed, temperature, snowDepth }: Weather): string {
  if (precipitation === "snow") return intensity > 0.6 && windSpeed > 9 ? "Blizzard" : intensity > 0.35 ? "Snow" : "Light snow";
  if (precipitation === "rain") return intensity > 0.5 ? "Rain" : "Light rain";
  if (windSpeed > 9 && temperature > 2 && snowDepth > 0) return "Chinook";
  if (windSpeed > 11) return "Windy";
  return cloudCover > 0.8 ? "Cloudy" : cloudCover > 0.35 ? "Some cloud" : "Clear";
}

/** The game's own comfortable range (warmth.ts) is 8 to 12 felt degrees. */
export const isHot = ({ feelsLike }: Pick<Weather, "feelsLike">): boolean => feelsLike > 12;

/** Cold enough for the winter clothes people wear on campus (`seasonFor` in crowd/figures.ts), or snowing. Ways then lead indoors by themselves. */
export const isCold = ({ feelsLike, precipitation }: Pick<Weather, "feelsLike" | "precipitation">): boolean => feelsLike < 1 || precipitation === "snow";

/** Snow on the ground that slows people down, from the depth at which the crowd slips (crowd/sim.ts). */
export const isSnowy = ({ snowDepth }: Pick<Weather, "snowDepth">): boolean => snowDepth > 0.01;

/** Why to go inside during a race. The weather drains people on both sides of a mild day, and rain does on any. */
export function refuge(weather: Weather): string {
  if (isHot(weather)) return "Cool off inside";
  if (weather.feelsLike < 8) return "Warm up inside";
  return weather.precipitation === "none" ? "Rest inside" : "Dry off inside";
}
