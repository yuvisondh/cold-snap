import { Matrix4, Vector2, Vector3, type PerspectiveCamera } from "three/webgpu";
import { perFrame } from "./gpu";

/** The camera, as picture-sized passes need it. */
export class Eye {
  readonly project = perFrame(new Matrix4());
  readonly unproject = perFrame(new Matrix4());
  readonly view = perFrame(new Matrix4());
  readonly world = perFrame(new Matrix4());
  /** Height of the picture at one metre away, as a share of two metres. */
  readonly scale = perFrame(1);
  readonly position = perFrame(new Vector3());
  /** Size of the drawn picture in pixels, before it is enlarged to the screen. */
  readonly size = perFrame(new Vector2(1, 1));

  look(camera: PerspectiveCamera): void {
    this.project.value.copy(camera.projectionMatrix);
    this.unproject.value.copy(camera.projectionMatrixInverse);
    this.view.value.copy(camera.matrixWorldInverse);
    this.world.value.copy(camera.matrixWorld);
    this.scale.value = camera.projectionMatrix.elements[5]!;
    this.position.value.setFromMatrixPosition(camera.matrixWorld);
  }
}
