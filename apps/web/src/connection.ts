import type {
  Asset,
  AssetKind,
  DriveFrame,
  ProjectState,
  SceneSettings,
  ServerEvent,
} from "@lumorax/shared";
import { isAsset, isProject, parseServerEvent } from "@lumorax/shared";

export const isDesktop = "__TAURI_INTERNALS__" in window;
export const isOutput = location.pathname.replace(/\/+$/, "") === "/output";
export interface Bootstrap {
  baseUrl: string;
  token: string;
}
export async function bootstrap(): Promise<Bootstrap> {
  if (isDesktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<Bootstrap>("connection_info");
  }
  const key = new URLSearchParams(location.hash.slice(1)).get("key");
  if (key && !isOutput) {
    sessionStorage.setItem("lumorax-key", key);
    history.replaceState(null, "", location.pathname);
  }
  return {
    baseUrl: location.port === "5173" ? __LUMORAX_SERVER_URL__ : location.origin,
    token: isOutput ? "" : (sessionStorage.getItem("lumorax-key") ?? ""),
  };
}
export class Connection {
  readonly controllerId = crypto.randomUUID();
  private socket: WebSocket | null = null;
  private timer = 0;
  private closed = false;
  private authenticated = false;
  onEvent: (event: ServerEvent) => void = () => {};
  onStatus: (status: string) => void = () => {};
  constructor(readonly info: Bootstrap) {}
  connect() {
    this.onStatus("正在连接");
    const socket = new WebSocket(`${this.info.baseUrl.replace(/^http/, "ws")}/api/ws`);
    this.socket = socket;
    socket.onopen = () => {
      this.onStatus("已连接");
      if (this.info.token && !isOutput) this.authenticate(false);
    };
    socket.onmessage = (message) => {
      try {
        const event = parseServerEvent(JSON.parse(String(message.data)));
        if (event.type === "authenticated") this.authenticated = true;
        this.onEvent(event);
      } catch (error) {
        console.error("读取服务消息失败", error);
        this.onStatus("服务消息无效，请检查版本");
      }
    };
    socket.onclose = () => {
      this.authenticated = false;
      this.onStatus("连接断开，正在重连");
      this.onEvent({ type: "controller", data: null });
      if (!this.closed) this.timer = window.setTimeout(() => this.connect(), 1500);
    };
    socket.onerror = () => socket.close();
  }
  authenticate(takeover: boolean) {
    this.send({
      type: "authenticate",
      data: { token: this.info.token, controllerId: this.controllerId, takeover },
    });
  }
  send(frame: unknown) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(frame));
  }
  frame(frame: DriveFrame) {
    if (this.authenticated && this.socket && this.socket.bufferedAmount < 65536)
      this.send({ type: "frame", data: frame });
  }
  async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.info.baseUrl}${path}`, {
      ...options,
      headers: {
        authorization: `Bearer ${this.info.token}`,
        "x-controller-id": this.controllerId,
        ...options.headers,
      },
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({ error: `请求失败（${response.status}）` }));
      throw new Error(String(body.error));
    }
    return response.status === 204 ? (undefined as T) : response.json();
  }
  async settings(settings: SceneSettings): Promise<ProjectState> {
    const project = await this.request<unknown>("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(settings),
    });
    if (!isProject(project)) throw new Error("服务返回的场景结构无效");
    return project;
  }
  async upload(file: File, kind: AssetKind): Promise<Asset> {
    if (file.size > (kind === "model" ? 128 : 24) * 1024 * 1024)
      throw new Error(kind === "model" ? "模型不能超过 128 MiB" : "背景不能超过 24 MiB");
    const asset = await this.request<unknown>(
      `/api/assets?kind=${kind}&name=${encodeURIComponent(file.name)}`,
      {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: file,
      },
    );
    if (!isAsset(asset)) throw new Error("服务返回的资源结构无效");
    return asset;
  }
  remove(id: string) {
    return this.request<void>(`/api/assets/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.socket?.close();
  }
}
