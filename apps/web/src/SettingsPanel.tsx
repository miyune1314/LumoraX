import type { ModelInfo } from "@lumorax/avatar";
import type { Asset, AssetKind, SceneSettings } from "@lumorax/shared";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { Range } from "./Range";
import type { useInputs } from "./useInputs";

export type SettingsTab = "model" | "background" | "input" | "output";
interface Props {
  tab: SettingsTab;
  title: string;
  active: boolean;
  busy: boolean;
  settings: SceneSettings;
  selectedModel: Asset | undefined;
  modelInfo: ModelInfo | null;
  models: Asset[];
  backgrounds: Asset[];
  choose: (kind: AssetKind) => void;
  assetList: (items: Asset[], selectedId: string | null) => ReactNode;
  update: (patch: Partial<SceneSettings>) => void;
  inputs: ReturnType<typeof useInputs>;
  obsUrl: string;
  copyOutput: () => Promise<void>;
}
export function SettingsPanel({
  tab,
  title,
  active,
  busy,
  settings,
  selectedModel,
  modelInfo,
  models,
  backgrounds,
  choose,
  assetList,
  update,
  inputs,
  obsUrl,
  copyOutput,
}: Props) {
  return (
    <aside className="min-w-0 border-t p-5 lg:max-h-[calc(100svh-94px)] lg:overflow-y-auto lg:border-t-0 lg:border-l lg:p-6">
      <h2 className="border-b pb-5 text-lg font-medium">{title}</h2>
      <fieldset className="min-w-0" disabled={!active || busy}>
        {tab === "model" && (
          <>
            <div className="space-y-4 border-b py-6 last:border-b-0">
              <h3 className="text-sm font-medium">角色模型</h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                导入 VRM 1.0 文件，或拖到窗口中。
              </p>
              <Button type="button" className="w-full" onClick={() => choose("model")}>
                {busy ? "正在导入…" : "+ 导入模型"}
              </Button>
              {assetList(models, settings.modelId)}
              {selectedModel && (
                <div className="space-y-1 break-all text-xs leading-relaxed text-muted-foreground">
                  {selectedModel.author && <p>作者：{selectedModel.author}</p>}
                  {selectedModel.license && <p>许可：{selectedModel.license}</p>}
                  <p>表情：{modelInfo?.expressions.join("、") || "未提供或尚未加载"}</p>
                </div>
              )}
            </div>
            <div className="space-y-4 border-b py-6 last:border-b-0">
              <h3 className="text-sm font-medium">构图</h3>
              <Range
                disabled={!active || busy}
                label="角色缩放"
                value={settings.modelScale}
                min={0.1}
                max={3}
                onChange={(modelScale) => update({ modelScale })}
              />
              <Range
                disabled={!active || busy}
                label="水平位置"
                value={settings.modelPosition[0]}
                min={-2}
                max={2}
                onChange={(x) =>
                  update({
                    modelPosition: [x, settings.modelPosition[1], settings.modelPosition[2]],
                  })
                }
              />
              <Range
                disabled={!active || busy}
                label="垂直位置"
                value={settings.modelPosition[1]}
                min={-2}
                max={2}
                onChange={(y) =>
                  update({
                    modelPosition: [settings.modelPosition[0], y, settings.modelPosition[2]],
                  })
                }
              />
              <Range
                disabled={!active || busy}
                label="角色朝向"
                value={settings.modelRotation}
                min={-180}
                max={180}
                step={1}
                suffix="°"
                onChange={(modelRotation) => update({ modelRotation })}
              />
              <Range
                disabled={!active || busy}
                label="镜头距离"
                value={settings.cameraDistance}
                min={0.5}
                max={8}
                onChange={(cameraDistance) => update({ cameraDistance })}
              />
              <Range
                disabled={!active || busy}
                label="镜头高度"
                value={settings.cameraTargetY}
                min={-1}
                max={3}
                onChange={(cameraTargetY) => update({ cameraTargetY })}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-ml-3 justify-start whitespace-normal text-xs text-muted-foreground"
                onClick={() =>
                  update({
                    modelPosition: [0, 0, 0],
                    modelRotation: 0,
                    modelScale: 1,
                    cameraDistance: 2.8,
                    cameraTargetY: 1,
                  })
                }
              >
                重置构图
              </Button>
            </div>
          </>
        )}
        {tab === "background" && (
          <>
            <div className="space-y-4 border-b py-6 last:border-b-0">
              <h3 className="text-sm font-medium">背景来源</h3>
              <fieldset
                className="flex gap-1 rounded-md border bg-muted/30 p-1"
                aria-label="背景来源"
              >
                {[
                  ["transparent", "透明"],
                  ["color", "纯色"],
                  ["image", "图片"],
                ].map(([mode, label]) => (
                  <Button
                    key={mode}
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={settings.backgroundMode === mode}
                    className={cn(
                      "flex-1 text-xs",
                      settings.backgroundMode === mode && "bg-accent text-accent-foreground",
                    )}
                    onClick={() =>
                      update({ backgroundMode: mode as SceneSettings["backgroundMode"] })
                    }
                  >
                    {label}
                  </Button>
                ))}
              </fieldset>
              {settings.backgroundMode === "color" && (
                <div className="flex items-center justify-between gap-3">
                  <Label
                    htmlFor="background-color"
                    className="text-xs font-normal text-muted-foreground"
                  >
                    背景颜色
                  </Label>
                  <Input
                    id="background-color"
                    className="h-8 w-12 p-1"
                    type="color"
                    value={settings.backgroundColor}
                    onChange={(event) => update({ backgroundColor: event.target.value })}
                  />
                </div>
              )}
              <p className="text-xs leading-relaxed text-muted-foreground">
                支持 PNG、JPEG、WebP 静态图片。
              </p>
              <Button type="button" className="w-full" onClick={() => choose("background")}>
                {busy ? "正在导入…" : "+ 导入背景"}
              </Button>
              {assetList(backgrounds, settings.backgroundId)}
            </div>
            <div className="space-y-4 border-b py-6 last:border-b-0">
              <h3 className="text-sm font-medium">背景构图</h3>
              <div className="grid gap-2">
                <Label
                  htmlFor="background-fit"
                  className="text-xs font-normal text-muted-foreground"
                >
                  显示方式
                </Label>
                <NativeSelect
                  id="background-fit"
                  value={settings.backgroundFit}
                  onChange={(event) =>
                    update({ backgroundFit: event.target.value as "cover" | "contain" })
                  }
                >
                  <NativeSelectOption value="cover">铺满裁切</NativeSelectOption>
                  <NativeSelectOption value="contain">完整显示</NativeSelectOption>
                </NativeSelect>
              </div>
              <Range
                disabled={!active || busy}
                label="背景缩放"
                value={settings.backgroundScale}
                min={0.1}
                max={5}
                onChange={(backgroundScale) => update({ backgroundScale })}
              />
              <Range
                disabled={!active || busy}
                label="水平偏移"
                value={settings.backgroundOffset[0]}
                min={-1}
                max={1}
                onChange={(x) => update({ backgroundOffset: [x, settings.backgroundOffset[1]] })}
              />
              <Range
                disabled={!active || busy}
                label="垂直偏移"
                value={settings.backgroundOffset[1]}
                min={-1}
                max={1}
                onChange={(y) => update({ backgroundOffset: [settings.backgroundOffset[0], y] })}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-ml-3 justify-start whitespace-normal text-xs text-muted-foreground"
                onClick={() =>
                  update({
                    backgroundMode: "transparent",
                    outputBackground: false,
                    backgroundFit: "cover",
                    backgroundScale: 1,
                    backgroundOffset: [0, 0],
                  })
                }
              >
                恢复透明背景与默认构图
              </Button>
            </div>
            <div className="space-y-4 border-b py-6 last:border-b-0">
              <div className="flex items-center gap-3">
                <Switch
                  id="output-background"
                  disabled={!active || busy}
                  checked={settings.outputBackground}
                  onCheckedChange={(checked) => update({ outputBackground: checked })}
                />
                <Label htmlFor="output-background" className="text-xs font-normal leading-relaxed">
                  将背景输出到 OBS
                </Label>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                关闭后，背景仅用于此处预览，OBS 保持透明。
              </p>
            </div>
          </>
        )}
        {tab === "input" && (
          <>
            <div className="space-y-4 border-b py-6 last:border-b-0">
              <h3 className="text-sm font-medium">麦克风</h3>
              <div className="grid gap-2">
                <Label
                  htmlFor="microphone-device"
                  className="text-xs font-normal text-muted-foreground"
                >
                  输入设备
                </Label>
                <NativeSelect
                  id="microphone-device"
                  value={inputs.micId}
                  onChange={(event) => {
                    inputs.stopMic();
                    update({ microphoneDeviceId: event.target.value });
                  }}
                >
                  <NativeSelectOption value="">系统默认麦克风</NativeSelectOption>
                  {inputs.devices
                    .filter((d) => d.kind === "audioinput")
                    .map((d, i) => (
                      <NativeSelectOption key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `麦克风 ${i + 1}`}
                      </NativeSelectOption>
                    ))}
                </NativeSelect>
              </div>
              <Range
                disabled={!active || busy}
                label="噪声门"
                value={settings.noiseGate}
                min={0}
                max={0.15}
                step={0.001}
                onChange={(noiseGate) => update({ noiseGate })}
              />
              <Range
                disabled={!active || busy}
                label="口型灵敏度"
                value={settings.micSensitivity}
                min={0.1}
                max={30}
                step={0.1}
                onChange={(micSensitivity) => update({ micSensitivity })}
              />
              <Range
                disabled={!active || busy}
                label="张嘴响应"
                value={settings.mouthAttack}
                min={0.005}
                max={0.4}
                onChange={(mouthAttack) => update({ mouthAttack })}
              />
              <Range
                disabled={!active || busy}
                label="闭嘴平滑"
                value={settings.mouthRelease}
                min={0.005}
                max={0.8}
                onChange={(mouthRelease) => update({ mouthRelease })}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                音量驱动开合嘴。直播声音请在 OBS 中直接采集麦克风。
              </p>
            </div>
            <div className="space-y-4 border-b py-6 last:border-b-0">
              <h3 className="text-sm font-medium">摄像头追踪</h3>
              <div className="grid gap-2">
                <Label
                  htmlFor="camera-device"
                  className="text-xs font-normal text-muted-foreground"
                >
                  摄像头
                </Label>
                <NativeSelect
                  id="camera-device"
                  value={inputs.cameraId}
                  onChange={(event) => {
                    inputs.stopCamera();
                    update({ cameraDeviceId: event.target.value });
                  }}
                >
                  <NativeSelectOption value="">系统默认摄像头</NativeSelectOption>
                  {inputs.devices
                    .filter((d) => d.kind === "videoinput")
                    .map((d, i) => (
                      <NativeSelectOption key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `摄像头 ${i + 1}`}
                      </NativeSelectOption>
                    ))}
                </NativeSelect>
              </div>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => void inputs.toggleCamera()}
              >
                {inputs.cameraBusy
                  ? "取消启动"
                  : inputs.cameraOn
                    ? "关闭摄像头追踪"
                    : "开启摄像头追踪"}
              </Button>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {inputs.trackingStatus}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                仅在本机分析，真实画面不会进入 OBS。首次使用先运行 pnpm tracking:download。
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!inputs.cameraOn}
                onClick={inputs.calibrate}
              >
                重新校准脸部朝向
              </Button>
              <div className="flex items-center gap-3">
                <Switch
                  id="camera-mirrored"
                  disabled={!active || busy}
                  checked={settings.cameraMirrored}
                  onCheckedChange={(checked) => update({ cameraMirrored: checked })}
                />
                <Label htmlFor="camera-mirrored" className="text-xs font-normal leading-relaxed">
                  镜像摄像头预览
                </Label>
              </div>
              <div className="flex items-center gap-3">
                <Switch
                  id="swap-hand-labels"
                  disabled={!active || busy}
                  checked={settings.swapHandLabels}
                  onCheckedChange={(checked) => update({ swapHandLabels: checked })}
                />
                <Label htmlFor="swap-hand-labels" className="text-xs font-normal leading-relaxed">
                  纠正未镜像输入的左右手标签
                </Label>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="mouth-source" className="text-xs font-normal text-muted-foreground">
                  口型来源
                </Label>
                <NativeSelect
                  id="mouth-source"
                  value={settings.mouthSource}
                  onChange={(event) => update({ mouthSource: event.target.value })}
                >
                  <NativeSelectOption value="microphone">麦克风音量</NativeSelectOption>
                  <NativeSelectOption value="camera">摄像头嘴部追踪</NativeSelectOption>
                </NativeSelect>
              </div>
              <Range
                disabled={!active || busy}
                label="追踪频率"
                value={settings.trackingFps}
                min={5}
                max={30}
                step={1}
                suffix=" Hz"
                onChange={(trackingFps) => update({ trackingFps })}
              />
            </div>
          </>
        )}
        {tab === "output" && (
          <>
            <div className="space-y-4 border-b py-6 last:border-b-0">
              <h3 className="text-sm font-medium">OBS 浏览器源</h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                在 OBS 添加“浏览器”来源，将此地址填入 URL。
              </p>
              <Input className="text-xs" aria-label="OBS 输出地址" readOnly value={obsUrl} />
              <Button type="button" className="w-full" onClick={() => void copyOutput()}>
                复制 OBS 地址
              </Button>
              <p className="text-xs leading-relaxed text-muted-foreground">
                宽度和高度与下方设置保持一致。输出页不申请设备权限。
              </p>
            </div>
            <div className="space-y-4 border-b py-6 last:border-b-0">
              <h3 className="text-sm font-medium">画面设置</h3>
              <div className="grid gap-2">
                <Label
                  htmlFor="output-resolution"
                  className="text-xs font-normal text-muted-foreground"
                >
                  分辨率
                </Label>
                <NativeSelect
                  id="output-resolution"
                  value={`${settings.outputWidth}x${settings.outputHeight}`}
                  onChange={(event) => {
                    const [outputWidth, outputHeight] = event.target.value.split("x").map(Number);
                    update({ outputWidth, outputHeight });
                  }}
                >
                  <NativeSelectOption value="1920x1080">1920 × 1080</NativeSelectOption>
                  <NativeSelectOption value="1280x720">1280 × 720</NativeSelectOption>
                  <NativeSelectOption value="1080x1920">1080 × 1920</NativeSelectOption>
                </NativeSelect>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="output-fps" className="text-xs font-normal text-muted-foreground">
                  目标帧率
                </Label>
                <NativeSelect
                  id="output-fps"
                  value={settings.fps}
                  onChange={(event) => update({ fps: Number(event.target.value) })}
                >
                  <NativeSelectOption value={30}>30 FPS</NativeSelectOption>
                  <NativeSelectOption value={60}>60 FPS</NativeSelectOption>
                </NativeSelect>
              </div>
              <div className="flex items-center gap-3">
                <Switch
                  id="output-background"
                  disabled={!active || busy}
                  checked={settings.outputBackground}
                  onCheckedChange={(checked) => update({ outputBackground: checked })}
                />
                <Label htmlFor="output-background" className="text-xs font-normal leading-relaxed">
                  输出背景
                </Label>
              </div>
            </div>
            <div className="space-y-4 border-b py-6 last:border-b-0">
              <h3 className="text-sm font-medium">使用提示</h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                麦克风直接添加到 OBS。控制面板必须保持运行，关闭后角色会回到待机姿态。
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                页面快捷键：1 挥手，2 招手，0 恢复自然表情。当前不提供系统全局快捷键。
              </p>
            </div>
          </>
        )}
      </fieldset>
      <div
        className={cn(
          "relative mt-5 overflow-hidden rounded-md border",
          !(tab === "input" && (inputs.cameraOn || inputs.cameraBusy)) && "hidden",
        )}
      >
        <video
          className="block aspect-[4/3] w-full bg-background"
          ref={inputs.video}
          muted
          playsInline
          aria-label="仅本地摄像头预览"
          style={{ transform: settings.cameraMirrored ? "scaleX(-1)" : "none" }}
        />
        <span className="absolute bottom-2 left-2 rounded-sm bg-black/60 px-2 py-0.5 text-[10px]">
          仅本地预览
        </span>
      </div>
    </aside>
  );
}
