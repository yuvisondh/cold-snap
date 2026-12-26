import { BackSide, Mesh, MeshBasicNodeMaterial, SphereGeometry, Vector3, type Data3DTexture, type Node } from "three/webgpu";
import { Break, float, Fn, If, interleavedGradientNoise, Loop, mix, normalize, positionLocal, screenCoordinate, smoothstep, texture3D, time, uniform, vec3, vec4 } from "three/tsl";

/** Low winter sun from the south-east: 18 degrees above the horizon. */
export const SUN = new Vector3(0.5, 0.325, 0.866).normalize();
export const HAZE = [0.62, 0.68, 0.74] as const;
const sun = uniform(SUN);

export const skyColour = (direction: Node<"vec3">) => {
  const up = direction.y.max(0);
  const towardsSun = direction.dot(sun).max(0);
  return mix(vec3(...HAZE), vec3(0.13, 0.29, 0.6), up.pow(0.55)).add(vec3(1, 0.62, 0.3).mul(towardsSun.pow(12).mul(0.35)));
};

/** Real volume clouds: march through a cloud layer, and from each step a short way towards the sun. */
export function cloudSky(noise: Data3DTexture, steps: number, lightSteps: number): Mesh {
  const BOTTOM = 900;
  const TOP = 1500;
  const density = Fn(([p]: [Node<"vec3">]) => {
    const drift = p.add(vec3(time.mul(9), 0, time.mul(3)));
    const shape = texture3D(noise, drift.div(4200)).r;
    const detail = texture3D(noise, drift.div(900)).r;
    const height = p.y.sub(BOTTOM).div(TOP - BOTTOM);
    const profile = smoothstep(0, 0.2, height).mul(smoothstep(1, 0.45, height));
    return shape.mul(0.72).add(detail.mul(0.28)).sub(0.5).max(0).mul(profile).mul(0.055);
  });

  const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
  material.colorNode = Fn(() => {
    const direction = normalize(positionLocal).toVar();
    const sky = skyColour(direction).add(smoothstep(0.9994, 0.9998, direction.dot(sun)).mul(12)).toVar();
    const light = vec3(0).toVar();
    const clear = float(1).toVar();

    If(direction.y.greaterThan(0.03), () => {
      const near = float(BOTTOM).div(direction.y);
      const stride = float(TOP - BOTTOM).div(direction.y).div(steps).toVar();
      const travelled = near.add(stride.mul(interleavedGradientNoise(screenCoordinate.xy))).toVar();
      const forward = direction.dot(sun).max(0).pow(6).mul(1.6).add(0.75);

      Loop(steps, () => {
        const here = direction.mul(travelled).toVar();
        const amount = density(here).toVar();
        If(amount.greaterThan(0.0001), () => {
          const shade = float(0).toVar();
          Loop({ start: 1, end: lightSteps, type: "int", condition: "<=" }, ({ i }) => {
            shade.addAssign(density(here.add(sun.mul(float(i).mul(90)))).mul(90));
          });
          const lit = vec3(1.35, 1.12, 0.9).mul(shade.negate().exp()).mul(forward).add(vec3(0.42, 0.5, 0.62));
          const through = amount.mul(stride).negate().exp();
          light.addAssign(lit.mul(clear).mul(float(1).sub(through)));
          clear.mulAssign(through);
        });
        If(clear.lessThan(0.02), () => Break());
        travelled.addAssign(stride);
      });
    });

    // Far clouds dissolve into haze.
    const fade = smoothstep(0.03, 0.2, direction.y);
    return vec4(mix(sky, sky.mul(clear).add(light), fade), 1);
  })();

  const mesh = new Mesh(new SphereGeometry(500, 32, 16), material);
  mesh.frustumCulled = false;
  return mesh;
}
