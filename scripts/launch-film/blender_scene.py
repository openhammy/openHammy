"""Blender (headless): laptop and phone-on-handlebar shots, frames 260 to 400.

blender -b -P blender_scene.py -- <out dir> [first last]
Writes b<frame>.png and screen_rects.json (projected screen box of the laptop, in pixels).
"""
import json
import math
import sys
from pathlib import Path

import bmesh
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
sc.eevee.taa_render_samples = 96
for attr, val in (("use_raytracing", True), ("use_shadows", True)):
    if hasattr(sc.eevee, attr):
        setattr(sc.eevee, attr, val)
sc.world = bpy.data.worlds.new("w")
sc.world.use_nodes = True
sc.world.node_tree.nodes["Background"].inputs[0].default_value = (0, 0, 0, 1)


def mat(name, color, metal=0.0, rough=0.5, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    if coat and "Coat Weight" in b.inputs:
        b.inputs["Coat Weight"].default_value = coat
    return m


def smooth(o):
    o.data.polygons.foreach_set("use_smooth", [True] * len(o.data.polygons))


def rrbox(name, w, d, h, r, loc, m, eb=0.0012, rot=(0, 0, 0), seg=8):
    """Slab w by d (XY) and h thick (Z) with corner radius r and rounded edges eb."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    vs = [bm.verts.new((sx * w / 2, sy * d / 2, 0)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    bm.faces.new(vs)
    if r > 0:
        bmesh.ops.bevel(bm, geom=list(bm.verts), offset=r, segments=seg, affect="VERTICES", profile=0.5)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    sc.collection.objects.link(o)
    o.location, o.rotation_euler = loc, rot
    s = o.modifiers.new("s", "SOLIDIFY")
    s.thickness, s.offset = h, 0
    if eb:
        b = o.modifiers.new("b", "BEVEL")
        b.width, b.segments, b.limit_method = eb, 3, "ANGLE"
    me.materials.append(m)
    smooth(o)
    return o


def screen(name, w, d, r, loc, rot, imgname, glass=0.08):
    """Emissive picture on a rounded rectangle, with a faint glass reflection on top."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    vs = [bm.verts.new((sx * w / 2, sy * d / 2, 0)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    bm.faces.new(vs)
    if r > 0:
        bmesh.ops.bevel(bm, geom=list(bm.verts), offset=r, segments=6, affect="VERTICES", profile=0.5)
    uv = bm.loops.layers.uv.new("uv")
    for f in bm.faces:
        for l in f.loops:
            l[uv].uv = (l.vert.co.x / w + 0.5, l.vert.co.y / d + 0.5)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    sc.collection.objects.link(o)
    o.location, o.rotation_euler = loc, rot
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
    g = nt.nodes.new("ShaderNodeBsdfGlossy")
    g.inputs["Roughness"].default_value = 0.06
    fr = nt.nodes.new("ShaderNodeLayerWeight")
    fr.inputs["Blend"].default_value = 0.35
    mix = nt.nodes.new("ShaderNodeMixShader")
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(t.outputs["Color"], e.inputs["Color"])
    nt.links.new(fr.outputs["Fresnel"], mix.inputs["Fac"])
    nt.links.new(e.outputs["Emission"], mix.inputs[1])
    nt.links.new(g.outputs["BSDF"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    me.materials.append(m)
    return o, t


def cyl(name, r, depth, loc, rot, m, verts=48):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, location=loc, rotation=rot, vertices=verts)
    o = bpy.context.object
    o.name = name
    o.data.materials.append(m)
    bpy.ops.object.shade_smooth()
    return o


body = mat("body", (0.115, 0.118, 0.125), 1.0, 0.34)  # space-grey aluminium
keycap = mat("key", (0.008, 0.008, 0.009), 0.0, 0.42)
glass_black = mat("glass", (0.0, 0.0, 0.0), 0.0, 0.05)
rubber = mat("rubber", (0.012, 0.012, 0.013), 0.0, 0.8)
steel = mat("steel", (0.5, 0.5, 0.52), 1.0, 0.25)
tape = mat("tape", (0.02, 0.02, 0.022), 0.0, 0.9)
table_m = mat("table", (0.0, 0.0, 0.0), 0.0, 0.16)

bpy.ops.mesh.primitive_plane_add(size=12, location=(0, 0, 0))
bpy.context.object.data.materials.append(table_m)

# ---------------------------------------------------------------- laptop
LW, LD, BH = 0.31, 0.215, 0.0145
rrbox("base", LW, LD, BH, 0.012, (0, 0, BH / 2), body, eb=0.0022)
rrbox("deck-well", LW - 0.04, 0.094, 0.0006, 0.003, (0, 0.014, BH + 0.0002), keycap, eb=0.0001, seg=4)
rows = [(14, 0.0095), (14, 0.0155), (14, 0.0155), (13, 0.0155), (12, 0.0155)]
y = 0.058
for ri, (n, kh) in enumerate(rows):
    kw = (LW - 0.07) / 14
    x0 = -((n - 1) * kw) / 2
    for c in range(n):
        wkey = kw - 0.0016
        if ri == 4 and c == 5:
            continue
        rrbox("k", wkey, kh - 0.0016, 0.0016, 0.0016, (x0 + c * kw, y - kh / 2, BH + 0.0006), keycap, eb=0.0004, seg=3)
    if ri == 4:
        rrbox("space", kw * 3.3, kh - 0.0016, 0.0016, 0.0016, (x0 + 5.0 * kw + kw * 1.1, y - kh / 2, BH + 0.0006), keycap, eb=0.0004, seg=3)
    y -= kh
rrbox("pad", 0.115, 0.075, 0.0006, 0.004, (0, -0.077, BH + 0.0001), keycap, eb=0.0002, seg=5)
rrbox("pad-edge", 0.1166, 0.0766, 0.0003, 0.0042, (0, -0.077, BH - 0.0001), keycap, eb=0.0001, seg=5)

hinge = (0, LD / 2 - 0.004, BH + 0.0025)
bpy.ops.object.empty_add(location=hinge)
lid_pivot = bpy.context.object
lid_pivot.rotation_euler = (-math.radians(15), 0, 0)  # lid open to 105 degrees
LH, LT = 0.208, 0.0046
cyl("hinge", 0.0035, LW - 0.09, hinge, (0, math.radians(90), 0), body)
lid = rrbox("lid", LW, LH, LT, 0.009, (0, 0, LH / 2 + 0.002), body, eb=0.0016, rot=(math.radians(90), 0, 0))
lid.parent = lid_pivot
bez = rrbox("bezel", LW - 0.006, LH - 0.006, 0.0004, 0.007, (0, -LT / 2 - 0.0002, LH / 2 + 0.002), glass_black, eb=0.0001,
            rot=(math.radians(90), 0, 0))
bez.parent = lid_pivot
SW, SH = 0.292, 0.292 * 900 / 1440
lap_screen, lap_tex = screen("lapscreen", SW, SH, 0.0015, (0, -LT / 2 - 0.0005, LH / 2 + 0.0035),
                             (math.radians(90), 0, 0), "lap0260.png")
lap_screen.parent = lid_pivot
cam_dot = cyl("webcam", 0.0011, 0.0004, (0, -LT / 2 - 0.0005, LH - 0.0035), (math.radians(90), 0, 0), mat("dot", (0.0, 0.0, 0.01), 0, 0.2))
cam_dot.parent = lid_pivot
rrbox("lip", LW * 0.9, 0.0012, 0.003, 0.0005, (0, -LD / 2 + 0.0006, BH - 0.0005), body, eb=0.0003, seg=3)
for k in range(4):  # rubber feet
    rrbox("foot", 0.02, 0.01, 0.0012, 0.003, (-0.12 + (k % 2) * 0.24, -0.075 + (k // 2) * 0.15, 0.0003), rubber, eb=0.0002, seg=3)
for sy in (-0.045, -0.03):  # two ports on the left edge
    rrbox("port", 0.0013, 0.0085, 0.0028, 0.0013, (-LW / 2 + 0.0003, sy, BH / 2), keycap, eb=0.0001, seg=3)

# spill of the screen's light on the deck and the table
bpy.ops.object.light_add(type="AREA", location=(0, -0.08, LH / 2 + 0.003))
spill = bpy.context.object
spill.parent = lid_pivot
spill.rotation_euler = (math.radians(-90), 0, 0)
spill.data.shape, spill.data.size, spill.data.size_y = "RECTANGLE", SW, SH
spill.data.energy = 0.25
spill.data.color = (0.62, 0.7, 0.95)

# ------------------------------------------------- handlebar and phone mount
PX = 0.62
bar = cyl("bar", 0.0115, 0.5, (PX, 0.07, 0.072), (0, math.radians(90), 0), tape)
cyl("clamp", 0.0145, 0.05, (PX, 0.07, 0.072), (0, math.radians(90), 0), steel)
for sx in (-0.016, 0.016):
    cyl("bolt", 0.0035, 0.006, (PX + sx, 0.06, 0.087), (math.radians(90), 0, 0), steel, 12)
rrbox("stem", 0.034, 0.2, 0.026, 0.006, (PX, 0.17, 0.065), body, eb=0.003, rot=(math.radians(6), 0, 0))
rrbox("arm", 0.02, 0.07, 0.014, 0.004, (PX, 0.04, 0.097), body, eb=0.003)
PW, PH, PT = 0.0705, 0.1527, 0.0078
PZ = 0.105 + PH / 2
rrbox("phone", PW + 0.001, PH + 0.001, PT, 0.011, (PX, 0.004, PZ), mat("frame", (0.1, 0.1, 0.11), 1.0, 0.3), eb=0.0028,
      rot=(math.radians(90), 0, 0))
rrbox("phone-glass", PW - 0.0006, PH - 0.0006, 0.0004, 0.0105, (PX, 0.0, PZ), glass_black, eb=0.0001, rot=(math.radians(90), 0, 0))
ph_screen, ph_tex = screen("phscreen", PW - 0.0034, PH - 0.0034, 0.0083, (PX, -0.0002, PZ), (math.radians(90), 0, 0), "ph0260.png")
for sx in (-1, 1):
    rrbox("cradle", 0.006, 0.016, 0.052, 0.002, (PX + sx * (PW / 2 + 0.0045), 0.004, PZ - 0.04), rubber, eb=0.002, rot=(0, 0, 0))
rrbox("cradle-b", PW + 0.014, 0.016, 0.006, 0.002, (PX, 0.004, PZ - PH / 2 - 0.003), rubber, eb=0.002, rot=(0, 0, 0))

# ------------------------------------------------------------- lighting
bpy.ops.object.light_add(type="SPOT", location=(0.45, -0.25, 1.5))
key = bpy.context.object
key.data.energy = 900
key.data.spot_size = math.radians(70)
key.data.spot_blend = 1.0
key.data.shadow_soft_size = 0.4
key.rotation_euler = (math.radians(6), math.radians(6), 0)
bpy.ops.object.light_add(type="AREA", location=(-0.45, 0.7, 0.35))  # cool rim from behind, to catch the lid edge
rim = bpy.context.object
rim.data.energy, rim.data.size, rim.data.color = 18, 0.5, (0.7, 0.8, 1.0)
rim.rotation_euler = (math.radians(70), 0, math.radians(-30))
bpy.ops.object.light_add(type="AREA", location=(PX + 0.35, 0.5, 0.3))
rim2 = bpy.context.object
rim2.data.energy, rim2.data.size, rim2.data.color = 14, 0.4, (0.7, 0.8, 1.0)
rim2.rotation_euler = (math.radians(70), 0, math.radians(30))

# camera
bpy.ops.object.empty_add(location=(0, 0, 0.1))
target = bpy.context.object
bpy.ops.object.camera_add()
cam = bpy.context.object
sc.camera = cam
cam.data.lens = 50
cam.data.dof.use_dof = True
cam.data.dof.aperture_fstop = 4.5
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


LAP_C = (0, 0.112, 0.118)   # laptop screen centre
PH_C = (PX, 0.0, PZ)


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
    cam.data.dof.focus_distance = math.dist((cx, cy, cz), tg)
    lap_tex.image.filepath = str(tex / f"lap{f:04d}.png")
    lap_tex.image.reload()
    ph_tex.image.filepath = str(tex / f"ph{f:04d}.png")
    ph_tex.image.reload()
    bpy.context.view_layer.update()
    corners = []
    for sx, sz in ((-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)):
        v = lap_screen.matrix_world @ mathutils.Vector((sx * SW, sz * SH, 0))
        p = world_to_camera_view(sc, cam, v)
        corners.append((p.x * 1920, (1 - p.y) * 1080))
    xs, ys = [p[0] for p in corners], [p[1] for p in corners]
    rects[f] = (min(xs), min(ys), max(xs), max(ys))
    sc.render.filepath = str(out / "blender" / f"b{f:04d}.png")
    bpy.ops.render.render(write_still=True)
rj.write_text(json.dumps(rects))
