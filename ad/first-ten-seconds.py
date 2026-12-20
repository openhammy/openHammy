"""openHammy ad, first 10 s (shots 1-5 of the recipe). Run: Blender -b -P scene.py -- OUTDIR [frame ...]"""
import bpy, sys, math
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:]
OUT = args[0]
FRAMES = [int(a) for a in args[1:]]
RES = (1920, 1080)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
bpy.context.preferences.edit.keyframe_new_interpolation_type = 'LINEAR'
sc.render.fps = 24
sc.frame_start, sc.frame_end = 1, 240
sc.render.resolution_x, sc.render.resolution_y = RES
sc.render.resolution_percentage = 100
sc.render.engine = 'BLENDER_EEVEE'
sc.render.image_settings.file_format = 'PNG'
sc.view_settings.view_transform = 'AgX'
sc.view_settings.look = 'AgX - Medium High Contrast'
sc.view_settings.exposure = 0.0
try:
    sc.eevee.taa_render_samples = 48
except Exception:
    pass

def mat(name, color, rough=0.6, emit=0.0, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*color, 1)
        b.inputs["Emission Strength"].default_value = emit
    return m

def put(obj, m, parent=None, smooth=True):
    if m: obj.data.materials.append(m)
    if parent: obj.parent = parent
    if smooth and obj.type == 'MESH':
        for p in obj.data.polygons: p.use_smooth = True
    return obj

def sphere(loc, sc_, m, parent=None, r=1.0):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc, segments=48, ring_count=24)
    o = bpy.context.object; o.scale = sc_
    return put(o, m, parent)

def box(loc, size, m, parent=None, bevel=0.0, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object; o.scale = size
    if bevel:
        bpy.ops.object.transform_apply(scale=True)
        md = o.modifiers.new("b", 'BEVEL'); md.width = bevel; md.segments = 5
        md.limit_method = 'NONE'
    put(o, m, parent, smooth=bool(bevel))
    return o

def limb(p1, p2, r, m, parent=None):
    p1, p2 = Vector(p1), Vector(p2)
    d = p2 - p1
    bpy.ops.mesh.primitive_cylinder_add(radius=r*0.96, depth=d.length, location=(p1 + p2) / 2, vertices=24)
    o = bpy.context.object
    o.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    put(o, m, parent)
    for q in (p1, p2):
        sphere(q, (1, 1, 1), m, parent, r)
    return o

def empty(loc, name="e", parent=None):
    o = bpy.data.objects.new(name, None); o.location = loc
    sc.collection.objects.link(o)
    if parent: o.parent = parent
    return o

def drv(obj, path, idx, expr):
    d = obj.driver_add(path, idx).driver
    d.type = 'SCRIPTED'; d.expression = expr

# ---------- materials
M = dict(
    floor=mat("floor", (0.30, 0.17, 0.09), 0.5),
    wall=mat("wall", (0.70, 0.62, 0.50), 0.9),
    wood=mat("wood", (0.50, 0.30, 0.15), 0.45),
    cab=mat("cab", (0.20, 0.33, 0.34), 0.5),
    white=mat("white", (0.85, 0.85, 0.82), 0.5),
    skinA=mat("skinA", (0.78, 0.52, 0.38), 0.7),
    skinB=mat("skinB", (0.45, 0.28, 0.18), 0.7),
    jersey=mat("jersey", (0.05, 0.50, 0.55), 0.7),
    cardi=mat("cardi", (0.85, 0.38, 0.12), 0.9),
    hairA=mat("hairA", (0.07, 0.05, 0.04), 0.8),
    hairB=mat("hairB", (0.55, 0.55, 0.52), 0.8),
    dark=mat("dark", (0.01, 0.01, 0.01), 0.3),
    grey=mat("grey", (0.17, 0.18, 0.19), 0.35, metal=0.2),
    led=mat("led", (0.35, 0.9, 1.0), 0.2, emit=14),
    note=mat("note", (1.0, 0.82, 0.12), 0.8),
    paper=mat("paper", (0.95, 0.92, 0.82), 0.9),
    ink=mat("ink", (0.05, 0.08, 0.25), 0.5),
    lampshade=mat("lamp", (1.0, 0.72, 0.4), 0.3, emit=25),
    window=mat("window", (0.45, 0.62, 1.0), 0.3, emit=4),
    winwarm=mat("winwarm", (1.0, 0.65, 0.28), 0.3, emit=3.5),
    roof=mat("roof", (0.18, 0.12, 0.12), 0.8),
    house=mat("house", (0.62, 0.50, 0.40), 0.9),
    grass=mat("grass", (0.07, 0.12, 0.08), 1.0),
    leaf=mat("leaf", (0.05, 0.14, 0.09), 1.0),
    trunk=mat("trunk", (0.10, 0.07, 0.05), 1.0),
)

# ---------- kitchen
box((0, 0, -0.025), (7, 8, 0.05), M['floor'])                    # floor
box((0, 3.0, 1.35), (7, 0.1, 2.7), M['wall'])                    # back wall
box((-3.5, -0.8, 1.35), (0.1, 8, 2.7), M['wall'])
box((3.5, -0.8, 1.35), (0.1, 8, 2.7), M['wall'])
box((0, -4.6, 1.35), (7, 0.1, 2.7), M['wall'])
box((0, -0.8, 2.72), (7, 8, 0.05), M['white'])
box((-1.8, 2.94, 1.55), (1.0, 0.04, 1.1), M['window'])           # window pane
box((-1.8, 2.92, 1.55), (1.14, 0.03, 1.24), M['wood'])           # frame
for dx in (-1.8,):
    box((dx, 2.89, 1.55), (0.04, 0.03, 1.1), M['wood'])
    box((dx, 2.89, 1.55), (1.0, 0.03, 0.04), M['wood'])
box((1.7, 2.65, 0.45), (2.4, 0.6, 0.9), M['cab'])                # counter
box((1.7, 2.65, 0.92), (2.5, 0.64, 0.05), M['white'])
box((1.7, 2.8, 1.9), (2.4, 0.35, 0.7), M['cab'])                 # wall cabinets
box((-2.9, 2.55, 0.95), (0.75, 0.7, 1.9), M['white'])            # fridge
sphere((0.9, 2.65, 1.12), (1, 1, 1), M['leaf'], r=0.16)          # plant
box((0.9, 2.65, 0.99), (0.14, 0.14, 0.14), M['white'])

# table
box((0, 0, 0.725), (2.2, 0.9, 0.05), M['wood'], bevel=0.01)
for x in (-1.0, 1.0):
    for y in (-0.38, 0.38):
        box((x, y, 0.35), (0.07, 0.07, 0.7), M['wood'])
# sticky-note heap (the C7 prop: present now, gone at the end of the ad)
import random
random.seed(7)
heap = empty((1.0, 0.05, 0.75), "heap")
for i in range(46):
    h = i * 0.005
    c = box((random.uniform(-.1, .1) * (1 - i / 60), random.uniform(-.09, .09) * (1 - i / 60), 0.012 + h),
            (0.075, 0.075, 0.004), M['note'], parent=heap, rot=(random.uniform(-.1, .1), random.uniform(-.1, .1), random.uniform(0, 6.28)))
for x, y in ((-0.1, -0.2), (0.45, 0.3)):                         # mugs
    bpy.ops.mesh.primitive_cylinder_add(radius=0.045, depth=0.09, location=(x, y, 0.80), vertices=32)
    put(bpy.context.object, M['white'])

# pendant lamp
box((0, 0.1, 2.35), (0.012, 0.012, 0.7), M['dark'])
sphere((0, 0.1, 1.98), (1, 1, 0.7), M['lampshade'], r=0.13).visible_shadow = False
for nm, kind, loc, rot, energy, col, size in (
    ("pendant", 'POINT', (0, 0.1, 1.9), (0, 0, 0), 200, (1.0, 0.68, 0.38), 0.12),
    ("window", 'AREA', (-1.8, 2.8, 1.55), (math.radians(-90), 0, 0), 250, (0.55, 0.7, 1.0), 1.0),
    ("fill", 'AREA', (0, -3.9, 2.4), (math.radians(-60), 0, 0), 55, (0.9, 0.8, 0.7), 3.0),
):
    L = bpy.data.lights.new(nm, kind); L.energy = energy; L.color = col
    if kind == 'POINT': L.shadow_soft_size = size
    else: L.size = size
    o = bpy.data.objects.new(nm, L); o.location = loc; o.rotation_euler = rot
    sc.collection.objects.link(o)

# ---------- riders (clay-like)
def rider(x, jersey, skin, hair, hairscale, speak, blink_at, name):
    y = 0.95
    root = empty((x, y, 0), name)
    chair = box((0, 0.1, 0.45), (0.48, 0.48, 0.05), M['wood'], parent=root)
    box((0, 0.34, 0.75), (0.48, 0.05, 0.6), M['wood'], parent=root)
    torso = sphere((0, 0, 1.02), (0.27, 0.19, 0.36), jersey, root)
    sphere((0, 0, 1.28), (0.30, 0.17, 0.10), jersey, root)       # shoulders
    sphere((0, -0.01, 1.40), (0.075, 0.07, 0.07), skin, root)         # neck, closes the gap under the head
    head = empty((0, -0.01, 1.58), name + "_head", root)
    drv(head, "location", 2, "1.58+0.006*sin(frame*0.35)")
    sphere((0, 0, 0), (0.165, 0.15, 0.185), skin, head)
    sphere((0, 0.03, 0.055), hairscale, hair, head, r=1.0)
    for s in (-1, 1):
        e = sphere((s * 0.06, -0.135, 0.02), (0.024, 0.014, 0.032), M['dark'], head)
        drv(e, "scale", 2, "0.003 if %s else 0.032" % blink_at)
    sphere((0, -0.15, -0.035), (0.022, 0.022, 0.022), skin, head)       # nose
    mouth = sphere((0, -0.14, -0.085), (0.045, 0.012, 0.015), M['dark'], head)
    drv(mouth, "scale", 2, "0.005+0.014*abs(sin(frame*0.9)) if %s else 0.007" % speak)
    for s in (-1, 1):                                             # arms resting on the table
        limb((x + s * 0.30, y, 1.25), (x + s * 0.30, y - 0.1, 0.98), 0.06, jersey)
        limb((x + s * 0.30, y - 0.1, 0.98), (x + s * 0.15, y - 0.45, 0.80), 0.05, jersey)
        sphere((x + s * 0.15, y - 0.5, 0.79), (1, 1, 1), skin, r=0.05)
    return root

rider(-0.5, M['jersey'], M['skinA'], M['hairA'], (0.17, 0.15, 0.13), "17<frame<91 or 216<frame<240", "(40<frame<43 or 150<frame<153)", "riderA")
rider(0.5, M['cardi'], M['skinB'], M['hairB'], (0.165, 0.15, 0.115), "110<frame<173", "(75<frame<78 or 190<frame<193)", "riderB")

# ---------- resume held by two hands (child parts follow one root)
paper = empty((0, 0.55, 1.2), "paper")
box((0, 0, 0), (0.36, 0.004, 0.48), M['paper'], parent=paper)
def txt(s, z, size, x=0.0):
    bpy.ops.object.text_add(location=(x, 0.004, z), rotation=(math.radians(90), 0, math.radians(180)))
    t = bpy.context.object; t.data.body = s; t.data.size = size
    t.data.align_x = 'CENTER'; t.parent = paper; t.data.materials.append(M['ink'])
    return t
txt("RESUME", 0.17, 0.034)
txt("Name: Home server", 0.095, 0.017)
txt("Address: the shelf under the TV", 0.035, 0.0165)
txt("Contact: 127.0.0.1", -0.025, 0.0165)
txt("Holds: 250 W, all night", -0.085, 0.0165)
txt("References: eight riders", -0.145, 0.0165)
for s in (-1, 1):
    sphere((s * 0.185, -0.02, -0.12), (1, 1, 1), M['skinA'] if s < 0 else M['skinB'], paper, r=0.03)
    limb((s * 0.19, 0.03, -0.13), (s * 0.27, 0.40, -0.26), 0.032, M['jersey'] if s < 0 else M['cardi'], paper)
paper.animation_data_clear()
for f, z in ((1, 1.2), (156, 1.2), (200, 0.3)):                  # lowers during shot 4
    paper.location = (0, 0.55, z); paper.keyframe_insert("location", frame=f)
for f in (1, 205):
    paper.hide_render = f > 1; paper.keyframe_insert("hide_render", frame=f)
paper.hide_render = False

# ---------- candidate: the home server on a chair (in shot 4 only)
cand = empty((0, -0.9, 0.25), "candidate")
box((0, 0, 0.45), (0.46, 0.46, 0.05), M['wood'], parent=cand)
box((0, -0.22, 0.75), (0.46, 0.05, 0.6), M['wood'], parent=cand)
for x in (-0.2, 0.2):
    for y in (-0.2, 0.2):
        box((x, y, 0.22), (0.04, 0.04, 0.44), M['wood'], parent=cand)
box((0, 0, 0.62), (0.34, 0.26, 0.30), M['grey'], parent=cand, bevel=0.045)
box((0, 0.131, 0.62), (0.30, 0.004, 0.12), M['dark'], parent=cand)
for s in (-1, 1):
    e = sphere((s * 0.06, 0.137, 0.64), (0.028, 0.012, 0.04), M['led'], cand)
    drv(e, "scale", 2, "0.004 if (166<frame<169) else 0.04")
    limb((s * 0.17, 0.02, 0.64), (s * 0.23, 0.10, 0.55), 0.025, M['grey'], cand)
box((0, 0.131, 0.53), (0.12, 0.004, 0.012), M['led'], parent=cand)
cand.animation_data_clear()
for f, h in ((1, True), (156, False), (211, True)):
    cand.hide_render = h; cand.keyframe_insert("hide_render", frame=f)
    for ch in cand.children_recursive:
        ch.hide_render = h; ch.keyframe_insert("hide_render", frame=f)
cand.hide_render = True

# ---------- the house at dusk (shot 1)
HX = 30
box((HX, 0, 0.0), (60, 60, 0.05), M['grass'])
box((HX, 0, 1.5), (6, 4, 3), M['house'])
for s in (-1, 1):
    box((HX, s * 1.05, 3.68), (6.6, 0.12, 2.5), M['roof'], rot=(s * math.radians(33), 0, 0))
box((HX - 1.2, -2.02, 1.7), (1.0, 0.05, 1.1), M['winwarm'])       # the lit kitchen window
box((HX - 1.2, -2.0, 1.7), (1.2, 0.04, 1.3), M['wood'])
box((HX + 1.5, -2.02, 1.7), (0.9, 0.05, 1.1), M['dark'])
box((HX + 0.2, -2.02, 1.0), (0.8, 0.05, 2.0), M['wood'])
for tx, ty, h in ((HX - 5.5, -4, 4.5), (HX + 6, -5, 3.5), (HX + 9, 1, 5)):
    box((tx, ty, h / 2 - 0.5), (0.25, 0.25, h - 1), M['trunk'])
    sphere((tx, ty, h), (1, 1, 1), M['leaf'], r=1.6)
bpy.ops.mesh.primitive_plane_add(size=1, location=(HX, 0.8, 0.05)); bpy.context.object.scale = (3, 12, 1)   # path
put(bpy.context.object, M['grass'])
Lk = bpy.data.lights.new("kitchenglow", 'POINT'); Lk.energy = 700; Lk.color = (1.0, 0.65, 0.3); Lk.shadow_soft_size = 0.5
o = bpy.data.objects.new("kitchenglow", Lk); o.location = (HX - 1.2, -3.5, 1.7); sc.collection.objects.link(o)
Ls = bpy.data.lights.new("duskmoon", 'SUN'); Ls.energy = 0.45; Ls.color = (0.5, 0.6, 1.0)
o = bpy.data.objects.new("duskmoon", Ls); o.rotation_euler = (math.radians(55), 0, math.radians(30)); sc.collection.objects.link(o)

w = bpy.data.worlds.new("dusk"); sc.world = w; w.use_nodes = True
bg = w.node_tree.nodes["Background"]
sky = w.node_tree.nodes.new("ShaderNodeTexSky")
try:
    sky.sky_type = 'NISHITA'; sky.sun_elevation = math.radians(-2.5); sky.sun_rotation = math.radians(200)
    sky.air_density = 1.2
    w.node_tree.links.new(sky.outputs[0], bg.inputs[0]); bg.inputs[1].default_value = 0.9
except Exception:
    bg.inputs[0].default_value = (0.08, 0.1, 0.22, 1)

# ---------- cameras, one per shot, bound to markers
def cam(name, f0, f1, p0, p1, target, lens, fdist_target, fstop):
    d = bpy.data.cameras.new(name); d.lens = lens
    d.dof.use_dof = True; d.dof.aperture_fstop = fstop
    tgt = empty(target, name + "_t"); d.dof.focus_object = empty(fdist_target, name + "_f")
    o = bpy.data.objects.new(name, d); sc.collection.objects.link(o)
    c = o.constraints.new('TRACK_TO'); c.target = tgt; c.track_axis = 'TRACK_NEGATIVE_Z'; c.up_axis = 'UP_Y'
    for f, p in ((f0, p0), (f1, p1)):
        o.location = p; o.keyframe_insert("location", frame=f)
    m = sc.timeline_markers.new(name, frame=f0); m.camera = o
    return o

cam("c1_house", 1, 46, (HX - 7, -14, 2.0), (HX - 3.2, -14, 2.0), (HX + 0.3, -2, 1.9), 40, (HX, -2, 1.7), 8)
cam("c2_table", 47, 106, (0, -2.9, 1.5), (0, -2.75, 1.5), (0, 0.9, 1.3), 50, (0, 0.9, 1.4), 2.8)
cam("c3_resume", 107, 156, (0, 1.75, 1.22), (0, 1.62, 1.22), (0, 0.55, 1.2), 50, (0, 0.55, 1.2), 4)
cam("c4_reveal", 157, 211, (0, 2.15, 1.42), (0, 1.85, 1.42), (0, -0.9, 0.98), 50, (0, -0.9, 0.98), 2.4)
cam("c5_table", 212, 240, (0, -2.9, 1.5), (0, -2.9, 1.5), (0, 0.9, 1.3), 50, (0, 0.9, 1.4), 2.8)
sc.camera = bpy.data.objects["c1_house"]

# ---------- render
import os
os.makedirs(OUT, exist_ok=True)
frames = FRAMES or list(range(1, 241))
for f in frames:
    sc.frame_set(f)
    sc.render.filepath = os.path.join(OUT, "f%04d.png" % f)
    if os.path.exists(sc.render.filepath) and not FRAMES:
        continue
    bpy.ops.render.render(write_still=True)
