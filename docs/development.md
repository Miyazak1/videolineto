# 开发环境与迁移

在 Windows 上使用 Git、Node.js 24.9 或更新的 24.x 版本与 Microsoft Edge。在项目目录运行以下命令。`--legacy-peer-deps` 让 npm 只安装独立开发依赖。Harness 运行时依赖由宿主提供。

```powershell
npm install --legacy-peer-deps
npm test
npm run build -- --out-dir "$env:TEMP/videoline-build"
```

浏览器测试使用本机 Edge，测试页面为离线夹具。已有 Playwright 安装时，可以把 `MEDIA_PLAYWRIGHT_MODULE` 设为其绝对模块路径。通用构建命令构建工作台插件。原生 Chat 和右侧栏使用 `src/chat-index.mjs`、`src/search-sidebar-client.jsx` 与 `scripts/build-chat-plugin.mjs`。该脚本需要 `--out-dir`、`--isolation-manifest` 和 `--config-ref`。请为新设备准备自己的 Harness 0.2.1-rc.3 运行时、隔离清单和配置。历史验收脚本中的 `E:\DSH` 和 `E:\CodexData` 是原机路径，使用前需核对。

实际连接 DeepSeek 时，可复制 `.env.example` 为项目根目录的 `.env`，在本机填入 `DEEPSEEK_API_KEY`。抖音登录在新设备的专用浏览器中由本人完成。Git 仓库包含开发源码与测试，原设备的数据库、浏览器资料、授权回执和真实采集记录需单独保管。
