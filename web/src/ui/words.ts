import type { Weather } from "../contracts";

/** The sky in a word or two. */
export function words({ precipitation, intensity, cloudCover, windSpeed, temperature, snowDepth }: Weather): string {
  if (precipitation === "snow") return intensity > 0.6 && windSpeed > 9 ? "Blizzard" : intensity > 0.35 ? "Snow" : "Light snow";
  if (precipitation === "rain") return intensity > 0.5 ? "Rain" : "Light rain";
  if (windSpeed > 9 && temperature > 2 && snowDepth > 0) return "Chinook";
  if (windSpeed > 11) return "Windy";
  return cloudCover > 0.8 ? "Cloudy" : cloudCover > 0.35 ? "Some cloud" : "Clear";
}
