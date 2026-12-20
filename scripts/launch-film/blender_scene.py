"""Blender (headless): laptop and phone-on-handlebar shots, frames 260 to 400.

blender -b -P blender_scene.py -- <out dir> [first last]
Writes b<frame>.png and screen_rects.json (projected screen box of the laptop, in pixels).
"""
import json
import math
import sys
from pathlib import Path

import bpy
import mathutils
from bpy_extras.object_utils import world_to_camera_view

argv = sys.argv[sys.argv.index("--") + 1:]
out = Path(argv[0])
first, last = (int(argv[1]), int(argv[2])) if len(argv) > 2 else (260, 400)
tex = out / "tex"

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = "BLENDER_EEVEE"
sc.render.resolution_x, sc.render.resolution_y = 1920, 1080
sc.render.image_settings.file_format = "PNG"
sc.view_settings.view_transform = "Standard"
sc.view_settings.look = "None"
sc.eevee.taa_render_samples = 48
sc.world = bpy.data.worlds.new("w")
sc.world.use_nodes = True
sc.world.node_tree.nodes["Background"].inputs[0].default_value = (0, 0, 0, 1)


def mat(name, color, metal=0.0, rough=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    return m


def box(name, size, loc, m, rot=(0, 0, 0), bevel=0.002):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        mod = o.modifiers.new("b", "BEVEL")
        mod.width = bevel
        mod.segments = 3
    o.data.materials.append(m)
    bpy.ops.object.shade_smooth()
    return o


def screen_plane(name, w, h, loc, rot, imgname):
    bpy.ops.mesh.primitive_plane_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object
    o.name = name
    o.scale = (w, h, 1)
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    t = nt.nodes.new("ShaderNodeTexImage")
    t.image = bpy.data.images.load(str(tex / imgname))
    t.interpolation = "Cubic"
    e = nt.nodes.new("ShaderNodeEmission")
    e.inputs["Strength"].default_value = 1.0
    o_ = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(t.outputs["Color"], e.inputs["Color"])
    nt.links.new(e.outputs["Emission"], o_.inputs["Surface"])
    o.data.materials.append(m)
    # default plane faces +z; uv fine
    return o, t


alu = mat("alu", (0.42, 0.43, 0.45), 1.0, 0.32)
dark = mat("dark", (0.015, 0.015, 0.017), 0.2, 0.45)
black_table = mat("table", (0.0, 0.0, 0.0), 0.0, 0.18)

bpy.ops.mesh.primitive_plane_add(size=12, location=(0, 0, 0))
bpy.context.object.data.materials.append(black_table)

# laptop: base, keyboard deck, lid hinged at the back edge
LW, LD = 0.31, 0.22
box("base", (LW, LD, 0.013), (0, 0, 0.0065), alu, bevel=0.003)
box("deck", (LW - 0.03, LD - 0.07, 0.001), (0, -0.01, 0.0135), dark, bevel=0)
for r in range(5):
    for c in range(14):
        box("k", (0.0155, 0.0145, 0.0012), (-0.1 + c * 0.0155, -0.046 + r * 0.0165 + 0.012, 0.0148), dark, bevel=0.0004)
box("pad", (0.1, 0.06, 0.0008), (0, -0.075, 0.0138), mat("pad", (0.02, 0.02, 0.022), 0.0, 0.95), bevel=0.001)
hinge = (0, LD / 2 - 0.004, 0.013)
bpy.ops.object.empty_add(location=hinge)
lid_pivot = bpy.context.object
open_deg = 105
lid_pivot.rotation_euler = (-math.radians(open_deg - 90), 0, 0)
LH = 0.205
lid = box("lid", (LW, 0.006, LH), (0, 0, LH / 2), alu, bevel=0.003)
lid.parent = lid_pivot
bez = box("bezel", (LW - 0.008, 0.001, LH - 0.008), (0, -0.0035, LH / 2), dark, bevel=0)
bez.parent = lid_pivot
SW, SH = 0.29, 0.29 * 900 / 1440
lap_screen, lap_tex = screen_plane("lapscreen", SW, SH, (0, -0.0042, LH / 2 + 0.002), (math.radians(90), 0, 0), "lap0260.png")
lap_screen.parent = lid_pivot
lap_screen.rotation_euler = (math.radians(90), 0, 0)  # faces -y of the lid, toward the viewer
lap_screen.scale = (SW, SH, 1)

# bike bar and phone in a mount, to the right of the laptop
PX = 0.62
bpy.ops.mesh.primitive_cylinder_add(radius=0.0115, depth=0.46, location=(PX, 0.07, 0.07), rotation=(0, math.radians(90), 0))
bar = bpy.context.object
bar.data.materials.append(dark)
bpy.ops.object.shade_smooth()
box("stem", (0.03, 0.22, 0.03), (PX, 0.2, 0.065), dark, rot=(math.radians(8), 0, 0), bevel=0.005)
box("arm", (0.02, 0.07, 0.016), (PX, 0.045, 0.1), dark, bevel=0.004)
PW, PH = 0.0705, 0.1527
phone = box("phone", (PW + 0.004, 0.0085, PH + 0.004), (PX, 0.0, 0.1 + PH / 2 + 0.01), dark, bevel=0.007)
box("cradleL", (0.006, 0.014, 0.05), (PX - PW / 2 - 0.002, 0.0, 0.1 + 0.03), dark, bevel=0.002)
box("cradleR", (0.006, 0.014, 0.05), (PX + PW / 2 + 0.002, 0.0, 0.1 + 0.03), dark, bevel=0.002)
ph_screen, ph_tex = screen_plane("phscreen", PW, PH, (PX, -0.0044, 0.1 + PH / 2 + 0.01), (math.radians(90), 0, 0), "ph0260.png")

# lighting: one soft key from above
bpy.ops.object.light_add(type="SPOT", location=(0.45, -0.25, 1.5))
key = bpy.context.object
key.data.energy = 900
key.data.spot_size = math.radians(70)
key.data.spot_blend = 1.0
key.data.shadow_soft_size = 0.4
key.rotation_euler = (math.radians(6), math.radians(6), 0)

# camera
bpy.ops.object.empty_add(location=(0, 0, 0.1))
target = bpy.context.object
bpy.ops.object.camera_add()
cam = bpy.context.object
sc.camera = cam
cam.data.lens = 50
cam.data.sensor_width = 36
c = cam.constraints.new("TRACK_TO")
c.target = target
c.track_axis = "TRACK_NEGATIVE_Z"
c.up_axis = "UP_Y"


def ease(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def lerp3(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


LAP_C = (0, 0.125, 0.112)   # laptop screen centre
PH_C = (PX, 0.0, 0.1 + PH / 2 + 0.01)


def cam_pose(f):
    if f < 289:  # frontal pull-back
        t = (f - 260) / 28
        return (0.0 - 0.0, -(0.52 + 0.14 * t), 0.15), LAP_C
    if f < 351:  # three-quarter, slow drift
        t = (f - 289) / 62
        az = math.radians(34 - 5 * t)
        d = 0.72 - 0.08 * t
        return (math.sin(az) * d + 0.0, -math.cos(az) * d, 0.2 - 0.01 * t), (0.0, 0.1, 0.1)
    if f < 378:  # truck right to the phone
        a = cam_pose(350)
        az = math.radians(0)
        b = ((PX, -0.62, 0.17), PH_C)
        t = 1 - (1 - (f - 351) / 26) ** 2
        return lerp3(a[0], b[0], t), lerp3(a[1], b[1], t)
    t = ease((f - 378) / 14)
    d = 0.62 + (0.355 - 0.62) * t
    if f > 392:
        d = 0.355 - 0.015 * ((f - 392) / 8)
    return (PX, -d, PH_C[2] - 0.003 + (0.17 - PH_C[2]) * (1 - t)), (PX, 0, PH_C[2])


rj = out / "blender" / "screen_rects.json"
rects = {int(k): v for k, v in json.loads(rj.read_text()).items()} if rj.exists() else {}
for f in range(first, last + 1):
    sc.frame_set(f)
    (cx, cy, cz), tg = cam_pose(f)
    cam.location = (cx, cy, cz)
    target.location = tg
    lap_tex.image.filepath = str(tex / f"lap{f:04d}.png")
    lap_tex.image.reload()
    ph_tex.image.filepath = str(tex / f"ph{f:04d}.png")
    ph_tex.image.reload()
    bpy.context.view_layer.update()
    corners = []
    for sx, sz in ((-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)):
        v = lap_screen.matrix_world @ mathutils.Vector((sx, sz, 0))
        p = world_to_camera_view(sc, cam, v)
        corners.append((p.x * 1920, (1 - p.y) * 1080))
    xs, ys = [p[0] for p in corners], [p[1] for p in corners]
    rects[f] = (min(xs), min(ys), max(xs), max(ys))
    sc.render.filepath = str(out / "blender" / f"b{f:04d}.png")
    bpy.ops.render.render(write_still=True)
rj.write_text(json.dumps(rects))
