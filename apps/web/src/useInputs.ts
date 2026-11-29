import type { SceneSettings } from "@lumorax/shared";
import { CameraInput, MicrophoneInput, type Retargeted } from "@lumorax/tracking";
import { useEffect, useRef, useState } from "react";
import { type Connection, isDesktop, isOutput } from "./connection";

export function useInputs(
  connection: Connection | null,
  settings: SceneSettings | undefined,
  active: boolean,
  onError: (message: string) => void,
) {
  const microphone = useRef(new MicrophoneInput());
  const camera = useRef(new CameraInput());
  const video = useRef<HTMLVideoElement>(null);
  const [micOn, setMicOn] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [micBusy, setMicBusy] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const micId = settings?.microphoneDeviceId ?? "";
  const cameraId = settings?.cameraDeviceId ?? "";
  const [level, setLevel] = useState(0);
  const [trackingStatus, setTrackingStatus] = useState("追踪已关闭");
  const vision = useRef<{ result: Retargeted; time: number } | null>(null);
  const expression = useRef("neutral");
  const gesture = useRef<{ name: string | null; id: number }>({ name: null, id: 0 });
  const currentSettings = useRef(settings);
  currentSettings.current = settings;
  const activeRef = useRef(active);
  activeRef.current = active;
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const refreshDevices = async () => {
    if (!navigator.mediaDevices) return;
    try {
      setDevices(await navigator.mediaDevices.enumerateDevices());
    } catch (error) {
      errorRef.current(`无法读取设备列表：${String(error)}`);
    }
  };
  const stopMic = () => {
    microphone.current.stop();
    setMicOn(false);
    setMicBusy(false);
    setLevel(0);
  };
  const stopCamera = () => {
    camera.current.stop();
    vision.current = null;
    if (video.current) video.current.srcObject = null;
    setCameraOn(false);
    setCameraBusy(false);
    setTrackingStatus("追踪已关闭");
  };
  useEffect(() => {
    if (isOutput) return;
    void refreshDevices();
    navigator.mediaDevices?.addEventListener("devicechange", refreshDevices);
    return () => {
      navigator.mediaDevices?.removeEventListener("devicechange", refreshDevices);
      microphone.current.stop();
      camera.current.stop();
    };
  }, []);
  useEffect(() => {
    if (!active) {
      stopMic();
      stopCamera();
    }
  }, [active]);
  useEffect(() => {
    if (!connection || !active) return;
    let sequence = 0;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      const config = currentSettings.current;
      if (!config) return;
      camera.current.fps = config.trackingFps;
      camera.current.swapHands = config.swapHandLabels;
      const sample = microphone.current.sample(
        dt,
        config.noiseGate,
        config.micSensitivity,
        config.mouthAttack,
        config.mouthRelease,
      );
      setLevel(sample.rms);
      const recent =
        vision.current && now - vision.current.time < 500 ? vision.current.result : null;
      const expressions: Record<string, number> = { ...recent?.expressions };
      if (expression.current !== "neutral") expressions[expression.current] = 1;
      connection.frame({
        version: 1,
        sessionId: connection.controllerId,
        sequence: ++sequence,
        timestamp: Date.now(),
        mouth: config.mouthSource === "camera" ? (recent?.mouth ?? 0) : sample.mouth,
        expressions,
        bones: recent?.bones ?? {},
        gesture: gesture.current.name,
        gestureId: gesture.current.id,
      });
    }, 1000 / 30);
    return () => clearInterval(timer);
  }, [connection, active]);
  const toggleMic = async () => {
    if (micOn || micBusy) {
      stopMic();
      return;
    }
    if (!navigator.mediaDevices) {
      onError("当前环境无法访问麦克风，请使用本地地址或受支持的浏览器");
      return;
    }
    setMicBusy(true);
    try {
      const stream = await microphone.current.start(micId || undefined);
      if (!activeRef.current) {
        stopMic();
        return;
      }
      for (const track of stream.getTracks())
        track.onended = () => {
          stopMic();
          errorRef.current("麦克风已断开，请重新选择设备");
        };
      setMicOn(true);
      await refreshDevices();
    } catch (error) {
      onError(`麦克风启动失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setMicBusy(false);
    }
  };
  const toggleCamera = async () => {
    if (cameraOn || cameraBusy) {
      stopCamera();
      return;
    }
    if (!video.current || !connection) return;
    if (!navigator.mediaDevices || typeof createImageBitmap === "undefined") {
      onError("当前 WebView 缺少摄像头追踪能力，请尝试 Chrome 控制面板");
      return;
    }
    setCameraBusy(true);
    setTrackingStatus("正在加载本地追踪资源");
    try {
      const stream = await camera.current.start(
        video.current,
        isDesktop
          ? new URL("/tracking", location.href).href
          : `${connection.info.baseUrl}/tracking`,
        cameraId || undefined,
        (result) => {
          vision.current = { result, time: performance.now() };
          setTrackingStatus(
            `脸部 ${result.face ? "已检测" : "未检测"} · 手 ${result.hands}/2 · 上半身 ${result.pose ? "已检测" : "未检测"}`,
          );
        },
        (message) => {
          stopCamera();
          errorRef.current(`摄像头追踪停止：${message}`);
        },
      );
      if (!activeRef.current) {
        stopCamera();
        return;
      }
      for (const track of stream.getTracks())
        track.onended = () => {
          stopCamera();
          errorRef.current("摄像头已断开，请重新选择设备");
        };
      setCameraOn(true);
      await refreshDevices();
    } catch (error) {
      stopCamera();
      if (error instanceof DOMException && error.name === "AbortError") return;
      onError(`摄像头启动失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setCameraBusy(false);
    }
  };
  return {
    video,
    devices,
    micId,
    cameraId,
    stopMic,
    stopCamera,
    micOn,
    cameraOn,
    micBusy,
    cameraBusy,
    level,
    trackingStatus,
    toggleMic,
    toggleCamera,
    calibrate: () => camera.current.calibrate(),
    setExpression: (name: string) => {
      expression.current = name;
    },
    triggerGesture: (name: string) => {
      gesture.current = { name, id: gesture.current.id + 1 };
    },
  };
}
