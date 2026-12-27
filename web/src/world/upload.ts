import type { Texture } from "three/webgpu";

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
