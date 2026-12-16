# Performance notes

Open questions and ideas to look at when we tune the game for the arcade cabinet. Nothing here is measured yet: check on the cabinet before acting.

## Light count (16/12)

- `house.glb` now keeps every `LIGHT_` empty of `HUSH_SceneFinalV1.blend`: 36 point lights (14 before), including 22 wall sconces and 2 easel lamps. `tools/blender/prepare_final_house.py` used to delete the lights missing from a fixed list.
- three.js loops over every point light in every lit fragment, whatever the distance, so the lighting cost of the whole house grows roughly with the light count (about 2.5 times more than before). Shadows are still limited to one light (`LIGHT_salon_lustre`), the most expensive part.
- Not measured: the effect on the cabinet's GPU is unknown.
- Plan:
  1. Measure the frame rate on the cabinet (or the weakest machine of the team), with and without the wall lights. A debug switch must not change the light count (a light at intensity 0 still costs): needs a way to remove them from the scene before the materials compile.
  2. If it is too slow, keep only a few sconces per room and fake the rest (halo sprite or emissive material on the model, no real light).
  3. Do not add or remove lights by distance at runtime: the light count is part of the shader key, so each change recompiles every lit material (see "Performance" in [CLAUDE.md](../CLAUDE.md)).
- The wall lights keep the values authored in the `.blend` (intensity 2, distance 6 m, no shadows), to be tuned in the lighting editor (`/#lights`), for example with a saved "sconce" light type.
