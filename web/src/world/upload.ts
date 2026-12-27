import type { BufferAttribute, BufferGeometry, Texture, WebGPURenderer } from "three/webgpu";

/**
 * Lets go of the script's copy of a picture as soon as the graphics chip has its own.
 * Only for pictures that no script reads, changes, clones or shows again after `dispose`: nothing is left to send twice.
 */
export function chipOnly<T extends Texture>(picture: T): T {
  picture.onUpdate = () => {
    picture.onUpdate = null;
    for (const copy of [picture.image, ...picture.mipmaps!] as (ImageBitmap | { data: unknown })[]) {
      if ("close" in copy) copy.close();
      else copy.data = null;
    }
  };
  return picture;
}

/** The two calls of three.js r188 that hand numbers of a shape to the graphics chip. */
type Sender = Record<"createAttribute" | "createIndexAttribute", (list: BufferAttribute) => void>;

/** Runs `onUpload` of a list of numbers once the chip has it. three.js r188 only does so in its old renderer. Call before anything is drawn. */
export function tellUploads({ backend }: WebGPURenderer): void {
  const sender = backend as unknown as Sender;
  for (const name of ["createAttribute", "createIndexAttribute"] as const) {
    const send = sender[name].bind(backend);
    sender[name] = (list) => {
      send(list);
      // three.js still counts the bytes after this.
      queueMicrotask(() => list.onUploadCallback?.());
    };
  }
}

/**
 * Lets go of the script's copy of a shape, each list of numbers as soon as the graphics chip has it. Only for shapes that
 * no script reads or changes after they are drawn. Lists in `keep` stay, such as an index that is written again.
 */
export function chipOnlyShape<T extends BufferGeometry>(shape: T, keep: string[] = []): T {
  // three.js asks for it when it looks what is in view, for some shapes only after the first shadow.
  shape.computeBoundingSphere();
  for (const [name, list] of [...Object.entries(shape.attributes), ["index", shape.index] as const]) {
    if (!list || keep.includes(name)) continue;
    // Its kind and its count still say how the numbers lie on the chip.
    (list as BufferAttribute).onUpload(() => void Object.assign(list, { array: new (list.array.constructor as Uint32ArrayConstructor)(0) }));
  }
  return shape;
}
