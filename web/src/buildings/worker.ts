import { readModel } from "./glb";
import type { Part } from "./parts";

export interface Ask {
  ticket: number;
  /** Full address of a model file. */
  url: string;
}
export type Answer = { ticket: number } & ({ parts: Part[] } | { problem: string });

const post = (answer: Answer, move: ArrayBufferLike[] = []) => (self as unknown as Worker).postMessage(answer, move as ArrayBuffer[]);

self.onmessage = async ({ data: { ticket, url } }: MessageEvent<Ask>) => {
  try {
    const reply = await fetch(url);
    if (!reply.ok) throw new Error(`${url} did not load: ${reply.status}`);
    let bytes = await reply.arrayBuffer();
    // Some hosts unpack .gz files themselves, so look at the first bytes instead of trusting the name.
    if (new DataView(bytes).getUint16(0) === 0x1f8b) {
      bytes = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    }
    const parts = await readModel(bytes);
    post({ ticket, parts }, parts.flatMap((p) => [p.position, p.normal, p.uv, p.colour, p.tint, p.index].map((a) => a.buffer)));
  } catch (error) {
    post({ ticket, problem: String(error) });
  }
};
