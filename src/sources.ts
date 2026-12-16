import type { Source } from "./Utils/Resources";

const sources = [
  { name: "house", type: "gltfModel", path: "/models/house.glb" },
  { name: "nanny", type: "gltfModel", path: "/models/nanny.glb" },
  {
    name: "screamerAtlas",
    type: "texture",
    path: "/images/senses/nanny-screamer.webp",
  },
] as const satisfies readonly Source[];

export default sources;
