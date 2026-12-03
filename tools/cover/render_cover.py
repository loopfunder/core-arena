import os
import json
import math
import subprocess
import bpy
import bmesh
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
SHOTS_DIR = os.path.join(REPO_ROOT, "shots")
os.makedirs(SHOTS_DIR, exist_ok=True)

# Run the real Core Arena VM match between accepted warriors w019 (~sol-seed-c) and w005 (~neon-builder)
subprocess.run(["node", os.path.join(SCRIPT_DIR, "export_match.mjs")], check=True)
with open(os.path.join(SCRIPT_DIR, "match-snapshot.json"), "r") as f:
    snap = json.load(f)

cells = snap["cells"]
N = len(cells)  # 800 memory cells

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# Cycles Metal GPU
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    has_gpu = False
    for d in prefs.devices:
        if d.type == "METAL":
            d.use = True
            has_gpu = True
        else:
            d.use = False
    scene.cycles.device = "GPU" if has_gpu else "CPU"
except Exception:
    scene.cycles.device = "CPU"

scene.cycles.samples = 180
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 8
scene.cycles.diffuse_bounces = 4
scene.cycles.glossy_bounces = 5

scene.view_settings.view_transform = "AgX"
try:
    scene.view_settings.look = "AgX - High Contrast"
except Exception:
    scene.view_settings.look = "None"
scene.view_settings.exposure = -0.25

scene.render.resolution_x = 1600
scene.render.resolution_y = 1200
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "JPEG"
scene.render.image_settings.quality = 94


def srgb_to_linear(hex_str):
    h = hex_str.lstrip("#")
    r, g, b = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    def conv(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (conv(r), conv(g), conv(b), 1.0)


def make_metal(name, hex_color, roughness=0.28, metallic=1.0, bump_scale=280.0, bump_str=0.04):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb_to_linear(hex_color)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if bump_str > 0:
        tc = nt.nodes.new("ShaderNodeTexCoord")
        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = bump_scale
        noise.inputs["Detail"].default_value = 6.0
        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_str
        bump.inputs["Distance"].default_value = 0.00025
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_cell_mat(name, base_hex, emit_hex, emit_strength, roughness=0.14):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb_to_linear(base_hex)
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.85
        bsdf.inputs["Coat Roughness"].default_value = 0.06
    if emit_strength > 0:
        bsdf.inputs["Emission Color"].default_value = srgb_to_linear(emit_hex)
        bsdf.inputs["Emission Strength"].default_value = emit_strength
    return mat


# Materials
mat_plinth = make_metal("DarkSlatePlinth", "#11151B", roughness=0.22, metallic=0.35, bump_scale=220.0, bump_str=0.025)
mat_chassis = make_metal("AnodizedAlum", "#1B2129", roughness=0.30, metallic=0.92, bump_scale=340.0, bump_str=0.03)
mat_brass = make_metal("MachinedBrass", "#C8983E", roughness=0.22, metallic=1.0, bump_scale=400.0, bump_str=0.02)
mat_copper = make_metal("BusCopper", "#B8633A", roughness=0.24, metallic=1.0, bump_scale=400.0, bump_str=0.02)

# Illuminated physical optical cell materials (no text/digits anywhere!)
mat_empty = make_cell_mat("CellEmpty", "#1A222C", "#2A3E52", 0.14, roughness=0.18)
mat_a_dat = make_cell_mat("CellA_DAT", "#C95E0E", "#FF7810", 2.2, roughness=0.14)
mat_a_code = make_cell_mat("CellA_Code", "#F5921E", "#FFA428", 4.6, roughness=0.10)
mat_a_hot = make_cell_mat("CellA_Hot", "#FFF1C8", "#FFD578", 16.0, roughness=0.06)

mat_b_dat = make_cell_mat("CellB_DAT", "#0B8296", "#10AEC4", 2.4, roughness=0.14)
mat_b_code = make_cell_mat("CellB_Code", "#16C8D6", "#22E4F0", 4.8, roughness=0.10)
mat_b_hot = make_cell_mat("CellB_Hot", "#D6FFFF", "#8EFCFF", 18.0, roughness=0.06)

# Dark satin obsidian/slate tabletop plinth catching soft reflections of the glowing cells
bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, -0.012))
plinth = bpy.context.active_object
plinth.name = "Plinth"
plinth.scale = (0.75, 0.75, 0.024)
bpy.ops.object.transform_apply(scale=True)
plinth.data.materials.append(mat_plinth)


def add_annulus(name, r_in, r_out, z0, z1, mat, segs=128):
    bm = bmesh.new()
    v_ib, v_ob, v_it, v_ot = [], [], [], []
    for k in range(segs):
        a = 2.0 * math.pi * k / segs
        ca, sa = math.cos(a), math.sin(a)
        v_ib.append(bm.verts.new((r_in * ca, r_in * sa, z0)))
        v_ob.append(bm.verts.new((r_out * ca, r_out * sa, z0)))
        v_it.append(bm.verts.new((r_in * ca, r_in * sa, z1)))
        v_ot.append(bm.verts.new((r_out * ca, r_out * sa, z1)))
    for k in range(segs):
        kn = (k + 1) % segs
        bm.faces.new((v_ob[k], v_ob[kn], v_ot[kn], v_ot[k]))
        bm.faces.new((v_it[k], v_it[kn], v_ib[kn], v_ib[k]))
        bm.faces.new((v_ot[k], v_ot[kn], v_it[kn], v_it[k]))
        bm.faces.new((v_ib[k], v_ib[kn], v_ob[kn], v_ob[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bev = obj.modifiers.new("Bevel", "BEVEL")
    bev.width = 0.00055
    bev.segments = 2
    bev.limit_method = "ANGLE"
    obj.data.materials.append(mat)
    return obj


# Precision machined anodized aluminum memory ring chassis (r = 76mm..122mm)
add_annulus("RingBase", 0.074, 0.124, 0.000, 0.009, mat_chassis, segs=160)
add_annulus("RingInnerLip", 0.077, 0.083, 0.009, 0.0145, mat_chassis, segs=160)
add_annulus("RingOuterLip", 0.115, 0.121, 0.009, 0.0145, mat_chassis, segs=160)

# Recessed gleaming brass & copper bus rings framing the optical memory trough
add_annulus("InnerBrassBus", 0.0835, 0.0858, 0.009, 0.0132, mat_brass, segs=160)
add_annulus("OuterBrassBus", 0.1122, 0.1145, 0.009, 0.0132, mat_brass, segs=160)
add_annulus("CenterCopperRail", 0.0982, 0.0998, 0.009, 0.0112, mat_copper, segs=160)

# Subtle 16-sector architectural tick bosses on outer rim (pure geometry, NO digits/text)
for k in range(16):
    a = 2.0 * math.pi * k / 16.0
    r_pin = 0.118
    bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.0014, depth=0.0022, location=(r_pin * math.cos(a), r_pin * math.sin(a), 0.0146))
    pin = bpy.context.active_object
    pin.data.materials.append(mat_brass)
    bpy.ops.object.shade_smooth()

# Central core hub sculpture: low stepped dark aluminum & brass capacitor hub inside the ring
bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=0.042, depth=0.007, location=(0, 0, 0.0035))
hub = bpy.context.active_object
hub.data.materials.append(mat_chassis)
add_annulus("HubBrassRing", 0.036, 0.041, 0.007, 0.0095, mat_brass, segs=96)
# 8 radial structural bridge arms linking central hub to ring chassis
for k in range(8):
    a = 2.0 * math.pi * k / 8.0 + math.pi / 8.0
    r_mid = 0.058
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(r_mid * math.cos(a), r_mid * math.sin(a), 0.0045), rotation=(0, 0, a))
    arm = bpy.context.active_object
    arm.scale = (0.038, 0.0055, 0.005)
    bpy.ops.object.transform_apply(scale=True)
    arm.data.materials.append(mat_chassis)

# Build ALL 800 REAL MEMORY CELLS batched cleanly into 7 material meshes for ultra-fast builds & crisp Cycles lighting!
# Group cells by material bucket
buckets = {
    "empty": (mat_empty, []),
    "a_dat": (mat_a_dat, []),
    "a_code": (mat_a_code, []),
    "a_hot": (mat_a_hot, []),
    "b_dat": (mat_b_dat, []),
    "b_code": (mat_b_code, []),
    "b_hot": (mat_b_hot, []),
}

# Arrange all 800 cells radially in 2 tight concentric physical rows of 400 optical glass crystal bars:
# Even cells on outer track (r=105.5mm), odd cells on inner track (r=92.5mm)
# Each crystal bar is ~1.1mm tangential x 10.5mm radial x height varying by activity!
for i, c in enumerate(cells):
    owner = c["o"]
    op = c["op"]
    hot = c["hot"]
    if owner == 0:
        key = "empty"
        h = 0.0048
    elif owner == 1:
        if hot == 2:
            key = "a_hot"
            h = 0.0155
        elif hot == 1 or op != "DAT":
            key = "a_code"
            h = 0.0112 if hot == 1 else 0.0092
        else:
            key = "a_dat"
            h = 0.0072
    else:
        if hot == 2:
            key = "b_hot"
            h = 0.0155
        elif hot == 1 or op != "DAT":
            key = "b_code"
            h = 0.0112 if hot == 1 else 0.0092
        else:
            key = "b_dat"
            h = 0.0072

    ang = 2.0 * math.pi * (i / float(N))
    # Rotate ring so most dramatic battlefront faces camera (-Y)
    ang += math.radians(-55)
    is_outer = (i % 2 == 0)
    r_mid = 0.1060 if is_outer else 0.0920
    rad_len = 0.0102
    tang_w = 0.00112 if is_outer else 0.00098
    buckets[key][1].append((ang, r_mid, rad_len, tang_w, h))

for key, (mat, items) in buckets.items():
    if not items:
        continue
    bm = bmesh.new()
    z0 = 0.0090
    for (ang, r_mid, rad_len, tang_w, h) in items:
        ca, sa = math.cos(ang), math.sin(ang)
        tx, ty = -sa, ca
        r0 = r_mid - rad_len / 2.0
        r1 = r_mid + rad_len / 2.0
        hw = tang_w / 2.0
        z1 = z0 + h
        # Slightly tapered top crystal bar
        hw_top = hw * 0.78
        c_bot = [
            (r0 * ca - hw * tx, r0 * sa - hw * ty, z0),
            (r1 * ca - hw * tx, r1 * sa - hw * ty, z0),
            (r1 * ca + hw * tx, r1 * sa + hw * ty, z0),
            (r0 * ca + hw * tx, r0 * sa + hw * ty, z0),
        ]
        c_top = [
            ((r0 + 0.0003) * ca - hw_top * tx, (r0 + 0.0003) * sa - hw_top * ty, z1),
            ((r1 - 0.0003) * ca - hw_top * tx, (r1 - 0.0003) * sa - hw_top * ty, z1),
            ((r1 - 0.0003) * ca + hw_top * tx, (r1 - 0.0003) * sa + hw_top * ty, z1),
            ((r0 + 0.0003) * ca + hw_top * tx, (r0 + 0.0003) * sa + hw_top * ty, z1),
        ]
        vb = [bm.verts.new(p) for p in c_bot]
        vt = [bm.verts.new(p) for p in c_top]
        bm.faces.new((vt[0], vt[1], vt[2], vt[3]))
        bm.faces.new((vb[3], vb[2], vb[1], vb[0]))
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((vb[k], vb[kn], vt[kn], vt[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(f"Cells_{key}")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(f"Cells_{key}", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)

# Moody dark studio environment so the glowing memory ring illuminates the machined chassis & slate plinth!
world = bpy.data.worlds.new("ArenaWorld")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = srgb_to_linear("#070A10")
bg.inputs["Strength"].default_value = 0.08


def add_area_light(name, loc, target, energy, sx, sy, color):
    ld = bpy.data.lights.new(name, type="AREA")
    ld.energy = energy
    ld.shape = "RECTANGLE"
    ld.size = sx
    ld.size_y = sy
    ld.color = color
    lo = bpy.data.objects.new(name, ld)
    bpy.context.collection.objects.link(lo)
    lo.location = loc
    lo.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return lo


# Subtle sculptural rim lights to trace the machined aluminum bevels and brass rings without washing out the glow
add_area_light("CoolRim", (-0.28, 0.25, 0.22), (0.0, 0.0, 0.01), 4.5, 0.35, 0.14, (0.72, 0.86, 1.0))
add_area_light("WarmRim", (0.28, -0.18, 0.20), (0.0, 0.0, 0.01), 2.8, 0.28, 0.14, (1.0, 0.88, 0.72))

# Camera: full circular illuminated 800-cell memory ring framed cleanly with crisp edge-to-edge clarity
cam_data = bpy.data.cameras.new("ArenaCam")
cam_data.lens = 54.0
cam_data.dof.use_dof = True
cam_data.dof.aperture_fstop = 9.0
cam_obj = bpy.data.objects.new("ArenaCam", cam_data)
bpy.context.collection.objects.link(cam_obj)
scene.camera = cam_obj

cam_pos = Vector((0.012, -0.355, 0.255))
cam_target = Vector((0.0, 0.002, 0.008))
cam_obj.location = cam_pos
cam_obj.rotation_euler = (cam_target - cam_pos).to_track_quat("-Z", "Y").to_euler()
focus_pt = Vector((0.0, -0.045, 0.012))
cam_data.dof.focus_distance = (focus_pt - cam_pos).length

blend_path = os.path.join(SCRIPT_DIR, "cover.blend")
bpy.ops.wm.save_as_mainfile(filepath=blend_path, compress=True)

cover_path = os.path.join(SHOTS_DIR, "cover.jpg")
scene.render.filepath = cover_path
bpy.ops.render.render(write_still=True)

small_path = os.path.join(SHOTS_DIR, "cover-small.jpg")
subprocess.run(["sips", "-z", "600", "800", "-s", "format", "jpeg", "-s", "formatOptions", "90", cover_path, "--out", small_path], check=True)
print(f"Rendered {cover_path} and {small_path}")
