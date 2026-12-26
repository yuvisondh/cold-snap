import { Session, type HeapProfiler } from "node:inspector";

/** Bytes of new objects per call of `frame`, in all and for the functions that make the most. For tests only. */
export function waste(frames: number, frame: () => void): { total: number; most: string } {
  // The first rounds run before the engine has compiled the code well.
  for (let i = 0; i < 1500; i++) frame();
  const session = new Session();
  session.connect();
  const sums = new Map<string, number>();
  const add = ({ callFrame, selfSize, children }: HeapProfiler.SamplingHeapProfileNode) => {
    const name = `${callFrame.functionName || "(unnamed)"} ${callFrame.url.split("/").pop()}:${callFrame.lineNumber + 1}`;
    sums.set(name, (sums.get(name) ?? 0) + selfSize);
    children.forEach(add);
  };
  // Also counts what has been cleaned up again by the time the counting ends.
  const all = { samplingInterval: 2048, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true };
  session.post("HeapProfiler.startSampling", all);
  for (let i = 0; i < frames; i++) frame();
  session.post("HeapProfiler.stopSampling", (_, { profile }) => add(profile.head));
  session.disconnect();
  const list = [...sums].filter(([, bytes]) => bytes > 0).sort((a, b) => b[1] - a[1]);
  return {
    total: list.reduce((sum, [, bytes]) => sum + bytes, 0) / frames,
    most: list.slice(0, 14).map(([name, bytes]) => `${(bytes / frames / 1024).toFixed(1)} KB ${name}`).join("\n"),
  };
}
