# chat-demo

English | [简体中文](README.zh-CN.md)

A static chat demo powered by the DeepSeek API. No application backend is required: the browser connects directly to the configured API service.

You can [try the app online](https://deepseek-ai.github.io/chat-demo/) or download the archive from [Releases](https://github.com/deepseek-ai/deepseek-chat-demo/releases), extract it, and double-click `index.html` to use it locally without installation or a build. Enter your API key in Settings before your first chat.

## Getting started

Install Node.js 22.12+ and pnpm, then run:

```sh
git clone https://github.com/deepseek-ai/chat-demo.git
cd chat-demo
pnpm install
pnpm dev
```

Open http://localhost:8090.

To build the static site:

```sh
pnpm build
```

The output is written to `dist/`. Deploy it to a static web server or open `dist/index.html` directly. Opening the file directly requires browser support for storage on `file://` pages and an API service that permits their cross-origin requests.

## Features

- Multiple conversations with automatic titles, renaming, and single or multi-select deletion and export; edit prompts, regenerate replies, and switch between message branches.
- Streaming replies, deep thinking, smart search, link reading, and source citations; stop generation or continue eligible replies.
- Upload, paste, or drag and drop attachments; use voice input and read replies aloud. A live audio spectrum appears in the first row of the input area while recording on mobile.
- Markdown, syntax highlighting, KaTeX math, and Mermaid diagrams.
- Simplified Chinese and English, light and dark themes, mobile layouts, location settings, and chat history import and export.
- Provider settings with trusted providers from models.dev and custom OpenAI Compatible, OpenAI Responses, or Anthropic endpoints. Models can be fetched from a provider after entering its Base URL and API key, then multi-select supported reasoning levels, context/output limits, and input modalities before saving. The current model menu combines model and reasoning-level selection.

### Tools by protocol

- **OpenAI Responses** (ChatGPT official API or a reverse proxy that forwards Responses): the search toggle enables the native `web_search` tool (with automatic fallback to `web_search_preview`), and the image toggle enables `image_generation`. Generated images are shown in the reply.
- **Anthropic / DeepSeek**: standard Anthropic models use the official `web_search_20250305` tool. The built-in DeepSeek provider keeps using DeepSeek's Anthropic extensions (`deepseek_web_search`, `deepseek_read_url`, and the Files API) by default. Third-party providers never switch endpoints or protocols based on model names; every model follows the configured protocol. One provider card can list GPT, DeepSeek, and other models together under the same protocol.
- **Image and file input**: attachments are uploaded through the Files API only for the built-in DeepSeek provider. Third-party providers read the original from IndexedDB and send images/PDFs inline as base64 according to their configured protocol; text, code, CSV, and DOCX/XLSX/PPTX are extracted to text locally before being sent.

## Data and storage

Your API key and settings are stored in the browser's localStorage. Conversations and original attachments are stored in IndexedDB. Local data is isolated by browser profile and site origin. Sending messages, uploading attachments, and using speech features sends the relevant content to the configured API service.

History import and export in Settings use ZIP archives. After confirmation and successful validation, importing replaces all local conversations and attachments. Export supports selecting some or all conversations from the session list, and includes selected conversations and locally available original images, but excludes API keys, settings, and original non-image attachments. The sidebar also supports multi-select deletion and export of selected conversations. See the [history import/export documentation (Chinese)](src/services/chat/history/README.md) for the archive format and preservation details.

Settings → Data → Delete chats lets you select one or more local conversations to delete after confirmation. Deleted conversations, original attachments no longer referenced by other conversations, and their unsent drafts are removed; it stops ongoing replies for deleted conversations and returns to a new chat if the active one was removed. Your API key and settings are preserved; files already uploaded to the API service are not deleted.

## Development

| Command       | Description                  |
| ------------- | ---------------------------- |
| `pnpm dev`    | Start the development server |
| `pnpm build`  | Build into `dist/`           |
| `pnpm type`   | Run TypeScript type checks   |
| `pnpm lint`   | Lint with oxlint             |
| `pnpm format` | Format with oxfmt            |

[rspack.config.ts](rspack.config.ts) uses `https://api.deepseek.com` by default. Use `createConfig({ apiOrigin, devServer })` to customize the API origin and development server proxy.

Chat uses `deepseek-flash` by default through Anthropic-compatible Messages / Files APIs. Speech features use ASR / TTS endpoints. Requests include extensions for search, link reading, titles, and `latest_reminder`, so the configured service must support the corresponding capabilities. Supported attachment formats are determined by server-side validation.

```text
src/
  app/                 Application layout, themes, and global styles
  components/          Chat, settings, Markdown, and other UI components
  i18n/                English and Chinese translations
  services/
    api/               API requests, SSE, and protocol types
    chat/              Conversations, message branches, storage, and history import/export
    markdown/          Markdown parsing, syntax highlighting, and diagrams
    speech/            Audio recording and read-aloud playback
  utils/               Shared utilities
```

## License

[MIT](LICENSE). The build copies the license to `dist/LICENSE`; include it when distributing the app. Third-party dependencies are subject to their own licenses.
