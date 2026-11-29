import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

// A plain geometric rig for import/render checks. It is never loaded as a user's avatar.
const directory = resolve(process.argv[2] || ".local/fixtures");
await mkdir(directory, { recursive: true });
const positions = [
  -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5,
  0.5, 0.5, -0.5, 0.5, -0.5, -0.5,
];
const indices = [
  0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 3, 2, 6, 3, 6, 5, 4, 7, 1, 4, 1, 0, 1, 7, 6, 1, 6, 2, 4, 0, 3,
  4, 3, 5,
];
const positionBytes = Buffer.from(new Float32Array(positions).buffer);
const indexBytes = Buffer.from(new Uint16Array(indices).buffer);
const morphBytes = Buffer.from(
  new Float32Array(positions.map((v, i) => (i % 3 === 1 ? v * 3 : 0))).buffer,
);
const binary = Buffer.concat([positionBytes, indexBytes, morphBytes]);
const materials = [
  {
    name: "body",
    pbrMetallicRoughness: {
      baseColorFactor: [0.26, 0.64, 0.49, 1],
      metallicFactor: 0,
      roughnessFactor: 0.9,
    },
  },
  {
    name: "face",
    pbrMetallicRoughness: {
      baseColorFactor: [0.8, 0.88, 0.82, 1],
      metallicFactor: 0,
      roughnessFactor: 0.9,
    },
  },
  {
    name: "detail",
    pbrMetallicRoughness: {
      baseColorFactor: [0.025, 0.055, 0.045, 1],
      metallicFactor: 0,
      roughnessFactor: 1,
    },
  },
];
const primitive = (material) => ({ attributes: { POSITION: 0 }, indices: 1, material });
const meshes = [0, 1, 2].map((material) => ({ primitives: [primitive(material)] }));
meshes.push({ primitives: [{ ...primitive(2), targets: [{ POSITION: 2 }] }], weights: [0] });
const nodes = [{ name: "Test rig", children: [] }];
const bones = {};
function bone(name, parent, translation) {
  const index = nodes.length;
  nodes.push({ name, translation, children: [] });
  nodes[parent].children.push(index);
  bones[name] = { node: index };
  return index;
}
function box(parent, translation, scale, mesh = 0) {
  const i = nodes.length;
  nodes.push({ name: "geometry", translation, scale, mesh });
  nodes[parent].children.push(i);
  return i;
}
const hips = bone("hips", 0, [0, 0.88, 0]);
box(hips, [0, 0, 0], [0.27, 0.17, 0.18]);
const spine = bone("spine", hips, [0, 0.15, 0]);
const chest = bone("chest", spine, [0, 0.17, 0]);
box(chest, [0, -0.07, 0], [0.38, 0.33, 0.2]);
const neck = bone("neck", chest, [0, 0.15, 0]);
const head = bone("head", neck, [0, 0.12, 0]);
box(head, [0, 0.035, 0], [0.28, 0.29, 0.25], 1);
box(head, [-0.07, 0.06, 0.13], [0.035, 0.035, 0.018], 2);
box(head, [0.07, 0.06, 0.13], [0.035, 0.035, 0.018], 2);
const mouth = box(head, [0, -0.035, 0.132], [0.085, 0.015, 0.018], 3);
for (const [side, sign] of [
  ["left", 1],
  ["right", -1],
]) {
  const shoulder = bone(`${side}Shoulder`, chest, [sign * 0.15, 0.1, 0]);
  const upper = bone(`${side}UpperArm`, shoulder, [sign * 0.08, 0, 0]);
  box(upper, [sign * 0.12, 0, 0], [0.25, 0.085, 0.085]);
  const lower = bone(`${side}LowerArm`, upper, [sign * 0.26, 0, 0]);
  box(lower, [sign * 0.1, 0, 0], [0.21, 0.065, 0.065]);
  const hand = bone(`${side}Hand`, lower, [sign * 0.22, 0, 0]);
  box(hand, [sign * 0.035, 0, 0], [0.08, 0.07, 0.04], 1);
  for (const [finger, j] of [
    ["Thumb", -2],
    ["Index", -1],
    ["Middle", 0],
    ["Ring", 1],
    ["Little", 2],
  ]) {
    let parent = hand;
    for (const segment of finger === "Thumb"
      ? ["Metacarpal", "Proximal", "Distal"]
      : ["Proximal", "Intermediate", "Distal"]) {
      parent = bone(`${side}${finger}${segment}`, parent, [sign * 0.025, 0, j * 0.007]);
      box(parent, [sign * 0.01, 0, 0], [0.025, 0.012, 0.012], 1);
    }
  }
  const thigh = bone(`${side}UpperLeg`, hips, [sign * 0.09, -0.07, 0]);
  box(thigh, [0, -0.18, 0], [0.105, 0.35, 0.12]);
  const calf = bone(`${side}LowerLeg`, thigh, [0, -0.38, 0]);
  box(calf, [0, -0.17, 0], [0.085, 0.34, 0.1]);
  const foot = bone(`${side}Foot`, calf, [0, -0.35, 0]);
  box(foot, [0, 0, 0.05], [0.1, 0.07, 0.19], 2);
}
const document = {
  asset: { version: "2.0", generator: "LumoraX test fixture" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes,
  meshes,
  materials,
  buffers: [{ byteLength: binary.length }],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: positionBytes.length },
    { buffer: 0, byteOffset: positionBytes.length, byteLength: indexBytes.length },
    {
      buffer: 0,
      byteOffset: positionBytes.length + indexBytes.length,
      byteLength: morphBytes.length,
    },
  ],
  accessors: [
    {
      bufferView: 0,
      componentType: 5126,
      count: 8,
      type: "VEC3",
      min: [-0.5, -0.5, -0.5],
      max: [0.5, 0.5, 0.5],
    },
    { bufferView: 1, componentType: 5123, count: indices.length, type: "SCALAR" },
    {
      bufferView: 2,
      componentType: 5126,
      count: 8,
      type: "VEC3",
      min: [0, -1.5, 0],
      max: [0, 1.5, 0],
    },
  ],
  extensionsUsed: ["VRMC_vrm"],
  extensions: {
    VRMC_vrm: {
      specVersion: "1.0",
      meta: {
        name: "LumoraX geometric test rig",
        version: "1",
        authors: ["ZakoDevTeam"],
        licenseUrl: "https://vrm.dev/licenses/1.0/",
        otherLicenseUrl: "https://opensource.org/license/mit",
        avatarPermission: "everyone",
        commercialUsage: "corporation",
        creditNotation: "unnecessary",
        allowRedistribution: true,
        modification: "allowModificationRedistribution",
      },
      humanoid: { humanBones: bones },
      expressions: {
        preset: {
          aa: { morphTargetBinds: [{ node: mouth, index: 0, weight: 1 }] },
          happy: {},
          sad: {},
          angry: {},
          relaxed: {},
          surprised: {},
          blink: {},
        },
      },
    },
  },
};
let json = Buffer.from(JSON.stringify(document));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
const header = Buffer.alloc(20);
header.write("glTF");
header.writeUInt32LE(2, 4);
header.writeUInt32LE(28 + json.length + binary.length, 8);
header.writeUInt32LE(json.length, 12);
header.writeUInt32LE(0x4e4f534a, 16);
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(binary.length);
binHeader.writeUInt32LE(0x004e4942, 4);
await writeFile(
  resolve(directory, "test-rig.vrm"),
  Buffer.concat([header, json, binHeader, binary]),
);
await writeFile(resolve(directory, "invalid.vrm"), "invalid model");
// The background fixture is a tiny PNG with a valid CRC, generated without external assets.
const { deflateSync } = await import("node:zlib");
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(tag, data) {
  const h = Buffer.alloc(4);
  h.writeUInt32BE(data.length);
  const content = Buffer.concat([Buffer.from(tag), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(content));
  return Buffer.concat([h, content, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(640);
ihdr.writeUInt32BE(360, 4);
ihdr[8] = 8;
ihdr[9] = 2;
const pixels = Buffer.alloc(360 * (640 * 3 + 1));
for (let y = 0; y < 360; y++)
  for (let x = 0; x < 640; x++) {
    const i = y * (640 * 3 + 1) + 1 + x * 3;
    pixels[i] = 32 + Math.floor(y / 6);
    pixels[i + 1] = 58 + Math.floor(x / 8);
    pixels[i + 2] = 90;
  }
await writeFile(
  resolve(directory, "background.png"),
  Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]),
);
console.log(`Generated test fixtures in ${directory}`);
