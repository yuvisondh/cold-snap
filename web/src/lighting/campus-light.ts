import { AnalyticLightNode, Light, type NodeBuilder } from "three/webgpu";
import { cameraViewMatrix, Fn, float, mix, normalWorld, normalWorldGeometry, positionWorld, property } from "three/tsl";
import { shared } from "../world/shared";
import type { Bounce } from "./bounce";
import type { Clouds } from "./clouds";
import type { Float, Vec3 } from "./gpu";
import type { Shadows } from "./shadows";
import type { SkyView } from "./sky";

export interface Parts {
  sky: SkyView;
  clouds: Clouds | null;
  shadows: Shadows | null;
  bounce: Bounce | null;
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

interface Reflected {
  directDiffuse: Vec3;
  directSpecular: Vec3;
}
interface LightingContext {
  irradiance: { addAssign(value: Vec3): void };
  reflectedLight: Reflected;
  lightingModel: { indirectRadiance(at: (direction: Vec3, roughness: Float) => Vec3, builder: NodeBuilder): void };
}

class CampusLightNode extends AnalyticLightNode<CampusLight> {
  static get type() {
    return "CampusLightNode";
  }

  setup(builder: NodeBuilder): undefined {
    const { sky, clouds, shadows, bounce } = this.light!.parts;
    const context = (builder as unknown as { context: LightingContext }).context;
    const lights = (builder as unknown as { lightsNode: { setupDirectLight(...all: unknown[]): void } }).lightsNode;
    const place = positionWorld as unknown as Vec3;

    const seen = Fn(() => {
      const share = shadows ? shadows.at(place, normalWorldGeometry as unknown as Vec3) : float(1);
      return clouds ? share.mul(clouds.shadowAt(place.xz)) : share;
    })().toVar();
    lights.setupDirectLight(builder, this, {
      lightDirection: shared.sunDirection.transformDirection(cameraViewMatrix),
      lightColor: shared.sunColour.mul(seen),
    });
    const { directDiffuse, directSpecular } = context.reflectedLight;
    sunPart.assign(directDiffuse.add(directSpecular));
    directPart.assign(directDiffuse.add(directSpecular));

    const around = bounce ? bounce.at(place, normalWorld as unknown as Vec3).toVar() : null;
    context.irradiance.addAssign(around ? around.rgb : (mix(shared.groundLight, shared.skyLight, normalWorld.y.mul(0.5).add(0.5)) as unknown as Vec3));
    context.lightingModel.indirectRadiance((direction, roughness) => {
      const open = sky.soft(direction, roughness);
      // A rough surface in a narrow place sees walls more than sky.
      return (around ? open.mul(around.a.clamp(0.05, 1)) : open) as unknown as Vec3;
    }, builder);
    return undefined;
  }
}

(CampusLight as unknown as { registerNode(node: unknown): void }).registerNode(CampusLightNode);

