import type { Asset, DriveFrame, ProjectState, SceneSettings, ServerEvent } from "./protocol";

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const textOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === "string";
const vector = (value: unknown, length: number) =>
  Array.isArray(value) && value.length === length && value.every(finite);
const id = (value: unknown) =>
  typeof value === "string" && /^[0-9a-f-]{36}\.(vrm|png|jpg|webp)$/.test(value);
export function isAsset(value: unknown): value is Asset {
  if (!record(value)) return false;
  return (
    id(value.id) &&
    typeof value.name === "string" &&
    ["model", "background"].includes(String(value.kind)) &&
    typeof value.mime === "string" &&
    value.url === `/api/assets/${value.id}` &&
    (value.width === null || finite(value.width)) &&
    (value.height === null || finite(value.height)) &&
    textOrNull(value.author) &&
    textOrNull(value.license)
  );
}
function isSettings(value: unknown): value is SceneSettings {
  if (!record(value)) return false;
  const numbers = [
    "backgroundScale",
    "modelRotation",
    "modelScale",
    "cameraDistance",
    "cameraTargetY",
    "outputWidth",
    "outputHeight",
    "fps",
    "noiseGate",
    "micSensitivity",
    "mouthAttack",
    "mouthRelease",
    "trackingFps",
  ];
  return (
    numbers.every((key) => finite(value[key])) &&
    textOrNull(value.modelId) &&
    textOrNull(value.backgroundId) &&
    ["transparent", "color", "image"].includes(String(value.backgroundMode)) &&
    ["contain", "cover"].includes(String(value.backgroundFit)) &&
    typeof value.outputBackground === "boolean" &&
    typeof value.cameraMirrored === "boolean" &&
    typeof value.swapHandLabels === "boolean" &&
    typeof value.microphoneDeviceId === "string" &&
    typeof value.cameraDeviceId === "string" &&
    typeof value.backgroundColor === "string" &&
    /^#[0-9a-f]{6}$/i.test(value.backgroundColor) &&
    ["microphone", "camera"].includes(String(value.mouthSource)) &&
    vector(value.modelPosition, 3) &&
    vector(value.backgroundOffset, 2)
  );
}
export function isProject(value: unknown): value is ProjectState {
  return (
    record(value) &&
    value.version === 1 &&
    isSettings(value.settings) &&
    Array.isArray(value.assets) &&
    value.assets.every(isAsset)
  );
}
function isDriveFrame(frame: unknown): frame is DriveFrame {
  return (
    record(frame) &&
    frame.version === 1 &&
    typeof frame.sessionId === "string" &&
    finite(frame.sequence) &&
    Number.isInteger(frame.sequence) &&
    frame.sequence >= 0 &&
    finite(frame.timestamp) &&
    finite(frame.mouth) &&
    frame.mouth >= 0 &&
    frame.mouth <= 1 &&
    finite(frame.gestureId) &&
    textOrNull(frame.gesture) &&
    record(frame.expressions) &&
    Object.keys(frame.expressions).length <= 32 &&
    Object.values(frame.expressions).every((v) => finite(v) && v >= 0 && v <= 1) &&
    record(frame.bones) &&
    Object.keys(frame.bones).length <= 64 &&
    Object.values(frame.bones).every((v) => vector(v, 4))
  );
}
export function parseServerEvent(value: unknown): ServerEvent {
  if (record(value)) {
    if (value.type === "snapshot" && isProject(value.data))
      return { type: "snapshot", data: value.data };
    if (value.type === "controller" && textOrNull(value.data))
      return { type: "controller", data: value.data };
    if (value.type === "error" && typeof value.data === "string")
      return { type: "error", data: value.data };
    if (value.type === "authenticated") return { type: "authenticated" };
    if (value.type === "frame" && isDriveFrame(value.data))
      return { type: "frame", data: value.data };
  }
  throw new Error("服务消息结构或协议版本无效");
}
