"""Bake the demo's night backdrop with Blender.

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
    --python scripts/build_backdrop.py

Output: public/assets/night.jpg (1440x2560)

The backdrop is a generated sky/sea image on an emission plane, with a 3D town
silhouette, warm windows, a moon and a compositor fog-glow pass. It is an
original asset for the demo, not copied from the reference site.
"""

import math
import os
import random

import bpy
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "assets")
os.makedirs(OUT, exist_ok=True)

W, H = 1440, 2560
HORIZON = 0.38  # from the bottom of the image


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.cameras, bpy.data.lights):
        for item in list(block):
            if item.users == 0:
                block.remove(item)


def make_sky_sea_image():
    rng = np.random.default_rng(20261212)

    yy, xx = np.mgrid[0:H, 0:W]
    u = xx.astype(np.float32) / (W - 1)
    v = yy.astype(np.float32) / (H - 1)  # 0 = bottom, 1 = top

    img = np.zeros((H, W, 4), dtype=np.float32)
    img[..., 3] = 1.0

    sky_t = np.clip((v - HORIZON) / (1.0 - HORIZON), 0.0, 1.0)
    sky_top = np.array([0.003, 0.007, 0.022], dtype=np.float32)
    sky_mid = np.array([0.012, 0.034, 0.075], dtype=np.float32)
    sky_horizon = np.array([0.075, 0.135, 0.185], dtype=np.float32)

    a = np.clip(sky_t / 0.42, 0.0, 1.0)[..., None]
    sky = sky_horizon * (1 - a) + sky_mid * a
    b = np.clip((sky_t - 0.42) / 0.58, 0.0, 1.0)[..., None]
    sky = sky * (1 - b) + sky_top * b

    # Warm town glow along the horizon, stronger on the right.
    glow = np.exp(-((v - HORIZON) ** 2) / 0.00055)
    glow *= 0.35 + 0.65 * np.clip((u - 0.25) / 0.75, 0, 1)
    sky += glow[..., None] * np.array([0.10, 0.045, 0.018], dtype=np.float32)

    # Faint moon halo high on the left.
    moon_x, moon_y = 0.30, 0.79
    halo = np.exp(-(((u - moon_x) ** 2) / 0.010 + ((v - moon_y) ** 2) / 0.006))
    sky += halo[..., None] * np.array([0.03, 0.05, 0.075], dtype=np.float32)

    # A soft diagonal Milky Way band.
    band = np.exp(-((v - (0.58 + 0.19 * (u - 0.5))) ** 2) / 0.0045)
    band *= 0.55 + 0.45 * np.sin(u * 31.0 + 1.7) ** 2
    sky += band[..., None] * np.array([0.006, 0.008, 0.016], dtype=np.float32)

    sea_t = np.clip((HORIZON - v) / HORIZON, 0.0, 1.0)
    sea_near = np.array([0.002, 0.009, 0.020], dtype=np.float32)
    sea_horizon = np.array([0.020, 0.062, 0.082], dtype=np.float32)
    sea = sea_horizon * (1 - sea_t[..., None] ** 0.55) + sea_near * (sea_t[..., None] ** 0.55)

    # Horizontal wave bands, denser near the horizon.
    waves = (
        np.sin(v * 900.0 + np.sin(u * 44.0) * 1.8)
        + 0.55 * np.sin(v * 520.0 - u * 19.0)
        + 0.35 * np.sin(v * 1700.0 + u * 51.0)
    )
    wave_mask = np.exp(-((v - HORIZON) ** 2) / 0.006)
    sea += (waves * 0.0018 * wave_mask)[..., None] * np.array([0.4, 0.8, 1.0], dtype=np.float32)

    # Moon glitter path on the water.
    path = np.exp(-((u - 0.31) ** 2) / 0.0025) * np.exp(-((v - HORIZON * 0.55) ** 2) / 0.020)
    path *= 0.35 + 0.65 * np.sin(v * 380.0 + np.sin(u * 37.0) * 2.0) ** 2
    sea += path[..., None] * np.array([0.09, 0.15, 0.19], dtype=np.float32)

    # Warm town reflections.
    for tx, strength in ((0.55, 0.10), (0.65, 0.08), (0.75, 0.12), (0.85, 0.07), (0.92, 0.05)):
        streak = np.exp(-((u - tx) ** 2) / 0.00035) * np.exp(-((v - HORIZON * 0.72) ** 2) / 0.004)
        streak *= 0.35 + 0.65 * np.sin(v * 260.0 + tx * 20.0) ** 2
        sea += streak[..., None] * np.array([strength, strength * 0.45, strength * 0.15], dtype=np.float32)

    # Sky above horizon, sea below, and a soft horizon blend.
    above = (v >= HORIZON).astype(np.float32)[..., None]
    blend = np.clip((v - (HORIZON - 0.006)) / 0.012, 0.0, 1.0)[..., None]
    img[..., :3] = sea * (1 - blend) + sky * blend
    # Ensure pure sea/sky away from the seam.
    img[..., :3] = np.where(above > 0.5, sky, sea)

    # Star field above the horizon.
    star_count = 900
    for _ in range(star_count):
        sx = int(rng.integers(0, W))
        sy = int(rng.integers(int(H * (HORIZON + 0.005)), H))
        if v[sy, sx] < HORIZON:
            continue
        brightness = rng.uniform(0.08, 0.95) ** 2.2
        tint = rng.choice(
            np.array(
                [
                    [0.72, 0.84, 1.0],
                    [1.0, 0.92, 0.78],
                    [0.82, 0.72, 1.0],
                    [1.0, 1.0, 1.0],
                ],
                dtype=np.float32,
            )
        )
        radius = 1 if brightness < 0.55 else 2
        for dy in range(-radius, radius + 1):
            for dx in range(-radius, radius + 1):
                px, py = sx + dx, sy + dy
                if 0 <= px < W and 0 <= py < H:
                    falloff = math.exp(-(dx * dx + dy * dy) / (0.75 if radius == 1 else 1.8))
                    img[py, px, :3] += tint * brightness * falloff * 0.9

    # A few brighter stars with a small cross.
    for _ in range(30):
        sx = int(rng.integers(0, W))
        sy = int(rng.integers(int(H * 0.55), H))
        b = rng.uniform(0.55, 1.0)
        img[sy, sx, :3] += np.array([0.9, 0.95, 1.0]) * b
        for d in (-2, -1, 1, 2):
            img[sy, max(0, min(W - 1, sx + d)), :3] += np.array([0.4, 0.5, 0.7]) * b * (0.5 if abs(d) == 2 else 0.8)
            img[max(0, min(H - 1, sy + d)), sx, :3] += np.array([0.4, 0.5, 0.7]) * b * (0.5 if abs(d) == 2 else 0.8)

    # Grain and a gentle vignette.
    grain = rng.normal(0.0, 0.0022, (H, W, 1)).astype(np.float32)
    img[..., :3] += grain
    vx = (u - 0.5) * 2
    vy = (v - 0.5) * 2
    vignette = np.clip(1.0 - 0.10 * (vx * vx + vy * vy), 0.0, 1.0)[..., None]
    img[..., :3] *= vignette

    img[..., :3] = np.clip(img[..., :3], 0.0, 1.0)

    image = bpy.data.images.new("sky_sea", width=W, height=H, alpha=False)
    image.pixels.foreach_set(img.ravel())
    image.pack()

    texture = bpy.data.textures.new("sky_sea_tex", type="IMAGE")
    texture.image = image
    return texture


def make_emission_material(name, color, strength=1.0, image=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out = nodes.new("ShaderNodeOutputMaterial")
    emit = nodes.new("ShaderNodeEmission")
    emit.inputs["Color"].default_value = (*color, 1.0)
    emit.inputs["Strength"].default_value = strength
    links.new(emit.outputs["Emission"], out.inputs["Surface"])

    if image is not None:
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = image
        tex.extension = "EXTEND"
        tex.interpolation = "Linear"
        links.new(tex.outputs["Color"], emit.inputs["Color"])

    return mat


def make_backdrop(texture):
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 100, 10))
    obj = bpy.context.object
    obj.name = "Backdrop"
    obj.scale = (30, 53.333, 1)
    obj.rotation_euler = (math.radians(90), 0, 0)
    mat = make_emission_material("BackdropMat", (1, 1, 1), 1.0, texture.image)
    obj.data.materials.append(mat)
    return obj


def make_town():
    rng = random.Random(20261212)
    horizon_z = 3.6
    building_mat = make_emission_material("BuildingMat", (0.0035, 0.005, 0.009), 1.0)
    window_mats = [
        make_emission_material("WindowWarm", (1.0, 0.52, 0.18), 4.0),
        make_emission_material("WindowAmber", (1.0, 0.72, 0.36), 3.0),
        make_emission_material("WindowCool", (0.35, 0.62, 1.0), 2.2),
    ]

    x = -14.5
    idx = 0
    while x < 14.5:
        w = rng.uniform(0.35, 1.2)
        h = rng.uniform(0.5, 3.4)
        if rng.random() < 0.12:
            h *= 1.8
        depth = rng.uniform(0.6, 2.0)
        y = rng.uniform(68.0, 76.0)
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x + w / 2, y, horizon_z + h / 2))
        bpy.context.object.scale = (w, depth, h)
        bpy.context.object.data.materials.append(building_mat)

        # Lit windows on the front face, slightly toward the camera.
        cols = max(1, int(w / 0.22))
        rows = max(1, int(h / 0.30))
        for c in range(cols):
            for r in range(rows):
                if rng.random() > 0.22:
                    continue
                wx = x + (c + 0.5) * w / cols
                wz = horizon_z + (r + 0.5) * h / rows
                wy = y - depth / 2 - 0.012
                bpy.ops.mesh.primitive_plane_add(size=1, location=(wx, wy, wz))
                win = bpy.context.object
                win.rotation_euler = (math.radians(90), 0, 0)
                win.scale = (w / cols * 0.34, h / rows * 0.30, 1)
                win.data.materials.append(rng.choice(window_mats))

        # Roof antenna / water tank on some buildings.
        if rng.random() < 0.10:
            ax = x + w * rng.uniform(0.2, 0.8)
            bpy.ops.mesh.primitive_cube_add(size=1, location=(ax, y, horizon_z + h + 0.25))
            bpy.context.object.scale = (0.025, 0.025, 0.5)
            bpy.context.object.data.materials.append(building_mat)

        x += w + rng.uniform(0.02, 0.14)
        idx += 1

    # A low pier / seawall line.
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 66.0, horizon_z - 0.06))
    bpy.context.object.scale = (28.0, 0.8, 0.12)
    bpy.context.object.data.materials.append(building_mat)

    # A lighthouse on the left.
    lx = -12.0
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.16, depth=3.6, location=(lx, 69.0, horizon_z + 1.8))
    bpy.context.object.data.materials.append(building_mat)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.22, location=(lx, 69.0, horizon_z + 3.7))
    bpy.context.object.data.materials.append(make_emission_material("LighthouseLamp", (1.0, 0.22, 0.06), 14.0))


def make_moon():
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=0.85, location=(-7.0, 60.0, 23.5))
    moon = bpy.context.object
    moon.data.materials.append(make_emission_material("MoonMat", (0.78, 0.86, 1.0), 4.2))

    # A soft halo disc behind the moon, also additive-ish in the render.
    bpy.ops.mesh.primitive_circle_add(vertices=96, radius=2.2, fill_type="NGON", location=(-7.0, 61.0, 23.5))
    halo = bpy.context.object
    halo.rotation_euler = (math.radians(90), 0, 0)
    mat = bpy.data.materials.new("MoonHalo")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    trans = nodes.new("ShaderNodeBsdfTransparent")
    emit = nodes.new("ShaderNodeEmission")
    emit.inputs["Color"].default_value = (0.35, 0.55, 0.9, 1)
    emit.inputs["Strength"].default_value = 0.7
    mix = nodes.new("ShaderNodeMixShader")
    grad = nodes.new("ShaderNodeTexGradient")
    grad.gradient_type = "SPHERICAL"
    coord = nodes.new("ShaderNodeTexCoord")
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (1, 1, 1, 1)
    ramp.color_ramp.elements[1].position = 0.55
    ramp.color_ramp.elements[1].color = (0, 0, 0, 1)
    links.new(coord.outputs["Generated"], grad.inputs["Vector"])
    links.new(grad.outputs["Fac"], ramp.inputs["Fac"])
    links.new(ramp.outputs["Color"], mix.inputs["Fac"])
    links.new(trans.outputs["BSDF"], mix.inputs[1])
    links.new(emit.outputs["Emission"], mix.inputs[2])
    links.new(mix.outputs["Shader"], out.inputs["Surface"])
    halo.data.materials.append(mat)


def setup_render():
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = W
    scene.render.resolution_y = H
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 92
    scene.render.filepath = os.path.join(OUT, "night.jpg")

    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.65

    bpy.ops.object.camera_add(location=(0, -50, 10), rotation=(math.radians(90), 0, 0))
    camera = bpy.context.object
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 30.0
    scene.camera = camera

    # A dim cool fill so the town has a little rim, not just flat black.
    bpy.ops.object.light_add(type="AREA", location=(0, 40, 14))
    light = bpy.context.object
    light.data.energy = 180
    light.data.color = (0.22, 0.38, 0.8)
    light.data.size = 20


def main():
    clear_scene()
    texture = make_sky_sea_image()
    make_backdrop(texture)
    make_town()
    make_moon()
    setup_render()
    bpy.ops.render.render(write_still=True)
    print("WROTE", os.path.join(OUT, "night.jpg"))


if __name__ == "__main__":
    main()
