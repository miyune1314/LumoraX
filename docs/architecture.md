# 数据流与边界

`apps/web` 提供控制面板和 `/output`。`packages/avatar` 渲染 VRM，`packages/tracking` 负责音频、视觉 Worker 与关键点重定向。`crates/server` 管理资源、持久化、控制权和 WebSocket。独立命令行入口与 Tauri 共用该服务。

服务仅绑定 127.0.0.1。控制 URL 的随机凭据位于 fragment 中，不经 HTTP 日志或 Referer 发送；页面读取后将其移入 sessionStorage 并清理地址栏。Tauri 通过只向主窗口开放的命令读取连接信息。

## 连接

WebSocket `/api/ws` 不接受查询参数凭据。新连接先收到完整 `snapshot` 与当前 `controller`。输出端只读；控制端发送：

```json
{ "type": "authenticate", "data": { "token": "…", "controllerId": "UUID", "takeover": false } }
```

已有人控制时，新页面保持只读。用户点击接管后发送 `takeover: true`，服务广播新 owner。旧页面停止设备，写接口检查控制凭据与 owner，驱动帧还检查连接身份、协议版本和递增序号。

驱动帧包含表情权重、标准化骨骼四元数、口型与手势序号。时间戳用于诊断，不用来比较不同页面的单调时钟；渲染端按自己的接收时间判定过期。控制输入停止后 400～500ms 开始回退，嘴巴闭合、骨骼平滑回到待机。

场景变更可靠保存后广播完整快照。高频驱动不会写磁盘。发送端缓冲超限时跳帧；输出端队列落后时丢弃过时事件并重取场景快照。场景更改使用 HTTP，驱动使用 WebSocket。

## HTTP

| 接口                                               | 用途         | 权限             |
| -------------------------------------------------- | ------------ | ---------------- |
| `GET /api/state`                                   | 完整场景     | 只读             |
| `GET /api/assets/:id`                              | 已导入资源   | 只读             |
| `POST /api/assets?kind=model或background&name=...` | 原始文件上传 | 控制凭据与 owner |
| `PUT /api/settings`                                | 完整设置替换 | 控制凭据与 owner |
| `DELETE /api/assets/:id`                           | 移除资源     | 控制凭据与 owner |

写入携带 `Authorization: Bearer …` 与 `X-Controller-Id`。HTTP 与 WebSocket 检查 Host 和明确列出的 Origin。不监听局域网，不为局域网提供权限模型。

模型与背景以随机 ID 保存到应用数据目录的 `assets/`，网页使用本地 HTTP 资源地址。项目 JSON 采用临时文件、同步与替换方式保存，写入失败时不提交内存状态。删除资源先更新场景再清理文件。磁盘损坏或文件丢失在控制面板提示，不把错误面板输出到直播。

## 桌面权限

原生文件选择在 Rust 发起并导入；拖拽只接受原生 drop 事件登记过的一次性路径。HTTP 不接受磁盘路径。IPC 检查主窗口身份，capabilities 只授予主窗口必需能力。摄像头和麦克风只有可信主页面能够请求；其他权限拒绝，原生系统提示仍由操作系统处理。

WebView 支持差异必须实测。Worker 使用 CPU 推理以避免依赖 Worker WebGL；仍需要浏览器支持相应 WASM、ImageBitmap 和 MediaPipe API。每次只推理一帧，忙时不排队。
