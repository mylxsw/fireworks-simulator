"""Bake four original smoke-puff sprites for the demo.

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
    --python scripts/build_smoke.py

Output: public/assets/smoke_0.png ... smoke_3.png (512x512 RGBA)
"""

import math
import os

import bpy

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "assets")
os.makedirs(OUT, exist_ok=True)


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)


def make_smoke_material():
    mat = bpy.data.materials.new("SmokePuff")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out = nodes.new("ShaderNodeOutputMaterial")
    coord = nodes.new("ShaderNodeTexCoord")

    noise = nodes.new("ShaderNodeTexNoise")
    noise.noise_dimensions = "4D"
    noise.inputs["Scale"].default_value = 3.2
    noise.inputs["Detail"].default_value = 7.0
    noise.inputs["Roughness"].default_value = 0.62
    noise.inputs["Distortion"].default_value = 0.35
    links.new(coord.outputs["Generated"], noise.inputs["Vector"])

    noise_ramp = nodes.new("ShaderNodeValToRGB")
    noise_ramp.color_ramp.elements[0].position = 0.36
    noise_ramp.color_ramp.elements[0].color = (0, 0, 0, 1)
    noise_ramp.color_ramp.elements[1].position = 0.68
    noise_ramp.color_ramp.elements[1].color = (1, 1, 1, 1)
    links.new(noise.outputs["Fac"], noise_ramp.inputs["Fac"])

    # Radial mask from the plane centre, so the puff fades to transparency
    # instead of turning into a square cloud tile.
    centre = nodes.new("ShaderNodeVectorMath")
    centre.operation = "SUBTRACT"
    centre.inputs[1].default_value = (0.5, 0.5, 0.5)
    links.new(coord.outputs["Generated"], centre.inputs[0])

    length = nodes.new("ShaderNodeVectorMath")
    length.operation = "LENGTH"
    links.new(centre.outputs["Vector"], length.inputs[0])

    radial = nodes.new("ShaderNodeMapRange")
    radial.inputs["From Min"].default_value = 0.08
    radial.inputs["From Max"].default_value = 0.52
    radial.inputs["To Min"].default_value = 1.0
    radial.inputs["To Max"].default_value = 0.0
    radial.clamp = True
    links.new(length.outputs["Value"], radial.inputs["Value"])

    multiply = nodes.new("ShaderNodeMath")
    multiply.operation = "MULTIPLY"
    links.new(noise_ramp.outputs["Color"], multiply.inputs[0])
    links.new(radial.outputs["Result"], multiply.inputs[1])

    # Lift the density a little and keep it soft.
    gain = nodes.new("ShaderNodeMath")
    gain.operation = "MULTIPLY"
    gain.inputs[1].default_value = 1.35
    links.new(multiply.outputs["Value"], gain.inputs[0])
    clamp = nodes.new("ShaderNodeClamp")
    clamp.inputs["Min"].default_value = 0.0
    clamp.inputs["Max"].default_value = 0.9
    links.new(gain.outputs["Value"], clamp.inputs["Value"])

    transparent = nodes.new("ShaderNodeBsdfTransparent")
    emission = nodes.new("ShaderNodeEmission")
    emission.inputs["Color"].default_value = (0.42, 0.52, 0.68, 1.0)
    emission.inputs["Strength"].default_value = 0.8

    mix = nodes.new("ShaderNodeMixShader")
    links.new(clamp.outputs["Result"], mix.inputs["Fac"])
    links.new(transparent.outputs["BSDF"], mix.inputs[1])
    links.new(emission.outputs["Emission"], mix.inputs[2])
    links.new(mix.outputs["Shader"], out.inputs["Surface"])

    mat.blend_method = "BLEND"
    mat.show_transparent_back = False
    return mat, noise


def main():
    clear_scene()
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "Standard"

    bpy.ops.mesh.primitive_plane_add(size=10, location=(0, 0, 0), rotation=(math.radians(90), 0, 0))
    plane = bpy.context.object
    mat, noise = make_smoke_material()
    plane.data.materials.append(mat)

    bpy.ops.object.camera_add(location=(0, -12, 0), rotation=(math.radians(90), 0, 0))
    camera = bpy.context.object
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 10.0
    scene.camera = camera

    for i in range(4):
        noise.inputs["W"].default_value = 3.7 + i * 11.3
        plane.rotation_euler[2] = i * math.radians(31.0)
        scene.render.filepath = os.path.join(OUT, f"smoke_{i}.png")
        bpy.ops.render.render(write_still=True)
        print("WROTE", scene.render.filepath)


if __name__ == "__main__":
    main()
