"""
Headless Blender sprite renderer for Mysteryscapes 2D.
  blender -b -noaudio --python render_sprites.py -- <role> <out_dir> [--quick]
Builds a CC0 MakeHuman character with MPFB, retargets CMU mocap (walk / idle / lean-in) onto the
MPFB "cmu_mb" rig (same bone names as the CMU BVH conversion), then renders 8 directions per animation
with Cycles to individual PNG frames + a clothing mask (for runtime colour tinting).
"""
import bpy, sys, os, json, math, time
from mathutils import Matrix, Quaternion, Vector, Euler

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mhbuild  # noqa: E402
from bl_ext.user_default.mpfb.services.rigservice import RigService  # noqa: E402
from bl_ext.user_default.mpfb.services.locationservice import LocationService  # noqa: E402

argv = sys.argv[sys.argv.index("--") + 1:]
ROLE, OUT = argv[0], argv[1]
QUICK = "--quick" in argv
ONLY_DIRS = next((a.split("=")[1].split(",") for a in argv if a.startswith("--dirs=")), None)
ONLY = next((a.split("=")[1] for a in argv if a.startswith("--only=")), None)
BVH_DIR = os.environ.get("BVH_DIR", "/workspace/mysteryscapes-2d-tools/bvh")
W, H = (200, 300) if QUICK else (288, 432)
SAMPLES = 8 if QUICK else 16
DIR0 = 0.0
DIRS = ["S", "SW", "W", "NW", "N", "NE", "E", "SE"]  # S = facing the camera
# yaw applied to the character so it faces each screen direction (0 = toward camera, -Y)
DIR_YAW = {d: i * -45.0 for i, d in enumerate(DIRS)}
ANIMS = {
    "walk": {"bvh": "35_01.bvh", "frames": 12, "mode": "cycle"},
    "idle": {"bvh": "02_06.bvh", "frames": 4, "mode": "range", "range": (8, 48)},
    "inspect": {"bvh": "02_06.bvh", "frames": 5, "mode": "lean"},
}

os.makedirs(OUT, exist_ok=True)
spec = json.load(open(os.path.join(HERE, "characters.json")))[ROLE]

# ---------------------------------------------------------------- scene
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
rig, body, meshes, tint_objs = mhbuild.build(ROLE, spec)
for o in meshes:
    o.pass_index = 0
for o in tint_objs:
    o.pass_index = 1
    # make the tintable garment light & neutral so a runtime multiply-tint reads as real fabric colour
    for slot in o.material_slots:
        mat = slot.material
        if not mat or not mat.use_nodes:
            continue
        nt = mat.node_tree
        for n in list(nt.nodes):
            if n.type == "BSDF_PRINCIPLED":
                src = n.inputs["Base Color"].links[0].from_socket if n.inputs["Base Color"].links else None
                hsv = nt.nodes.new("ShaderNodeHueSaturation")
                hsv.inputs["Saturation"].default_value = 0.0
                hsv.inputs["Value"].default_value = 1.0
                gam = nt.nodes.new("ShaderNodeGamma")
                gam.inputs["Gamma"].default_value = 0.45
                if src:
                    nt.links.new(src, hsv.inputs["Color"])
                else:
                    hsv.inputs["Color"].default_value = n.inputs["Base Color"].default_value
                nt.links.new(hsv.outputs["Color"], gam.inputs["Color"])
                nt.links.new(gam.outputs["Color"], n.inputs["Base Color"])

def tint_tree(nt, rgb, seen):
    if nt in seen:
        return
    seen.add(nt)
    for n in list(nt.nodes):
        if n.type == "GROUP" and n.node_tree:
            tint_tree(n.node_tree, rgb, seen)
        elif n.type == "TEX_IMAGE" and n.image and "diffuse" in (n.image.name + n.name + n.label).lower():
            for link in list(n.outputs["Color"].links):
                mix = nt.nodes.new("ShaderNodeMix")
                mix.data_type = "RGBA"
                mix.blend_type = "MULTIPLY"
                mix.inputs[0].default_value = 1.0
                mix.inputs[7].default_value = (*rgb, 1)
                nt.links.new(n.outputs["Color"], mix.inputs[6])
                nt.links.new(mix.outputs[2], link.to_socket)
                print("SKIN TINT on", nt.name, n.name)


if spec.get("skin_tint"):
    for slot in body.material_slots:
        if slot.material and slot.material.use_nodes:
            tint_tree(slot.material.node_tree, spec["skin_tint"], set())
for pb in rig.pose.bones:
    pb.rotation_mode = "QUATERNION"

# ---------------------------------------------------------------- T-pose reference of the target rig
tpose = json.load(open(os.path.join(LocationService.get_mpfb_data("poses"), "cmu_mb_fk", "t-pose.json")))
for pb in rig.pose.bones:
    pb.rotation_mode = "XYZ"
    pb.location = (0, 0, 0)
    pb.rotation_euler = tpose["bone_rotations"].get(pb.name, (0, 0, 0))
bpy.context.view_layer.update()
for pb in rig.pose.bones:
    q = pb.rotation_euler.to_quaternion()
    pb.rotation_mode = "QUATERNION"
    pb.rotation_quaternion = q
bpy.context.view_layer.update()
T_t = {pb.name: (rig.matrix_world @ pb.matrix).to_quaternion() for pb in rig.pose.bones}
hip_h_t = (rig.matrix_world @ rig.pose.bones["Hips"].head).z
left_t = (rig.matrix_world @ rig.pose.bones["LeftUpLeg"].head) - (rig.matrix_world @ rig.pose.bones["RightUpLeg"].head)
order = []
def walk_bones(b):
    order.append(b.name)
    for c in b.children:
        walk_bones(c)
for b in rig.data.bones:
    if b.parent is None:
        walk_bones(b)

def yaw_of(v):
    return math.atan2(v.y, v.x)

def import_bvh(fn):
    before = set(bpy.data.objects)
    bpy.ops.import_anim.bvh(filepath=os.path.join(BVH_DIR, fn), axis_forward="-Z", axis_up="Y", rotate_mode="QUATERNION",
                            update_scene_fps=False, update_scene_duration=False, use_fps_scale=False)
    src = (set(bpy.data.objects) - before).pop()
    act = src.animation_data.action
    f0, f1 = (int(x) for x in act.frame_range)
    return src, f0, f1

def world_q(src, name):
    pb = src.pose.bones[name]
    return (src.matrix_world @ pb.matrix).to_quaternion()

def world_p(src, name):
    return src.matrix_world @ src.pose.bones[name].head

def bake(src, frames, out_start, keep_root_xy=False):
    """Retarget the given source frames onto rig keyframes out_start.. (world-space rotation deltas vs. T-pose)."""
    scene.frame_set(frames[0] if False else 1)  # BVH frame 1 == T-pose in the cgspeed conversion
    S_0 = {pb.name: world_q(src, pb.name) for pb in src.pose.bones}
    left_s = world_p(src, "LeftUpLeg") - world_p(src, "RightUpLeg")
    C = Quaternion((0, 0, 1), yaw_of(left_t) - yaw_of(left_s))
    hip_h_s = world_p(src, "Hips").z
    scale = hip_h_t / hip_h_s
    # heading correction: make the clip's average travel direction (or the T-pose facing) = the rig's facing
    scene.frame_set(frames[0]); a = world_p(src, "Hips")
    scene.frame_set(frames[-1]); b = world_p(src, "Hips")
    travel = b - a
    yc = Quaternion((0, 0, 1), 0.0)
    if travel.length > 0.3 * scale ** -1 and keep_root_xy is False:
        fwd_s = Vector((0, 0, 1)).cross(left_s)  # facing in T-pose (left x up)... sign fixed below
        fwd_s = -fwd_s if fwd_s.dot(Vector((left_s.y, -left_s.x, 0))) < 0 else fwd_s
        yc = Quaternion((0, 0, 1), yaw_of(fwd_s) - yaw_of(travel))
    yc = C @ yc @ C.inverted()
    for i, f in enumerate(frames):
        scene.frame_set(f)
        hips_w = world_p(src, "Hips")
        for name in order:
            pb = rig.pose.bones[name]
            if name not in src.pose.bones:
                continue
            delta = C @ (world_q(src, name) @ S_0[name].inverted()) @ C.inverted()
            target_w = yc @ delta @ T_t[name]
            m_arm = (rig.matrix_world.inverted().to_quaternion() @ target_w).to_matrix().to_4x4()
            m_arm.translation = pb.matrix.translation
            pb.matrix = m_arm
            bpy.context.view_layer.update()
        for side, sgn in (("Left", 1), ("Right", -1)):
            pb = rig.pose.bones[side + "Arm"]
            # bring the arms ~14 deg closer to the body (CMU subjects + MH shoulders read as "arms out")
            fwd = (rig.matrix_world.to_quaternion() @ Quaternion((0, 0, 1), math.radians(DIR0))) @ Vector((0, -1, 0))
            q = Quaternion(fwd, math.radians(14 * sgn))
            m = pb.matrix.copy()
            r = (rig.matrix_world.inverted().to_quaternion() @ q @ (rig.matrix_world.to_quaternion() @ m.to_quaternion())).to_matrix().to_4x4()
            r.translation = m.translation
            pb.matrix = r
            bpy.context.view_layer.update()
        hp = rig.pose.bones["Hips"]
        # in-place: keep only vertical bob (scaled to this body)
        dz = (hips_w.z - hip_h_s) * scale
        m = hp.matrix.copy()
        m.translation = Vector((m.translation.x, m.translation.y, hp.bone.head_local.z + dz))
        hp.matrix = m
        bpy.context.view_layer.update()
        for name in order:
            pb = rig.pose.bones[name]
            pb.keyframe_insert("rotation_quaternion", frame=out_start + i)
        rig.pose.bones["Hips"].keyframe_insert("location", frame=out_start + i)

def walk_cycle(src, f0, f1):
    """One gait cycle: successive upward zero crossings of (left foot - right foot) along travel."""
    scene.frame_set(f0 + 1); a = world_p(src, "Hips")
    scene.frame_set(f1); b = world_p(src, "Hips")
    d = (b - a); d.z = 0; d.normalize()
    sig = []
    for f in range(f0 + 1, f1 + 1):
        scene.frame_set(f)
        sig.append((f, (world_p(src, "LeftFoot") - world_p(src, "RightFoot")).dot(d)))
    ups = [sig[i][0] for i in range(1, len(sig)) if sig[i - 1][1] < 0 <= sig[i][1]]
    mid = len(ups) // 2
    c0, c1 = ups[max(0, mid - 1)], ups[max(1, mid)]
    return c0, c1

frame_map = {}
cursor = 10
src_cache = {}
for anim, cfg in ANIMS.items():
    if cfg["bvh"] not in src_cache:
        src_cache[cfg["bvh"]] = import_bvh(cfg["bvh"])
    src, f0, f1 = src_cache[cfg["bvh"]]
    n = cfg["frames"]
    if cfg["mode"] == "cycle":
        c0, c1 = walk_cycle(src, f0, f1)
        frames = [round(c0 + (c1 - c0) * i / n) for i in range(n)]
    elif cfg["mode"] == "range":
        a, b = cfg["range"]
        frames = [round(a + (b - a) * i / (n - 1)) for i in range(n)]
    else:  # lean: from standing to ~35% of the deepest bend of the "bend over / scoop" clip
        hy = []
        for f in range(f0 + 1, min(f1, 400)):
            scene.frame_set(f)
            hy.append((f, world_p(src, "Head").z))
        top = max(h for _, h in hy[:60])
        low_f, low = min(hy, key=lambda t: t[1])
        start = next(f for f, h in hy if h < top - 0.02 * (top - low) and f < low_f)
        target = top - 0.2 * (top - low)
        end = next(f for f, h in hy if f > start and h <= target)
        frames = [round(start + (end - start) * i / (n - 1)) for i in range(n)]
    print("ANIM", anim, frames)
    bake(src, frames, cursor, keep_root_xy=(cfg["mode"] != "cycle"))
    frame_map[anim] = (cursor, n)
    cursor += n + 5
for s, *_ in src_cache.values():
    bpy.data.objects.remove(s)

# ---------------------------------------------------------------- camera, lights, render settings
scene.frame_set(frame_map["idle"][0])
bpy.context.view_layer.update()
bb_h = max((o.matrix_world @ v.co).z for o in [ob.evaluated_get(bpy.context.evaluated_depsgraph_get()) for ob in meshes] for v in o.data.vertices)
print("HEIGHT", bb_h, (rig.matrix_world @ rig.pose.bones["Head"].tail).z)
cam_data = bpy.data.cameras.new("cam")
cam_data.type = "ORTHO"
cam_data.sensor_fit = "VERTICAL"
cam_data.ortho_scale = bb_h * 1.16
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
elev = math.radians(14)
dist = 10
centre = Vector((0, 0, bb_h * 0.48))
cam.location = centre + Vector((0, -math.cos(elev) * dist, math.sin(elev) * dist))
cam.rotation_euler = Euler((math.radians(90) - elev, 0, 0))
scene.camera = cam

def area(name, loc, energy, color, size):
    ld = bpy.data.lights.new(name, "AREA")
    ld.energy, ld.color, ld.size = energy, color, size
    ob = bpy.data.objects.new(name, ld)
    ob.location = loc
    scene.collection.objects.link(ob)
    d = centre - Vector(loc)
    ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
area("key", (-2.5, -3.0, 3.2), 900, (1.0, 0.82, 0.62), 2.0)     # warm lamp light
area("fill", (3.0, -2.0, 1.6), 260, (0.62, 0.75, 1.0), 3.0)      # cool fill
area("rim", (0.5, 3.5, 3.0), 700, (1.0, 0.88, 0.7), 1.5)         # warm back rim
world = bpy.data.worlds.new("w")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.05, 0.045, 0.04, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 0.6
scene.world = world

scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 4
scene.render.film_transparent = True
scene.render.resolution_x, scene.render.resolution_y = W, H
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.render.threads_mode = "FIXED"
scene.render.threads = int(os.environ.get("RENDER_THREADS", "6"))
vl = scene.view_layers[0]
vl.use_pass_object_index = True

# compositor: write the garment mask next to each frame
scene.use_nodes = True
nt = scene.node_tree
for n in list(nt.nodes):
    nt.nodes.remove(n)
rl = nt.nodes.new("CompositorNodeRLayers")
comp = nt.nodes.new("CompositorNodeComposite")
nt.links.new(rl.outputs["Image"], comp.inputs["Image"])
idm = nt.nodes.new("CompositorNodeIDMask")
idm.index = 1
idm.use_antialiasing = True
nt.links.new(rl.outputs["IndexOB"], idm.inputs["ID value"])
fo = nt.nodes.new("CompositorNodeOutputFile")
fo.format.file_format = "PNG"
fo.format.color_mode = "BW"
fo.base_path = os.path.join(OUT, "_mask")
nt.links.new(idm.outputs["Alpha"], fo.inputs[0])

# ---------------------------------------------------------------- render
manifest = {"role": ROLE, "w": W, "h": H, "dirs": DIRS, "anims": {}, "foot_y": None}
# foot position in the frame (for anchoring): project ground point (0,0,0)
from bpy_extras.object_utils import world_to_camera_view
bpy.context.view_layer.update()
g = world_to_camera_view(scene, cam, Vector((0, 0, 0)))
manifest["foot_y"] = round(1 - g.y, 4)
t0 = time.time()
for anim, (start, n) in frame_map.items():
    if ONLY and anim != ONLY:
        continue
    manifest["anims"][anim] = n
    for d in DIRS:
        if ONLY_DIRS and d not in ONLY_DIRS:
            continue
        rig.rotation_euler = Euler((0, 0, math.radians(DIR_YAW[d])))
        for i in range(n):
            scene.frame_set(start + i)
            name = f"{anim}_{d}_{i:02d}"
            fo.file_slots[0].path = name + "_"
            scene.render.filepath = os.path.join(OUT, name + ".png")
            bpy.ops.render.render(write_still=True)
        print("RENDERED", anim, d, round(time.time() - t0, 1), flush=True)
json.dump(manifest, open(os.path.join(OUT, "manifest.json"), "w"), indent=1)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, f"{ROLE}.blend"))
print("DONE", ROLE, round(time.time() - t0, 1))
