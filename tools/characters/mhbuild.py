"""Build one MakeHuman/MPFB character (CC0 assets) inside Blender. Imported by render_sprites.py."""
import bpy
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.objectservice import ObjectService


def build(name, spec, rig="cmu_mb"):
    info = HumanService._create_default_human_info_dict()
    info["name"] = name
    info["phenotype"] = spec["macro"]
    m = info["phenotype"]
    for k, v in {"cupsize": 0.5, "firmness": 0.5}.items():
        m.setdefault(k, v)
    info["rig"] = rig
    info["eyes"] = "high-poly.mhclo"
    info["eyebrows"] = spec["eyebrows"] + ".mhclo"
    info["eyelashes"] = "eyelashes02.mhclo"
    info["teeth"] = "teeth_base.mhclo"
    info["hair"] = spec["hair"] + ".mhclo"
    info["clothes"] = [c + ".mhclo" for c in spec["clothes"]]
    info["skin_mhmat"] = spec["skin"] + ".mhmat"
    info["skin_material_type"] = "ENHANCED"
    info["eyes_material_type"] = "MAKESKIN"
    settings = HumanService.get_default_deserialization_settings()
    settings["subdiv_levels"] = 0
    basemesh = HumanService.deserialize_from_dict(info, settings)
    rig_obj = basemesh.parent
    meshes = [o for o in bpy.data.objects if o.type == "MESH" and (o == basemesh or o.parent in (basemesh, rig_obj))]
    tint_objs = [o for o in meshes if spec.get("tint") and spec["tint"].split("0")[0] in o.name.lower()]
    return rig_obj, basemesh, meshes, tint_objs
