# 第三方资源

仓库不包含第三方角色、背景或动作资源。用户导入的模型与背景不会改变原有授权；请根据作者提供的条款确认直播、商业使用与再分发权限。

几何测试角色与背景由 `scripts/create-test-avatar.mjs` 生成，属于本项目 MIT 代码的测试产物。VRM 文件的标准元信息遵循 VRM 1.0 约定，附加许可注明 MIT。

## MediaPipe

- 运行时：`@mediapipe/tasks-vision`，具体版本由 pnpm lockfile 固定，Apache-2.0，来源为 Google MediaPipe 官方 npm 包。
- WASM / JS：下载准备脚本从已安装的相同版本包复制；打包时应保留该包 LICENSE / NOTICE。
- 追踪模型：Google 官方 MediaPipe 模型存储，固定版本路径、字节数和 SHA-256 见 [tracking-assets.json](tracking-assets.json)。不使用 latest URL。
- 来源与说明：Google 官方的 Face Landmarker、Hand Landmarker、Pose Landmarker 文档及 MediaPipe 仓库。追踪模型按其官方发布的许可条款使用；模型与运行时的许可不能由本项目 MIT 许可证替代。发布安装包前应核对下载版本的模型卡与随包声明。

模型下载到被 Git 忽略的 `apps/web/public/tracking/`。安装包构建前下载并校验；无资源时仍可使用模型导入、背景与音频口型，摄像头追踪会说明缺少资源。

项目使用的 Three.js、three-vrm、React、Tauri 与其他依赖，各自遵循包内许可证。发布时保留依赖要求的版权与许可信息。
