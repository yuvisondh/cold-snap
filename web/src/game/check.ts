import type { Weather } from "../contracts";
import type { Challenge } from "./challenge";
import { placeAt } from "./places";
import { decode, SAMPLES_PER_SECOND } from "./recording";
import { Progress, START_SLACK } from "./run";
import { speedFactor } from "./warmth";

/** Metres per second nobody passes, even downhill (agreed with the player module). */
const TOP_SPEED = 6.5;
/** Indoor samples may be this far from the walls we know, for bridges and links between buildings. */
const INDOOR_SLACK = 25;

export type Check = { ok: true; progress: Progress } | { ok: false; reason: string };

/**
 * Replays a recording by the rules of the race and says whether a person could have run it.
 *
 * It proves: the right start and finish, no jumps, no speed above the limit for the warmth left at that moment,
 * a time that follows from the recording itself, and "indoors" only close to a building.
 *
 * It cannot prove a person played. It knows nothing of walls or doors, so a made-up path that keeps to the speed
 * limit, cuts through a locked building, or copies a friend's ghost with small changes will pass. Time is counted in
 * the game's own steps, so pausing the page to think, or a machine that runs in slow motion, does not show. Someone
 * can also clear their browser and race again as a new player. Good enough for a friendly board with nothing to win.
 */
export function checkRun(challenge: Challenge, weather: Weather, recording: string): Check {
  const no = (reason: string): Check => ({ ok: false, reason });
  const samples = decode(recording);
  if (!samples) return no("The recording cannot be read");
  const { from } = challenge;
  const first = samples[0]!;
  if ((first.x - from.x) ** 2 + (first.z - from.z) ** 2 > START_SLACK ** 2) return no("The run does not begin at the start");

  const progress = new Progress(challenge, weather, first);
  const factors = [1];
  for (let i = 1; i < samples.length; i++) {
    const at = samples[i]!, before = samples[i - 1]!;
    if (progress.finishMs !== null) return no("The run goes on after the finish");
    if (at.y < -60 || at.y > 100) return no("The run leaves the ground");
    const step = Math.sqrt((at.x - before.x) ** 2 + (at.z - before.z) ** 2);
    if (step * SAMPLES_PER_SECOND > TOP_SPEED * 1.3) return no("The run contains a jump");
    if (at.indoors && !placeAt(at.x, at.z, INDOOR_SLACK)) return no("Part of the run is marked indoors in the open");

    // Over each second: no faster than the best warmth of the last two seconds allows, since slowing takes a moment.
    const back = Math.max(0, i - SAMPLES_PER_SECOND);
    let metres = 0;
    for (let k = back + 1; k <= i; k++) {
      metres += Math.sqrt((samples[k]!.x - samples[k - 1]!.x) ** 2 + (samples[k]!.z - samples[k - 1]!.z) ** 2);
    }
    const allowed = TOP_SPEED * Math.max(...factors.slice(-2 * SAMPLES_PER_SECOND)) + 0.3;
    if (metres > allowed * ((i - back) / SAMPLES_PER_SECOND) + 0.15) return no("The run is faster than anyone can move");

    progress.next(at);
    factors.push(speedFactor(progress.warmth));
  }
  return progress.finishMs === null ? no("The run does not reach the finish") : { ok: true, progress };
}
