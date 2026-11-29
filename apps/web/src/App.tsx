import type { ModelInfo } from "@lumorax/avatar";
import type { Asset, AssetKind, ProjectState, SceneSettings } from "@lumorax/shared";
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import {
  AudioLines,
  CircleUserRound,
  Copy,
  Eye,
  EyeOff,
  ImageIcon,
  LoaderCircle,
  Mic,
  MicOff,
  Monitor,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { LoadingManager } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { bootstrap, Connection, isDesktop, isOutput } from "./connection";
import { SettingsPanel, type SettingsTab } from "./SettingsPanel";
import { Stage, type StageHandle } from "./Stage";
import { useInputs } from "./useInputs";

const tabs = [
  { id: "model", label: "角色", icon: CircleUserRound },
  { id: "background", label: "背景", icon: ImageIcon },
  { id: "input", label: "声音与动作", icon: AudioLines },
  { id: "output", label: "直播输出", icon: Monitor },
] satisfies { id: SettingsTab; label: string; icon: typeof Monitor }[];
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
            // Broadcasts can arrive before the current local edit has been saved.
            const next =
              dirtySettings.current && settingsRef.current
                ? { ...event.data, settings: settingsRef.current }
                : event.data;
            settingsRef.current = next.settings;
            setProject(next);
          } else if (event.type === "controller") {
            setOwner(event.data);
            if (event.data !== client?.controllerId) {
              clearTimeout(saveTimer.current);
              settingsRevision.current += 1;
              dirtySettings.current = false;
            }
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
          event.target.closest(
            "input,select,textarea,button,[role=slider],[role=switch],[contenteditable=true]",
          ))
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
      <main className="mx-auto max-w-2xl space-y-4 px-8 py-24">
        <h1 className="text-xl font-semibold">LumoraX</h1>
        <p role="status" className="text-muted-foreground">
          {error || status}
        </p>
        <p className="text-sm text-muted-foreground">
          本地服务默认监听 127.0.0.1:3939。请确认服务正在运行。
        </p>
      </main>
    );
  const models = project.assets.filter((asset) => asset.kind === "model");
  const backgrounds = project.assets.filter((asset) => asset.kind === "background");
  const selectedModel = models.find((asset) => asset.id === settings.modelId);
  const assetList = (items: Asset[], selectedId: string | null) => (
    <div className="space-y-2">
      {items.map((asset) => (
        <div
          key={asset.id}
          className={cn(
            "flex items-center gap-2 rounded-md border p-2",
            asset.id === selectedId && "border-primary/50 bg-primary/5",
          )}
        >
          {asset.kind === "background" && (
            <img
              className="h-10 w-14 shrink-0 rounded-sm object-cover"
              src={`${connection.info.baseUrl}${asset.url}`}
              alt=""
            />
          )}
          <Button
            type="button"
            variant="ghost"
            className="h-auto min-w-0 flex-1 flex-col items-start gap-1 px-1 py-1 text-left"
            aria-pressed={asset.id === selectedId}
            disabled={!active || busy}
            onClick={() => void selectAsset(asset)}
          >
            <span className="w-full truncate text-xs font-medium">{asset.name}</span>
            <span className="w-full truncate text-xs font-normal text-muted-foreground">
              {asset.kind === "model"
                ? asset.author || "VRM 1.0"
                : `${asset.width} × ${asset.height}`}
            </span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`移除 ${asset.name}`}
            disabled={!active || busy}
            onClick={() => void removeAsset(asset)}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      ))}
    </div>
  );
  return (
    <div className="grid min-h-svh grid-cols-1 grid-rows-[64px_auto_1fr_auto_30px] lg:grid-cols-[144px_minmax(0,1fr)_320px] lg:grid-rows-[64px_1fr_30px] 2xl:grid-cols-[164px_minmax(0,1fr)_350px]">
      <header className="col-span-full flex items-center justify-between border-b bg-card px-5 lg:px-6">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="text-2xl font-bold italic text-primary">
            L
          </span>
          <span className="text-lg font-semibold tracking-tight">LumoraX</span>
          <Badge variant="outline" className="text-[10px] text-muted-foreground">
            0.1
          </Badge>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
          <span
            className={cn(
              "size-1.5 rounded-full bg-muted-foreground",
              status === "已连接" && "bg-primary",
            )}
          />
          {status}
          <span className="ml-3 hidden border-l pl-4 sm:inline">本地运行</span>
        </div>
      </header>
      <nav
        className="flex gap-1 border-b p-2 lg:flex-col lg:border-r lg:border-b-0 lg:px-3 lg:py-7"
        aria-label="设置分类"
      >
        {tabs.map((item) => {
          const Icon = item.icon;
          return (
            <Button
              key={item.id}
              type="button"
              variant="ghost"
              aria-current={tab === item.id ? "page" : undefined}
              className={cn(
                "flex-1 gap-2 px-3 text-xs text-muted-foreground lg:flex-none lg:justify-start",
                tab === item.id && "bg-accent text-accent-foreground",
              )}
              onClick={() => setTab(item.id)}
            >
              <Icon aria-hidden="true" className="hidden size-4 sm:block" />
              {item.label}
            </Button>
          );
        })}
      </nav>
      <main className="min-w-0 space-y-5 p-5 lg:p-7 2xl:px-12 2xl:py-9">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-medium tracking-tight">直播预览</h1>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-xs text-muted-foreground"
            onClick={() => setPreview(!preview)}
          >
            {preview ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            {preview ? "关闭预览" : "打开预览"}
          </Button>
        </div>
        <div className="overflow-hidden rounded-lg border bg-card">
          <div
            className="preview-checker relative overflow-hidden"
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
              <div className="grid h-full place-items-center text-sm text-muted-foreground">
                预览已关闭 · OBS 输出继续运行
              </div>
            )}
          </div>
          <div className="flex justify-between gap-3 px-3 py-2.5 text-xs text-muted-foreground">
            <span className="truncate">{selectedModel?.name ?? "尚未选择角色"}</span>
            <span className="shrink-0 tabular-nums">
              {settings.outputWidth} × {settings.outputHeight} / {settings.fps} FPS 目标
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={!active || inputs.micBusy}
            className={cn("text-xs", inputs.micOn && "bg-accent text-accent-foreground")}
            onClick={() => void inputs.toggleMic()}
          >
            {inputs.micBusy ? (
              <LoaderCircle className="animate-spin" aria-hidden="true" />
            ) : inputs.micOn ? (
              <Mic aria-hidden="true" />
            ) : (
              <MicOff aria-hidden="true" />
            )}
            {inputs.micBusy ? "启动中…" : inputs.micOn ? "关闭麦克风" : "开启麦克风"}
          </Button>
          <div className="mr-2 h-1 min-w-12 flex-1 overflow-hidden rounded-full bg-muted">
            <meter
              className="sr-only"
              aria-label="麦克风电平"
              min={0}
              max={1}
              value={Math.min(1, inputs.level * 3)}
            />
            <div
              aria-hidden="true"
              className="h-full bg-primary"
              style={{ width: `${Math.min(1, inputs.level * 3) * 100}%` }}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!active || !selectedModel}
            onClick={() => inputs.triggerGesture("wave")}
          >
            挥手 <kbd className="text-[10px] text-muted-foreground">1</kbd>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!active || !selectedModel}
            onClick={() => inputs.triggerGesture("greet")}
          >
            招手 <kbd className="text-[10px] text-muted-foreground">2</kbd>
          </Button>
        </div>
        <Separator />
        <fieldset className="flex flex-wrap items-center gap-1" aria-label="角色表情">
          <span className="mr-2 text-xs text-muted-foreground">表情</span>
          {[
            ["neutral", "自然"],
            ["happy", "开心"],
            ["sad", "难过"],
            ["angry", "生气"],
            ["relaxed", "放松"],
            ["surprised", "惊讶"],
          ].map(([name, label]) => (
            <Button
              key={name}
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={expression === name}
              className={cn("text-xs", expression === name && "bg-accent text-accent-foreground")}
              disabled={
                !active ||
                !selectedModel ||
                (name !== "neutral" && !modelInfo?.expressions.includes(name))
              }
              onClick={() => setEmotion(name)}
            >
              {label}
            </Button>
          ))}
        </fieldset>
        <Separator />
        <div className="flex flex-wrap items-center justify-between gap-3 py-1">
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">OBS 浏览器源</p>
            <p className="text-sm">
              {settings.outputBackground ? "角色与背景" : "角色 · 透明输出"}
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void copyOutput()}>
            <Copy aria-hidden="true" />
            复制 OBS 地址
          </Button>
        </div>
        {!active && (
          <div className="space-y-3 rounded-md border border-amber-300/25 bg-amber-300/5 p-3 text-xs leading-relaxed text-amber-200/80">
            <p>
              {connection.info.token
                ? "当前页面为只读。接管后，其他控制页面将停止采集设备。"
                : "当前页面为只读。请使用服务启动时显示的控制地址，或在桌面端操作。"}
            </p>
            {connection.info.token && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => connection.authenticate(true)}
              >
                接管控制
              </Button>
            )}
          </div>
        )}
        {error && (
          <div
            className="flex items-center gap-3 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
            role="alert"
          >
            <span className="flex-1">{error}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="关闭错误提示"
              onClick={() => setError("")}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        )}
        {notice && (
          <div className="text-xs text-primary" role="status">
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
        className="hidden"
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
        className="hidden"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        aria-label="选择背景图片"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void runImport("background", file);
        }}
      />
      <footer className="col-span-full flex items-center gap-5 border-t bg-card px-5 text-[11px] text-muted-foreground">
        <span>{active ? "控制端" : "只读预览"}</span>
        <span>设备数据留在本机</span>
        <span className="ml-auto">{busy ? "正在处理资源…" : "就绪"}</span>
      </footer>
    </div>
  );
}
