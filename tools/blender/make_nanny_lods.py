"""Writes decimated copies of the nanny (public/models/nanny-lod/nanny_<percent>.glb) to compare
them in /nanny-lod.html. Run with bpy on an uncompressed nanny (Draco is not supported by bpy):

  npx @gltf-transform/cli weld public/models/nanny.glb /tmp/nanny_plain.glb
  python tools/blender/make_nanny_lods.py /tmp/nanny_plain.glb public/models/nanny-lod
  for f in public/models/nanny-lod/*.glb; do npx @gltf-transform/cli draco $f $f; done
"""

import os
import sys

import bpy

RATIOS = (0.95, 0.9, 0.85, 0.8, 0.75, 0.5, 0.35, 0.25, 0.15)

source, out_dir = sys.argv[-2], sys.argv[-1]
os.makedirs(out_dir, exist_ok=True)

for ratio in RATIOS:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=source)
    body = max(
        (o for o in bpy.data.objects if o.type == "MESH"), key=lambda o: len(o.data.polygons)
    )
    bpy.context.view_layer.objects.active = body

    modifier = body.modifiers.new("Decimate", "DECIMATE")
    modifier.decimate_type = "COLLAPSE"
    modifier.ratio = ratio
    bpy.ops.object.modifier_move_to_index(modifier=modifier.name, index=0)
    bpy.ops.object.modifier_apply(modifier=modifier.name)

    triangles = sum(len(p.vertices) - 2 for p in body.data.polygons)
    path = os.path.join(out_dir, f"nanny_{round(ratio * 100)}.glb")
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_draco_mesh_compression_enable=False,
        export_animation_mode="ACTIONS",
        export_yup=True,
    )
    print(f"{path}: {triangles} triangles")
