/**
 * How cold or hot it feels, in °C, by Environment Canada's own formulas:
 * wind chill at or below 10 °C, humidex from 20 °C, plain temperature between.
 * `windSpeed` is metres per second at 10 m, `humidity` 0 to 1.
 */
export function feelsLike(temperature: number, windSpeed: number, humidity = 0.5): number {
  const kmh = windSpeed * 3.6;
  if (temperature <= 10 && kmh > 4.8) {
    const push = kmh ** 0.16;
    return Math.min(temperature, 13.12 + 0.6215 * temperature - 11.37 * push + 0.3965 * temperature * push);
  }
  if (temperature >= 20) {
    const vapour = humidity * 6.112 * Math.exp((17.62 * temperature) / (243.12 + temperature));
    return Math.max(temperature, temperature + (5 / 9) * (vapour - 10));
  }
  return temperature;
}
