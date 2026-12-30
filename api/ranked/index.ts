/**
 * /api/ranked/...: Five Doors, the daily round. The addresses stand in web/src/ranked/contract.ts.
 *
 * TEMPORARY below, for `npm run dev` only. The hosting step replaces it with a store of its own and the sign-in by mail:
 *   const handler = createRanked({ store: hostedStore(), signIn: codeByMail(), address });
 */
import { addDays, dayOf, SAMPLE } from "../../web/src/ranked";
import { demo, RARE } from "./demo";
import { addPlan, planAhead } from "./days";
import { DATABASE, hasLists, readApart, readLists } from "./local";
import { memoryStore } from "./memory";
import { createRanked } from "./server";
import { sqliteStore } from "./sqlite";
import type { Store } from "./store";

let local: Promise<{ store: Store; handler: (request: Request) => Promise<Response>; real: boolean }> | null = null;

async function start(): Promise<NonNullable<Awaited<typeof local>>> {
  const rare = RARE.find((name) => name === process.env.FIVE_DOORS_DEMO);
  const real = !rare && hasLists();
  const store = real ? sqliteStore(DATABASE) : memoryStore();
  if (!real) await demo(store, dayOf(Date.now()), Date.now(), rare);
  console.log(real ? `Five Doors: questions and rounds from ${DATABASE}` : `Five Doors: the made-up questions and invented players${rare ? `, a rare day (${rare})` : ""}`);
  return { store, handler: createRanked({ store }), real };
}

/** Without the evening command there is still a round today and tomorrow, as long as there are lists nobody has played. */
async function plan(store: Store, real: boolean): Promise<void> {
  const today = dayOf(Date.now());
  if (!real) {
    for (const day of [today, addDays(today, 1)]) await store.addDay({ day, questions: SAMPLE, final: false });
  } else if (!(await store.pending()).some((day) => day >= today)) {
    const { plans } = await planAhead(store, readLists(), today, 2, readApart());
    if (!plans.some((one) => !one.again.length)) console.log("Five Doors: no round, because the lists have run out. `npm run night` says which are missing.");
    for (const one of plans) if (!one.again.length) await addPlan(store, one);
  }
}

async function handle(request: Request): Promise<Response> {
  if (process.env.NODE_ENV !== "development") return Response.json({ error: "resting" }, { status: 503 });
  const { store, handler, real } = await (local ??= start());
  await plan(store, real);
  return handler(request);
}

export { handle as DELETE, handle as GET, handle as POST };
