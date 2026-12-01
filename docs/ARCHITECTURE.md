# Architecture

## 1. System boundary

AI Film Studio is a static, browser-hosted production client. It does not run model inference, host model weights or provide GPU time.

```text
Safari / Browser
  ├── UI (src/app.js + styles.css)
  ├── Domain utilities (src/core/utils.js)
  ├── Local persistence (src/core/db.js → IndexedDB)
  └── ComfyUI adapter (src/services/comfyui.js)
          │ HTTPS + CORS
          ▼
      User-managed ComfyUI server
          ├── POST /prompt
          ├── GET /queue
          ├── GET /history/{prompt_id}
          ├── GET /view
          └── WS /ws
```

The browser client and render server are separate trust boundaries. A project must remain editable when the server is offline.

## 2. Front-end modules

| Module | Responsibility |
| --- | --- |
| `src/app.js` | Route rendering, user interactions, project/scene/character workflows, queue orchestration |
| `src/core/utils.js` | IDs, escaping, formatting, input validation and prompt composition |
| `src/core/db.js` | IndexedDB schema, persistence and import/export |
| `src/services/comfyui.js` | URL validation, API-format workflow validation, parameter binding, HTTP requests, WebSocket events, polling and output URLs |
| `styles.css` | Responsive design system |
| `sw.js` | Static application shell cache |

There are no runtime framework dependencies and no build step.

## 3. Persistence model

IndexedDB database: `ai-film-studio`, schema version 2.

- `projects`: project metadata, visual bible, scenes and characters.
- `jobs`: ComfyUI prompt IDs, local project/scene references, status, progress and output metadata.
- `assets`: local binary files (Blob) and metadata.
- `workflows`: imported API workflow and prompt/seed mappings.

The ComfyUI base URL is stored in localStorage. An optional Bearer token is kept in page memory only and is intentionally not persisted. Clearing Safari website data removes local projects and assets; export project/backup data before clearing it.

## 4. Render lifecycle

1. The user imports a ComfyUI API-format JSON graph.
2. The user maps the positive prompt, negative prompt and optional seed to node IDs and input names.
3. The client validates that every graph node contains a `class_type` and an `inputs` object.
4. The client clones the imported graph and applies values to the mapped inputs.
5. It submits `{ prompt, client_id }` to `POST /prompt`.
6. The returned `prompt_id` is stored as a local job.
7. The client reads WebSocket events from `/ws` and polls `/queue` and `/history/{prompt_id}` as a fallback.
8. On completion, media metadata is converted into ComfyUI `/view` URLs and displayed in the job card.

A successful submission means that ComfyUI accepted the job. It does not guarantee that the workflow will finish; model, node, VRAM, filesystem or runtime errors can still cause failure.

## 5. Workflow responsibilities

The imported workflow owns model-specific details such as:

- checkpoint / diffusion model selection;
- text encoders and conditioning paths;
- sampler, scheduler and step count;
- image width, height and batch size;
- video frame count, FPS and temporal modules;
- output node type and file format;
- model-specific custom nodes.

The current app binding editor controls positive text, negative text and an optional seed. Other workflow values remain as configured in the imported graph. Later iterations can add typed controls for dimensions, duration, frame count, FPS, adapters and reference-image inputs.

## 6. Security considerations

- Only connect to a server the user controls or is authorized to use.
- Serve this app over HTTPS and use an HTTPS ComfyUI endpoint to avoid mixed-content blocking.
- Configure CORS for the exact Pages origin.
- Put remote ComfyUI behind authentication and network restrictions. A default ComfyUI instance should not be exposed directly to the public internet.
- A browser token is not a substitute for server-side authentication. Browser WebSocket APIs cannot attach arbitrary Authorization headers.
- Imported workflows are treated as data, not executable browser code.

## 7. Test strategy

Run:

```sh
npm run check
npm test
```

GitHub Actions runs both commands on pushes to `main` and pull requests targeting `main`.

Unit tests cover shared domain utilities and ComfyUI API workflow validation. They do not replace an end-to-end test against a live ComfyUI server with the exact models and custom nodes used by a production workflow.
