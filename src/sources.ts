import type { Source } from "./Utils/Resources";

const sources = [
  { name: "testWorld", type: "gltfModel", path: "/models/test_world.glb" },
] as const satisfies readonly Source[];

export default sources;
