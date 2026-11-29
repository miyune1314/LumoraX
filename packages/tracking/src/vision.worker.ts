import {
  FaceLandmarker,
  FilesetResolver,
  HandLandmarker,
  PoseLandmarker,
} from "@mediapipe/tasks-vision";
import type { VisionResult } from "./retarget";

let face: FaceLandmarker | undefined;
let hands: HandLandmarker | undefined;
let pose: PoseLandmarker | undefined;
async function initialize(base: string) {
  const files = await FilesetResolver.forVisionTasks(`${base}/wasm`);
  // CPU also works in workers without OffscreenCanvas WebGL support.
  face = await FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: `${base}/face_landmarker.task`, delegate: "CPU" },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFaceBlendshapes: true,
  });
  hands = await HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: `${base}/hand_landmarker.task`, delegate: "CPU" },
    runningMode: "VIDEO",
    numHands: 2,
  });
  pose = await PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: `${base}/pose_landmarker_lite.task`, delegate: "CPU" },
    runningMode: "VIDEO",
    numPoses: 1,
  });
}
self.onmessage = async (
  event: MessageEvent<
    { type: "init"; base: string } | { type: "frame"; bitmap: ImageBitmap; timestamp: number }
  >,
) => {
  const message = event.data;
  if (message.type === "init") {
    try {
      await initialize(message.base);
      self.postMessage({ type: "ready" });
    } catch (error) {
      face?.close();
      hands?.close();
      pose?.close();
      self.postMessage({
        type: "error",
        message: `追踪初始化失败。请先运行 pnpm tracking:download，并检查浏览器兼容性。${error instanceof Error ? error.message : String(error)}`,
      });
    }
    return;
  }
  try {
    if (!face || !hands || !pose) throw new Error("追踪尚未初始化");
    const f = face.detectForVideo(message.bitmap, message.timestamp);
    const h = hands.detectForVideo(message.bitmap, message.timestamp);
    const p = pose.detectForVideo(message.bitmap, message.timestamp);
    const result: VisionResult = {
      face: f.faceLandmarks[0] ?? [],
      blendshapes: Object.fromEntries(
        (f.faceBlendshapes[0]?.categories ?? []).map((c) => [c.categoryName, c.score]),
      ),
      pose: p.worldLandmarks[0] ?? [],
      hands: h.worldLandmarks.map((points, i) => ({
        side: h.handedness[i]?.[0]?.categoryName ?? "",
        points,
      })),
    };
    self.postMessage({ type: "result", result });
  } catch (error) {
    self.postMessage({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    message.bitmap.close();
  }
};
