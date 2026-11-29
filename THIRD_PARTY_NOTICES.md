# 第三方软件与素材

LumoraX 代码采用 MIT。其依赖与用户资源仍受各自许可证约束。

| 软件                   | 用途             | 许可证           |
| ---------------------- | ---------------- | ---------------- |
| Tailwind CSS           | 界面样式         | MIT              |
| shadcn/ui / Radix UI   | 界面组件         | MIT              |
| Lucide                 | 界面图标         | ISC              |
| React                  | 控制面板         | MIT              |
| Three.js               | WebGL 渲染       | MIT              |
| three-vrm              | VRM 加载与运行时 | MIT              |
| Tauri                  | 桌面框架         | MIT / Apache-2.0 |
| Axum / Tokio           | 本地服务         | MIT              |
| MediaPipe Tasks Vision | 关键点检测运行时 | Apache-2.0       |

完整依赖版本见 `pnpm-lock.yaml` 与 `Cargo.lock`。这张表不是所有传递依赖的完整声明；分发构建应同时保留实际依赖包要求的许可证和版权信息。

仓库没有第三方角色和背景文件。追踪模型与 WASM 的来源、获取方式和校验清单见 `docs/third-party-assets.md` 与 `docs/tracking-assets.json`。模型许可证应按其来源单独确认，不能由框架或本项目许可证替代。

shadcn/ui 组件源码的许可证见 `apps/web/src/components/ui/LICENSE`。
