import { Color, Mesh, MeshBasicNodeMaterial } from "three/webgpu";
import { cameraPosition, dot, float, luminance, mix, normalWorld, positionWorld, smoothstep, uniform } from "three/tsl";
import { ghostFigure, strideMetres } from "../crowd";
import { shared } from "../world/shared";

/** Even light for things drawn over the world: from the sky and sun, a little less on wet ground, with some of their own at night. */
export const overlayLight = luminance(shared.skyLight.rgb).add(luminance(shared.sunColour.rgb).mul(0.45)).div(Math.PI).mul(shared.wetness.mul(-0.25).add(1)).add(mix(float(0.012), 0.075, shared.night));

/** Another runner: the same body as everybody else, but see-through. The coloured middle shows on snow, the pale edge on grass and at night. */
export class GhostRunner {
  readonly mesh: Mesh;
  private readonly figure = ghostFigure();
  private phase = 0;
  private speed = 0;
  /** 0 while it runs in the same place as the person, so the two never mix, to 1 a few steps away. */
  private readonly apart = uniform(0);
  private at = { x: 0, z: 0 };

  constructor(colour: string) {
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const away = cameraPosition.sub(positionWorld);
    const edge = float(1).sub(dot(normalWorld, away.normalize()).abs());
    const rim = smoothstep(0.7, 1, edge);
    material.colorNode = mix(uniform(new Color(colour)), uniform(new Color("#fbf9f4")), rim).mul(overlayLight).mul(rim.mul(0.4).add(1));
    // Thin when it runs right in front of the camera, so it never blocks the way.
    material.opacityNode = mix(float(0.6), 0.88, smoothstep(5, 14, away.length())).add(rim.mul(0.1)).mul(smoothstep(0.8, 4, away.length())).mul(this.apart);
    this.mesh = new Mesh(this.figure.geometry, material);
    this.mesh.visible = false;
    this.mesh.renderOrder = 3;
  }

  place(x: number, y: number, z: number, heading: number, seconds: number, person: { x: number; z: number }): void {
    this.apart.value = Math.min(1, Math.max(0, (Math.hypot(x - person.x, z - person.z) - 0.7) / 1.5));
    const moved = Math.hypot(x - this.at.x, z - this.at.z);
    this.at = { x, z };
    // A jump is a new race, not a sprint.
    if (moved < 3 && seconds > 0) {
      this.speed += (moved / seconds - this.speed) * Math.min(1, seconds * 8);
      this.phase = (this.phase + moved / strideMetres(this.speed)) % 1;
    }
    this.figure.setPhase(this.phase, this.speed);
    this.mesh.position.set(x, y, z);
    this.mesh.rotation.y = (-heading * Math.PI) / 180;
    // The figure has no shape until the crowd has loaded.
    this.mesh.visible = this.apart.value > 0 && this.mesh.geometry.hasAttribute("position");
  }
}
