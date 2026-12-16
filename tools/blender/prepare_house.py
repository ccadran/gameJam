"""Turns the art team's house .blend into the game level and exports public/models/house.glb.
Run from the repo root, on the art team's file (it is never modified, the result is saved next to it):
  /Applications/Blender.app/Contents/MacOS/Blender --background path/to/HUSH.blend \
    --python tools/blender/prepare_house.py
Naming convention and export rules: see CLAUDE.md, "Level authoring".
Helpers placed here (keys, spawns, lights, waypoints) are provisional until the house is complete.
"""
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
OUTPUT_GLB = ROOT / "public" / "models" / "house.glb"
TEXTURES = Path(__file__).resolve().parent / "textures"

WALL_COLLECTION = "WALL"
# Door model from the art team (porte_fermee_V4: textures shrunk to WebP, wood lightened), modelled
# closed and 1 m tall; scaled to a 2.1 m door without widening its frame
DOOR_MODEL = Path(__file__).resolve().parent / "models" / "door.glb"
DOOR_MODEL_LEAF = "tripo_part_9"
DOOR_MODEL_HINGE = "tripo_part_11"
DOOR_MODEL_LINING = "tripo_part_8"
DOOR_MODEL_SCALE = (1.95, 1.95, 2.1)
LEAF_GAP = 0.006
HINGE_CLEARANCE = 0.005
COLLIDER_SAMPLE_HEIGHTS = (0.3, 1.0, 1.6)
COLLIDER_SAMPLE_STEP = 0.01
WALLPAPER_TILE = 2.0
PARQUET_TILE = 2.0
PLASTER_TILE = 3.0
PLINTH_TOP = 0.22
DECAL_OFFSET = 0.006
WALL_ALIGN_TOLERANCE = 0.035
ART_CEILING_HEIGHT = 2.5
CEILING_HEIGHT = 2.8
LIGHT_HEIGHT = CEILING_HEIGHT - 0.3
LIGHT_COLOR = "#ffd9a0"

UNUSED = ["Plane", "Plane.001", "Plane.002", "Cube.004", "Cube.005", "Cube.048"]
FAKE_DOORS = ["Porte", "Porte.001", "Porte.002", "Porte.003", "Porte.005"]
DECOR_NAMES = {
    "Canapé": "sofa",
    "Escalier": "stairs",
    "Trape": "trapdoor",
    "Salon bordure": "living_arch",
    "FLOOR": "floor",
}

# Room layout (provisional ids, x/y in metres):
#   bedroom  (-5.5..-3.6, 3.1..6)   study    (-3.6..-0.7, 3.1..6)   bathroom (-0.7..2.4, 3.1..6)   stairs (2.4..5.5, 0.1..6)
#   hall     (-5.5..-0.7, 0.1..3.1) dining   (-0.7..2.4, 0.1..3.1)
#   living   (-5.5..-0.7, -6..0.1)  kitchen  (-0.7..2.4, -2.9..0.1) pantry (2.4..5.5, -2.9..0.1)
#   entrance (-0.7..5.5, -6..-2.9), exit door on the east wall
# Door slots: the object marking the opening, the wall it is in, and the lock.
DOORS = {
    "bedroom": {"marker": "Porte.005", "wall": "Cube.016", "lockedBy": None},
    "bathroom": {"marker": "Porte.003", "wall": "MID WALL.008", "lockedBy": None},
    "kitchen": {"marker": "Porte.002", "wall": "MID WALL.007", "lockedBy": None},
    "pantry": {"marker": "Porte", "wall": "Cube.008", "lockedBy": None},
    "exit": {"marker": "Porte.001", "wall": "MID WALL.004", "lockedBy": "exit"},
    "stairs": {"marker": "Porte ouverte", "wall": "Cube.008", "lockedBy": None},
    "entrance": {"marker": "Porte ouverte.001", "wall": "MID WALL.005", "lockedBy": None},
    "dining": {"marker": "Porte ouverte.002", "wall": "Cube.012", "lockedBy": None},
}
KEYS = {"exit": (4.6, -0.6, 0.4)}
STAIRS_OPENING = ((3.85, 1.9), (5.55, 6.1))
FURNITURE_COLLIDERS = {"sofa": "sofa", "stairs": "stairs", "trapdoor": "trapdoor"}
EXIT_TRIGGER = ((5.65, -5.0, 0.0), (6.8, -3.95, 2.0))
PORCH_FLOOR = ((5.4, -5.5), (7.5, -3.4))
BED = (-4.6, 5.3)
SPAWN_PLAYER = (-4.6, 4.2)
SPAWN_NANNY = (2.4, -4.5)
# Title backdrop: the living room at the doll's eye level, from the arch towards the far corner
TITLE_CAMERA = (-1.4, -0.8, 1.05)
TITLE_TARGET = (-4.5, -4.8)
WAYPOINTS = {
    "living_01": (-3.1, -1.0),
    "living_02": (-3.1, -4.5),
    "living_03": (-1.6, -4.5),
    "hall_01": (-4.6, 1.6),
    "hall_02": (-3.1, 1.6),
    "hall_03": (-1.6, 1.6),
    "bedroom_01": (-4.5, 4.5),
    "entrance_01": (0.5, -4.5),
    "entrance_02": (2.4, -4.5),
    "entrance_03": (4.4, -4.5),
    "kitchen_01": (0.85, -1.4),
    "pantry_01": (4.0, -1.4),
    "dining_01": (0.85, 1.6),
    "stairs_01": (3.1, 1.0),
    "stairs_02": (3.1, 4.0),
    "bathroom_01": (0.85, 4.5),
    "arch_01": (-3.1, 0.07),
}
DOOR_APPROACH = 0.7
LIGHTS = {
    "living": ((-3.1, -3.0), {"castShadow": True}),
    "hall": ((-3.1, 1.6), {"flicker": True}),
    "bedroom": ((-4.5, 4.5), {"castShadow": True}),
    "kitchen": ((0.85, -1.4), {"flicker": True}),
    "dining": ((0.85, 1.6), {}),
    "entrance": ((2.4, -4.5), {}),
    "stairs": ((3.1, 2.5), {"flicker": True, "intensity": 1.0}),
}

# Wall faces are at the wall centre ± WALL_HALF; normal = the side the decal faces (into the room).
# (image, centre x, centre y, centre z, normal x, normal y, width, height)
WALL_HALF = 0.056
# name: (image, wall x, wall y, centre z or TOP (against the ceiling), normal x, normal y, width, height, opacity)
TOP = "top"
DECALS = {
    "bedroom_scratches": ("scratches", -3.62, 3.6, 0.9, -1, 0, 0.25, 0.35, 0.85),
    "bedroom_mold": ("mold", -5.45, 5.5, TOP, 1, 0, 0.6, 0.62, 0.7),
    "hall_handprints": ("handprints", -5.45, 2.2, 0.95, 1, 0, 0.3, 0.33, 0.65),
    "bathroom_drips": ("drips", 2.41, 4.8, TOP, -1, 0, 0.7, 1.07, 0.6),
    "bathroom_mold": ("mold", -0.4, 6.0, TOP, 0, -1, 0.6, 0.62, 0.7),
    "kitchen_grime": ("grime", 0.8, -2.94, 0.42, 0, 1, 1.0, 0.43, 0.65),
    "kitchen_ring": ("ring", -0.74, -1.0, 2.0, 1, 0, 0.45, 0.44, 0.5),
    "living_drips": ("drips", -3.5, -5.96, TOP, 0, 1, 0.7, 1.07, 0.6),
    "living_ring": ("ring", -5.45, -4.0, 2.0, 1, 0, 0.45, 0.44, 0.5),
    "living_grime": ("grime", -2.0, -5.96, 0.42, 0, 1, 1.0, 0.43, 0.65),
    "entrance_handprints": ("handprints", 5.5, -3.4, 1.0, -1, 0, 0.3, 0.33, 0.65),
    "entrance_scratches": ("scratches", 5.5, -5.4, 1.0, -1, 0, 0.25, 0.35, 0.85),
    "pantry_mold": ("mold", 5.5, -2.5, TOP, -1, 0, 0.6, 0.62, 0.7),
}


def objects_in(collection_name):
    return list(bpy.data.collections[collection_name].objects)


def world_bounds(obj):
    corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    lo = Vector([min(c[i] for c in corners) for i in range(3)])
    hi = Vector([max(c[i] for c in corners) for i in range(3)])
    return lo, hi


def make_material(name, rgb):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    mat.diffuse_color = (*rgb, 1.0)
    return mat


def make_collection(name):
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def box_mesh(name, lo, hi):
    bm = bmesh.new()
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    v = [bm.verts.new((x, y, z)) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
    for face in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)):
        bm.faces.new([v[i] for i in face])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return mesh


def box_object(name, lo, hi, mat, col, origin=None):
    if origin is None:
        origin = (Vector(lo) + Vector(hi)) / 2
    origin = Vector(origin)
    mesh = box_mesh(name, Vector(lo) - origin, Vector(hi) - origin)
    if mat:
        mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = origin
    col.objects.link(obj)
    return obj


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


def delete(obj):
    for child in list(obj.children):
        delete(child)
    bpy.data.objects.remove(obj, do_unlink=True)


def join(objects, name, col):
    """Bakes transforms and merges meshes into one object (one draw call per material)."""
    bm = bmesh.new()
    materials = []
    for obj in objects:
        mesh = obj.data.copy()
        mesh.transform(obj.matrix_world)
        remap = []
        for mat in mesh.materials:
            if mat not in materials:
                materials.append(mat)
            remap.append(materials.index(mat))
        for poly in mesh.polygons:
            poly.material_index = remap[poly.material_index] if remap else 0
        bm.from_mesh(mesh)
        bpy.data.meshes.remove(mesh)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for mat in materials:
        mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    return obj


def wall_axis(wall):
    lo, hi = world_bounds(wall)
    size = hi - lo
    along = 0 if size.x > size.y else 1
    return along, (lo[1 - along] + hi[1 - along]) / 2, lo, hi


def opening_center(marker, wall):
    """Fake doors are centred on their (not yet cut) opening; real doorways use the wall's gap."""
    along, fixed, _, _ = wall_axis(wall)
    lo, hi = world_bounds(marker)
    center = Vector((0.0, 0.0))
    center[along] = (lo[along] + hi[along]) / 2
    if marker.name not in FAKE_DOORS:
        gap = min(solid_intervals(wall, along, fixed, inverse=True), key=lambda g: abs((g[0] + g[1]) / 2 - center[along]))
        center[along] = (gap[0] + gap[1]) / 2
    center[1 - along] = fixed
    return center, along


def import_door_model():
    """Imports the door model and returns its mesh parts keyed by their name in the file."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(DOOR_MODEL))
    parts = {}
    for obj in set(bpy.data.objects) - before:
        if obj.type == "MESH":
            parts[obj.name.split(".")[0]] = obj
    return parts


def build_door_template():
    """Returns the door frame and closed leaf meshes in canonical space: hinge at the origin,
    closed leaf along +X, wall along X."""
    parts = import_door_model()
    lo, hi = world_bounds(parts[DOOR_MODEL_HINGE])
    hinge = (lo + hi) / 2
    hinge.z = 0.0
    # The model's hinges are on +X, its leaf towards -X: half a turn puts the leaf along +X
    to_canonical = (
        Matrix.Rotation(math.pi, 4, "Z")
        @ Matrix.Diagonal((*DOOR_MODEL_SCALE, 1.0))
        @ Matrix.Translation(-hinge)
    )

    leaf_obj = parts.pop(DOOR_MODEL_LEAF)
    leaf = leaf_obj.data.copy()
    leaf.transform(to_canonical @ leaf_obj.matrix_world)
    lining_obj = parts[DOOR_MODEL_LINING]
    lining = [to_canonical @ (lining_obj.matrix_world @ v.co) for v in lining_obj.data.vertices]
    fit_leaf(leaf, lining)

    frame = bmesh.new()
    materials = []
    for part in parts.values():
        mesh = part.data.copy()
        mesh.transform(to_canonical @ part.matrix_world)
        remap = []
        for mat in mesh.materials:
            if mat not in materials:
                materials.append(mat)
            remap.append(materials.index(mat))
        for poly in mesh.polygons:
            poly.material_index = remap[poly.material_index] if remap else 0
        frame.from_mesh(mesh)
        bpy.data.meshes.remove(mesh)
    frame_mesh = bpy.data.meshes.new("door_frame")
    frame.to_mesh(frame_mesh)
    frame.free()
    for mat in materials:
        frame_mesh.materials.append(mat)

    for obj in [leaf_obj, *parts.values()]:
        bpy.data.objects.remove(obj)

    hinge_from_center = -(to_canonical @ Vector((0.0, 0.0, 0.0))).xy
    return frame_mesh, leaf, hinge_from_center


def fit_leaf(leaf, lining):
    """The model's leaf is a bit smaller than its frame (gaps of a few cm once closed):
    stretch it to fill the jamb lining, keeping its bottom where it is."""
    x0 = min(v.x for v in lining) + LEAF_GAP
    x1 = max(v.x for v in lining) - LEAF_GAP
    top = max(v.z for v in lining) - LEAF_GAP
    lx0 = min(v.co.x for v in leaf.vertices)
    lx1 = max(v.co.x for v in leaf.vertices)
    lz0 = min(v.co.z for v in leaf.vertices)
    lz1 = max(v.co.z for v in leaf.vertices)
    sx = (x1 - x0) / (lx1 - lx0)
    sz = (top - lz0) / (lz1 - lz0)
    for v in leaf.vertices:
        v.co.x = x0 + (v.co.x - lx0) * sx
        v.co.z = lz0 + (v.co.z - lz0) * sz
    print(f"Door leaf stretched x{sx:.3f} wide, x{sz:.3f} tall")


def door_hole_size(leaf_mesh):
    """Width and height of the opening behind the frame: the closed leaf plus its gap, so no wall
    shows between the leaf and the jamb lining."""
    xs = [v.co.x for v in leaf_mesh.vertices]
    top = max(v.co.z for v in leaf_mesh.vertices)
    return max(xs) - min(xs) + 2 * (LEAF_GAP + 0.01), top + LEAF_GAP + 0.01


def cut_hole(wall, center, along, size):
    width, height = size
    half = Vector((0.0, 0.0, 0.0))
    half[along] = width / 2
    half[1 - along] = 0.5
    lo = Vector((center.x, center.y, -0.1)) - Vector((half.x, half.y, 0.0))
    hi = Vector((center.x, center.y, height)) + Vector((half.x, half.y, 0.0))
    cutter = box_object("_cutter", lo, hi, None, bpy.context.scene.collection)
    modifier = wall.modifiers.new("door_hole", "BOOLEAN")
    modifier.operation = "DIFFERENCE"
    modifier.solver = "EXACT"
    modifier.object = cutter
    depsgraph = bpy.context.evaluated_depsgraph_get()
    cut = bpy.data.meshes.new_from_object(wall.evaluated_get(depsgraph))
    wall.modifiers.remove(modifier)
    wall.data = cut
    delete(cutter)


def solid_intervals(wall, along, fixed, inverse=False):
    """Intervals along the wall where it is solid at any sampled height (gaps if inverse)."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    bvh = BVHTree.FromObject(wall, depsgraph)
    to_local = wall.matrix_world.inverted()
    direction = Vector((0.0, 0.0, 0.0))
    direction[1 - along] = 1.0
    local_dir = (to_local.to_3x3() @ direction).normalized()
    lo, hi = world_bounds(wall)
    samples = []
    t = lo[along] + COLLIDER_SAMPLE_STEP / 2
    while t < hi[along]:
        solid = False
        for z in COLLIDER_SAMPLE_HEIGHTS:
            origin = Vector((0.0, 0.0, z))
            origin[along] = t
            origin[1 - along] = fixed - 1.0
            if bvh.ray_cast(to_local @ origin, local_dir, 1e5)[0] is not None:
                solid = True
                break
        samples.append((t, solid != inverse))
        t += COLLIDER_SAMPLE_STEP
    intervals, start = [], None
    for t, inside in samples:
        if inside and start is None:
            start = t - COLLIDER_SAMPLE_STEP / 2
        if not inside and start is not None:
            intervals.append((start, t - COLLIDER_SAMPLE_STEP / 2))
            start = None
    if start is not None:
        intervals.append((start, hi[along]))
    return intervals


def align_walls(walls):
    """The art team's wall boxes are off by up to 3 cm where they meet: the step shows a sliver of a
    wall's end with a squashed wallpaper. Parallel faces facing the same way within
    WALL_ALIGN_TOLERANCE are snapped to one plane (area-weighted, so long walls barely move).
    Wallpaper and plinth faces are aligned separately since the plinth stands proud of the wall.
    Runs after the door holes are cut: coincident faces make the boolean cut leave the cutter behind."""
    faces = []
    for wall in walls:
        to_world = wall.matrix_world
        normal_matrix = to_world.to_3x3()
        for poly in wall.data.polygons:
            normal = (normal_matrix @ poly.normal).normalized()
            axis = 0 if abs(normal.x) > 0.99 else 1 if abs(normal.y) > 0.99 else None
            if axis is None:
                continue
            corners = [to_world @ wall.data.vertices[i].co for i in poly.vertices]
            plinth = min(c.z for c in corners) < PLINTH_TOP - 0.05
            area = poly.area * abs(to_world.to_3x3().determinant()) ** (2 / 3)
            faces.append((wall, poly, axis, normal[axis] > 0, plinth, corners[0][axis], area))

    targets = {}
    groups = {}
    for face in faces:
        groups.setdefault(face[2:5], []).append(face)
    for (axis, _, _), group in groups.items():
        group.sort(key=lambda f: f[5])
        clusters = [[group[0]]]
        for face in group[1:]:
            if face[5] - clusters[-1][-1][5] < WALL_ALIGN_TOLERANCE:
                clusters[-1].append(face)
            else:
                clusters.append([face])
        for cluster in clusters:
            plane = sum(f[5] * f[6] for f in cluster) / sum(f[6] for f in cluster)
            for wall, poly, *_ in cluster:
                for index in poly.vertices:
                    targets.setdefault((wall, index), {})[axis] = plane

    for (wall, index), planes in targets.items():
        to_world = wall.matrix_world
        co = to_world @ wall.data.vertices[index].co
        for axis, plane in planes.items():
            co[axis] = plane
        wall.data.vertices[index].co = to_world.inverted() @ co
    for wall in walls:
        wall.data.update()


def raise_walls(walls):
    """Moves the top of the art team's walls up to CEILING_HEIGHT; door openings and plinth stay put."""
    lift = CEILING_HEIGHT - ART_CEILING_HEIGHT
    for wall in walls:
        to_world = wall.matrix_world
        to_local = to_world.inverted()
        for vertex in wall.data.vertices:
            co = to_world @ vertex.co
            if co.z > ART_CEILING_HEIGHT - 0.05:
                co.z += lift
                vertex.co = to_local @ co
        wall.data.update()


def wall_colliders(walls, mat, col):
    index = 1
    for wall in walls:
        along, fixed, lo, hi = wall_axis(wall)
        for a, b in solid_intervals(wall, along, fixed):
            box_lo, box_hi = lo.copy(), hi.copy()
            box_lo[along], box_hi[along] = a, b
            box_object(f"COL_wall_{index:02d}", box_lo, box_hi, mat, col)
            index += 1


def load_image(name):
    image = bpy.data.images.load(str(TEXTURES / f"{name}.webp"), check_existing=True)
    image.pack()
    return image


def textured_material(name, image, alpha=False, opacity=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = 0.9
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if alpha:
        fade = nodes.new("ShaderNodeMath")
        fade.operation = "MULTIPLY"
        fade.inputs[1].default_value = opacity
        links.new(tex.outputs["Alpha"], fade.inputs[0])
        links.new(fade.outputs["Value"], bsdf.inputs["Alpha"])
        mat.surface_render_method = "BLENDED"
    return mat


def apply_wallpaper(walls, mat):
    """The art team's wall texture is a blurry generated atlas: the wallpaper faces (vertical, above
    the plinth) get a tiling wallpaper instead, projected in world space so it lines up across walls."""
    for wall in walls:
        mesh = wall.data
        if mat.name not in mesh.materials:
            mesh.materials.append(mat)
        index = list(mesh.materials).index(mat)
        uv = mesh.uv_layers.active.data
        to_world = wall.matrix_world
        normal_matrix = to_world.to_3x3()
        for poly in mesh.polygons:
            normal = (normal_matrix @ poly.normal).normalized()
            if abs(normal.z) > 0.1:
                continue
            corners = [to_world @ mesh.vertices[i].co for i in poly.vertices]
            if min(c.z for c in corners) < PLINTH_TOP:
                continue
            poly.material_index = index
            along = 1 if abs(normal.x) > abs(normal.y) else 0
            for loop in poly.loop_indices:
                co = to_world @ mesh.vertices[mesh.loops[loop].vertex_index].co
                uv[loop].uv = (co[along] / WALLPAPER_TILE, co.z / WALLPAPER_TILE)


def apply_parquet(floor, mat):
    """The floor is an untextured box: its top face gets a tiling parquet, projected in world space."""
    mesh = floor.data
    mesh.materials.clear()
    mesh.materials.append(mat)
    if not mesh.uv_layers:
        mesh.uv_layers.new()
    uv = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        for loop in poly.loop_indices:
            co = floor.matrix_world @ mesh.vertices[mesh.loops[loop].vertex_index].co
            uv[loop].uv = (co.x / PARQUET_TILE, co.y / PARQUET_TILE)


def add_ceiling(lo, hi, opening, mat, col):
    """The art file has no ceiling: a plaster plane at CEILING_HEIGHT, open above the stairs."""
    (ox0, oy0), (ox1, oy1) = opening
    rects = [
        (lo.x, lo.y, ox0, hi.y),
        (ox1, lo.y, hi.x, hi.y),
        (ox0, lo.y, ox1, oy0),
        (ox0, oy1, ox1, hi.y),
    ]
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new()
    for x0, y0, x1, y1 in rects:
        if x1 - x0 < 1e-3 or y1 - y0 < 1e-3:
            continue
        verts = [bm.verts.new((x, y, CEILING_HEIGHT)) for x, y in ((x0, y0), (x0, y1), (x1, y1), (x1, y0))]
        face = bm.faces.new(verts)
        for loop in face.loops:
            loop[uv_layer].uv = (loop.vert.co.x / PLASTER_TILE, loop.vert.co.y / PLASTER_TILE)
    mesh = bpy.data.meshes.new("CEILING_house")
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new("CEILING_house", mesh)
    col.objects.link(obj)


def add_decals(col):
    materials = {}
    for name, (image, x, y, z, nx, ny, width, height, opacity) in DECALS.items():
        if z == TOP:
            z = CEILING_HEIGHT - height / 2
        key = (image, opacity)
        if key not in materials:
            materials[key] = textured_material(
                f"decal_{image}_{round(opacity * 100)}", load_image(f"decal_{image}"), alpha=True, opacity=opacity
            )
        normal = Vector((nx, ny, 0.0))
        right = (-normal).cross(Vector((0.0, 0.0, 1.0)))
        center = Vector((x, y, z)) + normal * (WALL_HALF + DECAL_OFFSET)
        bm = bmesh.new()
        corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
        verts = [bm.verts.new(center + right * (u * width / 2) + Vector((0, 0, v * height / 2))) for u, v in corners]
        face = bm.faces.new(verts)
        uv_layer = bm.loops.layers.uv.new()
        for loop, (u, v) in zip(face.loops, corners):
            loop[uv_layer].uv = ((u + 1) / 2, (v + 1) / 2)
        mesh = bpy.data.meshes.new(f"DECAL_{name}")
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(materials[key])
        obj = bpy.data.objects.new(f"DECAL_{name}", mesh)
        col.objects.link(obj)


def hinge_offset(frame_mesh):
    """Distance from the hinge axis to the frame faces: the leaf pivots there so it clears the frame."""
    return max(abs(v.co.y) for v in frame_mesh.vertices) + HINGE_CLEARANCE


def place_door(door_id, slot, frame_mesh, leaf_mesh, hinge_from_center, mat_helper, col_doors, col_helpers):
    center, along = slot
    yaw = 0.0 if along == 0 else math.pi / 2
    hinge = center + Matrix.Rotation(yaw, 2) @ hinge_from_center

    frame = bpy.data.objects.new(f"door_frame_{door_id}", frame_mesh)
    frame.location = (hinge.x, hinge.y, 0.0)
    frame.rotation_euler = (0.0, 0.0, yaw)
    col_doors.objects.link(frame)

    leaf = bpy.data.objects.new(f"DOOR_{door_id}", leaf_mesh)
    leaf.location = (hinge.x, hinge.y, 0.0)
    leaf["hingeOffset"] = round(hinge_offset(frame_mesh), 3)
    locked_by = DOORS[door_id]["lockedBy"]
    if locked_by:
        leaf["lockedBy"] = locked_by
        leaf.rotation_euler = (0.0, 0.0, yaw)
    else:
        # Unlocked doors are exported open, swung by +90° (see Door.ts)
        leaf.rotation_euler = (0.0, 0.0, yaw + math.pi / 2)
    col_doors.objects.link(leaf)

    lo = Vector([min(v.co[i] for v in leaf_mesh.vertices) for i in range(3)])
    hi = Vector([max(v.co[i] for v in leaf_mesh.vertices) for i in range(3)])
    collider = box_object(f"COL_door_{door_id}", lo, hi, mat_helper, col_helpers)
    # Parented in the door's local space so the collider follows the leaf when it swings
    collider.parent = leaf
    return leaf


def build():
    scene = bpy.context.scene
    mat_helper = make_material("mat_helper", (1.0, 0.0, 1.0))
    mat_key = make_material("mat_key", (0.90, 0.75, 0.20))
    col_doors = make_collection("doors")
    col_helpers = make_collection("helpers")
    col_markers = make_collection("markers")
    col_decals = make_collection("decals")
    col_ceiling = make_collection("ceiling")

    for name in UNUSED:
        if name in bpy.data.objects:
            delete(bpy.data.objects[name])

    slots = {}
    for door_id, door in DOORS.items():
        slots[door_id] = opening_center(bpy.data.objects[door["marker"]], bpy.data.objects[door["wall"]])

    frame_mesh, leaf_mesh, hinge_from_center = build_door_template()

    hole = door_hole_size(leaf_mesh)
    for door_id, door in DOORS.items():
        center, along = slots[door_id]
        cut_hole(bpy.data.objects[door["wall"]], center, along, hole)

    for name in FAKE_DOORS:
        delete(bpy.data.objects[name])
    for name in [n for n in (d["marker"] for d in DOORS.values()) if n not in FAKE_DOORS]:
        delete(bpy.data.objects[name])

    walls = objects_in(WALL_COLLECTION)
    align_walls(walls)
    raise_walls(walls)
    bpy.context.view_layer.update()
    wall_colliders(walls, mat_helper, col_helpers)
    apply_wallpaper(walls, textured_material("wallpaper", load_image("wallpaper")))
    plaster = textured_material("plaster", load_image("plaster"))

    for door_id in DOORS:
        place_door(door_id, slots[door_id], frame_mesh, leaf_mesh, hinge_from_center, mat_helper, col_doors, col_helpers)

    bpy.context.view_layer.update()
    for old, new in DECOR_NAMES.items():
        bpy.data.objects[old].name = new
    merged = join(walls, "walls", bpy.data.collections[WALL_COLLECTION])
    for wall in walls:
        bpy.data.objects.remove(wall, do_unlink=True)
    frames = [o for o in col_doors.objects if o.name.startswith("door_frame_")]
    join(frames, "door_frames", col_doors)
    for frame in frames:
        bpy.data.objects.remove(frame, do_unlink=True)

    for name, obj_name in FURNITURE_COLLIDERS.items():
        lo, hi = world_bounds(bpy.data.objects[obj_name])
        lo.z = max(lo.z, 0.0)
        box_object(f"COL_{name}", lo, hi, mat_helper, col_helpers)

    apply_parquet(bpy.data.objects["floor"], textured_material("parquet", load_image("parquet")))
    floor_lo, floor_hi = world_bounds(bpy.data.objects["floor"])
    add_ceiling(floor_lo, floor_hi, STAIRS_OPENING, plaster, col_ceiling)
    quad = bmesh.new()
    for (x0, y0), (x1, y1), name in (
        ((floor_lo.x, floor_lo.y), (floor_hi.x, floor_hi.y), "FLOOR_house"),
        (*PORCH_FLOOR, "FLOOR_porch"),
    ):
        quad = bmesh.new()
        quad.faces.new([quad.verts.new(c) for c in ((x0, y0, 0), (x1, y0, 0), (x1, y1, 0), (x0, y1, 0))])
        mesh = bpy.data.meshes.new(name)
        quad.to_mesh(mesh)
        quad.free()
        mesh.materials.append(mat_helper)
        obj = bpy.data.objects.new(name, mesh)
        col_helpers.objects.link(obj)

    box_object("TRIGGER_exit", *EXIT_TRIGGER, mat_helper, col_helpers)
    add_decals(col_decals)

    key_half = Vector((0.075, 0.025, 0.01))
    for key_id, location in KEYS.items():
        location = Vector(location)
        box_object(f"KEY_{key_id}", location - key_half, location + key_half, mat_key, col_doors)

    bedroom_door = slots["bedroom"][0]
    wakeup = (*BED, 0.5)
    empty_object("SPAWN_wakeup", wakeup, col_markers, yaw_towards(wakeup, bedroom_door))
    empty_object("SPAWN_player", (*SPAWN_PLAYER, 0.0), col_markers, yaw_towards(SPAWN_PLAYER, bedroom_door))
    empty_object("SPAWN_nanny", (*SPAWN_NANNY, 0.0), col_markers)
    empty_object("TITLE_camera", TITLE_CAMERA, col_markers, yaw_towards(TITLE_CAMERA, TITLE_TARGET))

    for name, (x, y) in WAYPOINTS.items():
        empty_object(f"WP_{name}", (x, y, 0.0), col_markers)
    for door_id, (center, along) in slots.items():
        normal = Vector((0.0, 0.0))
        normal[1 - along] = 1.0
        empty_object(f"WP_door_{door_id}", (center.x, center.y, 0.0), col_markers)
        if door_id == "exit":
            continue
        for side, sign in (("a", 1), ("b", -1)):
            p = center + normal * DOOR_APPROACH * sign
            empty_object(f"WP_door_{door_id}_{side}", (p.x, p.y, 0.0), col_markers)

    for name, ((x, y), overrides) in LIGHTS.items():
        settings = {
            "type": "point",
            "color": LIGHT_COLOR,
            "intensity": 2.0,
            "distance": 6.0,
            "flicker": False,
            "castShadow": False,
            **overrides,
        }
        empty_object(f"LIGHT_{name}", (x, y, LIGHT_HEIGHT), col_markers, props=settings)

    for obj in col_helpers.objects:
        obj.display_type = "WIRE"


def save_and_export():
    source = Path(bpy.data.filepath)
    # Self-contained, so the game file can be handed back to the art team as is
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(source.with_name(f"{source.stem}_game.blend")), copy=True)
    OUTPUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUTPUT_GLB),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_extras=True,
        export_lights=False,
        export_cameras=False,
        use_visible=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )


build()
save_and_export()
print(f"Exported {OUTPUT_GLB}")
