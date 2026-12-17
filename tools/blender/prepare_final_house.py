"""Prepare HUSH_SceneFinalV1.blend for the game.

Run Blender in background with the source open, then pass the output .blend
and .glb paths after --. The input file is kept as delivered by the art team.
"""
import hashlib
import math
import sys
import tempfile
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

UPPER_Z = 3.095807
CELLAR_Z = -3.004849
FRAME_DOOR_RADIUS = 1.5
HATCH = (3.69, 5.03, 4.11, 5.40)
OBJECTS = bpy.data.objects
HELPERS = bpy.data.collections["helpers"]
MARKERS = bpy.data.collections["markers"]
HELPER_MATERIAL = bpy.data.materials["mat_helper"]


def mesh_object(name, vertices, faces, collection=HELPERS, material=HELPER_MATERIAL):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.materials.append(material)
    mesh.update()
    obj = OBJECTS.new(name, mesh)
    collection.objects.link(obj)
    return obj


def box(name, lo, hi, matrix=None):
    vertices = [(x, y, z) for z in (lo[2], hi[2])
                for y in (lo[1], hi[1]) for x in (lo[0], hi[0])]
    faces = [(2, 3, 1, 0), (4, 5, 7, 6), (0, 1, 5, 4),
             (1, 3, 7, 5), (3, 2, 6, 7), (2, 0, 4, 6)]
    obj = mesh_object(name, vertices, faces)
    if matrix is not None:
        obj.matrix_world = matrix
    obj.display_type = "WIRE"
    return obj


def quad(x0, x1, y0, y1, z):
    return [(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)]


def floor(name, quads):
    vertices = [point for face in quads for point in face]
    faces = [tuple(range(i, i + 4)) for i in range(0, len(vertices), 4)]
    return mesh_object(name, vertices, faces)


def marker(name, position):
    obj = OBJECTS.new(name, None)
    MARKERS.objects.link(obj)
    obj.location = position
    return obj


def remove(name):
    OBJECTS.remove(OBJECTS[name], do_unlink=True)


def reverse_faces(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.reverse_faces(bm, faces=list(bm.faces))
    bm.to_mesh(obj.data)
    bm.free()


def clear_utility_doorway():
    # PR #45 removed this Boolean plug that fills the opening in the wall mesh.
    wall = OBJECTS["walls"]
    bm = bmesh.new()
    bm.from_mesh(wall.data)
    plug = []
    for face in bm.faces:
        points = [v.co for v in face.verts]
        if all(-4.829 <= v.x <= -4.031 and 2.596 <= v.y <= 3.598
               and -0.101 <= v.z <= 2.064 for v in points) and any(
                   v.y < 3.06 or v.y > 3.135 for v in points):
            plug.append(face)
    if len(plug) != 7:
        raise ValueError(f"Expected seven utility doorway plug faces, found {len(plug)}")
    bmesh.ops.delete(bm, geom=plug, context="FACES_ONLY")
    for x, normal in ((-4.828, 1), (-4.032, -1)):
        ring = ((3.063, .233), (3.134, .233), (3.134, 2.063), (3.063, 2.063))
        face = bm.faces.new([
            min(bm.verts, key=lambda v: (v.co - Vector((x, y, z))).length_squared)
            for y, z in ring
        ])
        face.normal_update()
        if face.normal.x * normal < 0:
            face.normal_flip()
    bm.to_mesh(wall.data)
    bm.free()
    remove("COL_wall_32")
    box("COL_wall_32", (-5.47, 3.06, 0), (-4.828, 3.135, 2.8))
    box("COL_wall_bedroom_east", (-4.032, 3.06, 0), (-3.576, 3.135, 2.8))


def split_door_frames():
    """The art file has every door frame in one mesh, which is drawn (and shaded) whenever any
    part of the house is in view. One object per door lets the frustum culling skip the others."""
    frames = OBJECTS["door_frames"]
    doors = [o for o in OBJECTS if o.name.startswith("DOOR_")]
    centers = {}
    for door in doors:
        corners = [door.matrix_world @ Vector(v) for v in door.bound_box]
        centers[door.name] = sum(corners, Vector()) / 8

    source = bmesh.new()
    source.from_mesh(frames.data)
    source.faces.ensure_lookup_table()
    parent = {}

    def find(key):
        while parent.setdefault(key, key) != key:
            parent[key] = parent[parent[key]]
            key = parent[key]
        return key

    def key_of(vertex):
        co = frames.matrix_world @ vertex.co
        return tuple(round(c * 1000) for c in co)

    for face in source.faces:
        keys = [key_of(v) for v in face.verts]
        for other in keys[1:]:
            parent[find(other)] = find(keys[0])

    owner = {}
    sums = {}
    for face in source.faces:
        root = find(key_of(face.verts[0]))
        center = frames.matrix_world @ face.calc_center_median()
        total, count = sums.get(root, (Vector(), 0))
        sums[root] = (total + center, count + 1)
    # A frame without a leaf (an open doorway) is far from every door: group those by proximity
    extras = []
    for root, (total, count) in sums.items():
        center = total / count
        name = min(centers, key=lambda n: (centers[n] - center).length)
        if (centers[name] - center).length > FRAME_DOOR_RADIUS:
            group = next((g for g in extras if (g[0] - center).length < FRAME_DOOR_RADIUS), None)
            if group is None:
                group = (center, f"extra{len(extras)}")
                extras.append(group)
            name = group[1]
        owner[root] = name
    face_owner = [owner[find(key_of(f.verts[0]))] for f in source.faces]
    source.free()

    for door_name in [*centers, *(g[1] for g in extras)]:
        keep = [i for i, name in enumerate(face_owner) if name == door_name]
        if not keep:
            continue
        mesh = frames.data.copy()
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bm.faces.ensure_lookup_table()
        kept = set(keep)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.index not in kept], context="FACES")
        bm.to_mesh(mesh)
        bm.free()
        piece = bpy.data.objects.new(f"door_frame_{door_name.removeprefix('DOOR_')}", mesh)
        piece.matrix_world = frames.matrix_world
        for collection in frames.users_collection:
            collection.objects.link(piece)
        print(f"{piece.name}: {len(keep)} faces")
    bpy.data.objects.remove(frames)


def set_doors_and_spawns():
    OBJECTS["DOOR_buanderie"].name = "DOOR_bedroom"
    OBJECTS["DOOR_desk"].name = "DOOR_bathroom"
    upstairs_door = OBJECTS["DOOR_spawn"]
    upstairs_door.name = "DOOR_upstairsBedroom"
    # The V1 leaf sits 11 cm into the opening, pinching the player against
    # the right jamb. Reuse the hinge alignment playtested in PR #45.
    upstairs_door.location = (3.53, -2.645, UPPER_Z)
    OBJECTS["DOOR_chambreNurse"].location.y = 3.32
    for name in ("upstairsBedroom", "chambreNurse"):
        door = OBJECTS[f"DOOR_{name}"]
        template = OBJECTS["COL_door_bedroom"]
        collider = template.copy()
        collider.name = f"COL_door_{name}"
        HELPERS.objects.link(collider)
        collider.parent = door
        collider.matrix_parent_inverse = template.matrix_parent_inverse.copy()
        collider.matrix_basis = template.matrix_basis.copy()

    OBJECTS["SPAWN_player"].location = (2.65, -4.90, UPPER_Z)
    for name, pos in {
        "WP_bedroom_01": (-4.43, 3.92, 0),
        "WP_hall_02": (-3.09, 2.68, 0),
        "WP_passage_01": (-2.19, 3.12, 0),
        "WP_bathroom_01": (.85, 4.27, 0),
        "WP_pantry_01": (2.91, -1.09, 0),
        "WP_door_pantry_a": (2.91, -1.42, 0),
    }.items():
        OBJECTS[name].location = pos
    # Preserve the passage past the mannequin next to the pantry doorway.
    OBJECTS["COL_mannequin.003"].location += Vector((.57, -.09, 0))
    bed = OBJECTS["COL_lit"]
    eye_x, eye_y = 1.45, -5.27
    inv = bed.matrix_world.inverted()
    hit, surface, *_ = bed.ray_cast(
        inv @ Vector((eye_x, eye_y, 6)),
        (inv.to_3x3() @ Vector((0, 0, -1))).normalized(),
    )
    if not hit:
        raise ValueError("Wake-up pose misses the upstairs bed")
    wake = OBJECTS["SPAWN_wakeup"]
    wake.location = (eye_x, eye_y, (bed.matrix_world @ surface).z + .06)
    door = OBJECTS["DOOR_upstairsBedroom"].location
    wake.rotation_euler = (0, 0, math.atan2(eye_x - door.x, door.y - eye_y))
    OBJECTS["SPAWN_player"].rotation_euler = wake.rotation_euler
    wake["door"] = "upstairsBedroom"
    marker("ACOUSTIC_stairsLower", (4.65, 1.53, 1.10))
    marker("ACOUSTIC_stairsUpper", (4.43, 5.57, 3.80))


def set_title_camera():
    # The title menu's backdrop: the living room at the doll's eye level, from beside the
    # armchair by the arch towards the sofa and the far corner, the TV and its glow just out of
    # the frame. An empty faces its local +Y, which the glTF exporter turns into three.js -Z,
    # the camera's forward
    eye, target = Vector((-1.6, -1.15, 1.05)), Vector((-5.0, -4.35, 1.0))
    view = target - eye
    camera = marker("TITLE_camera", eye)
    camera.rotation_euler = (
        math.atan2(view.z, view.xy.length), 0, math.atan2(-view.x, view.y)
    )


def set_upstairs():
    upper = OBJECTS["floor.001"]
    reverse_faces(upper)
    floor("FLOOR_upstairs", [
        [upper.matrix_world @ upper.data.vertices[i].co for i in p.vertices]
        for p in upper.data.polygons if p.normal.z > .99
    ])
    sections = [(1.74, 0), (4.83, 3.05), (5.16, UPPER_Z), (5.98, UPPER_Z)]
    floor("FLOOR_mainStairs", [
        [(4.06, y, z), (5.47, y, z), (5.47, next_y, next_z), (4.06, next_y, next_z)]
        for (y, z), (next_y, next_z) in zip(sections, sections[1:])
    ])
    floor("FLOOR_stairsLanding", [quad(3.84, 5.47, 5.16, 5.98, UPPER_Z)])
    remove("COL_stairs")
    box("COL_stairs", (3.91, 1.66, 0), (5.54, 6.02, 3.78))["nannyOnly"] = True
    # Stop players from stepping off the raised staircase. The bottom of
    # this rail leaves the ground-floor approach to the cellar unobstructed.
    box("COL_stairs_westRail", (3.87, 1.78, 0), (4.06, 3.35, 4.66))
    box("COL_stairs_westRailUpper", (3.87, 3.35, 1.41), (4.06, 5.21, 4.66))
    box("COL_stairs_eastRail", (5.43, 1.70, 0), (5.56, 6.04, 5.80))
    for suffix, x0, x1, y0, y1 in [
        ("west", -5.49, -5.41, -6, 6), ("east", 5.47, 5.55, -6, 6),
        ("front", -5.49, 5.55, -6, -5.93), ("back", -5.49, 5.55, 5.97, 6.04),
        ("bedroomWest", .49, .56, -5.97, -2.65),
        ("bedroomSouthLeft", -5.48, 3.51, -2.68, -2.61),
        ("bedroomSouthRight", 4.31, 5.48, -2.68, -2.61),
        ("hallNorthLeft", -5.48, .45, -.91, -.84),
        ("hallNorthRight", 1.25, 5.48, -.91, -.84),
        ("hallEast", 2.37, 2.44, -.91, 2.97),
        ("stairsSouth", 2.37, 5.48, 2.90, 2.97),
        ("studioNorth", -.78, -.71, -.87, 3.30),
        ("studioSouth", -.78, -.71, 4.19, 6.04),
    ]:
        box(f"COL_upperWall_{suffix}", (x0, y0, UPPER_Z), (x1, y1, 5.85))


def open_hatch_lid():
    hatch = OBJECTS["trapdoor"]
    bm = bmesh.new()
    bm.from_mesh(hatch.data)
    world = hatch.matrix_world
    pivot = Vector((0, 5.245, .12))
    transform = world.inverted() @ Matrix.Translation(pivot) @ Matrix.Rotation(
        math.radians(-60), 4, "X"
    ) @ Matrix.Translation(-pivot) @ world
    unvisited = set(bm.verts)
    while unvisited:
        pending = [unvisited.pop()]
        component = []
        while pending:
            vertex = pending.pop()
            component.append(vertex)
            for edge in vertex.link_edges:
                neighbor = edge.other_vert(vertex)
                if neighbor in unvisited:
                    unvisited.remove(neighbor)
                    pending.append(neighbor)
        # Scanned lid and its fittings rise above the flat frame and hinges.
        if max((world @ v.co).z for v in component) > .19:
            for vertex in component:
                vertex.co = transform @ vertex.co
    bm.normal_update()
    bm.to_mesh(hatch.data)
    bm.free()


def set_cellar():
    remove("COL_trapdoor")
    open_hatch_lid()
    # The concrete wall shell supplies the enclosed play space. The alternate
    # wall mesh overlaps it and extends beyond the cellar floor.
    remove("walls.003")
    OBJECTS["Toit"].name = "CEILING_cellar"
    reverse_faces(OBJECTS["floor.003"])
    floor("FLOOR_cellar", [quad(-.76, 5.56, .06, 6.01, CELLAR_Z)])
    x0, x1, y0, y1 = HATCH
    remove("FLOOR_house")
    reverse_faces(OBJECTS["floor"])
    floor("FLOOR_house", [quad(*rect, 0) for rect in (
        (-5.55, x0, -6, 6), (x1, 5.55, -6, 6),
        (x0, x1, -6, y0), (x0, x1, y1, 6),
    )])
    for name, lo, hi in (
        ("West", (-.82, .02), (-.70, 6.08)),
        ("East", (5.50, .02), (5.62, 6.08)),
        ("South", (-.82, .00), (5.62, .12)),
        ("North", (-.82, 5.95), (5.62, 6.07)),
    ):
        box(f"COL_cellarWall{name}", (*lo, CELLAR_Z), (*hi, -.28))
    # Keep ordinary movement and the nanny out of the shaft. The player ladder
    # follows the authored route through the opening.
    box("COL_cellarHatch", (x0, y0, -.18), (x1, y1, .10))["acousticMaterial"] = "none"
    marker("LADDER_cellarTop", (3.34, 4.70, 0))
    marker("LADDER_cellarUpperRung", (4.43, 4.72, 0))
    marker("LADDER_cellarLowerRung", (3.49, 4.72, CELLAR_Z))
    marker("LADDER_cellarBottom", (2.95, 4.72, CELLAR_Z))

    remove("KEY_exit")
    key = OBJECTS["KEY"]
    key.name = "KEY_exit"
    center = sum((Vector(v) for v in key.bound_box), Vector()) / 8
    key.data.transform(Matrix.Translation(-center))
    key.location = key.matrix_world @ center
    key.scale *= 1.4
    key.location.z += .01
    brass = key.data.materials[0].copy()
    brass.name = "Exit key brass"
    key.data.materials[0] = brass
    shader = next(node for node in brass.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    shader.inputs["Emission Color"].default_value = (1, .61, .19, 1)
    shader.inputs["Emission Strength"].default_value = .38


def prepare_furniture():
    scene = bpy.context.scene
    bpy.context.view_layer.update()
    for obj in list(scene.objects):
        if obj.type != "MESH" or not obj.name.startswith("COL_") or HELPERS in obj.users_collection:
            continue
        name = obj.name
        corners = [Vector(v) for v in obj.bound_box]
        matrix = obj.matrix_world.copy()
        obj.name = name.removeprefix("COL_") + "_decor"
        if name == "COL_echelle":
            continue
        if abs(matrix.to_3x3().col[2].normalized().z) < .999:
            corners = [matrix @ v for v in corners]
            matrix = Matrix.Identity(4)
        lo = tuple(min(v[i] for v in corners) for i in range(3))
        hi = tuple(max(v[i] for v in corners) for i in range(3))
        box(name, lo, hi, matrix)

    for obj in scene.objects:
        if obj.type != "MESH" or obj.name.startswith(("COL_", "FLOOR_", "TRIGGER_")):
            continue
        materials = obj.data.materials
        if any(m and (m.name.startswith("tripo_") or m.name == "df746ada_ca47_42c9_aa2c_49bd5d068188")
               for m in materials):
            obj.modifiers.new("Cabinet mesh reduction", "DECIMATE").ratio = .32
        if obj.name == "stairs":
            continue
        if bpy.data.collections["CAVE"] in obj.users_collection:
            obj["debugFloor"] = "cellar"
        else:
            base = min((obj.matrix_world @ Vector(v)).z for v in obj.bound_box)
            obj["debugFloor"] = "upper" if base >= 2.78 and obj.name != "CEILING_house" else "ground"


def deduplicate_images():
    by_content = {}
    for image in list(bpy.data.images):
        packed = image.packed_file
        if not packed:
            continue
        key = (hashlib.sha256(packed.data).digest(), image.colorspace_settings.name,
               image.alpha_mode)
        duplicate = by_content.get(key)
        if duplicate is None:
            by_content[key] = image
        else:
            image.user_remap(duplicate)
            bpy.data.images.remove(image)


# Largest dimension of the objects using a texture (m) -> its maximum size (px). The props' 2048 px
# atlases cost 16 MB of GPU memory each once decoded, for detail a 1.1 m tall doll can't see
TEXTURE_LIMITS = ((0.5, 512), (2.5, 1024))
# Seen in the doll's hand, right in front of the camera
TEXTURE_CLOSE_UPS = ("KEY_",)
IMAGE_EXTENSIONS = {"WEBP": "webp", "JPEG": "jpg", "PNG": "png"}


def texture_limit(users):
    if any(obj.name.startswith(TEXTURE_CLOSE_UPS) for obj in users):
        return 1024
    size = max(max(obj.dimensions) for obj in users)
    for max_size, limit in TEXTURE_LIMITS:
        if size <= max_size:
            return limit
    return None


def downscale_textures():
    users = {}
    for obj in OBJECTS:
        if obj.type != "MESH":
            continue
        for slot in obj.material_slots:
            if not slot.material or not slot.material.use_nodes:
                continue
            for node in slot.material.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image:
                    users.setdefault(node.image.name, set()).add(obj)
    folder = Path(tempfile.mkdtemp())
    for name, objects in users.items():
        image = bpy.data.images[name]
        limit = texture_limit(objects)
        extension = IMAGE_EXTENSIONS.get(image.file_format)
        width, height = image.size
        if limit is None or extension is None or max(width, height) <= limit:
            continue
        scale = limit / max(width, height)
        image.scale(max(1, round(width * scale)), max(1, round(height * scale)))
        # Packing a scaled image would store it as PNG, several times heavier than the source
        path = folder / f"{len(list(folder.iterdir()))}.{extension}"
        image.save(filepath=str(path), quality=90)
        resized = bpy.data.images.load(str(path))
        resized.colorspace_settings.name = image.colorspace_settings.name
        resized.alpha_mode = image.alpha_mode
        image.user_remap(resized)
        bpy.data.images.remove(image)
        resized.name = name
        resized.pack()


def set_lights():
    for obj in MARKERS.objects:
        if obj.name.startswith("LIGHT_"):
            obj["castShadow"] = obj.name == "LIGHT_salon_lustre"


def set_audio():
    # Each sound (sounds.ts) plays from the centre of its object: the radio on the upstairs
    # bedroom wardrobe, the wall clock and the living room TV (renamed by prepare_furniture())
    for obj_name, sound_name in (
        ("Radio", "radio"),
        ("horlogeMural_decor", "clock"),
        ("tele_decor", "tv"),
    ):
        obj = OBJECTS[obj_name]
        corners = [obj.matrix_world @ Vector(v) for v in obj.bound_box]
        sound = marker(f"AUDIO_{sound_name}", sum(corners, Vector()) / 8)
        sound["sound"] = sound_name
        sound["volume"] = 1.0


def main():
    blend_path, glb_path = map(lambda arg: str(Path(arg).resolve()),
                               sys.argv[sys.argv.index("--") + 1:])
    if blend_path == bpy.data.filepath:
        raise ValueError("Choose a separate output .blend")
    clear_utility_doorway()
    split_door_frames()
    set_doors_and_spawns()
    set_title_camera()
    set_upstairs()
    set_cellar()
    prepare_furniture()
    set_lights()
    set_audio()
    deduplicate_images()
    downscale_textures()
    bpy.context.view_layer.update()
    OBJECTS["CEILING_house"].hide_set(False)
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=blend_path, copy=True)
    bpy.ops.export_scene.gltf(
        filepath=glb_path, export_format="GLB", export_yup=True, export_apply=True,
        export_extras=True, export_lights=False, export_cameras=False,
        use_visible=False, export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )


if __name__ == "__main__":
    main()
