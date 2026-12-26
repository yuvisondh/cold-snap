"""Quick pictures from Blender, much lighter than starting the whole site. Used by `npm run models -- ID --pictures <folder>`."""
import math

import bpy
import numpy as np

from kit.city import ground_at
from kit.mesh import triangles

ROUGH = {"glass": 0.06, "curtainwall": 0.1, "metal": 0.4, "tile": 0.3, "paint": 0.5}


def _material(name):
    family, colour = name.split("#")
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    p = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    rgb = [((int(colour[i:i + 2], 16) / 255 + 0.055) / 1.055) ** 2.4 for i in (0, 2, 4)]
    p.inputs["Roughness"].default_value = ROUGH.get(family, 0.9)
    p.inputs["Metallic"].default_value = 0.4 if family == "metal" else 0.0
    if family == "lamp":
        p.inputs["Emission Color"].default_value, p.inputs["Emission Strength"].default_value = (*rgb, 1), 3
    wear = nodes.new("ShaderNodeVertexColor")
    wear.layer_name = "wear"
    split = nodes.new("ShaderNodeSeparateColor")
    links.new(wear.outputs["Color"], split.inputs["Color"])
    shade = nodes.new("ShaderNodeMix")
    shade.data_type, shade.blend_type = "RGBA", "MULTIPLY"
    shade.inputs["Factor"].default_value = 1
    shade.inputs["A"].default_value = (*rgb, 1)
    grey = nodes.new("ShaderNodeMapRange")
    grey.inputs["To Min"].default_value = 0.25
    links.new(split.outputs["Red"], grey.inputs["Value"])
    links.new(grey.outputs["Result"], shade.inputs["B"])
    links.new(shade.outputs["Result"], p.inputs["Base Color"])
    return m


def _object(a, name):
    index, face = triangles(a)
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(a["pos"]))
    # World +z is south; Blender's +y is north.
    mesh.vertices.foreach_set("co", (a["pos"][:, (0, 2, 1)] * (1, -1, 1)).astype("f4").ravel())
    mesh.loops.add(index.size)
    mesh.loops.foreach_set("vertex_index", index.ravel().astype("i4"))
    mesh.polygons.add(len(index))
    mesh.polygons.foreach_set("loop_start", np.arange(0, index.size, 3, dtype="i4"))
    mesh.polygons.foreach_set("material_index", a["mat"][face].astype("i4"))
    colour = mesh.color_attributes.new("wear", "FLOAT_COLOR", "POINT")
    colour.data.foreach_set("color", a["colour"].astype("f4").ravel())
    for material in a["names"]:
        mesh.materials.append(_material(material))
    mesh.update()
    thing = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(thing)


def views(building, a):
    """Four corners from eye height, two from the air, and one close to a wall."""
    lo, hi = a["pos"].min(0), a["pos"].max(0)
    middle, size, tall = (lo + hi) / 2, max(hi[0] - lo[0], hi[2] - lo[2]), hi[1] - building.ground
    away = size * 0.55 + max(size, tall * 1.6) * 0.75
    out = {}
    for name, angle in (("ne", 40), ("se", 140), ("sw", 220), ("nw", 320)):
        t = math.radians(angle)
        out[name] = ((middle[0] + math.sin(t) * away, 1.7, middle[2] - math.cos(t) * away), (middle[0], tall * 0.42, middle[2]))
    for name, angle in (("air-n", 335), ("air-s", 155)):
        t = math.radians(angle)
        out[name] = ((middle[0] + math.sin(t) * away * 0.8, tall + size * 0.55, middle[2] - math.cos(t) * away * 0.8), (middle[0], tall * 0.4, middle[2]))
    return out


def pictures(building, a, folder, wanted=None):
    """Renders `wanted` ({name: ((x, eye height, z), (x, height, z))}) or the standard views as .jpg files."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _object(a, building.id)
    lo, hi = a["pos"].min(0) - 60, a["pos"].max(0) + 60
    xs, zs = np.arange(lo[0], hi[0], 4), np.arange(lo[2], hi[2], 4)
    points = [(x, -z, ground_at(x, z)) for x in xs for z in zs]
    w = len(zs)
    faces = [(i * w + j, i * w + j + 1, i * w + w + j + 1, i * w + w + j) for i in range(len(xs) - 1) for j in range(w - 1)]
    ground = bpy.data.meshes.new("ground")
    ground.from_pydata(points, [], faces)
    bpy.context.collection.objects.link(bpy.data.objects.new("ground", ground))
    scene = bpy.context.scene
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy, sun.data.angle, sun.data.color = 4, 0.01, (1, 0.93, 0.82)
    sun.rotation_euler = (math.radians(52), 0, math.radians(-125))
    scene.collection.objects.link(sun)
    scene.world = bpy.data.worlds.new("sky")
    scene.world.use_nodes = True
    back = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    back.inputs[0].default_value, back.inputs[1].default_value = (0.42, 0.6, 0.9, 1), 0.9
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    camera.data.lens, camera.data.clip_end = 26, 2000
    scene.collection.objects.link(camera)
    scene.camera = camera
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = 8
    scene.view_settings.view_transform = "AgX"
    scene.render.resolution_x, scene.render.resolution_y = 1280, 720
    scene.render.image_settings.file_format = "JPEG"
    from mathutils import Vector
    for name, (at, look) in (wanted or views(building, a)).items():
        eye = Vector((at[0], -at[2], ground_at(at[0], at[2]) + at[1]))
        target = Vector((look[0], -look[2], building.ground + look[1]))
        camera.location = eye
        camera.rotation_euler = (target - eye).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = f"{folder}/{building.id}-{name}.jpg"
        bpy.ops.render.render(write_still=True)
