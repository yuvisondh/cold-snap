/** The owner's evening for Five Doors: `npm run night`. Needs no browser and no running server. */
import { runnerImport } from "vite";

const { module } = await runnerImport(`${import.meta.dirname}/night.ts`, { configFile: false, logLevel: "error" });
await module.main();
