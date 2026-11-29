import type { DriveFrame, SceneSettings } from "@lumorax/shared";
import { type VRM, type VRMHumanBoneName, VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import {
  AmbientLight,
  DirectionalLight,
  Euler,
  HemisphereLight,
  LoadingManager,
  PerspectiveCamera,
  Quaternion,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export interface ModelInfo {
  expressions: string[];
  bones: string[];
}
const euler = new Euler();
const target = new Quaternion();
const identity = new Quaternion();

export class AvatarRenderer {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(35, 16 / 9, 0.01, 100);
  private vrm: VRM | null = null;
  private settings: SceneSettings;
  private drive: DriveFrame | null = null;
  private receivedAt = 0;
  private lastRender = 0;
  private lastTick = 0;
  private animation = 0;
  private disposed = false;
  private loadGeneration = 0;
  private gesture = "none";
  private gestureId = -1;
  private gestureAt = 0;
  private mouth = 0;
  private trackedBones = new Set<string>();
  private rest = new Map<string, Quaternion>();
  private observer: ResizeObserver;

  constructor(canvas: HTMLCanvasElement, settings: SceneSettings) {
    this.settings = settings;
    this.renderer = new WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
    });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    this.scene.add(new AmbientLight(0xffffff, 0.6));
    this.scene.add(new HemisphereLight(0xe8f2ff, 0x40404a, 2));
    const key = new DirectionalLight(0xfff1df, 2.5);
    key.position.set(1, 2, 3);
    this.scene.add(key);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
    this.animation = requestAnimationFrame(this.tick);
  }

  configure(settings: SceneSettings) {
    this.settings = settings;
    this.resize();
  }
  receive(frame: DriveFrame) {
    this.drive = frame;
    this.receivedAt = performance.now();
    for (const bone of Object.keys(frame.bones)) this.trackedBones.add(bone);
    if (frame.gestureId !== this.gestureId) {
      this.gestureId = frame.gestureId;
      this.gesture = frame.gesture ?? "none";
      this.gestureAt = performance.now();
    }
  }
  resetInput() {
    this.drive = null;
    this.receivedAt = 0;
    this.gesture = "none";
    this.gestureId = -1;
  }

  async load(url: string, onProgress: (percent: number) => void): Promise<ModelInfo | null> {
    const generation = ++this.loadGeneration;
    const response = await fetch(url);
    if (!response.ok) throw new Error("模型读取失败，请重新导入文件");
    const total = Number(response.headers.get("content-length"));
    let buffer: ArrayBuffer;
    if (response.body && total > 0) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        length += value.length;
        onProgress(Math.min(95, (length / total) * 95));
      }
      const data = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        data.set(chunk, offset);
        offset += chunk.length;
      }
      buffer = data.buffer;
    } else {
      buffer = await response.arrayBuffer();
      onProgress(70);
    }
    const manager = new LoadingManager();
    manager.setURLModifier((resource) => {
      if (resource.startsWith("blob:") || resource.startsWith("data:")) return resource;
      throw new Error("模型包含外部资源，请使用贴图已嵌入的 VRM 文件");
    });
    const loader = new GLTFLoader(manager);
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.parseAsync(buffer, "");
    const next = gltf.userData.vrm as VRM | undefined;
    if (next?.meta?.metaVersion !== "1") {
      if (next) VRMUtils.deepDispose(next.scene);
      else VRMUtils.deepDispose(gltf.scene);
      throw new Error("仅支持 VRM 1.0 模型");
    }
    if (generation !== this.loadGeneration || this.disposed) {
      VRMUtils.deepDispose(next.scene);
      return null;
    }
    const previous = this.vrm;
    this.vrm = next;
    this.rest.clear();
    this.trackedBones.clear();
    for (const [name, bone] of Object.entries(next.humanoid.normalizedHumanBones)) {
      this.rest.set(name, bone.node.quaternion.clone());
    }
    this.scene.add(next.scene);
    if (previous) {
      this.scene.remove(previous.scene);
      VRMUtils.deepDispose(previous.scene);
    }
    onProgress(100);
    return {
      expressions: Object.keys(next.expressionManager?.expressionMap ?? {}),
      bones: [...this.rest.keys()],
    };
  }
  clear() {
    ++this.loadGeneration;
    if (this.vrm) {
      this.scene.remove(this.vrm.scene);
      VRMUtils.deepDispose(this.vrm.scene);
      this.vrm = null;
    }
  }
  private resize() {
    if (this.disposed) return;
    const canvas = this.renderer.domElement;
    const width = Math.max(1, Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 1.5)));
    const height = Math.max(
      1,
      Math.round((width * this.settings.outputHeight) / this.settings.outputWidth),
    );
    if (canvas.width !== width || canvas.height !== height)
      this.renderer.setSize(width, height, false);
    this.camera.aspect = this.settings.outputWidth / this.settings.outputHeight;
    this.camera.updateProjectionMatrix();
  }
  private tick = (now: number) => {
    if (this.disposed) return;
    this.animation = requestAnimationFrame(this.tick);
    if (now - this.lastRender < 1000 / this.settings.fps - 1) return;
    const dt = Math.min((now - (this.lastTick || now)) / 1000, 0.1);
    this.lastTick = now;
    this.lastRender = now;
    const settings = this.settings;
    this.camera.position.set(0, settings.cameraTargetY, settings.cameraDistance);
    this.camera.lookAt(0, settings.cameraTargetY, 0);
    if (this.vrm) {
      const vrm = this.vrm;
      const fresh = now - this.receivedAt < 400;
      const frame = fresh ? this.drive : null;
      vrm.scene.position.fromArray(settings.modelPosition);
      vrm.scene.rotation.y = (settings.modelRotation * Math.PI) / 180;
      vrm.scene.scale.setScalar(settings.modelScale);
      const age = (now - this.gestureAt) / 1000;
      const gestureWeight =
        this.gesture !== "none" && age < 2.8 ? Math.min(1, age * 5, (2.8 - age) * 4) : 0;
      for (const [name, rest] of this.rest) {
        const bone = vrm.humanoid.getNormalizedBoneNode(name as VRMHumanBoneName);
        if (!bone) continue;
        target.copy(rest);
        if (name === "leftUpperArm") target.setFromEuler(euler.set(0, 0, -1.15));
        if (name === "rightUpperArm") target.setFromEuler(euler.set(0, 0, 1.15));
        if (name === "chest") target.setFromEuler(euler.set(Math.sin(now / 1700) * 0.012, 0, 0));
        const tracked = frame?.bones[name];
        if (tracked) target.fromArray(tracked).normalize();
        if (gestureWeight > 0) {
          if (name === "rightUpperArm")
            target.slerp(identity.setFromEuler(euler.set(0.2, 0, -1.9)), gestureWeight);
          if (name === "rightLowerArm")
            target.slerp(identity.setFromEuler(euler.set(0, -0.8, -0.3)), gestureWeight);
          if (name === "rightHand")
            target.slerp(
              identity.setFromEuler(euler.set(0, 0, Math.sin(age * 13) * 0.4)),
              gestureWeight,
            );
          if (this.gesture === "greet" && name === "leftUpperArm")
            target.slerp(identity.setFromEuler(euler.set(0, 0, 1.6)), gestureWeight);
        }
        bone.quaternion.slerp(target, 1 - Math.exp(-dt / 0.09));
      }
      this.mouth += ((frame?.mouth ?? 0) - this.mouth) * (1 - Math.exp(-dt / 0.04));
      const expression = vrm.expressionManager;
      if (expression) {
        for (const key of Object.keys(expression.expressionMap)) expression.setValue(key, 0);
        for (const [name, value] of Object.entries(frame?.expressions ?? {}))
          expression.setValue(name, value ?? 0);
        expression.setValue("aa", this.mouth);
        if (frame?.expressions.blink === undefined && frame?.expressions.blinkLeft === undefined) {
          const phase = (now / 1000) % 4.3;
          expression.setValue("blink", phase < 0.16 ? Math.sin((phase / 0.16) * Math.PI) : 0);
        }
      }
      vrm.update(dt);
    }
    this.renderer.render(this.scene, this.camera);
  };
  dispose() {
    this.disposed = true;
    ++this.loadGeneration;
    cancelAnimationFrame(this.animation);
    this.observer.disconnect();
    this.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
