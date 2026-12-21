"""Blender (headless): the laptop and the phone on a road bike's bars, film frames 260 to 392.

  blender -b -P blender_scene.py -- <out dir> [first last] [--samples N] [--scale PCT] [--probe]

Reads <out>/tex/lap<frame>.png and ph<frame>.png (textures.py). Writes <out>/blender/b<frame>.png
and merges <out>/blender/screen_rects.json: {"<frame>": {"lap": [[x, y] * 4], "ph": [[x, y] * 4]}},
each screen's corners in frame pixels in the order top left, top right, bottom right, bottom left
as the picture reads upright; a screen that reaches behind the camera is null. --probe writes the
json only. Metres throughout; +Y is away from the viewer of the laptop and from the rider.
"""
import json
import math
import sys
import time
from pathlib import Path

import bmesh
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import timeline as T  # noqa: E402

argv = sys.argv[sys.argv.index("--") + 1:]
flags = {}
pos = []
it = iter(argv)
for a in it:
    if a == "--probe":
        flags["probe"] = True
    elif a.startswith("--"):
        flags[a[2:]] = next(it)
    else:
        pos.append(a)
OUT = Path(pos[0])
FIRST, LAST = (int(pos[1]), int(pos[2])) if len(pos) > 2 else (T.DEVICE_FIRST, T.DEVICE_LAST)
SAMPLES = int(flags.get("samples", 256))
SCALE = int(flags.get("scale", 100))
PROBE = bool(flags.get("probe"))
TEX = OUT / "tex"
DEST = OUT / "blender"
DEST.mkdir(parents=True, exist_ok=True)
FONT = Path(bpy.utils.system_resource("DATAFILES")) / "fonts" / "Inter.woff2"
RAD = math.radians

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = 1920, 1080, SCALE
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGB"
sc.render.image_settings.color_depth = "8"
sc.view_settings.view_transform = "Standard"  # the screenshots keep their own colours
sc.view_settings.look = "None"
sc.render.dither_intensity = 0.5  # at 1 the dither speckles the black void with 1/255
sc.render.fps = T.FPS
sc.world = bpy.data.worlds.new("void")
sc.world.use_nodes = True
sc.world.node_tree.nodes["Background"].inputs[0].default_value = (0, 0, 0, 1)

sc.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for dev in prefs.devices:
        dev.use = dev.type == "METAL"
    sc.cycles.device = "GPU"
except Exception:  # no GPU: Cycles renders on the CPU
    pass
cy = sc.cycles
cy.samples = SAMPLES
cy.use_adaptive_sampling = False  # it stops early on dark pixels and leaves the motion blur in steps
cy.use_denoising = True
cy.denoiser = "OPENIMAGEDENOISE"
cy.denoising_input_passes = "RGB_ALBEDO_NORMAL"
cy.denoising_use_gpu = True   # on the CPU the denoiser alone takes 12 s a frame
cy.max_bounces, cy.diffuse_bounces, cy.glossy_bounces, cy.transmission_bounces = 5, 2, 4, 2
cy.caustics_reflective = cy.caustics_refractive = False
cy.sample_clamp_indirect = 3.0
cy.blur_glossy = 0.5
cy.pixel_filter_type = "BLACKMAN_HARRIS"
sc.render.use_motion_blur = True
sc.render.motion_blur_shutter = 0.5  # a 180 degree shutter that opens on the frame, like render.py
sc.render.motion_blur_position = "START"

LAPTOP = bpy.data.collections.new("laptop")
COCKPIT = bpy.data.collections.new("cockpit")
STAGE = bpy.data.collections.new("stage")
for c in (LAPTOP, COCKPIT, STAGE):
    sc.collection.children.link(c)


# ------------------------------------------------------------------ materials
def mat(name, color, metal=0.0, rough=0.5, coat=0.0, ior=None, emit=None, emit_strength=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    if coat:
        b.inputs["Coat Weight"].default_value = coat
        b.inputs["Coat Roughness"].default_value = 0.05
    if ior:
        b.inputs["IOR"].default_value = ior
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = emit_strength
    return m


def screen_mat(name, first_image):
    """The screenshot as the screen's own light, under a pane of glass."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    t = nt.nodes.new("ShaderNodeTexImage")
    t.image = bpy.data.images.load(str(TEX / first_image))
    t.interpolation = "Cubic"
    t.extension = "EXTEND"
    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
    b.inputs["Specular IOR Level"].default_value = 0.0   # no reflections over the picture: it stays legible
    b.inputs["Emission Strength"].default_value = 1.0
    nt.links.new(t.outputs["Color"], b.inputs["Emission Color"])
    return m, t


M_BODY = mat("anodised", (0.105, 0.108, 0.116), 1.0, 0.30)
M_KEY = mat("keycap", (0.008, 0.008, 0.009), 0.0, 0.46)
M_WELL = mat("well", (0.006, 0.006, 0.007), 0.0, 0.55)
M_GLASS = mat("glass", (0.0, 0.0, 0.0), 0.0, 0.04)
M_PAD = mat("trackpad", (0.085, 0.088, 0.095), 1.0, 0.20)
M_LEGEND = mat("legend", (0, 0, 0), 0.0, 0.5, emit=(0.80, 0.87, 1.0), emit_strength=0.75)
M_RUBBER = mat("rubber", (0.010, 0.010, 0.011), 0.0, 0.58)
M_TAPE = mat("tape", (0.014, 0.014, 0.015), 0.0, 0.74)
M_BLACK_ALU = mat("black-alu", (0.045, 0.046, 0.05), 1.0, 0.24)
M_BOLT = mat("bolt", (0.10, 0.10, 0.11), 1.0, 0.36)
M_CARBON = mat("carbon", (0.014, 0.014, 0.016), 0.0, 0.32, coat=1.0)
M_TITAN = mat("titanium", (0.30, 0.295, 0.285), 1.0, 0.3)
M_TABLE = mat("table", (0.002, 0.002, 0.0025), 0.0, 0.09, ior=1.9)


def tape_material():
    """Bar tape: the ridge where each wrap overlaps the last, and a fine grain."""
    nt = M_TAPE.node_tree
    b = nt.nodes["Principled BSDF"]
    co = nt.nodes.new("ShaderNodeTexCoord")
    wrap = nt.nodes.new("ShaderNodeTexWave")
    wrap.wave_type, wrap.bands_direction, wrap.wave_profile = "BANDS", "DIAGONAL", "SAW"
    wrap.inputs["Scale"].default_value = 52.0      # a wrap every 12 mm along the bar
    wrap.inputs["Distortion"].default_value = 0.0
    grain = nt.nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 1800.0
    ridge = nt.nodes.new("ShaderNodeBump")
    ridge.inputs["Strength"].default_value = 1.0
    ridge.inputs["Distance"].default_value = 0.0016
    fine = nt.nodes.new("ShaderNodeBump")
    fine.inputs["Strength"].default_value = 0.25
    fine.inputs["Distance"].default_value = 0.0002
    nt.links.new(co.outputs["Object"], wrap.inputs["Vector"])
    nt.links.new(co.outputs["Object"], grain.inputs["Vector"])
    nt.links.new(wrap.outputs["Fac"], ridge.inputs["Height"])
    nt.links.new(grain.outputs["Fac"], fine.inputs["Height"])
    nt.links.new(ridge.outputs["Normal"], fine.inputs["Normal"])
    nt.links.new(fine.outputs["Normal"], b.inputs["Normal"])
    # the overlap also shows as a darker, duller line
    edge = nt.nodes.new("ShaderNodeMapRange")
    edge.inputs["From Min"].default_value, edge.inputs["From Max"].default_value = 0.80, 1.0
    edge.inputs["To Min"].default_value, edge.inputs["To Max"].default_value = 0.66, 0.95
    nt.links.new(wrap.outputs["Fac"], edge.inputs["Value"])
    nt.links.new(edge.outputs["Result"], b.inputs["Roughness"])


tape_material()


# ------------------------------------------------------------------- geometry
def link(o, coll, parent=None):
    coll.objects.link(o)
    if parent is not None:
        o.parent = parent
    return o


def rounded_rect(bm, w, d, r, seg):
    vs = [bm.verts.new((sx * w / 2, sy * d / 2, 0)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    face = bm.faces.new(vs)
    if r > 0:
        bmesh.ops.bevel(bm, geom=list(bm.verts), offset=r, segments=seg, affect="VERTICES", profile=0.5)
    return face


def slab(name, w, d, h, r, m, coll, loc=(0, 0, 0), rot=(0, 0, 0), edge=0.0, seg=10, parent=None):
    """A plate w by d in its own XY, h thick about its plane, corner radius r, edges rounded by edge."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rounded_rect(bm, w, d, r, seg)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    o.location, o.rotation_euler = loc, rot
    s = o.modifiers.new("solid", "SOLIDIFY")
    s.thickness, s.offset = h, 0
    if edge:
        b = o.modifiers.new("bevel", "BEVEL")
        b.width, b.segments, b.limit_method, b.angle_limit = edge, 4, "ANGLE", RAD(40)
        b.harden_normals = True
    me.materials.append(m)
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    wn = o.modifiers.new("normals", "WEIGHTED_NORMAL")
    wn.keep_sharp = True
    wn.weight = 100
    return link(o, coll, parent)


def picture(name, w, d, r, m, coll, loc, rot, parent=None):
    """A flat rounded rectangle whose UVs span it, for a screen."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rounded_rect(bm, w, d, r, 8)
    uv = bm.loops.layers.uv.new("uv")
    for f in bm.faces:
        for lp in f.loops:
            lp[uv].uv = (lp.vert.co.x / w + 0.5, lp.vert.co.y / d + 0.5)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(m)
    o = bpy.data.objects.new(name, me)
    o.location, o.rotation_euler = loc, rot
    return link(o, coll, parent)


def tube(name, pts, radius, m, coll, parent=None, res=12, cyclic=False, extrude=0.0, radii=None):
    """A smooth pipe through pts; radii scales its radius at each point."""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth, cu.bevel_resolution, cu.resolution_u = radius, 6, res
    cu.extrude = extrude
    cu.use_fill_caps = True
    sp = cu.splines.new("BEZIER")
    sp.bezier_points.add(len(pts) - 1)
    for i, (bp, p) in enumerate(zip(sp.bezier_points, pts)):
        bp.co = p
        bp.handle_left_type = bp.handle_right_type = "AUTO"
        if radii:
            bp.radius = radii[i]
    sp.use_cyclic_u = cyclic
    cu.materials.append(m)
    o = bpy.data.objects.new(name, cu)
    return link(o, coll, parent)


def cylinder(name, r, depth, m, coll, loc=(0, 0, 0), rot=(0, 0, 0), parent=None, verts=64, edge=0.0):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=verts, radius1=r, radius2=r, depth=depth)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(m)
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    o = bpy.data.objects.new(name, me)
    o.location, o.rotation_euler = loc, rot
    if edge:
        b = o.modifiers.new("bevel", "BEVEL")
        b.width, b.segments, b.limit_method, b.angle_limit = edge, 3, "ANGLE", RAD(40)
        b.harden_normals = True
    wn = o.modifiers.new("normals", "WEIGHTED_NORMAL")
    wn.keep_sharp = True
    return link(o, coll, parent)


def ball(name, radii, m, coll, loc, parent=None):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=20, radius=1.0, matrix=Matrix.Diagonal((*radii, 1)))
    bm.to_mesh(me)
    bm.free()
    me.materials.append(m)
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    o = bpy.data.objects.new(name, me)
    o.location = loc
    return link(o, coll, parent)


def empty(name, coll, loc=(0, 0, 0), rot=(0, 0, 0), parent=None):
    o = bpy.data.objects.new(name, None)
    o.location, o.rotation_euler = loc, rot
    return link(o, coll, parent)


# --------------------------------------------------------------------- laptop
LW, LD = 0.3126, 0.2212            # base width and depth
FOOT = 0.0010
BH = 0.0112                        # base thickness
DECK = FOOT + BH                   # height of the deck
LID_H, LID_T = 0.2136, 0.0040
SW = 0.3030
SH = SW * 900 / 1440
LID_BACK = RAD(17)                 # the lid leans this far back from upright

slab("table", 1.35, 1.5, 0.02, 0.0, M_TABLE, STAGE, loc=(-0.225, -0.15, -0.01))   # ends short of the bars
slab("base", LW, LD, BH, 0.0105, M_BODY, LAPTOP, loc=(0, 0, FOOT + BH / 2), edge=0.0024, seg=12)
for sx in (-1, 1):
    for sy in (-1, 1):
        slab("foot", 0.022, 0.008, FOOT * 2, 0.004, M_RUBBER, LAPTOP, loc=(sx * 0.125, sy * 0.085, FOOT), seg=6)

# keyboard: a black well and its keys, rows from the hinge toward the front
PITCH, GAP, KEY_H = 0.0190, 0.0026, 0.0010
UNITS = 14.5
WELL_W, WELL_D = UNITS * PITCH + 0.004, 6 * PITCH + 0.004 - 0.006
WELL_Y = 0.0375
slab("well", WELL_W, WELL_D, 0.0003, 0.004, M_WELL, LAPTOP, loc=(0, WELL_Y, DECK + 0.00005), seg=6)
ROWS = [
    ([("esc", 1.5)] + [("", 1.0)] * 12 + [("", 1.0)], 0.68),
    ([(c, 1.0) for c in "`1234567890-="] + [("", 1.5)], 1.0),
    ([("", 1.5)] + [(c, 1.0) for c in "QWERTYUIOP[]\\"], 1.0),
    ([("", 1.75)] + [(c, 1.0) for c in "ASDFGHJKL;'"] + [("", 1.75)], 1.0),
    ([("", 2.25)] + [(c, 1.0) for c in "ZXCVBNM,./"] + [("", 2.25)], 1.0),
    ([("", 1.0), ("", 1.0), ("", 1.0), ("", 1.25), ("", 5.0), ("", 1.25), ("", 1.0), ("", 3.0)], 1.0),
]
legend_font = bpy.data.fonts.load(str(FONT))
y_top = WELL_Y + WELL_D / 2 - 0.002
for cells, tall in ROWS:
    depth = PITCH * tall
    x = -UNITS * PITCH / 2
    for label, units in cells:
        w = units * PITCH
        cx, cyk = x + w / 2, y_top - depth / 2
        x += w
        if units == 3.0:  # the arrow cluster: two full-height halves and a split middle
            for k, (ox, oy, hh) in enumerate(((-1, -0.25, 0.5), (0, 0.25, 0.5), (0, -0.25, 0.5), (1, -0.25, 0.5))):
                slab("arrow", PITCH - GAP, depth * hh - GAP * 0.6, KEY_H * 2, 0.0018, M_KEY, LAPTOP,
                     loc=(cx + ox * PITCH, cyk + oy * depth, DECK + 0.0002), edge=0.00035, seg=5)
            continue
        slab("key", w - GAP, depth - GAP, KEY_H * 2, 0.0020, M_KEY, LAPTOP,
             loc=(cx, cyk, DECK + 0.0002), edge=0.00035, seg=5)
        if label:
            cu = bpy.data.curves.new("legend", "FONT")
            cu.body, cu.font = label, legend_font
            cu.size = 0.0052 if len(label) == 1 else 0.0030
            cu.align_x, cu.align_y = "CENTER", "CENTER"
            cu.materials.append(M_LEGEND)
            o = bpy.data.objects.new("legend", cu)
            o.location = (cx, cyk, DECK + 0.0002 + KEY_H + 0.00004)
            link(o, LAPTOP)
    y_top -= depth

PAD_W, PAD_D = 0.130, 0.0810
PAD_Y = -LD / 2 + 0.0055 + PAD_D / 2
slab("pad-gap", PAD_W + 0.0007, PAD_D + 0.0007, 0.0003, 0.0052, M_WELL, LAPTOP, loc=(0, PAD_Y, DECK + 0.00002), seg=8)
slab("pad", PAD_W, PAD_D, 0.0004, 0.0050, M_PAD, LAPTOP, loc=(0, PAD_Y, DECK + 0.00006), seg=8)
slab("scoop", 0.078, 0.0030, 0.0030, 0.0014, M_WELL, LAPTOP, loc=(0, -LD / 2 + 0.0008, DECK - 0.0012), seg=4)

HINGE = Vector((0, LD / 2 - 0.0035, DECK + 0.0018))
cylinder("hinge", 0.0036, LW - 0.060, M_KEY, LAPTOP, loc=HINGE, rot=(0, RAD(90), 0), verts=32)
lid_pivot = empty("lid-pivot", LAPTOP, loc=HINGE, rot=(-LID_BACK, 0, 0))
UP = (RAD(90), 0, 0)  # stands a slab up: its XY becomes the pivot's XZ, its face looks along -Y
LID_Z = LID_H / 2 + 0.0015
slab("lid", LW, LID_H, LID_T, 0.0105, M_BODY, LAPTOP, loc=(0, 0, LID_Z), rot=UP, edge=0.0013, seg=12, parent=lid_pivot)
slab("bezel", LW - 0.0034, LID_H - 0.0034, 0.0004, 0.0090, M_GLASS, LAPTOP,
     loc=(0, -LID_T / 2 - 0.0001, LID_Z), rot=UP, seg=12, parent=lid_pivot)
SCREEN_Z = LID_Z + (LID_H - SH) / 2 - 0.0066   # a thin bezel above, a deeper chin below
lap_m, lap_tex = screen_mat("lap-screen", f"lap{FIRST:04d}.png")
lap_screen = picture("lap-screen", SW, SH, 0.0024, lap_m, LAPTOP, (0, -LID_T / 2 - 0.00045, SCREEN_Z), UP, parent=lid_pivot)
cylinder("webcam", 0.0011, 0.0003, mat("lens", (0.0, 0.0, 0.004), 0.0, 0.1), LAPTOP,
         loc=(0, -LID_T / 2 - 0.0004, LID_Z + LID_H / 2 - 0.0034), rot=UP, parent=lid_pivot, verts=24)

# the light a screen throws on the deck and the table; the screenshot itself is too dark to carry it
spill = bpy.data.objects.new("spill", bpy.data.lights.new("spill", "AREA"))
spill.data.shape, spill.data.size, spill.data.size_y = "RECTANGLE", SW, SH
spill.data.energy, spill.data.color = 0.07, (0.55, 0.68, 1.0)
spill.location, spill.rotation_euler = (0, -LID_T / 2 - 0.003, SCREEN_Z), (RAD(-90), 0, 0)
spill.visible_camera = False
link(spill, LAPTOP, lid_pivot)


# -------------------------------------------------------------------- cockpit
BARS = Vector((0.92, 0.24, 0.00))  # centre of the bar clamp: just out of the laptop shots, a whip away
cockpit = empty("cockpit", COCKPIT, loc=BARS)
R_CLAMP, R_BAR, R_TAPE = 0.0159, 0.0119, 0.0142
SHOULDER = 0.205


def drop(side):
    """One half of the drop bar's centre line, from the clamp out and down."""
    s = side
    return [(0, 0, 0), (s * 0.10, 0, 0), (s * 0.168, 0.002, 0), (s * 0.196, 0.022, -0.002),
            (s * SHOULDER, 0.060, -0.010), (s * SHOULDER, 0.086, -0.040), (s * SHOULDER, 0.080, -0.084),
            (s * SHOULDER, 0.044, -0.118), (s * SHOULDER, -0.010, -0.128), (s * SHOULDER, -0.060, -0.130)]


for s in (-1, 1):
    pts = drop(s)
    tube("bar", pts, R_BAR, M_BLACK_ALU, COCKPIT, cockpit)
    tube("tape", [(s * 0.082, 0, 0)] + pts[1:], R_TAPE, M_TAPE, COCKPIT, cockpit)
    cylinder("tape-end", R_TAPE + 0.0006, 0.010, M_RUBBER, COCKPIT, loc=(s * 0.084, 0, 0), rot=(0, RAD(90), 0),
             parent=cockpit, verts=40, edge=0.0008)
    # brake hood: a rubber body riding the bend, rising to its horn, and the lever blade under it
    hood = empty("hood", COCKPIT, loc=(s * (SHOULDER - 0.001), 0, 0), parent=cockpit)
    hood.scale = (0.86, 1, 1)
    spine = [(0, 0.040, -0.004), (0, 0.072, 0.000), (0, 0.102, 0.007), (0, 0.126, 0.022), (0, 0.139, 0.043)]
    tube("hood-body", spine, 0.0200, M_RUBBER, COCKPIT, hood, radii=[0.84, 1.0, 0.96, 0.86, 0.70])
    ball("hood-tip", (0.0140, 0.0140, 0.0150), M_RUBBER, COCKPIT, spine[-1], hood)
    ball("hood-heel", (0.0160, 0.0180, 0.0160), M_RUBBER, COCKPIT, spine[0], hood)
    tube("lever", [(s * 0.004, 0.128, 0.010), (s * 0.007, 0.137, -0.040), (s * 0.010, 0.122, -0.090),
                   (s * 0.012, 0.100, -0.125)], 0.0032, M_CARBON, COCKPIT, hood, extrude=0.0062)
cylinder("clamp-bulge", R_CLAMP, 0.100, M_BLACK_ALU, COCKPIT, rot=(0, RAD(90), 0), parent=cockpit, edge=0.004)

# stem: toward the rider from the clamp, a faceplate with four bolts in front, the steerer cap behind
STEM_L = 0.100
stem = empty("stem", COCKPIT, rot=(RAD(-6), 0, 0), parent=cockpit)
slab("stem-body", 0.034, STEM_L, 0.030, 0.008, M_BLACK_ALU, COCKPIT, loc=(0, -STEM_L / 2 - 0.006, 0), edge=0.007, seg=8, parent=stem)
cylinder("stem-clamp", 0.0235, 0.044, M_BLACK_ALU, COCKPIT, rot=(0, RAD(90), 0), parent=stem, edge=0.003)
slab("faceplate", 0.044, 0.040, 0.008, 0.007, M_BLACK_ALU, COCKPIT, loc=(0, 0.0215, 0), rot=UP, edge=0.002, seg=8, parent=stem)
for sx in (-1, 1):
    for sz in (-1, 1):
        cylinder("face-bolt", 0.0031, 0.004, M_BOLT, COCKPIT, loc=(sx * 0.0155, 0.0262, sz * 0.0135), rot=UP,
                 parent=stem, verts=16, edge=0.0005)
cylinder("steerer-clamp", 0.0205, 0.040, M_BLACK_ALU, COCKPIT, loc=(0, -STEM_L - 0.010, 0), parent=stem, edge=0.003)
cylinder("top-cap", 0.0168, 0.0036, M_BLACK_ALU, COCKPIT, loc=(0, -STEM_L - 0.010, 0.0212), parent=stem, verts=48, edge=0.0012)
cylinder("cap-bolt", 0.0036, 0.0030, M_BOLT, COCKPIT, loc=(0, -STEM_L - 0.010, 0.0228), parent=stem, verts=6, edge=0.0004)
for sz in (-1, 1):
    cylinder("pinch-bolt", 0.0030, 0.006, M_BOLT, COCKPIT, loc=(0.012, -STEM_L - 0.0300, sz * 0.010), rot=UP,
             parent=stem, verts=16, edge=0.0005)
cylinder("spacers", 0.0178, 0.030, M_BLACK_ALU, COCKPIT, loc=(0, -STEM_L - 0.010, -0.035), parent=stem, edge=0.0008)
cylinder("head-tube", 0.0260, 0.150, M_CARBON, COCKPIT, loc=(0, -STEM_L - 0.010, -0.126), parent=stem, edge=0.004)
tube("top-tube", [(0, -STEM_L - 0.030, -0.085), (0, -STEM_L - 0.30, -0.10), (0, -STEM_L - 0.62, -0.125)], 0.0200,
     M_CARBON, COCKPIT, stem)

# phone: leaning back toward the rider on an out-front mount
PW, PH, PT = 0.0716, 0.1500, 0.0080
P_SW = 0.0672
P_SH = P_SW * 1278 / 590
LEAN = RAD(60)                     # the phone's plane, from the horizontal
PHONE_C = Vector((0, 0.0830, 0.0790))
phone = empty("phone", COCKPIT, loc=PHONE_C, rot=(LEAN - RAD(90), 0, 0), parent=cockpit)
slab("phone-body", PW, PH, PT, 0.0118, M_TITAN, COCKPIT, rot=UP, edge=0.0026, seg=12, parent=phone)
slab("phone-glass", PW - 0.0022, PH - 0.0022, 0.0004, 0.0108, M_GLASS, COCKPIT, loc=(0, -PT / 2 - 0.00005, 0), rot=UP,
     seg=12, parent=phone)
ph_m, ph_tex = screen_mat("ph-screen", f"ph{FIRST:04d}.png")
ph_screen = picture("ph-screen", P_SW, P_SH, 0.0088, ph_m, COCKPIT, (0, -PT / 2 - 0.00035, 0), UP, parent=phone)
for sx, z, h in ((1, 0.022, 0.018), (-1, 0.030, 0.010), (-1, 0.012, 0.010)):
    slab("button", 0.0010, h, 0.0022, 0.0004, M_TITAN, COCKPIT, loc=(sx * PW / 2, 0, z),
         rot=(RAD(90), 0, RAD(90)), edge=0.0003, seg=3, parent=phone)
# the mount: a clamp either side of the stem, two arms that run forward under the phone's lower edge
# and rise behind it to the puck on its back
cylinder("puck", 0.0210, 0.0100, M_BLACK_ALU, COCKPIT, loc=(0, PT / 2 + 0.0050, -0.012), rot=UP, parent=phone, edge=0.002)
puck = phone.matrix_basis @ Vector((0, PT / 2 + 0.010, -0.012))
for s in (-1, 1):
    tube("arm", [(s * 0.031, 0.012, 0.008), (s * 0.031, 0.050, 0.004), (s * 0.022, 0.090, 0.016),
                 (s * 0.008, 0.106, 0.044), (0, puck.y + 0.004, puck.z)], 0.0050, M_BLACK_ALU, COCKPIT, cockpit)
    cylinder("arm-clamp", R_CLAMP + 0.0040, 0.012, M_BLACK_ALU, COCKPIT, loc=(s * 0.031, 0, 0), rot=(0, RAD(90), 0),
             parent=cockpit, edge=0.0015)
    cylinder("arm-bolt", 0.0026, 0.004, M_BOLT, COCKPIT, loc=(s * 0.031, -0.004, R_CLAMP + 0.0038), parent=cockpit,
             verts=16, edge=0.0004)


# ------------------------------------------------------------------- lighting
def area(name, coll, energy, size, loc, aim, color=(0.78, 0.86, 1.0), size_y=None, spread=None, parent=None):
    """An area light at loc pointing at aim, lighting only the things in coll."""
    lt = bpy.data.lights.new(name, "AREA")
    lt.energy, lt.size, lt.color = energy, size, color
    if size_y:
        lt.shape, lt.size_y = "RECTANGLE", size_y
    if spread:
        lt.spread = spread
    o = bpy.data.objects.new(name, lt)
    o.location = loc
    o.rotation_euler = (Vector(aim) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    o.visible_camera = False
    o.light_linking.receiver_collection = coll
    return link(o, STAGE, parent)


# laptop: a long strip above and behind draws the lid's top edge and lays a sheen on the deck;
# two low kickers behind catch the sides
area("lap-back", LAPTOP, 30, 0.9, (0.0, 0.62, 0.50), (0, 0.02, 0.02), size_y=0.10)
area("lap-left", LAPTOP, 12, 0.5, (-0.62, 0.38, 0.16), (-0.05, 0.05, 0.06), size_y=0.08)
area("lap-right", LAPTOP, 10, 0.5, (0.66, 0.30, 0.20), (0.05, 0.05, 0.06), size_y=0.08)
area("lap-top", LAPTOP, 1.6, 0.6, (0.0, -0.05, 0.75), (0, 0.0, 0.0), color=(0.9, 0.93, 1.0))
# cockpit: one long strip ahead of and above the bars lays a line of light along every tube;
# kickers low at each side shape the hoods; a faint top light keeps the tape's wrap readable
B = BARS
area("bar-back", COCKPIT, 26, 1.3, (B.x, B.y + 0.60, B.z + 0.52), (B.x, B.y + 0.02, B.z + 0.02), size_y=0.07)
area("bar-left", COCKPIT, 10, 0.45, (B.x - 0.62, B.y + 0.22, B.z + 0.10), (B.x - 0.12, B.y + 0.05, B.z), size_y=0.06)
area("bar-right", COCKPIT, 12, 0.45, (B.x + 0.62, B.y + 0.18, B.z + 0.14), (B.x + 0.12, B.y + 0.05, B.z), size_y=0.06)
area("bar-top", COCKPIT, 1.6, 0.7, (B.x + 0.05, B.y - 0.10, B.z + 0.80), (B.x, B.y, B.z), color=(0.9, 0.93, 1.0))


# --------------------------------------------------------------------- camera
cam = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
link(cam, STAGE)
sc.camera = cam
cam.rotation_mode = "QUATERNION"
cam.data.sensor_width = 36
cam.data.lens = 70
cam.data.clip_start, cam.data.clip_end = 0.02, 30
cam.data.dof.use_dof = True
SENSOR_H = 36 * 1080 / 1920
bpy.context.view_layer.update()


def lerp(a, b, t):
    return a + (b - a) * t


def smooth(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def smoother(t):
    t = max(0.0, min(1.0, t))
    return t * t * t * (t * (6 * t - 15) + 10)


def screen_frame(obj):
    """World centre, right, up and outward normal of a screen."""
    mw = obj.matrix_world
    c = mw @ Vector((0, 0, 0))
    right = (mw.to_3x3() @ Vector((1, 0, 0))).normalized()
    up = (mw.to_3x3() @ Vector((0, 1, 0))).normalized()
    return c, right, up, right.cross(up).normalized()


LAP_C, _, _, LAP_N = screen_frame(lap_screen)
PH_C, PH_R, PH_U, PH_N = screen_frame(ph_screen)
if LAP_N.y > 0:
    LAP_N = -LAP_N
if PH_N.y > 0:
    PH_N = -PH_N


def distance_for(metres, pixels):
    """How far the 70 mm lens stands from something metres wide for it to span pixels."""
    return metres * 1920 / pixels * cam.data.lens / 36


def orbit(centre, azimuth, elevation, dist):
    """A point dist from centre, azimuth to the viewer's right of -Y and elevation above level."""
    a, e = RAD(azimuth), RAD(elevation)
    return Vector(centre) + dist * Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))


# Shot A: on the laptop screen's normal, pushing in; the picture is shifted up so the deck shows below
A_SHIFT = -60 / 1920


def pose_a(f):
    width = 1180 * (1 + 0.04 * (f - 284) / 24)
    return LAP_C + LAP_N * distance_for(SW, width), LAP_C, 3.2, A_SHIFT


# Shot B: three quarters on the laptop, a slow orbit; then the whip to the bars, a drift, and the push
B_AIM = Vector((0.010, 0.085, 0.150))
PH_FIG = PH_C + PH_R * ((130 - 295) / 590 * P_SW) + PH_U * ((639 - 231) / 1278 * P_SH)  # the middle of "223"
D_WIDE = P_SH * 1080 / 520 * cam.data.lens / SENSOR_H
D_CLOSE = distance_for(P_SW, 1080)
PH_EL = math.degrees(math.asin(PH_N.z))


def laptop_view(f):
    t = (f - T.CUT_PLAN) / (T.WHIP[0] - T.CUT_PLAN)
    return orbit(B_AIM, lerp(-26, -20, t), lerp(5.5, 4.5, t), lerp(0.97, 0.93, t)), B_AIM


def phone_view(f):
    """From the settled wide view of the bars to square on the power figure."""
    a, b = T.PUSH
    rate = math.log(1.02) / 4                     # the push still creeps at its end
    span = math.log(D_WIDE / D_CLOSE)
    if f <= a:
        k = 0.0
        creep = 0.015 * (f - T.WHIP[1]) / (a - T.WHIP[1])   # a slow drift before the push
    else:
        creep = 0.015
        u = min((f - a) / (b - a), 1.0)
        m1 = rate * (b - a) / span                # end slope of the Hermite ease, in its own units
        k = (-2 * u ** 3 + 3 * u ** 2) + m1 * (u ** 3 - u ** 2)
        if f > b:
            k = 1.0 + rate * (f - b) / span
    dist = D_WIDE * math.exp(-span * k) * (1 - creep * (1 - min(k, 1.0)))
    kk = smooth(min(k, 1.0))
    aim = PH_C.lerp(PH_FIG, kk)
    az, el = lerp(9.0, 0.0, kk), lerp(PH_EL + 5.0, PH_EL, kk)
    return orbit(aim, az, el, dist), aim


def pose_b(f):
    w0, w1 = T.WHIP
    if f <= w0:
        p, aim = laptop_view(f)
        return p, aim, 14.0, 0.0
    if f >= w1:
        p, aim = phone_view(f)
        return p, aim, 2.8, 0.0
    k = smoother((f - w0) / (w1 - w0))
    p0, a0 = laptop_view(w0)
    p1, a1 = phone_view(w1)
    p = p0.lerp(p1, k)
    p.z += 0.06 * math.sin(math.pi * k)            # the whip arcs a little
    aim = a0.lerp(a1, k)
    aim.z += 0.036 * math.sin(math.pi * k)         # and looks a little high: nothing enters the top of the frame
    return p, aim, lerp(14.0, 2.8, k), 0.0


def pose(f, shot):
    return pose_a(f) if shot == "A" else pose_b(f)


keyed = None


def key_camera(shot):
    """Key the camera through a whole shot, so the shutter sees its motion and never the cut."""
    global keyed
    if keyed == shot:
        return
    keyed = shot
    cam.animation_data_clear()
    lo, hi = (258, 290) if shot == "A" else (286, 395)
    last = None
    for f in range(lo, hi + 1):
        p, aim, _, _ = pose(f, shot)
        q = (aim - p).to_track_quat("-Z", "Y")
        if last is not None and q.dot(last) < 0:
            q.negate()
        last = q
        cam.location, cam.rotation_quaternion = p, q
        cam.keyframe_insert("location", frame=f)
        cam.keyframe_insert("rotation_quaternion", frame=f)


def corners(obj, w, h):
    out = []
    for sx, sy in ((-0.5, 0.5), (0.5, 0.5), (0.5, -0.5), (-0.5, -0.5)):
        v = world_to_camera_view(sc, cam, obj.matrix_world @ Vector((sx * w, sy * h, 0)))
        if v.z <= 0:
            return None
        out.append([round(v.x * 1920, 2), round((1 - v.y) * 1080, 2)])
    return out


rects_file = DEST / "screen_rects.json"
rects = json.loads(rects_file.read_text()) if rects_file.exists() else {}
for f in range(FIRST, LAST + 1):
    shot = "A" if f < T.CUT_PLAN else "B"
    key_camera(shot)
    p, aim, fstop, shift = pose(f, shot)
    cam.data.shift_y = shift
    cam.data.dof.aperture_fstop = fstop
    cam.data.dof.focus_distance = (aim - p).length
    for node, stem_name in ((lap_tex, "lap"), (ph_tex, "ph")):
        node.image.filepath = str(TEX / f"{stem_name}{f:04d}.png")
        node.image.reload()
    sc.frame_set(f)
    bpy.context.view_layer.update()
    rects[str(f)] = {"lap": corners(lap_screen, SW, SH), "ph": corners(ph_screen, P_SW, P_SH)}
    if PROBE:
        print("PROBE", f, rects[str(f)])
        continue
    sc.render.filepath = str(DEST / f"b{f:04d}.png")
    began = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"FRAME {f} {time.time() - began:.1f} s", flush=True)
rects_file.write_text(json.dumps(rects, indent=0, sort_keys=True))
