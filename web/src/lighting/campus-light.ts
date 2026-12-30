import { AnalyticLightNode, Light, type BufferGeometry, type NodeBuilder, type Texture, Vector3 } from "three/webgpu";
import { attribute, cameraViewMatrix, float, Fn, If, mix, normalWorld, normalWorldGeometry, positionWorld, property, texture, uniformArray, varying, vec4 } from "three/tsl";
import { shared } from "../world/shared";
import type { Bounce } from "./bounce";
import { mapUv, type CampusMap } from "./campus";
import type { Clouds } from "./clouds";
import type { Float, Vec3, Vec4 } from "./gpu";
import type { Lamps } from "./lamps";
import type { Mirror } from "./mirror";
import { light } from "./light";
import type { Shadows } from "./shadows";
import type { SkyView } from "./sky";

/** Sunlight or moonlight weaker than this makes no shadows. */
export const DARK = 1e-5;

export interface Parts {
  campus: CampusMap;
  sky: SkyView;
  clouds: Clouds | null;
  shadows: Shadows | null;
  bounce: Bounce | null;
  lamps: Lamps;
  mirror: Mirror | null;
}

/** Sunlight a surface sends to the camera, so that later passes can take some of it away. */
export const sunPart = property("vec3", "sunPart") as unknown as Vec3;
/** The same for every light that has a place: sun and lamps. */
export const directPart = property("vec3", "directPart") as unknown as Vec3;

/** The one light in the scene. It stands for sun, moon, sky, everything they bounce off, and the lamps. */
export class CampusLight extends Light {
  constructor(readonly parts: Parts) {
    super(0xffffff, 1);
    this.name = "Campus light";
  }
}

/** Light arriving from a direction, blurred by roughness. `hit` and `mirror` are missing where nothing outdoors can be reflected. */
export interface Surroundings {
  (direction: Vec3, roughness: Float): Vec3;
  /** What a reflected ray strikes: xyz its place in the world, w 1, or 0 for open sky. The costly half: call it once per pixel. */
  hit?(direction: Vec3): Vec4;
  /** Real buildings and trees where `hit` found any, sky elsewhere. */
  mirror?(direction: Vec3, roughness: Float, hit: Vec4): Vec3;
}

interface Reflected {
  directDiffuse: Vec3;
  directSpecular: Vec3;
}
interface LightingContext {
  irradiance: { addAssign(value: Vec3): void };
  reflectedLight: Reflected;
  lightingModel: { indirectRadiance(at: Surroundings, builder: NodeBuilder): void };
}

/**
 * What the geometry of rooms brings along in `userData.rooms`. Its `sheet` attribute says where in the picture a
 * surface finds its light: red the lamps, green the share of the sky, each as a square root, blue and alpha the way
 * (x, z) to the windows, shorter the more they lie around or above. The last byte of `tint` holds 63 times how much of
 * that arrives, times four, plus the number of the lamps' colour.
 */
export interface RoomLight { picture: Texture; lamps: readonly (readonly [r: number, g: number, b: number])[]; /** What a full green stands for. */ sky: number }

const roomLight = (builder: NodeBuilder) => (builder as unknown as { geometry?: BufferGeometry }).geometry?.userData.rooms as RoomLight | undefined;

/** Whether a surface carries light worked out for its room. */
export const hasRoomLight = (builder: NodeBuilder): boolean => !!roomLight(builder);

/** Share of the sun that comes in through a window and is still there after its first bounce. */
export const BOUNCED = 0.35;

/** Light in a room: lamps, sunlight thrown back by floor and walls, and the share of the sky. */
function lightOfRoom({ picture, lamps, sky: most }: RoomLight): Vec4 {
  const packed = attribute<"vec4">("tint", "vec4").a.mul(255).round();
  const share = packed.div(4).floor().div(63);
  const colour = uniformArray(lamps.map((c) => new Vector3(...c)), "vec3").element(packed.mod(4).toInt()) as unknown as Vec3;
  const arrives = varying(vec4(colour.mul(share), share)) as unknown as Vec4;
  const kept = texture(picture, attribute<"vec2">("sheet", "vec2")).toVar();
  const way = kept.ba.mul(2).sub(1).toVar();
  const sky = kept.g.mul(kept.g).mul(arrives.a.mul(most)).toVar();
  const sun = way.dot(shared.sunDirection.xz).max(0).add(way.length().oneMinus().max(0).mul(shared.sunDirection.y.max(0)));
  return vec4(arrives.rgb.mul(kept.r.mul(kept.r)).add(shared.sunColour.mul(sun.mul(sky).mul(BOUNCED))), sky) as unknown as Vec4;
}

/** Light for things standing under a roof: that of the person's place. */
function indoorLight(campus: CampusMap): Vec4 {
  const roof = campus.map.sample(mapUv(positionWorld.xz)).level(float(0)).b;
  return roof.greaterThan(positionWorld.y.add(0.5)).select(light.indoor, vec4(0, 0, 0, -1)) as unknown as Vec4;
}

class CampusLightNode extends AnalyticLightNode<CampusLight> {
  static get type() {
    return "CampusLightNode";
  }

  setup(builder: NodeBuilder): undefined {
    const { campus, sky, clouds, shadows, bounce, lamps, mirror } = this.light!.parts;
    const context = (builder as unknown as { context: LightingContext }).context;
    const lights = (builder as unknown as { lightsNode: { setupDirectLight(...all: unknown[]): void } }).lightsNode;
    const place = positionWorld as unknown as Vec3;

    const seen = Fn(() => {
      const share = float(0).toVar();
      // Under closed clouds there is no sun to be shaded from.
      If(shared.sunColour.g.greaterThan(DARK), () => {
        share.assign(shadows ? shadows.at(place, normalWorldGeometry as unknown as Vec3) : 1);
        if (clouds) share.mulAssign(clouds.shadowAt(place.xz));
      });
      return share;
    })().toVar();
    lights.setupDirectLight(builder, this, {
      lightDirection: shared.sunDirection.transformDirection(cameraViewMatrix),
      lightColor: shared.sunColour.mul(seen),
    });
    const { directDiffuse, directSpecular } = context.reflectedLight;
    sunPart.assign(directDiffuse.add(directSpecular));

    const normal = normalWorld as unknown as Vec3;
    const room = roomLight(builder);
    // Street lamps stay outside.
    if (!room) lamps.shine(
      place,
      normal,
      (toLamp, colour) => lights.setupDirectLight(builder, this, { lightDirection: toLamp, lightColor: colour }),
      (pool) => context.irradiance.addAssign(pool),
    );
    directPart.assign(directDiffuse.add(directSpecular));

    const around = Fn(() => {
      if (room) {
        const inside = lightOfRoom(room);
        return vec4(inside.rgb.add(shared.skyLight.mul(inside.a)), inside.a);
      }
      const outside = bounce ? bounce.at(place, normal) : vec4(mix(shared.groundLight, shared.skyLight, normal.y.mul(0.5).add(0.5)), 1);
      const inside = indoorLight(campus);
      const found = vec4(0).toVar();
      // Under a roof the outdoor probes know nothing. Rooms bring their own light and a share of the sky.
      If(inside.a.lessThan(0), () => {
        found.assign(vec4(outside.rgb.mul(light.fill), outside.a));
      }).Else(() => {
        found.assign(vec4(inside.rgb.add(shared.skyLight.mul(inside.a)), inside.a));
      });
      return found;
    })().toVar();
    context.irradiance.addAssign(around.rgb as unknown as Vec3);
    // A rough surface in a narrow place sees walls more than sky.
    const at = (direction: Vec3, roughness: Float): Vec3 => {
      const share = around.a.clamp(0.05, 1);
      return sky.mirrored(direction, roughness).mul(share).add(around.rgb.div(Math.PI).mul(share.oneMinus())) as unknown as Vec3;
    };
    // Glass and puddles outdoors ask for more. A puddle lies near the viewer, and what stands beside it must join its
    // image there, so it first looks for what the ray strikes, once per pixel. Glass must above all keep lines straight.
    const real = !mirror || room ? {} : (builder.material as { poolNode?: unknown }).poolNode ? {
      hit: (direction: Vec3) => mirror.hit(direction),
      mirror: (direction: Vec3, roughness: Float, hit: Vec4) => mirror.look(direction, roughness, hit),
    } : {
      hit: () => vec4(0) as unknown as Vec4,
      mirror: (direction: Vec3, roughness: Float) => mirror.pane(direction, roughness),
    };
    context.lightingModel.indirectRadiance(Object.assign(at, real), builder);
    return undefined;
  }
}

(CampusLight as unknown as { registerNode(node: unknown): void }).registerNode(CampusLightNode);

