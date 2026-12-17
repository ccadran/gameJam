// Converts every texture of a GLB to KTX2 (Basis Universal), kept compressed on the GPU.
// Usage: node tools/textures/compress_ktx2.mjs <input.glb> [output.glb]
// Needs `toktx` (KTX-Software 4.x) on the PATH.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeIO } from "@gltf-transform/core";
import {
  ALL_EXTENSIONS,
  EXTTextureWebP,
  KHRTextureBasisu,
} from "@gltf-transform/extensions";
import draco3d from "draco3dgltf";
import sharp from "sharp";

// Walls, floors, ceilings, stairs and doors keep 2048 px textures: they are seen up close
const UASTC_MIN_SIZE = 2048;

const COMMON = ["--t2", "--genmipmap", "--threads", "0"];
const UASTC = [
  "--encode",
  "uastc",
  "--uastc_quality",
  "2",
  "--uastc_rdo_l",
  "2",
  "--zcmp",
  "18",
];
const ETC1S = ["--encode", "etc1s", "--clevel", "2", "--qlevel", "128"];

const [input, output = input] = process.argv.slice(2);
if (!input) {
  console.error(
    "Usage: node tools/textures/compress_ktx2.mjs <input.glb> [output.glb]"
  );
  process.exit(1);
}

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    "draco3d.decoder": await draco3d.createDecoderModule(),
    "draco3d.encoder": await draco3d.createEncoderModule(),
  });

const document = await io.read(input);
const root = document.getRoot();

const colorTextures = new Set();
const normalTextures = new Set();
for (const material of root.listMaterials()) {
  colorTextures.add(material.getBaseColorTexture());
  colorTextures.add(material.getEmissiveTexture());
  normalTextures.add(material.getNormalTexture());
}

const powerOfTwo = (value) => 2 ** Math.round(Math.log2(value));

const folder = mkdtempSync(join(tmpdir(), "ktx2-"));
const before = { bytes: 0 };
const counts = { uastc: 0, etc1s: 0 };

try {
  for (const [index, texture] of root.listTextures().entries()) {
    const image = texture.getImage();
    if (!image || texture.getMimeType() === "image/ktx2") continue;
    before.bytes += image.byteLength;

    const { width, height } = await sharp(image).metadata();
    const png = join(folder, `${index}.png`);
    const ktx2 = join(folder, `${index}.ktx2`);
    await sharp(image)
      .resize(powerOfTwo(width), powerOfTwo(height), { fit: "fill" })
      .png()
      .toFile(png);

    const isNormal = normalTextures.has(texture);
    const isUastc = isNormal || Math.max(width, height) >= UASTC_MIN_SIZE;
    const transfer = colorTextures.has(texture) ? "srgb" : "linear";
    execFileSync("toktx", [
      ...COMMON,
      ...(isUastc ? UASTC : ETC1S),
      "--assign_oetf",
      transfer,
      ktx2,
      png,
    ]);
    counts[isUastc ? "uastc" : "etc1s"]++;

    texture
      .setImage(new Uint8Array(readFileSync(ktx2)))
      .setMimeType("image/ktx2");
    if (texture.getURI())
      texture.setURI(texture.getURI().replace(/\.\w+$/, ".ktx2"));
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}

document.createExtension(KHRTextureBasisu).setRequired(true);
const webp = root
  .listExtensionsUsed()
  .find((e) => e.extensionName === EXTTextureWebP.EXTENSION_NAME);
webp?.dispose();

writeFileSync(output, await io.writeBinary(document));
console.log(
  `${counts.uastc} UASTC + ${counts.etc1s} ETC1S textures, ` +
    `images ${(before.bytes / 1e6).toFixed(1)} MB -> GLB ${(readFileSync(output).byteLength / 1e6).toFixed(1)} MB`
);
