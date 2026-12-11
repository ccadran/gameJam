"""Builds the greybox test world and exports it to public/models/test_world.glb.

Run from the repo root:
  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
    --python tools/blender/build_test_world.py

Naming convention and export rules: see CLAUDE.md, "Level authoring".
"""

import math
from itertools import count
from pathlib import Path

import bmesh
import bpy

OUTPUT = Path(__file__).resolve().parents[2] / "public" / "models" / "test_world.glb"

WALL_T = 0.15
DOOR_W = 0.9
DOOR_H = 2.1
PASSAGE_W = 1.2

RDC_Z = 0.0
RDC_H = 2.6
CELLAR_Z = -2.8
CELLAR_H = 2.4

CORRIDOR_Y0, CORRIDOR_Y1 = 4.2, 6.4
CORRIDOR_MID = (CORRIDOR_Y0 + CORRIDOR_Y1) / 2
STAIRS_X0, STAIRS_X1 = -4.5, 0.0
STAIR_STEPS = 16

LIGHT_COLOR = "#ffd9a0"

collider_ids = count(1)


def make_material(name, rgb):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.9
    mat.diffuse_color = (*rgb, 1.0)
    return mat


def make_collection(name):
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def add_box(bm, lo, hi):
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    v = [bm.verts.new((x, y, z)) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
    for face in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)):
        bm.faces.new([v[i] for i in face])


def mesh_object(name, bm, mat, col, location=(0.0, 0.0, 0.0)):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    col.objects.link(obj)
    return obj


def box_object(name, lo, hi, mat, col, origin=None):
    if origin is None:
        origin = tuple((a + b) / 2 for a, b in zip(lo, hi))
    bm = bmesh.new()
    add_box(bm, [a - o for a, o in zip(lo, origin)], [b - o for b, o in zip(hi, origin)])
    return mesh_object(name, bm, mat, col, origin)


def quad_object(name, corners, mat, col):
    bm = bmesh.new()
    bm.faces.new([bm.verts.new(c) for c in corners])
    return mesh_object(name, bm, mat, col)


def empty_object(name, location, col, yaw=0.0, props=None):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = "ARROWS"
    obj.empty_display_size = 0.4
    obj.location = location
    obj.rotation_euler = (0.0, 0.0, yaw)
    for key, value in (props or {}).items():
        obj[key] = value
    col.objects.link(obj)
    return obj


def yaw_towards(src, dst):
    # Empties face their local +Y, which the glTF exporter turns into three.js -Z (camera forward)
    return math.atan2(-(dst[0] - src[0]), dst[1] - src[1])


class Batch:
    """Boxes merged into one mesh per material to keep draw calls low."""

    def __init__(self):
        self.bm = bmesh.new()

    def box(self, lo, hi):
        add_box(self.bm, lo, hi)

    def build(self, name, mat, col):
        return mesh_object(name, self.bm, mat, col)


def span(run_axis, fixed, a, b, z0, z1):
    half = WALL_T / 2
    if run_axis == "x":
        return (a, fixed - half, z0), (b, fixed + half, z1)
    return (fixed - half, a, z0), (fixed + half, b, z1)


def wall(walls, helpers, mat_helper, run_axis, fixed, start, end, z0, height, openings=(), collide=True):
    z1 = z0 + height
    cursor = start - WALL_T / 2
    pieces = []
    for center, width in sorted(openings):
        pieces.append((cursor, center - width / 2))
        walls.box(*span(run_axis, fixed, center - width / 2, center + width / 2, z0 + DOOR_H, z1))
        cursor = center + width / 2
    pieces.append((cursor, end + WALL_T / 2))

    for a, b in pieces:
        if b - a <= 1e-6:
            continue
        lo, hi = span(run_axis, fixed, a, b, z0, z1)
        walls.box(lo, hi)
        if collide:
            box_object(f"COL_wall_{next(collider_ids):02d}", lo, hi, mat_helper, helpers)


def door(name, run_axis, fixed, center, z0, mat, col, helpers, mat_helper, locked_by=None):
    hinge_along = center - DOOR_W / 2
    hinge = (hinge_along, fixed, z0) if run_axis == "x" else (fixed, hinge_along, z0)
    leaf = DOOR_W - 0.02
    leaf_lo = (0.0, -0.025, 0.0)
    leaf_hi = (leaf, 0.025, DOOR_H - 0.05)
    obj = box_object(
        name,
        tuple(h + lo for h, lo in zip(hinge, leaf_lo)),
        tuple(h + hi for h, hi in zip(hinge, leaf_hi)),
        mat,
        col,
        origin=hinge,
    )
    # Parented in the door's local space so the collider follows the leaf when it swings
    collider = box_object(f"COL_door_{name.removeprefix('DOOR_')}", leaf_lo, leaf_hi, mat_helper, helpers)
    collider.parent = obj
    yaw = math.pi / 2 if run_axis == "y" else 0.0
    if locked_by:
        obj["lockedBy"] = locked_by
    else:
        # Nothing opens or closes doors yet, so unlocked ones start open (swung towards +Y, into the rooms)
        yaw += math.pi / 2
    obj.rotation_euler = (0.0, 0.0, yaw)
    return obj


def prop(props, helpers, mat_helper, name, lo, hi):
    props.box(lo, hi)
    box_object(f"COL_{name}", lo, hi, mat_helper, helpers)


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)

    mat_wall = make_material("mat_wall", (0.45, 0.42, 0.40))
    mat_floor = make_material("mat_floor", (0.25, 0.20, 0.17))
    mat_prop = make_material("mat_prop", (0.30, 0.32, 0.35))
    mat_door = make_material("mat_door", (0.35, 0.20, 0.12))
    mat_key = make_material("mat_key", (0.90, 0.75, 0.20))
    mat_helper = make_material("mat_helper", (1.0, 0.0, 1.0))

    col_visual = make_collection("visual")
    col_interactive = make_collection("interactive")
    col_helpers = make_collection("helpers")
    col_markers = make_collection("markers")

    walls, ceilings, floors, props = Batch(), Batch(), Batch(), Batch()

    def rdc_wall(run_axis, fixed, start, end, openings=()):
        wall(walls, col_helpers, mat_helper, run_axis, fixed, start, end, RDC_Z, RDC_H, openings)

    def cellar_wall(run_axis, fixed, start, end, openings=()):
        wall(walls, col_helpers, mat_helper, run_axis, fixed, start, end, CELLAR_Z, CELLAR_H, openings)

    # Ground floor: bedroom | bathroom | kitchen on the north side, living room | entrance on the south side
    rdc_wall("x", 0.0, 0.0, 14.0, [(11.0, DOOR_W)])
    rdc_wall("x", 10.0, 0.0, 14.0)
    rdc_wall("y", 0.0, 0.0, 10.0, [(CORRIDOR_MID, DOOR_W)])
    rdc_wall("y", 14.0, 0.0, 10.0)
    rdc_wall("x", CORRIDOR_Y1, 0.0, 14.0, [(2.5, DOOR_W), (6.5, DOOR_W), (11.0, DOOR_W)])
    rdc_wall("x", CORRIDOR_Y0, 0.0, 14.0, [(4.0, PASSAGE_W), (11.0, PASSAGE_W)])
    rdc_wall("y", 5.0, CORRIDOR_Y1, 10.0)
    rdc_wall("y", 8.0, CORRIDOR_Y1, 10.0)
    rdc_wall("y", 8.0, 0.0, CORRIDOR_Y0, [(2.3, PASSAGE_W)])

    # Stairwell, west of the corridor, going down to the cellar
    for y in (CORRIDOR_Y0, CORRIDOR_Y1):
        wall(walls, col_helpers, mat_helper, "x", y, STAIRS_X0, STAIRS_X1, CELLAR_Z, RDC_H - CELLAR_Z)
    wall(
        walls, col_helpers, mat_helper, "y", STAIRS_X0, CORRIDOR_Y0, CORRIDOR_Y1,
        CELLAR_Z + CELLAR_H, RDC_H - CELLAR_Z - CELLAR_H, collide=False,
    )

    cellar_wall("y", -9.5, 2.0, 8.0)
    cellar_wall("y", STAIRS_X0, 2.0, 8.0, [(CORRIDOR_MID, PASSAGE_W)])
    cellar_wall("x", 2.0, -9.5, STAIRS_X0)
    cellar_wall("x", 8.0, -9.5, STAIRS_X0)

    ceilings.box((-WALL_T / 2, -WALL_T / 2, RDC_H), (14.0 + WALL_T / 2, 10.0 + WALL_T / 2, RDC_H + 0.15))
    ceilings.box((STAIRS_X0, CORRIDOR_Y0, RDC_H), (STAIRS_X1, CORRIDOR_Y1, RDC_H + 0.15))
    ceilings.box((-9.5, 2.0, CELLAR_Z + CELLAR_H), (STAIRS_X0, 8.0, CELLAR_Z + CELLAR_H + 0.15))

    floors.box((0.0, 0.0, RDC_Z - 0.1), (14.0, 10.0, RDC_Z))
    floors.box((10.0, -2.0, RDC_Z - 0.1), (12.0, 0.0, RDC_Z))
    floors.box((-9.5, 2.0, CELLAR_Z - 0.1), (STAIRS_X0, 8.0, CELLAR_Z))
    run = (STAIRS_X1 - STAIRS_X0) / STAIR_STEPS
    rise = (RDC_Z - CELLAR_Z) / STAIR_STEPS
    for i in range(STAIR_STEPS):
        floors.box(
            (STAIRS_X1 - (i + 1) * run, CORRIDOR_Y0, CELLAR_Z - 0.1),
            (STAIRS_X1 - i * run, CORRIDOR_Y1, RDC_Z - (i + 1) * rise),
        )

    quad_object("FLOOR_rdc", [(0, 0, RDC_Z), (14, 0, RDC_Z), (14, 10, RDC_Z), (0, 10, RDC_Z)], mat_helper, col_helpers)
    quad_object("FLOOR_porch", [(10, -2, RDC_Z), (12, -2, RDC_Z), (12, 0, RDC_Z), (10, 0, RDC_Z)], mat_helper, col_helpers)
    quad_object(
        "FLOOR_stairs",
        [
            (STAIRS_X1, CORRIDOR_Y0, RDC_Z),
            (STAIRS_X1, CORRIDOR_Y1, RDC_Z),
            (STAIRS_X0, CORRIDOR_Y1, CELLAR_Z),
            (STAIRS_X0, CORRIDOR_Y0, CELLAR_Z),
        ],
        mat_helper,
        col_helpers,
    )
    quad_object(
        "FLOOR_cellar",
        [(-9.5, 2, CELLAR_Z), (STAIRS_X0, 2, CELLAR_Z), (STAIRS_X0, 8, CELLAR_Z), (-9.5, 8, CELLAR_Z)],
        mat_helper,
        col_helpers,
    )

    def add_prop(name, lo, hi):
        prop(props, col_helpers, mat_helper, name, lo, hi)

    add_prop("bed", (0.3, 8.3, 0.0), (2.3, 9.8, 0.5))
    add_prop("wardrobe", (4.2, 8.0, 0.0), (4.85, 9.8, 2.0))
    add_prop("bathtub", (5.3, 9.1, 0.0), (7.85, 9.85, 0.6))
    add_prop("counter", (8.2, 9.25, 0.0), (13.85, 9.85, 0.9))
    add_prop("kitchen_table", (10.3, 7.85, 0.0), (11.7, 8.55, 0.75))
    add_prop("sofa_back", (0.3, 0.3, 0.0), (3.3, 1.2, 0.8))
    add_prop("sofa_side", (0.3, 1.2, 0.0), (1.2, 3.0, 0.8))
    add_prop("coat_rack", (13.4, 3.8, 0.0), (13.8, 4.3, 1.8))
    add_prop("cellar_crate", (-9.3, 2.3, CELLAR_Z), (-8.5, 3.1, CELLAR_Z + 0.8))
    add_prop("cellar_shelf", (-9.4, 4.0, CELLAR_Z), (-9.0, 7.0, CELLAR_Z + 1.8))

    walls.build("walls", mat_wall, col_visual)
    ceilings.build("CEILING_house", mat_wall, col_visual)
    floors.build("floors", mat_floor, col_visual)
    props.build("props", mat_prop, col_visual)

    door("DOOR_bedroom", "x", CORRIDOR_Y1, 2.5, RDC_Z, mat_door, col_interactive, col_helpers, mat_helper)
    door("DOOR_bathroom", "x", CORRIDOR_Y1, 6.5, RDC_Z, mat_door, col_interactive, col_helpers, mat_helper)
    door("DOOR_kitchen", "x", CORRIDOR_Y1, 11.0, RDC_Z, mat_door, col_interactive, col_helpers, mat_helper)
    door("DOOR_cellar", "y", 0.0, CORRIDOR_MID, RDC_Z, mat_door, col_interactive, col_helpers, mat_helper, locked_by="cellar")
    door("DOOR_exit", "x", 0.0, 11.0, RDC_Z, mat_door, col_interactive, col_helpers, mat_helper, locked_by="exit")

    key_half = (0.075, 0.025, 0.01)
    for name, (x, y, z) in (("KEY_cellar", (11.0, 8.2, 0.76)), ("KEY_exit", (-8.9, 2.7, CELLAR_Z + 0.81))):
        box_object(
            name,
            (x - key_half[0], y - key_half[1], z - key_half[2]),
            (x + key_half[0], y + key_half[1], z + key_half[2]),
            mat_key,
            col_interactive,
        )

    box_object("TRIGGER_exit", (10.4, -1.6, RDC_Z), (11.6, -0.3, RDC_Z + 2.0), mat_helper, col_helpers)

    for obj in col_helpers.objects:
        obj.display_type = "WIRE"

    bedroom_door = (2.5, CORRIDOR_Y1)
    wakeup = (1.3, 9.0, 0.5)
    bedside = (1.3, 7.8, RDC_Z)
    empty_object("SPAWN_wakeup", wakeup, col_markers, yaw_towards(wakeup, bedroom_door))
    empty_object("SPAWN_player", bedside, col_markers, yaw_towards(bedside, bedroom_door))
    empty_object("SPAWN_nanny", (12.5, 1.5, RDC_Z), col_markers)

    waypoints = {
        "bedroom_01": (2.5, 7.8, RDC_Z),
        "bathroom_01": (6.5, 8.0, RDC_Z),
        "kitchen_01": (11.0, 7.0, RDC_Z),
        "kitchen_02": (9.0, 7.0, RDC_Z),
        "kitchen_03": (9.0, 8.9, RDC_Z),
        "kitchen_04": (13.0, 8.9, RDC_Z),
        "kitchen_05": (13.0, 7.0, RDC_Z),
        "corridor_01": (0.8, CORRIDOR_MID, RDC_Z),
        "corridor_02": (2.5, CORRIDOR_MID, RDC_Z),
        "corridor_03": (4.0, CORRIDOR_MID, RDC_Z),
        "corridor_04": (6.5, CORRIDOR_MID, RDC_Z),
        "corridor_05": (11.0, CORRIDOR_MID, RDC_Z),
        "corridor_06": (13.2, CORRIDOR_MID, RDC_Z),
        "living_01": (5.5, 2.3, RDC_Z),
        "living_02": (2.3, 2.3, RDC_Z),
        "living_03": (4.0, 3.6, RDC_Z),
        "entrance_01": (11.0, 2.3, RDC_Z),
        "entrance_02": (11.0, 0.9, RDC_Z),
        "stairs_01": ((STAIRS_X0 + STAIRS_X1) / 2, CORRIDOR_MID, (RDC_Z + CELLAR_Z) / 2),
        "cellar_01": (-6.0, CORRIDOR_MID, CELLAR_Z),
        "cellar_02": (-7.5, 3.6, CELLAR_Z),
        "cellar_03": (-7.0, 7.3, CELLAR_Z),
    }
    for name, location in waypoints.items():
        empty_object(f"WP_{name}", location, col_markers)

    lights = {
        "bedroom": ((2.5, 8.0), RDC_Z + RDC_H, {"castShadow": True}),
        "corridor": ((7.0, CORRIDOR_MID), RDC_Z + RDC_H, {"flicker": True}),
        "living": ((4.0, 2.3), RDC_Z + RDC_H, {"castShadow": True}),
        "kitchen": ((11.0, 8.0), RDC_Z + RDC_H, {"flicker": True}),
        "entrance": ((11.0, 2.3), RDC_Z + RDC_H, {}),
        "cellar": ((-7.0, 5.0), CELLAR_Z + CELLAR_H, {"flicker": True, "intensity": 1.0}),
    }
    for name, ((x, y), ceiling, overrides) in lights.items():
        settings = {
            "type": "point",
            "color": LIGHT_COLOR,
            "intensity": 2.0,
            "distance": 6.0,
            "flicker": False,
            "castShadow": False,
            **overrides,
        }
        empty_object(f"LIGHT_{name}", (x, y, ceiling - 0.3), col_markers, props=settings)

    ambient_sounds = {
        "fireplace": ((7.6, 2.3, RDC_Z + 0.5), {"sound": "fireplace", "volume": 1.0}),
        "radio": ((13.5, 9.5, RDC_Z + 1.0), {"sound": "radio", "volume": 1.0}),
        "clock": ((5.5, CORRIDOR_Y0 + 0.15, RDC_Z + 1.5), {"sound": "clock", "volume": 1.0}),
        "phone": ((0.5, 3.8, RDC_Z + 0.8), {"sound": "phone", "volume": 1.0, "intervalMin": 15.0, "intervalMax": 40.0}),
    }
    for name, (location, settings) in ambient_sounds.items():
        empty_object(f"AUDIO_{name}", location, col_markers, props=settings)


def export():
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUTPUT),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_extras=True,
        export_lights=False,
        export_cameras=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )


build()
export()
print(f"Exported {OUTPUT}")
