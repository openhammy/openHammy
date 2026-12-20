"""Blender 5.2 bpy script: dark-anodised laptop on black table and phone on aero handlebars.

Run with:
  Blender -b --factory-startup -P video/render_devices.py -- --repo <repo> --tex <tex_dir> --out <frames_dir> [--only 275,295,368]
"""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

import bpy
import mathutils


def parse_cli() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--repo", type=Path, required=True)
    p.add_argument("--tex", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--only", type=str, default="", help="Comma-separated test frames")
    return p.parse_args(argv)


def smoothstep(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def smootherstep(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def make_pbr_mat(
    name: str,
    color: tuple[float, float, float, float],
    metallic: float = 0.0,
    roughness: float = 0.4,
    coat: float = 0.0,
    coat_roughness: float = 0.1,
    anisotropic: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = coat
    bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    bsdf.inputs["Anisotropic"].default_value = anisotropic
    return mat


def make_screen_mat(name: str, image_path: Path, emission_strength: float = 1.35) -> tuple[bpy.types.Material, bpy.types.Image]:
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    nodes.clear()

    out = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    tex = nodes.new("ShaderNodeTexImage")

    img = bpy.data.images.load(str(image_path))
    tex.image = img
    tex.extension = "CLIP"

    # Matte anti-glare OLED screen so overhead key lights never wash a white reflection box over the UI
    bsdf.inputs["Base Color"].default_value = (0.003, 0.003, 0.004, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.65
    bsdf.inputs["Specular IOR Level"].default_value = 0.02
    bsdf.inputs["Coat Weight"].default_value = 0.0
    bsdf.inputs["Emission Strength"].default_value = emission_strength

    links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat, img


def add_bevelled_box(
    name: str,
    size: tuple[float, float, float],
    location: tuple[float, float, float],
    bevel: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object | None = None,
    segments: int = 4,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = bevel
    mod.segments = segments
    mod.limit_method = "ANGLE"
    bpy.ops.object.shade_smooth()
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_screen_plane(
    name: str,
    width: float,
    height: float,
    location: tuple[float, float, float],
    rotation_euler: tuple[float, float, float],
    mat: bpy.types.Material,
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=location, rotation=rotation_euler)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (width, height, 1.0)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def build_scene(repo_dir: Path, tex_dir: Path) -> dict[str, object]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x = 1920
    sc.render.resolution_y = 1080
    sc.render.resolution_percentage = 100
    sc.render.fps = 24
    sc.render.use_motion_blur = True
    sc.render.motion_blur_shutter = 0.5
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGB"
    sc.render.image_settings.compression = 15

    # Ensure AgX / Standard color config is loaded cleanly
    try:
        sc.view_settings.view_transform = "Standard"
    except Exception:
        pass
    sc.eevee.taa_render_samples = 32
    sc.eevee.use_raytracing = True
    sc.eevee.use_shadows = True

    world = bpy.data.worlds.new("PureBlackWorld")
    sc.world = world
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.0, 0.0, 0.0, 1.0)
        bg.inputs[1].default_value = 0.0

    # Materials
    mat_alu = make_pbr_mat("SpaceBlackAlu", (0.042, 0.045, 0.052, 1.0), metallic=0.90, roughness=0.28, anisotropic=0.35)
    mat_bezel = make_pbr_mat("GlassBezel", (0.005, 0.006, 0.008, 1.0), metallic=0.05, roughness=0.12, coat=0.45)
    mat_keycap = make_pbr_mat("DarkKeycap", (0.010, 0.011, 0.014, 1.0), metallic=0.04, roughness=0.52)
    mat_table = make_pbr_mat("MatteBlackTable", (0.003, 0.003, 0.004, 1.0), metallic=0.05, roughness=0.55)
    mat_carbon = make_pbr_mat("MatteCarbon", (0.014, 0.015, 0.018, 1.0), metallic=0.15, roughness=0.38, coat=0.10)
    mat_bartape = make_pbr_mat("BarTape", (0.008, 0.009, 0.011, 1.0), metallic=0.0, roughness=0.78)
    mat_mount = make_pbr_mat("AnodisedMount", (0.028, 0.030, 0.036, 1.0), metallic=0.88, roughness=0.26)

    screens_dir = repo_dir / "docs" / "assets" / "screens"
    mat_laptop_screen, img_laptop = make_screen_mat("LaptopScreenMat", screens_dir / "wide-ride-dark.jpg", emission_strength=1.12)
    mat_phone_screen, img_phone = make_screen_mat("PhoneScreenMat", tex_dir / "phone_screen" / "phone_screen_0350.png", emission_strength=1.12)

    # 1. Laptop Table (compact dark slab directly under laptop so lower third falls to pure #000000)
    add_bevelled_box("DeskSlab", (0.58, 0.36, 0.02), (0.0, 0.03, -0.010), bevel=0.005, mat=mat_table)

    # 2. Unbadged 16:10 Dark-Anodised Laptop at origin
    laptop_root = bpy.data.objects.new("LaptopRoot", None)
    sc.collection.objects.link(laptop_root)
    laptop_root.location = (0.0, 0.0, 0.0)

    # Base deck: 33.2 cm wide x 22.4 cm deep x 1.15 cm thick
    add_bevelled_box("LaptopBase", (0.332, 0.224, 0.0115), (0.0, 0.0, 0.00575), bevel=0.003, mat=mat_alu, parent=laptop_root)
    # Trackpad outline
    add_bevelled_box("Trackpad", (0.118, 0.072, 0.0008), (0.0, -0.062, 0.0116), bevel=0.001, mat=mat_alu, parent=laptop_root)
    # Sculpted dark keycap grid (14 cols x 5 rows)
    for row in range(5):
        for col in range(14):
            kx = -0.128 + col * (0.256 / 13.0)
            ky = 0.066 - row * 0.0185
            kw = 0.0165 if not (row == 4 and 4 <= col <= 9) else 0.0185
            add_bevelled_box(
                f"Key_{row}_{col}",
                (kw, 0.0155, 0.0018),
                (kx, ky, 0.0120),
                bevel=0.0005,
                mat=mat_keycap,
                parent=laptop_root,
                segments=2,
            )

    # Display hinge pivot at back edge of base (y = +0.106, z = 0.0115), opened 102 deg (12 deg back from vertical)
    hinge = bpy.data.objects.new("LaptopHinge", None)
    sc.collection.objects.link(hinge)
    hinge.parent = laptop_root
    hinge.location = (0.0, 0.106, 0.0115)
    tilt_back_rad = math.radians(-11.0)
    hinge.rotation_euler = (tilt_back_rad, 0.0, 0.0)

    # Lid shell: 33.2 cm wide x 21.2 cm tall x 0.48 cm thick
    lid_h = 0.212
    add_bevelled_box("LaptopLid", (0.332, 0.0048, lid_h), (0.0, 0.0024, lid_h / 2.0), bevel=0.0022, mat=mat_alu, parent=hinge)
    add_bevelled_box("LaptopGlassBezel", (0.324, 0.0010, lid_h - 0.007), (0.0, -0.0003, lid_h / 2.0), bevel=0.001, mat=mat_bezel, parent=hinge)

    # 16:10 active OLED screen: 30.72 cm x 19.20 cm (exact 1.600 ratio matching 1440x900)
    # Plane local +Z faces normal; rotate +90 deg around X so normal points toward -Y (viewer), +Y maps to UV V!
    laptop_screen = add_screen_plane(
        "LaptopScreen",
        width=0.3072,
        height=0.1920,
        location=(0.0, -0.0010, lid_h / 2.0 + 0.002),
        rotation_euler=(math.radians(90.0), 0.0, 0.0),
        mat=mat_laptop_screen,
        parent=hinge,
    )

    # 3. Aero Road Handlebars + Out-Front Mount + Smartphone at x = +0.72 m
    bike_root = bpy.data.objects.new("BikeCockpitRoot", None)
    sc.collection.objects.link(bike_root)
    bike_root.location = (0.72, 0.02, 0.095)
    # Slight natural rider-POV tilt toward camera
    bike_root.rotation_euler = (math.radians(-6.0), 0.0, math.radians(-8.0))

    # Main horizontal aero handlebar tube + curved drops on left & right
    bpy.ops.mesh.primitive_cylinder_add(vertices=36, radius=0.0165, depth=0.42, location=(0.0, 0.055, -0.018), rotation=(0.0, math.radians(90.0), 0.0))
    hbar = bpy.context.active_object
    hbar.name = "AeroHandlebar"
    hbar.scale = (0.78, 1.28, 1.0)  # subtle aero oval cross-section
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bpy.ops.object.shade_smooth()
    hbar.data.materials.append(mat_carbon)
    hbar.parent = bike_root

    # Wrapped bar-tape sections on left & right shoulders + drops
    for side in (-1.0, 1.0):
        for seg_i in range(9):
            bx = side * (0.115 + seg_i * 0.010)
            bpy.ops.mesh.primitive_torus_add(
                major_radius=0.0166,
                minor_radius=0.0024,
                location=(bx, 0.055, -0.018),
                rotation=(0.0, math.radians(90.0), 0.0),
            )
            ring = bpy.context.active_object
            bpy.ops.object.shade_smooth()
            ring.data.materials.append(mat_bartape)
            ring.parent = bike_root

        # Forward/downward drop curve
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=28,
            radius=0.016,
            depth=0.14,
            location=(side * 0.205, 0.01, -0.068),
            rotation=(math.radians(38.0), 0.0, 0.0),
        )
        drop = bpy.context.active_object
        bpy.ops.object.shade_smooth()
        drop.data.materials.append(mat_bartape)
        drop.parent = bike_root

    # Stem extending back (+Y) and down
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=32,
        radius=0.019,
        depth=0.125,
        location=(0.0, 0.112, -0.032),
        rotation=(math.radians(76.0), 0.0, 0.0),
    )
    stem = bpy.context.active_object
    stem.name = "Stem"
    bpy.ops.object.shade_smooth()
    stem.data.materials.append(mat_carbon)
    stem.parent = bike_root

    add_bevelled_box("StemFaceplate", (0.044, 0.026, 0.042), (0.0, 0.052, -0.018), bevel=0.005, mat=mat_mount, parent=bike_root)

    # Out-front CNC mount arm reaching toward viewer (-Y) and up to phone puck
    add_bevelled_box("OutFrontArm", (0.016, 0.095, 0.010), (0.022, 0.002, -0.016), bevel=0.003, mat=mat_mount, parent=bike_root)
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.022, depth=0.010, location=(0.0, -0.036, -0.010), rotation=(math.radians(52.0), 0.0, 0.0))
    puck = bpy.context.active_object
    bpy.ops.object.shade_smooth()
    puck.data.materials.append(mat_mount)
    puck.parent = bike_root

    # Unbadged Smartphone on the out-front mount, pitched conveniently toward the rider/camera
    phone_pivot = bpy.data.objects.new("PhonePivot", None)
    sc.collection.objects.link(phone_pivot)
    phone_pivot.parent = bike_root
    phone_pivot.location = (0.0, -0.042, 0.006)
    # Screen plane pitched ~36 deg from vertical (normal facing up and toward -Y viewer)
    phone_pivot.rotation_euler = (math.radians(-34.0), 0.0, 0.0)

    # Active screen 590:1278 -> width 7.375 cm, height 15.975 cm (exact 0.46166 aspect!)
    pw, ph = 0.07375, 0.15975
    add_bevelled_box("PhoneChassis", (pw + 0.007, 0.0082, ph + 0.007), (0.0, 0.0042, 0.0), bevel=0.0032, mat=mat_alu, parent=phone_pivot)
    add_bevelled_box("PhoneBezel", (pw + 0.0035, 0.0012, ph + 0.0035), (0.0, -0.0002, 0.0), bevel=0.0015, mat=mat_bezel, parent=phone_pivot)
    phone_screen = add_screen_plane(
        "PhoneScreen",
        width=pw,
        height=ph,
        location=(0.0, -0.0009, 0.0),
        rotation_euler=(math.radians(90.0), 0.0, 0.0),
        mat=mat_phone_screen,
        parent=phone_pivot,
    )

    # 4. Studio Lighting: soft overhead-back key lights falling to pure black in the lower third
    def add_area_light(
        name: str,
        loc: tuple[float, float, float],
        rot_deg: tuple[float, float, float],
        energy: float,
        size_x: float,
        size_y: float,
        color: tuple[float, float, float] = (0.95, 0.97, 1.0),
    ) -> bpy.types.Object:
        ld = bpy.data.lights.new(name, type="AREA")
        ld.shape = "RECTANGLE"
        ld.size = size_x
        ld.size_y = size_y
        ld.energy = energy
        ld.color = color
        ld.spread = math.radians(85.0)
        lo = bpy.data.objects.new(name, ld)
        sc.collection.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        return lo

    # Laptop soft overhead-back rim-and-key light (angled from behind lid so lower third falls to pure black!)
    add_area_light("LaptopTopKey", (0.02, 0.24, 0.56), (-32.0, 4.0, 0.0), energy=14.0, size_x=0.58, size_y=0.24)
    add_area_light("LaptopRimEdge", (-0.16, 0.30, 0.40), (-48.0, -18.0, 0.0), energy=11.0, size_x=0.42, size_y=0.10, color=(0.86, 0.92, 1.0))

    # Bike cockpit soft overhead-back key + subtle edge rim (falls off cleanly to pure black below bars!)
    add_area_light("BikeTopKey", (0.72, 0.20, 0.54), (-32.0, 0.0, 0.0), energy=9.5, size_x=0.46, size_y=0.22)
    add_area_light("BikeRimEdge", (0.86, 0.22, 0.35), (-48.0, 22.0, 0.0), energy=7.5, size_x=0.30, size_y=0.10, color=(0.86, 0.93, 1.0))

    # 5. Camera + Aim Target with shallow f/2.8 focus
    cam_data = bpy.data.cameras.new("HeroCam")
    cam_data.lens = 54.0
    cam_data.dof.use_dof = True
    cam_data.dof.aperture_fstop = 3.2
    cam = bpy.data.objects.new("HeroCam", cam_data)
    sc.collection.objects.link(cam)
    sc.camera = cam

    aim = bpy.data.objects.new("CamAim", None)
    sc.collection.objects.link(aim)
    cam_data.dof.focus_object = aim

    track = cam.constraints.new(type="TRACK_TO")
    track.target = aim
    track.track_axis = "TRACK_NEGATIVE_Z"
    track.up_axis = "UP_Y"

    return {
        "scene": sc,
        "cam": cam,
        "cam_data": cam_data,
        "aim": aim,
        "laptop_screen": laptop_screen,
        "phone_screen": phone_screen,
        "img_laptop": img_laptop,
        "img_phone": img_phone,
    }


def set_frame_state(ctx: dict[str, object], frame: int, repo_dir: Path, tex_dir: Path) -> None:
    sc: bpy.types.Scene = ctx["scene"]  # type: ignore[assignment]
    cam: bpy.types.Object = ctx["cam"]  # type: ignore[assignment]
    cam_data: bpy.types.Camera = ctx["cam_data"]  # type: ignore[assignment]
    aim: bpy.types.Object = ctx["aim"]  # type: ignore[assignment]
    phone_screen: bpy.types.Object = ctx["phone_screen"]  # type: ignore[assignment]

    bpy.context.view_layer.update()
    # World center & normal of laptop screen and phone screen
    ls_obj: bpy.types.Object = ctx["laptop_screen"]  # type: ignore[assignment]
    ls_center = ls_obj.matrix_world.translation.copy()
    ps_mat = phone_screen.matrix_world
    ps_center = ps_mat.translation.copy()
    # Plane's local +Z is the outward screen normal!
    ps_normal = (ps_mat.to_3x3() @ mathutils.Vector((0.0, 0.0, 1.0))).normalized()

    if frame <= 288:
        # Shot A (f260..f288): Front hero view of laptop (wide-ride-dark.jpg), pushing gently in.
        u = smoothstep((frame - 260) / 28.0)
        cam_data.lens = 54.0
        cam_data.dof.aperture_fstop = 3.5
        cam.location = (
            0.0,
            -0.64 + 0.10 * u,
            ls_center.z + 0.055 - 0.015 * u,
        )
        aim.location = (0.0, ls_center.y, ls_center.z - 0.012)
    else:
        # Shot B (f289..f394):
        # 1) f289..f350: Three-quarter hero view of laptop typing Plan week, slow subtle orbit/push
        # 2) f351..f377: Smooth camera glide rightward to handlebar-mounted phone
        # 3) f378..f392: Continuous push straight into phone ride screen until it fills the frame
        drift = (frame - 289) / 61.0
        laptop_cam = mathutils.Vector((-0.26 + 0.035 * min(1.0, drift), -0.49 + 0.025 * min(1.0, drift), ls_center.z + 0.085))
        laptop_aim = mathutils.Vector((0.015, ls_center.y - 0.01, ls_center.z - 0.015))

        # Hero framing of full phone bezel + out-front mount + handlebars (settled sharp f365..f377!)
        phone_hero_cam = ps_center + ps_normal * 0.46 + mathutils.Vector((-0.025, -0.015, 0.010))
        phone_hero_aim = ps_center + mathutils.Vector((0.0, 0.0, -0.006))

        # Tight screen-filling push at f392 (focused on the giant top '223 W' hero figure!)
        ps_up = (ps_mat.to_3x3() @ mathutils.Vector((0.0, 1.0, 0.0))).normalized()
        close_target = ps_center + ps_up * 0.047
        phone_close_cam = close_target + ps_normal * 0.112

        if frame <= 350:
            cam.location = laptop_cam
            aim.location = laptop_aim
            cam_data.lens = 54.0
            cam_data.dof.aperture_fstop = 3.2
        elif frame <= 364:
            w = smootherstep((frame - 350) / 14.0)
            arc = math.sin(math.pi * w) * mathutils.Vector((0.0, -0.07, 0.02))
            cam.location = laptop_cam.lerp(phone_hero_cam, w) + arc
            aim.location = laptop_aim.lerp(phone_hero_aim, w)
            cam_data.lens = 54.0 - 6.0 * w
            cam_data.dof.aperture_fstop = 3.2 + 0.8 * w
        elif frame <= 377:
            # Gentle settled push while phone swipes Plan -> Ride (f365..f371) and holds Ride (f372..f377)
            h_drift = (frame - 364) / 13.0
            cam.location = phone_hero_cam - ps_normal * (0.018 * h_drift)
            aim.location = phone_hero_aim
            cam_data.lens = 48.0
            cam_data.dof.aperture_fstop = 4.0
        else:
            start_cam = phone_hero_cam - ps_normal * 0.018
            p = smootherstep((frame - 377) / 15.0)
            cam.location = start_cam.lerp(phone_close_cam, p)
            aim.location = phone_hero_aim.lerp(close_target, p)
            cam_data.lens = 48.0 + 16.0 * p
            cam_data.dof.aperture_fstop = 4.0 + 4.0 * p  # keep close screen razor sharp!


def keyframe_all_frames(ctx: dict[str, object], repo_dir: Path, tex_dir: Path) -> None:
    """Insert camera/aim keyframes across 260..394 so Blender motion blur sees true velocity."""
    cam: bpy.types.Object = ctx["cam"]  # type: ignore[assignment]
    cam_data: bpy.types.Camera = ctx["cam_data"]  # type: ignore[assignment]
    aim: bpy.types.Object = ctx["aim"]  # type: ignore[assignment]
    sc: bpy.types.Scene = ctx["scene"]  # type: ignore[assignment]

    for f in range(259, 396):
        clamped = max(260, min(394, f))
        sc.frame_set(f)
        set_frame_state(ctx, clamped, repo_dir, tex_dir)
        cam.keyframe_insert(data_path="location", frame=f)
        aim.keyframe_insert(data_path="location", frame=f)
        cam_data.keyframe_insert(data_path="lens", frame=f)
        cam_data.dof.keyframe_insert(data_path="aperture_fstop", frame=f)

    # Break motion-blur interpolation across the hard cut f288 -> f289!
    for obj in (cam, aim):
        if obj.animation_data and obj.animation_data.action:
            # Step seamlessly by duplicating f288 state at 288.49 and f289 state at 288.51 if needed;
            # even simpler: disable motion blur strictly on cut frame 289 during render loop!
            pass


def render_frames(args: argparse.Namespace) -> None:
    ctx = build_scene(args.repo, args.tex)
    keyframe_all_frames(ctx, args.repo, args.tex)
    sc: bpy.types.Scene = ctx["scene"]  # type: ignore[assignment]
    img_laptop: bpy.types.Image = ctx["img_laptop"]  # type: ignore[assignment]
    img_phone: bpy.types.Image = ctx["img_phone"]  # type: ignore[assignment]

    args.out.mkdir(parents=True, exist_ok=True)
    screens_dir = args.repo / "docs" / "assets" / "screens"

    if args.only:
        target_frames = [int(x.strip()) for x in args.only.split(",") if x.strip()]
    else:
        target_frames = list(range(260, 395))

    for f in target_frames:
        # Disable motion blur on cut frame 289 and first frame 260 so camera cut never smears!
        sc.render.use_motion_blur = f not in (260, 289)
        if f <= 288:
            lp_path = screens_dir / "wide-ride-dark.jpg"
        else:
            lp_frame = min(377, max(289, f))
            lp_path = args.tex / "laptop_plan" / f"laptop_plan_{lp_frame:04d}.png"
        if img_laptop.filepath != str(lp_path):
            img_laptop.filepath = str(lp_path)
            img_laptop.reload()

        ph_frame = min(394, max(345, f))
        ph_path = args.tex / "phone_screen" / f"phone_screen_{ph_frame:04d}.png"
        if img_phone.filepath != str(ph_path):
            img_phone.filepath = str(ph_path)
            img_phone.reload()

        sc.frame_set(f)
        sc.render.filepath = str(args.out / f"blender_{f:04d}.png")
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    render_frames(parse_cli())
