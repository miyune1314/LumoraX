import type { ModelInfo } from "@lumorax/avatar";
import type { Asset, AssetKind, ProjectState, SceneSettings } from "@lumorax/shared";
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import { useCallback, useEffect, useRef, useState } from "react";
import { LoadingManager } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { bootstrap, Connection, isDesktop, isOutput } from "./connection";
import { SettingsPanel, type SettingsTab } from "./SettingsPanel";
import { Stage, type StageHandle } from "./Stage";
import { useInputs } from "./useInputs";

const tabs: { id: SettingsTab; label: string; number: string }[] = [
  { id: "model", label: "角色", number: "01" },
  { id: "background", label: "背景", number: "02" },
  { id: "input", label: "声音与动作", number: "03" },
  { id: "output", label: "直播输出", number: "04" },
];
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default function App() {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [project, setProject] = useState<ProjectState | null>(null);
  const [status, setStatus] = useState("正在启动");
  const [owner, setOwner] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<SettingsTab>("model");
  const [busy, setBusy] = useState(false);
  const [modelInfo, setModelInfo] = useState<ModelInfo | null>(null);
  const [expression, setExpression] = useState("neutral");
  const [preview, setPreview] = useState(true);
  const stage = useRef<StageHandle | null>(null);
  const modelFile = useRef<HTMLInputElement>(null);
  const backgroundFile = useRef<HTMLInputElement>(null);
  const settingsRef = useRef<SceneSettings | null>(null);
  const saveTimer = useRef(0);
  const pendingSave = useRef<Promise<unknown>>(Promise.resolve());
  const settingsRevision = useRef(0);
  const dirtySettings = useRef(false);
  const active = Boolean(connection && owner === connection.controllerId);
  const reportError = useCallback((text: string) => {
    console.error(text);
    if (!isOutput) setError(text);
  }, []);
  const inputs = useInputs(connection, project?.settings, active, reportError);
  const settings = project?.settings;
  useEffect(() => {
    let stopped = false;
    let client: Connection | null = null;
    void bootstrap()
      .then((info) => {
        if (stopped) return;
        client = new Connection(info);
        setConnection(client);
        client.onStatus = setStatus;
        client.onEvent = (event) => {
          if (event.type === "snapshot") {
            settingsRef.current = event.data.settings;
            setProject(event.data);
          } else if (event.type === "controller") {
            setOwner(event.data);
            stage.current?.reset();
          } else if (event.type === "frame") stage.current?.receive(event.data);
          else if (event.type === "error") reportError(event.data);
        };
        client.connect();
      })
      .catch((error) => reportError(`启动失败：${messageOf(error)}`));
    return () => {
      stopped = true;
      client?.close();
      clearTimeout(saveTimer.current);
    };
  }, []);
  const update = (patch: Partial<SceneSettings>) => {
    if (!active || !connection || !settingsRef.current) return;
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setProject((current) => (current ? { ...current, settings: next } : current));
    const revision = ++settingsRevision.current;
    dirtySettings.current = true;
    clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      pendingSave.current = pendingSave.current
        .catch(() => {})
        .then(async () => {
          if (revision !== settingsRevision.current) return;
          try {
            const saved = await connection.settings(next);
            if (revision === settingsRevision.current) {
              dirtySettings.current = false;
              settingsRef.current = saved.settings;
              setProject(saved);
            }
          } catch (error) {
            if (revision === settingsRevision.current) dirtySettings.current = false;
            reportError(`保存设置失败：${messageOf(error)}`);
          }
        });
    }, 180);
  };
  const applyAsset = async (asset: Asset) => {
    if (!connection || !settingsRef.current) return;
    if (asset.kind === "model") {
      // Validate the render path before replacing the active model for all output pages.
      const manager = new LoadingManager();
      manager.setURLModifier((url) => {
        if (url.startsWith("blob:") || url.startsWith("data:")) return url;
        throw new Error("模型包含外部资源");
      });
      const loader = new GLTFLoader(manager);
      loader.register((parser) => new VRMLoaderPlugin(parser));
      const response = await fetch(`${connection.info.baseUrl}${asset.url}`);
      if (!response.ok) throw new Error("无法读取模型");
      const gltf = await loader.parseAsync(await response.arrayBuffer(), "");
      if (!gltf.userData.vrm) {
        VRMUtils.deepDispose(gltf.scene);
        throw new Error("模型无法作为 VRM 角色加载");
      }
      VRMUtils.deepDispose(gltf.scene);
      update({ modelId: asset.id });
    } else {
      await new Promise<void>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("背景图片加载失败"));
        image.src = `${connection.info.baseUrl}${asset.url}`;
      });
      update({ backgroundId: asset.id, backgroundMode: "image" });
    }
  };
  const runImport = async (kind: AssetKind, file?: File) => {
    if (!connection || !active) return;
    setBusy(true);
    setError("");
    try {
      let asset: Asset | null;
      if (isDesktop && !file) {
        const { invoke } = await import("@tauri-apps/api/core");
        asset = await invoke<Asset | null>("choose_asset", {
          kind,
          controllerId: connection.controllerId,
        });
      } else {
        if (!file) return;
        asset = await connection.upload(file, kind);
      }
      if (asset) {
        await applyAsset(asset);
        setNotice(`已导入 ${asset.name}`);
      }
    } catch (error) {
      reportError(`导入失败：${messageOf(error)}`);
    } finally {
      setBusy(false);
    }
  };
  const choose = (kind: AssetKind) => {
    if (isDesktop) void runImport(kind);
    else (kind === "model" ? modelFile : backgroundFile).current?.click();
  };
  const selectAsset = async (asset: Asset) => {
    setBusy(true);
    try {
      await applyAsset(asset);
    } catch (error) {
      reportError(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const removeAsset = async (asset: Asset) => {
    if (!connection) return;
    try {
      await connection.remove(asset.id);
    } catch (error) {
      reportError(messageOf(error));
    }
  };
  const obsUrl = connection ? `${connection.info.baseUrl}/output` : "";
  const copyOutput = async () => {
    try {
      await navigator.clipboard.writeText(obsUrl);
      setNotice("OBS 地址已复制");
    } catch {
      reportError("无法写入剪贴板，请手动复制输出地址");
    }
  };
  const setEmotion = (name: string) => {
    setExpression(name);
    inputs.setExpression(name);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        !active ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event.target instanceof HTMLElement &&
          event.target.closest("input,select,textarea,button"))
      )
        return;
      if (event.key === "1") inputs.triggerGesture("wave");
      if (event.key === "2") inputs.triggerGesture("greet");
      if (event.key === "0") setEmotion("neutral");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/webview")
      .then(async ({ getCurrentWebview }) => {
        unlisten = await getCurrentWebview().onDragDropEvent((event) => {
          if (event.payload.type !== "drop" || !active || !connection) return;
          const paths = event.payload.paths;
          if (paths.length !== 1) {
            reportError("每次请拖入一个模型或背景文件");
            return;
          }
          const path = paths[0];
          const kind: AssetKind = path.toLowerCase().endsWith(".vrm") ? "model" : "background";
          setBusy(true);
          void import("@tauri-apps/api/core")
            .then(({ invoke }) =>
              invoke<Asset>("import_dropped_asset", {
                path,
                kind,
                controllerId: connection.controllerId,
              }),
            )
            .then(applyAsset)
            .catch((error) => reportError(`导入失败：${messageOf(error)}`))
            .finally(() => setBusy(false));
        });
      })
      .catch((error) => reportError(`桌面拖拽初始化失败：${messageOf(error)}`));
    return () => unlisten?.();
  }, [active, connection]);
  useEffect(() => {
    if (isOutput || isDesktop) return;
    const onDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      event.preventDefault();
      if (!active || busy || !event.dataTransfer) return;
      if (event.dataTransfer.files.length !== 1) {
        reportError("每次请拖入一个模型或背景文件");
        return;
      }
      const file = event.dataTransfer.files[0];
      if (file)
        void runImport(file.name.toLowerCase().endsWith(".vrm") ? "model" : "background", file);
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [active, busy, connection]);
  if (isOutput)
    return settings && connection ? (
      <Stage
        baseUrl={connection.info.baseUrl}
        settings={settings}
        assets={project.assets}
        output
        handle={stage}
        onError={reportError}
      />
    ) : null;
  if (!settings || !connection)
    return (
      <main className="startup">
        <div className="wordmark">LumoraX</div>
        <p>{error || status}</p>
        <p>本地服务默认监听 127.0.0.1:3939。请确认服务正在运行。</p>
      </main>
    );
  const models = project.assets.filter((asset) => asset.kind === "model");
  const backgrounds = project.assets.filter((asset) => asset.kind === "background");
  const selectedModel = models.find((asset) => asset.id === settings.modelId);
  const assetList = (items: Asset[], selectedId: string | null) => (
    <div className="asset-list">
      {items.map((asset) => (
        <div key={asset.id} className={`asset-row ${asset.id === selectedId ? "selected" : ""}`}>
          {asset.kind === "background" && (
            <img src={`${connection.info.baseUrl}${asset.url}`} alt="" />
          )}
          <button
            type="button"
            className="asset-select"
            disabled={!active || busy}
            onClick={() => void selectAsset(asset)}
          >
            <strong>{asset.name}</strong>
            <small>
              {asset.kind === "model"
                ? asset.author || "VRM 1.0"
                : `${asset.width} × ${asset.height}`}
            </small>
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={`移除 ${asset.name}`}
            disabled={!active || busy}
            onClick={() => void removeAsset(asset)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-symbol">L</span>
          <span className="wordmark">LumoraX</span>
          <span className="version">0.1</span>
        </div>
        <div className="connection-state">
          <span className={`status-dot ${status === "已连接" ? "online" : ""}`} />
          {status}
          <span className="local-label">本地运行</span>
        </div>
      </header>
      <nav className="sidebar" aria-label="设置分类">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            className={tab === item.id ? "nav-item active" : "nav-item"}
            onClick={() => setTab(item.id)}
          >
            <span>{item.number}</span>
            {item.label}
          </button>
        ))}
        <div className="sidebar-foot">
          虚拟形象工作台
          <br />
          开源 · 本地运行
        </div>
      </nav>
      <main className="workspace">
        <div className="workspace-heading">
          <div>
            <span className="eyebrow">STUDIO</span>
            <h1>直播预览</h1>
          </div>
          <button type="button" className="quiet" onClick={() => setPreview(!preview)}>
            {preview ? "关闭预览以降低占用" : "打开预览"}
          </button>
        </div>
        <div className="preview-wrap">
          <div
            className="preview-checker"
            style={{ aspectRatio: `${settings.outputWidth}/${settings.outputHeight}` }}
          >
            {preview ? (
              <Stage
                baseUrl={connection.info.baseUrl}
                settings={settings}
                assets={project.assets}
                output={false}
                handle={stage}
                onInfo={setModelInfo}
                onError={reportError}
              />
            ) : (
              <div className="preview-paused">预览已关闭 · OBS 输出继续运行</div>
            )}
          </div>
          <div className="preview-caption">
            <span>{selectedModel?.name ?? "尚未选择角色"}</span>
            <span>
              {settings.outputWidth} × {settings.outputHeight} / {settings.fps} FPS 目标
            </span>
          </div>
        </div>
        <div className="quick-controls">
          <button
            type="button"
            disabled={!active || inputs.micBusy}
            className={inputs.micOn ? "recording" : ""}
            onClick={() => void inputs.toggleMic()}
          >
            <span className={`status-dot ${inputs.micOn ? "online" : ""}`} />
            {inputs.micBusy ? "启动中…" : inputs.micOn ? "关闭麦克风" : "开启麦克风"}
          </button>
          <meter
            className="meter"
            aria-label="麦克风电平"
            min={0}
            max={1}
            value={Math.min(1, inputs.level * 3)}
          />
          <button
            type="button"
            disabled={!active || !selectedModel}
            onClick={() => inputs.triggerGesture("wave")}
          >
            挥手 <kbd>1</kbd>
          </button>
          <button
            type="button"
            disabled={!active || !selectedModel}
            onClick={() => inputs.triggerGesture("greet")}
          >
            招手 <kbd>2</kbd>
          </button>
        </div>
        <div className="expression-strip">
          <span>表情</span>
          {[
            ["neutral", "自然"],
            ["happy", "开心"],
            ["sad", "难过"],
            ["angry", "生气"],
            ["relaxed", "放松"],
            ["surprised", "惊讶"],
          ].map(([name, label]) => (
            <button
              key={name}
              type="button"
              className={expression === name ? "selected" : ""}
              disabled={
                !active ||
                !selectedModel ||
                (name !== "neutral" && !modelInfo?.expressions.includes(name))
              }
              onClick={() => setEmotion(name)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="output-summary">
          <div>
            <span className="eyebrow">OBS BROWSER SOURCE</span>
            <p>{settings.outputBackground ? "角色与背景" : "角色 · 透明输出"}</p>
          </div>
          <button type="button" onClick={() => void copyOutput()}>
            复制 OBS 地址 <span aria-hidden="true">↗</span>
          </button>
        </div>
        {!active && (
          <div className="ownership">
            <p>
              {connection.info.token
                ? "当前页面为只读。接管后，其他控制页面将停止采集设备。"
                : "当前页面为只读。请使用服务启动时显示的控制地址，或在桌面端操作。"}
            </p>
            {connection.info.token && (
              <button type="button" onClick={() => connection.authenticate(true)}>
                接管控制
              </button>
            )}
          </div>
        )}
        {error && (
          <div className="error-message" role="alert">
            <span>{error}</span>
            <button type="button" aria-label="关闭错误提示" onClick={() => setError("")}>
              ×
            </button>
          </div>
        )}
        {notice && (
          <div className="notice" role="status">
            {notice}
          </div>
        )}
      </main>
      <SettingsPanel
        tab={tab}
        title={tabs.find((item) => item.id === tab)?.label ?? "设置"}
        active={active}
        busy={busy}
        settings={settings}
        selectedModel={selectedModel}
        modelInfo={modelInfo}
        models={models}
        backgrounds={backgrounds}
        choose={choose}
        assetList={assetList}
        update={update}
        inputs={inputs}
        obsUrl={obsUrl}
        copyOutput={copyOutput}
      />
      <input
        ref={modelFile}
        className="hidden-input"
        type="file"
        accept=".vrm"
        aria-label="选择 VRM 模型"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void runImport("model", file);
        }}
      />
      <input
        ref={backgroundFile}
        className="hidden-input"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        aria-label="选择背景图片"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void runImport("background", file);
        }}
      />
      <footer className="statusbar">
        <span>{active ? "控制端" : "只读预览"}</span>
        <span>设备数据留在本机</span>
        <span>{busy ? "正在处理资源…" : "就绪"}</span>
      </footer>
    </div>
  );
}
