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

## Optimisation pass (16/12)

Measured with a headless Chromium (SwiftShader, CPU rendering, 960×540) on 28 views (each room of `src/Lighting/rooms.ts`, facing both ways). SwiftShader times are only comparable with each other, not with a GPU.

| | Before | After |
| --- | --- | --- |
| Frame time, sum of 28 views | 20.6–22.0 s | 14.2 s (about −35 %) |
| Draw calls per frame (average) | 283 | 55 |
| Triangles per frame (average) | 813k | 150k |
| Real point lights | 38 | 16 + the shadow caster |
| Decoded texture memory (estimate) | 1.6 GB | 0.54 GB |
| `house.glb` | 32.2 MB | 26.5 MB |

Visual check: screenshots before/after (film grain off) differ by 2.4/255 on average; the largest change is the upper hall (9/255, a close wall slightly darker).

- **Light pool** (`HouseLights`): see CLAUDE.md. Lamps far from the view no longer cost every pixel.
- **Static shadow map**: the salon chandelier's shadow pass rendered the scene 6 times every frame (213 of the 283 draw calls). It is now redrawn only when the nanny, a door or a key moves in its range.
- **Floor culling** (`FloorVisibility`): other floors are not drawn, except next to the stairs or the cellar ladder.
- **Textures** (`prepare_final_house.py`, `downscale_textures`): textures of objects up to 0.5 m are capped at 512 px, up to 2.5 m at 1024 px (keys stay at 1024, seen in the hand). Walls, floors, ceilings, stairs and doors keep their size.

Not done yet:

- Pixel ratio: a Retina Mac renders at 2, four times the pixels of the cabinet's screen at 1, through the 4× multisampled half-float target. If a Mac still lags, lower "Performance > max pixel ratio" to 1.5 to compare.
- KTX2 textures (GPU-compressed, about 4 times less memory again): needs `KTX2Loader` and the basis transcoder in `public/`, and the `toktx` tool to convert.
- Draw calls: most props have their own material (87 materials), so merging by material barely helps; an atlas would.
- Measure on the cabinet itself.
