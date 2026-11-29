import type { ModelInfo } from "@lumorax/avatar";
import type { Asset, AssetKind, SceneSettings } from "@lumorax/shared";
import type { ReactNode } from "react";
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
    <aside className="inspector">
      <div className="inspector-title">
        <span className="eyebrow">CONTROLS</span>
        <h2>{title}</h2>
      </div>
      <fieldset disabled={!active || busy}>
        {tab === "model" && (
          <>
            <div className="section">
              <h3>角色模型</h3>
              <p className="hint">导入 VRM 1.0 文件，或拖到窗口中。</p>
              <button type="button" className="primary wide" onClick={() => choose("model")}>
                {busy ? "正在导入…" : "+ 导入模型"}
              </button>
              {assetList(models, settings.modelId)}
              {selectedModel && (
                <div className="model-meta">
                  {selectedModel.author && <p>作者：{selectedModel.author}</p>}
                  {selectedModel.license && <p>许可：{selectedModel.license}</p>}
                  <p>表情：{modelInfo?.expressions.join("、") || "未提供或尚未加载"}</p>
                </div>
              )}
            </div>
            <div className="section">
              <h3>构图</h3>
              <Range
                label="角色缩放"
                value={settings.modelScale}
                min={0.1}
                max={3}
                onChange={(modelScale) => update({ modelScale })}
              />
              <Range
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
                label="角色朝向"
                value={settings.modelRotation}
                min={-180}
                max={180}
                step={1}
                suffix="°"
                onChange={(modelRotation) => update({ modelRotation })}
              />
              <Range
                label="镜头距离"
                value={settings.cameraDistance}
                min={0.5}
                max={8}
                onChange={(cameraDistance) => update({ cameraDistance })}
              />
              <Range
                label="镜头高度"
                value={settings.cameraTargetY}
                min={-1}
                max={3}
                onChange={(cameraTargetY) => update({ cameraTargetY })}
              />
              <button
                type="button"
                className="quiet"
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
              </button>
            </div>
          </>
        )}
        {tab === "background" && (
          <>
            <div className="section">
              <h3>背景来源</h3>
              <div className="segmented">
                {[
                  ["transparent", "透明"],
                  ["color", "纯色"],
                  ["image", "图片"],
                ].map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    className={settings.backgroundMode === mode ? "selected" : ""}
                    onClick={() =>
                      update({ backgroundMode: mode as SceneSettings["backgroundMode"] })
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
              {settings.backgroundMode === "color" && (
                <label className="inline-field">
                  背景颜色
                  <input
                    type="color"
                    value={settings.backgroundColor}
                    onChange={(event) => update({ backgroundColor: event.target.value })}
                  />
                </label>
              )}
              <p className="hint">支持 PNG、JPEG、WebP 静态图片。</p>
              <button type="button" className="primary wide" onClick={() => choose("background")}>
                {busy ? "正在导入…" : "+ 导入背景"}
              </button>
              {assetList(backgrounds, settings.backgroundId)}
            </div>
            <div className="section">
              <h3>背景构图</h3>
              <label className="field">
                显示方式
                <select
                  value={settings.backgroundFit}
                  onChange={(event) =>
                    update({ backgroundFit: event.target.value as "cover" | "contain" })
                  }
                >
                  <option value="cover">铺满裁切</option>
                  <option value="contain">完整显示</option>
                </select>
              </label>
              <Range
                label="背景缩放"
                value={settings.backgroundScale}
                min={0.1}
                max={5}
                onChange={(backgroundScale) => update({ backgroundScale })}
              />
              <Range
                label="水平偏移"
                value={settings.backgroundOffset[0]}
                min={-1}
                max={1}
                onChange={(x) => update({ backgroundOffset: [x, settings.backgroundOffset[1]] })}
              />
              <Range
                label="垂直偏移"
                value={settings.backgroundOffset[1]}
                min={-1}
                max={1}
                onChange={(y) => update({ backgroundOffset: [settings.backgroundOffset[0], y] })}
              />
              <button
                type="button"
                className="quiet"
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
              </button>
            </div>
            <div className="section">
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={settings.outputBackground}
                  onChange={(event) => update({ outputBackground: event.target.checked })}
                />
                将背景输出到 OBS
              </label>
              <p className="hint">关闭后，背景仅用于此处预览，OBS 保持透明。</p>
            </div>
          </>
        )}
        {tab === "input" && (
          <>
            <div className="section">
              <h3>麦克风</h3>
              <label className="field">
                输入设备
                <select
                  value={inputs.micId}
                  onChange={(event) => {
                    inputs.stopMic();
                    update({ microphoneDeviceId: event.target.value });
                  }}
                >
                  <option value="">系统默认麦克风</option>
                  {inputs.devices
                    .filter((d) => d.kind === "audioinput")
                    .map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `麦克风 ${i + 1}`}
                      </option>
                    ))}
                </select>
              </label>
              <Range
                label="噪声门"
                value={settings.noiseGate}
                min={0}
                max={0.15}
                step={0.001}
                onChange={(noiseGate) => update({ noiseGate })}
              />
              <Range
                label="口型灵敏度"
                value={settings.micSensitivity}
                min={0.1}
                max={30}
                step={0.1}
                onChange={(micSensitivity) => update({ micSensitivity })}
              />
              <Range
                label="张嘴响应"
                value={settings.mouthAttack}
                min={0.005}
                max={0.4}
                onChange={(mouthAttack) => update({ mouthAttack })}
              />
              <Range
                label="闭嘴平滑"
                value={settings.mouthRelease}
                min={0.005}
                max={0.8}
                onChange={(mouthRelease) => update({ mouthRelease })}
              />
              <p className="hint">音量驱动开合嘴。直播声音请在 OBS 中直接采集麦克风。</p>
            </div>
            <div className="section">
              <h3>摄像头追踪</h3>
              <label className="field">
                摄像头
                <select
                  value={inputs.cameraId}
                  onChange={(event) => {
                    inputs.stopCamera();
                    update({ cameraDeviceId: event.target.value });
                  }}
                >
                  <option value="">系统默认摄像头</option>
                  {inputs.devices
                    .filter((d) => d.kind === "videoinput")
                    .map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `摄像头 ${i + 1}`}
                      </option>
                    ))}
                </select>
              </label>
              <button type="button" className="wide" onClick={() => void inputs.toggleCamera()}>
                {inputs.cameraBusy
                  ? "取消启动"
                  : inputs.cameraOn
                    ? "关闭摄像头追踪"
                    : "开启摄像头追踪"}
              </button>
              <p className="hint">{inputs.trackingStatus}</p>
              <p className="hint">
                仅在本机分析，真实画面不会进入 OBS。首次使用先运行 pnpm tracking:download。
              </p>
              <button type="button" disabled={!inputs.cameraOn} onClick={inputs.calibrate}>
                重新校准脸部朝向
              </button>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={settings.cameraMirrored}
                  onChange={(event) => update({ cameraMirrored: event.target.checked })}
                />
                镜像摄像头预览
              </label>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={settings.swapHandLabels}
                  onChange={(event) => update({ swapHandLabels: event.target.checked })}
                />
                纠正未镜像输入的左右手标签
              </label>
              <label className="field">
                口型来源
                <select
                  value={settings.mouthSource}
                  onChange={(event) => update({ mouthSource: event.target.value })}
                >
                  <option value="microphone">麦克风音量</option>
                  <option value="camera">摄像头嘴部追踪</option>
                </select>
              </label>
              <Range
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
            <div className="section">
              <h3>OBS 浏览器源</h3>
              <p className="hint">在 OBS 添加“浏览器”来源，将此地址填入 URL。</p>
              <input className="url-field" aria-label="OBS 输出地址" readOnly value={obsUrl} />
              <button type="button" className="primary wide" onClick={() => void copyOutput()}>
                复制 OBS 地址
              </button>
              <p className="hint">宽度和高度与下方设置保持一致。输出页不申请设备权限。</p>
            </div>
            <div className="section">
              <h3>画面设置</h3>
              <label className="field">
                分辨率
                <select
                  value={`${settings.outputWidth}x${settings.outputHeight}`}
                  onChange={(event) => {
                    const [outputWidth, outputHeight] = event.target.value.split("x").map(Number);
                    update({ outputWidth, outputHeight });
                  }}
                >
                  <option value="1920x1080">1920 × 1080</option>
                  <option value="1280x720">1280 × 720</option>
                  <option value="1080x1920">1080 × 1920</option>
                </select>
              </label>
              <label className="field">
                目标帧率
                <select
                  value={settings.fps}
                  onChange={(event) => update({ fps: Number(event.target.value) })}
                >
                  <option value={30}>30 FPS</option>
                  <option value={60}>60 FPS</option>
                </select>
              </label>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={settings.outputBackground}
                  onChange={(event) => update({ outputBackground: event.target.checked })}
                />
                输出背景
              </label>
            </div>
            <div className="section">
              <h3>使用提示</h3>
              <p className="hint">
                麦克风直接添加到 OBS。控制面板必须保持运行，关闭后角色会回到待机姿态。
              </p>
              <p className="hint">
                页面快捷键：1 挥手，2 招手，0 恢复自然表情。当前不提供系统全局快捷键。
              </p>
            </div>
          </>
        )}
      </fieldset>
      <div
        className={`camera-preview ${tab === "input" && (inputs.cameraOn || inputs.cameraBusy) ? "visible" : ""}`}
      >
        <video
          ref={inputs.video}
          muted
          playsInline
          aria-label="仅本地摄像头预览"
          style={{ transform: settings.cameraMirrored ? "scaleX(-1)" : "none" }}
        />
        <span>仅本地预览</span>
      </div>
    </aside>
  );
}
