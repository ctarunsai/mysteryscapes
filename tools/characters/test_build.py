import bpy, sys, json, os, math, time
sys.path.insert(0, os.path.dirname(__file__))
import mhbuild
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
spec = json.load(open(os.path.join(os.path.dirname(__file__), "characters.json")))[sys.argv[-1]]
t=time.time()
rig, body, meshes, tint = mhbuild.build(sys.argv[-1], spec)
print("BUILD", time.time()-t, rig.name, [m.name for m in meshes], "TINT", [m.name for m in tint])
print("BONES", [b.name for b in rig.data.bones])
print("DIM", rig.dimensions[:], body.dimensions[:])
bpy.ops.wm.save_as_mainfile(filepath="/tmp/char_test.blend")
