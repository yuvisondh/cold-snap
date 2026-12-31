/** A promise that is settled from outside. Promise.withResolvers does the same, but Safari only has it since 17.4. */
export function later<T>(): { promise: Promise<T>; resolve: (value: T | PromiseLike<T>) => void } {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
