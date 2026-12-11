import type { Source } from "./Utils/Resources";

const sources = [
  { name: "house", type: "gltfModel", path: "/models/house.glb" },
] as const satisfies readonly Source[];

export default sources;
