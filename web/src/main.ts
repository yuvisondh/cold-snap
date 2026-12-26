import { start } from "./world/app";

await start(document.getElementById("view") as HTMLCanvasElement);
