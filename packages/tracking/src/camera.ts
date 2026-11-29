import { type Retargeted, Retargeter, type VisionResult } from "./retarget";
export class CameraInput {
  private worker: Worker | null = null;
  private stream: MediaStream | null = null;
  private animation = 0;
  private busy = false;
  private generation = 0;
  private cancelInitialization: (() => void) | null = null;
  private retargeter = new Retargeter();
  private lastVideoTime = -1;
  private lastSent = 0;
  fps = 15;
  swapHands = true;
  calibrate() {
    this.retargeter.calibrate();
  }
  async start(
    video: HTMLVideoElement,
    base: string,
    deviceId: string | undefined,
    onResult: (result: Retargeted) => void,
    onError: (message: string) => void,
  ): Promise<MediaStream> {
    this.stop();
    const generation = this.generation;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30 },
      },
      audio: false,
    });
    if (generation !== this.generation) {
      for (const track of stream.getTracks()) track.stop();
      throw new DOMException("摄像头启动已取消", "AbortError");
    }
    this.stream = stream;
    try {
      video.srcObject = stream;
      await video.play();
      if (generation !== this.generation) throw new DOMException("摄像头启动已取消", "AbortError");
      const worker = new Worker(new URL("./vision.worker.ts", import.meta.url));
      this.worker = worker;
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error("追踪初始化超时，请检查本地追踪资源")),
          45000,
        );
        this.cancelInitialization = () => {
          clearTimeout(timeout);
          reject(new DOMException("摄像头启动已取消", "AbortError"));
        };
        worker.onerror = (error) => {
          clearTimeout(timeout);
          reject(new Error(error.message));
        };
        worker.onmessage = (event: MessageEvent<{ type: string; message?: string }>) => {
          if (event.data.type === "ready") {
            clearTimeout(timeout);
            resolve();
          }
          if (event.data.type === "error") {
            clearTimeout(timeout);
            reject(new Error(event.data.message));
          }
        };
        worker.postMessage({ type: "init", base });
      });
      this.cancelInitialization = null;
      if (generation !== this.generation) throw new DOMException("摄像头启动已取消", "AbortError");
      worker.onerror = (error) => {
        this.stop();
        onError(error.message || "追踪 Worker 意外停止");
      };
      worker.onmessage = (
        event: MessageEvent<{ type: string; result: VisionResult; message: string }>,
      ) => {
        this.busy = false;
        if (generation !== this.generation) return;
        if (event.data.type === "result")
          onResult(this.retargeter.map(event.data.result, this.swapHands));
        else if (event.data.type === "error") {
          this.stop();
          onError(event.data.message);
        }
      };
      const tick = async (now: number) => {
        if (generation !== this.generation) return;
        this.animation = requestAnimationFrame(tick);
        if (
          this.busy ||
          video.readyState < 2 ||
          video.currentTime === this.lastVideoTime ||
          now - this.lastSent < 1000 / this.fps
        )
          return;
        this.busy = true;
        this.lastVideoTime = video.currentTime;
        this.lastSent = now;
        try {
          const bitmap = await createImageBitmap(video);
          if (generation !== this.generation) {
            bitmap.close();
            return;
          }
          worker.postMessage({ type: "frame", bitmap, timestamp: now }, [bitmap]);
        } catch (error) {
          this.busy = false;
          this.stop();
          onError(error instanceof Error ? error.message : "无法读取摄像头画面");
        }
      };
      this.retargeter.calibrate();
      this.animation = requestAnimationFrame(tick);
      return stream;
    } catch (error) {
      if (generation === this.generation) this.stop();
      video.srcObject = null;
      throw error;
    }
  }
  stop() {
    ++this.generation;
    this.cancelInitialization?.();
    this.cancelInitialization = null;
    cancelAnimationFrame(this.animation);
    this.worker?.terminate();
    this.worker = null;
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    this.busy = false;
    this.lastVideoTime = -1;
    this.lastSent = 0;
  }
}
