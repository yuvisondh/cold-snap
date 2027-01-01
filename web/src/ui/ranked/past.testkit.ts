import { publish } from "../../../../api/ranked/days";
import { SAMPLE } from "../../ranked";

/** The made-up round as the server gives it to somebody who is not signed in: nobody has played it yet. */
export const PAST = publish({ day: "2026-12-25", questions: SAMPLE, final: true }, SAMPLE.map(() => ({ players: 0, people: new Map() })), [], true);
