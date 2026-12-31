# chat-demo

[English](README.md) | 简体中文

基于 DeepSeek API 的静态聊天示例。无需应用后端，浏览器直接请求配置的 API 服务。

点击 [在线体验](https://deepseek-ai.github.io/chat-demo/) 即可使用，也可以前往 [Releases](https://github.com/deepseek-ai/deepseek-chat-demo/releases) 下载压缩包，解压后双击 `index.html` 在本地使用，无需安装或构建。首次使用时，请在设置中填写 API Key。

## 运行

准备 Node.js 22.12+ 和 pnpm：

```sh
git clone https://github.com/deepseek-ai/chat-demo.git
cd chat-demo
pnpm install
pnpm dev
```

打开 http://localhost:8090 。

生成静态产物：

```sh
pnpm build
```

产物位于 `dist/`，可部署到静态服务器，也可直接打开 `dist/index.html`。直接打开时，浏览器和 API 服务需允许 `file://` 页面的存储与跨域请求。

## 功能

- 多会话、自动标题、重命名以及单选或多选删除、多选导出；编辑提问、重新生成和切换消息分支。
- 流式回答、深度思考、智能搜索、链接阅读与来源引用；支持停止和符合条件的继续生成。
- 附件上传、粘贴与拖拽，语音输入和回复朗读；移动端录音时输入框首行显示实时频谱。
- Markdown、代码高亮、KaTeX 公式和 Mermaid 图表。
- 简体中文与英文、浅色与深色主题、移动端布局、位置设置、历史导入导出。
- 设置中支持从 models.dev 添加可信供应商，也支持配置自定义的 OpenAI Compatible、OpenAI Responses 和 Anthropic 接口。填入 Base URL 与 API Key 后可以获取模型，再以多选方式配置支持的推理等级、上下文与输出上限和多模态输入能力。输入区的模型菜单会合并展示模型与本次推理等级。

### 各协议的模型工具

- **OpenAI Responses**（ChatGPT 官方接口或转发 Responses 的反代）：输入区的「智能搜索」开关会启用官方 `web_search` 工具（失败时自动回退到 `web_search_preview`），「生成图片」开关会启用 `image_generation` 工具，生成的图片直接显示在回复中。
- **Anthropic / DeepSeek**：标准 Anthropic 模型使用官方 `web_search_20250305` 工具。官方内置 DeepSeek 供应商按默认使用 DeepSeek 扩展接口（`deepseek_web_search`、`deepseek_read_url` 和 Files API）。第三方供应商不按模型名称切换接口，所有模型都按配置的协议处理；同一个供应商卡片可以同时列出 GPT 和 DeepSeek 等模型。
- **图片与文件输入**：只有官方内置 DeepSeek 会走 Files API 上传。第三方供应商统一按协议从 IndexedDB 读取原件，把图片和 PDF 以内联 base64 发送；文本、代码、CSV 以及 DOCX/XLSX/PPTX 会先在本地提取文字再随请求发送。

## 数据

API Key 和设置保存在浏览器 localStorage，会话及附件原件保存在 IndexedDB，本地数据按浏览器用户配置和站点源（origin）隔离。发送对话、上传附件和使用语音功能时，相应内容会提交给配置的 API 服务。

设置中的历史导入导出使用 ZIP 格式。导入会在确认并校验成功后替换全部本地会话和附件。导出支持选择部分或全部历史对话，包含所选会话与本地可用的图片原件，不包含 API Key、设置或非图片附件原件；侧边栏也支持多选删除会话记录和多选导出所选会话。格式与保留范围见[历史导入导出](src/services/chat/history/README.md)。

设置 → 数据管理 → 删除对话，可多选本地会话并在确认后删除；侧边栏多选删除具有相同效果。删除后会清理所选会话、不再被其他会话引用的本地附件原件及对应未发送草稿，停止所选会话正在生成的回复；若当前会话被删除则回到新对话。API Key 和其他设置保留，已上传到 API 服务的文件不受影响。

## 开发

| 命令          | 用途                |
| ------------- | ------------------- |
| `pnpm dev`    | 启动开发服务器      |
| `pnpm build`  | 构建到 `dist/`      |
| `pnpm type`   | TypeScript 类型检查 |
| `pnpm lint`   | oxlint 检查         |
| `pnpm format` | oxfmt 格式化        |

[rspack.config.ts](rspack.config.ts) 默认连接 `https://api.deepseek.com`。`createConfig({ apiOrigin, devServer })` 支持自定义 API 地址和开发服务器代理。

聊天默认使用 `deepseek-flash`，通过 Anthropic 兼容的 Messages / Files API 通信；语音使用 ASR / TTS 接口。请求使用搜索、链接阅读、标题和 `latest_reminder` 等扩展，接入服务需支持相应能力。附件实际支持的格式以服务端校验为准。

```text
src/
  app/                 应用布局、主题与全局样式
  components/          聊天、设置、Markdown 等界面组件
  i18n/                中英文文案
  services/
    api/               API 请求、SSE 与协议类型
    chat/              会话、消息分支、本地存储与历史导入导出
    markdown/          Markdown 解析、代码高亮与图表
    speech/            录音与朗读
  utils/               通用工具
```

## 许可证

[MIT](LICENSE)。构建会将许可证复制到 `dist/LICENSE`，分发时请一并保留；第三方依赖遵循各自的许可证。
