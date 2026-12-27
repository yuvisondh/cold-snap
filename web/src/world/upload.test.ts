import { BufferAttribute, BufferGeometry, DataTexture, Texture, type WebGPURenderer } from "three/webgpu";
// @ts-expect-error three.js publishes no types for this file
import Attributes from "three/src/renderers/common/Attributes.js";
import Info from "three/src/renderers/common/Info.js";
// @ts-expect-error three.js publishes no types for this file
import Textures from "three/src/renderers/common/Textures.js";
import { afterEach, expect, test, vi } from "vitest";
import { chipOnly, chipOnlyShape, tellUploads } from "./upload";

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

test("a shape's numbers are gone once the chip has them, list by list, and are not sent twice", async () => {
  const got: [string, number][] = [];
  const backend = {
    createAttribute: ({ array }: BufferAttribute) => void got.push(["corners", array.length]),
    createIndexAttribute: ({ array }: BufferAttribute) => void got.push(["index", array.length]),
    updateAttribute: ({ array }: BufferAttribute) => void got.push(["again", array.length]),
  };
  tellUploads({ backend } as unknown as WebGPURenderer);
  const lists = new Attributes(backend, new Info());
  const shape = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]), 3));
  shape.setAttribute("uv", new BufferAttribute(new Uint16Array(6), 2)).setIndex(new BufferAttribute(new Uint32Array(3), 1));
  const { position, uv } = chipOnlyShape(shape, ["index"]).attributes;
  // A shadow needs only the places of the corners.
  lists.update(position, 1);
  lists.update(shape.index, 2);
  await Promise.resolve();
  expect([position!.array.length, uv!.array.length, shape.index!.array.length]).toEqual([0, 6, 3]);
  expect([position!.count, position!.array.constructor, shape.boundingSphere!.radius]).toEqual([3, Float32Array, expect.closeTo(Math.SQRT2)]);
  lists.update(position, 1);
  lists.update(uv, 1);
  await Promise.resolve();
  expect(uv!.array).toHaveLength(0);
  expect(got).toEqual([["corners", 9], ["index", 3], ["corners", 6]]);
});
