/**
 * The daily race and the campus passport: plain logic, no 3D and no page.
 *
 *   const save = openSave();
 *   const board = await loadScores(save);                      // null when offline
 *   const run = startRun(challengeFor(Date.now()), board?.weather ?? ownWeather, "ranked", save);
 *   onTick((tick) => run.tick(tick));                          // the player's fixed step, 60 a second
 *   limits.speed = run.speedFactor;                            // every frame
 *   if (run.state === "finished") { const result = finishRun(run, save); await submitRun(save); }
 *
 * Agreed with player: walk 1.6, jog 3.8, sprint 5.8 m/s. With weather: feelsLike in Celsius, wind in m/s,
 * intensity 0 to 1. With routes: the station's place id is "STATION".
 */
export { challengeFor, dayOf, raceBetween, racePairs, type Challenge, type Stop } from "./challenge";
export { ghostAt, type Ghost } from "./recording";
export { loadGhost, loadScores, submitRun, type Board, type Row, type Submitted } from "./online";
export { openPassport, type Passport } from "./passport";
export { cleanNickname, friendCode, FRIEND_CODE, NICKNAME_MAX, nicknameProblem } from "./people";
export { hasReached, outlineOf, placeAt, placeById, PLACES, REACH, startOf, STATION } from "./places";
export { clock, finishRun, type Outcome, type Result } from "./results";
export { startRun, type Run } from "./run";
export { openSave, type Best, type Save, type Today } from "./save";
export { JOG, NUMB, speedFactor, SPRINT, WALK, warmthChange } from "./warmth";
