import { AvatarRenderer, type ModelInfo } from "@lumorax/avatar";
import type { Asset, DriveFrame, SceneSettings } from "@lumorax/shared";
import { CircleUserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface StageHandle {
  receive: (frame: DriveFrame) => void;
  reset: () => void;
}
interface Props {
  baseUrl: string;
  settings: SceneSettings;
  assets: Asset[];
  output: boolean;
  handle: { current: StageHandle | null };
  onInfo?: (info: ModelInfo | null) => void;
  onError: (message: string) => void;
}
export function Stage({ baseUrl, settings, assets, output, handle, onInfo, onError }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<AvatarRenderer | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [background, setBackground] = useState<Asset | null>(null);
  const [modelLoaded, setModelLoaded] = useState(false);
  const model = assets.find((asset) => asset.id === settings.modelId);
  const requestedBackground = assets.find((asset) => asset.id === settings.backgroundId);
  const selectedModelId = model?.id;
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const infoRef = useRef(onInfo);
  infoRef.current = onInfo;
  useEffect(() => {
    if (!canvas.current) return;
    try {
      const avatar = new AvatarRenderer(canvas.current, settings);
      renderer.current = avatar;
      handle.current = {
        receive: (frame) => avatar.receive(frame),
        reset: () => avatar.resetInput(),
      };
      return () => {
        handle.current = null;
        renderer.current = null;
        avatar.dispose();
      };
    } catch (error) {
      errorRef.current(`渲染初始化失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }, []);
  useEffect(() => {
    renderer.current?.configure(settings);
  }, [settings]);
  useEffect(() => {
    const avatar = renderer.current;
    if (!avatar) return;
    if (!model) {
      avatar.clear();
      setModelLoaded(false);
      infoRef.current?.(null);
      return;
    }
    let cancelled = false;
    setProgress(0);
    void avatar
      .load(`${baseUrl}${model.url}`, (value) => {
        if (!cancelled) setProgress(value);
      })
      .then((info) => {
        if (!cancelled && info) {
          setModelLoaded(true);
          infoRef.current?.(info);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled)
          errorRef.current(
            `模型加载失败：${error instanceof Error ? error.message : String(error)}`,
          );
      })
      .finally(() => {
        if (!cancelled) setProgress(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedModelId, baseUrl]);
  useEffect(() => {
    if (!requestedBackground) {
      setBackground(null);
      return;
    }
    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (!cancelled) setBackground(requestedBackground);
    };
    image.onerror = () => {
      if (!cancelled) {
        setBackground(null);
        errorRef.current("背景读取失败，已回退到透明输出，请重新导入");
      }
    };
    image.src = `${baseUrl}${requestedBackground.url}`;
    return () => {
      cancelled = true;
      image.onload = null;
      image.onerror = null;
    };
  }, [requestedBackground?.id, baseUrl]);
  const drawBackground = !output || settings.outputBackground;
  const imageVisible = drawBackground && settings.backgroundMode === "image" && background;
  return (
    <div
      className={cn("stage relative isolate w-full overflow-hidden", !output && "h-full")}
      style={{
        aspectRatio: `${settings.outputWidth}/${settings.outputHeight}`,
        width: output
          ? `min(100vw, ${(100 * settings.outputWidth) / settings.outputHeight}vh)`
          : undefined,
        backgroundColor:
          drawBackground && settings.backgroundMode === "color"
            ? settings.backgroundColor
            : "transparent",
      }}
    >
      {imageVisible && (
        <img
          className="scene-background pointer-events-none absolute inset-0 z-0 h-full w-full origin-center"
          src={`${baseUrl}${background.url}`}
          alt=""
          style={{
            objectFit: settings.backgroundFit,
            transform: `translate(${settings.backgroundOffset[0] * 100}%, ${settings.backgroundOffset[1] * 100}%) scale(${settings.backgroundScale})`,
          }}
        />
      )}
      <canvas
        className="absolute inset-0 z-10 block h-full w-full"
        ref={canvas}
        aria-label="虚拟角色画面"
      />
      {!output && !modelLoaded && progress === null && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2">
          <CircleUserRound
            aria-hidden="true"
            className="mb-3 size-12 text-muted-foreground"
            strokeWidth={1}
          />
          <p className="text-base">导入你的角色</p>
          <span className="text-xs text-muted-foreground">支持 VRM 1.0 · 模型仅保存在本机</span>
        </div>
      )}
      {!output && progress !== null && (
        <div className="absolute bottom-3 left-3 z-20 rounded-md bg-background/90 px-3 py-2 text-xs">
          加载角色 {Math.round(progress)}%
        </div>
      )}
    </div>
  );
}
