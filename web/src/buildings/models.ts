import type { Part } from "./parts";
import type { Answer, Ask } from "./worker";

/** A row of models/index.json, written by `npm run models`. */
export interface Model {
  id: string;
  /** City shapes this model replaces. */
  shapes: string[];
  /** Corners of the box around it, in world metres. */
  low: [number, number, number];
  high: [number, number, number];
  triangles: number[];
  bytes: number[];
}

const folder = `${import.meta.env.BASE_URL}models/`;

/** Milliseconds without a wish after which the worker ends. */
const IDLE = 5000;

const waiting = new Map<number, { done: (parts: Part[]) => void; fail: (problem: Error) => void }>();
let tickets = 0;
let worker: Worker | null = null;
let ending: ReturnType<typeof setTimeout> | undefined;

/** Reads the files, so that a building coming closer never holds up the page. It ends when idle, because Chrome does not give back what a resting worker holds. */
function reader(): Worker {
  clearTimeout(ending);
  if (worker) return worker;
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.addEventListener("message", ({ data }: MessageEvent<Answer>) => {
    const { done, fail } = waiting.get(data.ticket)!;
    waiting.delete(data.ticket);
    if ("parts" in data) done(data.parts);
    else fail(new Error(data.problem));
    if (!waiting.size) ending = setTimeout(end, IDLE);
  });
  worker.addEventListener("error", ({ message }) => {
    for (const { fail } of waiting.values()) fail(new Error(`Buildings worker: ${message}`));
    waiting.clear();
    end();
  });
  return worker;
}

function end(): void {
  worker?.terminate();
  worker = null;
}

/** The finished models, or none when they have not been built on this machine. */
export async function listModels(): Promise<Model[]> {
  const reply = await fetch(`${folder}index.json`).catch(() => null);
  return reply?.ok && reply.headers.get("content-type")?.includes("json") ? reply.json() : [];
}

/** Level 0 is near, 1 middle, 2 far. Returns one part per material family. */
export function loadModel(id: string, level: number): Promise<Part[]> {
  const ask: Ask = { ticket: tickets++, url: new URL(`${folder}${id}-${level}.glb.gz`, document.baseURI).href };
  return new Promise((done, fail) => {
    waiting.set(ask.ticket, { done, fail });
    reader().postMessage(ask);
  });
}
