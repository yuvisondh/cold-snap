import { DataTexture, Texture, type WebGPURenderer } from "three/webgpu";
import Info from "three/src/renderers/common/Info.js";
// @ts-expect-error three.js publishes no types for this file
import Textures from "three/src/renderers/common/Textures.js";
import { afterEach, expect, test, vi } from "vitest";
import { chipOnly } from "./upload";

/** The part of three.js that sends pictures to the graphics chip, with a chip that notes what it gets. */
function chip() {
  const got: unknown[] = [];
  const backend = {
    createTexture() {}, generateMipmaps() {},
    updateTexture: ({ mipmaps }: { mipmaps: { data: Uint8Array }[] }, { image }: { image: { data?: Uint8Array } }) => void got.push([image.data?.length ?? image, ...mipmaps.map(({ data }) => data.length)]),
  };
  const textures = new Textures({} as WebGPURenderer, backend, new Info());
  return { got, send: (picture: Texture) => textures.updateTexture(picture) };
}

afterEach(() => vi.unstubAllGlobals());

test("numbers are gone once the chip has them, and drawing goes on without a second upload", () => {
  const { got, send } = chip();
  const picture = chipOnly(new DataTexture(new Uint8Array(16), 2, 2));
  picture.mipmaps = [{ data: new Uint8Array(16), width: 2, height: 2 }, { data: new Uint8Array(4), width: 1, height: 1 }];
  picture.needsUpdate = true;
  expect(picture.image.data).toHaveLength(16);
  send(picture);
  expect(got).toEqual([[16, 16, 4]]);
  expect(picture.image).toEqual({ data: null, width: 2, height: 2 });
  expect(picture.mipmaps.map(({ data }) => data)).toEqual([null, null]);
  send(picture);
  expect(got).toHaveLength(1);
});

test("an unpacked photo is closed after the upload", () => {
  const close = vi.fn();
  vi.stubGlobal("ImageBitmap", class { width = 4; height = 4; close = close; });
  const { got, send } = chip();
  const photo = chipOnly(new Texture(new ImageBitmap()));
  photo.needsUpdate = true;
  expect(close).not.toHaveBeenCalled();
  send(photo);
  expect(got).toHaveLength(1);
  expect(close).toHaveBeenCalledOnce();
});
