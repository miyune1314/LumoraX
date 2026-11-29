# LumoraX

在本机用虚拟角色直播。导入 VRM 模型，选择麦克风和背景，把输出网页添加到 OBS。

提供浏览器和 Tauri 桌面端，目前需要从源码运行。已测范围和限制见 [验证记录](docs/validation.md)。

## 已实现

- VRM 1.0 文件选择、拖拽导入、预览、切换和移除；角色位置、缩放、朝向与镜头调整。
- PNG、JPEG、WebP 静态背景导入、等比显示、裁切、缩放和偏移。
- 角色与背景保存在本机，重启后恢复。背景可仅用于预览，也可输出到 OBS。
- 麦克风音量驱动开合嘴，支持噪声门、灵敏度与平滑；不回放麦克风声音。
- 自动眨眼、呼吸、模型支持的表情、挥手与招手预设。
- 本地摄像头脸部、双手与上半身关键点检测，Worker 推理及基础骨骼重定向。追踪效果需要针对实际设备和模型调试，见验证记录。
- OBS 独立输出页面、状态重连、控制页面接管。输出页不采集设备。

不支持 MMD 的 PMX/PMD/VMD、Live2D、视频背景或任意 3D 场景。没有内置 Miku 模型；请自行取得允许使用的 VRM 1.0 资源。

## 从源码运行

需要 Node.js（版本见 `.node-version`）、pnpm（版本见 `package.json`）和 Rust（版本见 `rust-toolchain.toml`）。桌面构建还需要 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/)。

```sh
git clone https://github.com/zakonet/LumoraX.git
cd LumoraX
npm install -g pnpm@12.23.0
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 先构建静态页面，再并行启动 Vite 和 Rust 服务。使用终端显示的带 `#key=` 的控制地址操作；凭据只保存在当前浏览器会话中，每次服务启动会更新。独立服务默认地址为 `http://127.0.0.1:3939`，Vite 为 `http://127.0.0.1:5173`。

如果使用 Vite 热更新，把启动时的同一 `#key=...` 加在 Vite 地址末尾后打开。不要分享带凭据的控制地址。无凭据页面只读，OBS 使用的输出地址不含控制凭据。

```sh
pnpm dev:desktop     # Tauri 开发模式
pnpm build           # 构建 WebUI 与独立服务
pnpm package         # 为当前系统构建桌面安装包
```

独立服务的构建产物为 `target/release/lumorax`（Windows 为 `.exe`），需要同时携带 `apps/web/dist`。从仓库根目录运行，或通过环境变量设置网页目录：

| 环境变量           | 默认值           | 说明                       |
| ------------------ | ---------------- | -------------------------- |
| `LUMORAX_PORT`     | `3939`           | 本地端口，仅监听 127.0.0.1 |
| `LUMORAX_DATA_DIR` | 系统应用数据目录 | 独立服务的资源与设置目录   |
| `LUMORAX_WEB_DIR`  | `apps/web/dist`  | 独立服务的静态页面目录     |

桌面端使用 Tauri 应用数据目录与打包资源目录，不读取后两个变量。应用启动时端口被占用会报错；同时运行桌面端与独立服务时，为其中一个设置不同的端口。

### Linux 桌面依赖

Debian / Ubuntu 的包名可能因版本不同而变化，Debian 13 可用：

```sh
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev patchelf \
  gstreamer1.0-plugins-good gstreamer1.0-plugins-bad
```

Windows 使用 WebView2；macOS 使用 WKWebView；Linux 使用 WebKitGTK。浏览器模式建议先使用 Chrome，系统 WebView 的设备与推理能力需要分别验证。不能把浏览器测试通过视为桌面端或所有系统均已通过。

## 使用

1. 打开控制面板，在“角色”中导入 `.vrm`；也可把文件拖到窗口。
2. 在“背景”中导入图片。默认只用于预览；勾选“将背景输出到 OBS”后才出现在直播输出。
3. 开启麦克风，调节噪声门与口型灵敏度。口型是基于音量的开合嘴，不是音素识别。
4. 在 OBS 添加“浏览器”来源，URL 填 `http://127.0.0.1:3939/output`，宽高与“直播输出”设置一致。
5. 在 OBS 单独添加麦克风音频输入。LumoraX 不向输出页转发音频。

控制面板需要保持运行。关闭控制端、断开设备或追踪失效后，角色会平滑回到待机状态。快捷键只在控制页面未聚焦表单控件时生效：`1` 挥手、`2` 招手、`0` 自然表情；目前没有系统全局快捷键。

### 摄像头追踪

先获取固定版本的追踪资源：

```sh
pnpm tracking:download
pnpm build:web
```

下载脚本校验 SHA-256，并从已安装的 MediaPipe 包复制 WASM 到本地。下载一次后运行不再需要联网。离线环境可在另一台机器准备 `apps/web/public/tracking` 后整体复制，再构建。

在“声音与动作”选择摄像头，开启追踪，正对镜头后点击“重新校准脸部朝向”。尽量让肩、肘、手腕和手指同时入镜。镜像预览仅影响本地显示；左右手标签纠正是单独选项。脸部、手指与上半身重定向属于基础实现，遮挡、单目深度误差和模型差异会影响动作，尚未完成真人效果验证。

原始摄像头帧与麦克风音频不上传、不默认录制。OBS 页面只接收骨骼、表情和场景状态。

## 开发

WebUI 使用 Tailwind CSS 4 和 shadcn/ui。组件源码在 `apps/web/src/components/ui`，主题变量在 `apps/web/src/style.css`，配置见 `apps/web/components.json`。

```sh
pnpm protocol        # 从 Rust 定义生成 TypeScript 协议
pnpm typecheck
pnpm lint
pnpm test
pnpm format
```

修改 Rust 协议后提交生成文件。`pnpm lint` 检查前端与共享服务；桌面 Rust 检查由三平台 CI 单独运行。

可生成没有第三方模型依赖的几何测试角色和背景，用于手动检查真实导入流程：

```sh
node scripts/create-test-avatar.mjs
```

文件生成到 `.local/fixtures/`，不会自动导入应用。该角色只用于测试流程，不代表最终角色效果；测试表情绑定也不能代替实际模型验证。

参见 [贡献说明](CONTRIBUTING.md)、[协议与状态流](docs/architecture.md)、[资源来源](docs/third-party-assets.md)。

代码采用 [MIT](LICENSE) 许可证，导入的角色与素材遵循各自的授权条款。
