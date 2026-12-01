# AI Film Studio

A local-first production workspace for planning AI-assisted films and submitting real ComfyUI API workflows.

## Product scope

AI Film Studio separates the production workspace from the rendering engine:

- **Production workspace:** projects, scenes, shot design, characters, prompts, assets and job history are stored in the browser using IndexedDB.
- **Rendering adapter:** submits an imported ComfyUI **API-format workflow** to a ComfyUI server, tracks execution and retrieves generated outputs.
- **No fake rendering:** the app never labels a mock result as a generated video. A render can only be submitted when a server and valid workflow are configured.

## Deploy on GitHub Pages

1. Open repository **Settings → Pages**.
2. Under **Build and deployment**, choose **Deploy from a branch**.
3. Select branch `main` and folder `/(root)`, then save.
4. Open the Pages URL shown by GitHub.

The application is a static site and needs no build step or package installation.

## Install on iPhone

Open the HTTPS GitHub Pages URL in Safari, tap **Share → Add to Home Screen**. The service worker caches the application shell for subsequent offline use.

## Connect ComfyUI

1. Run ComfyUI on a server you own or are explicitly authorized to use.
2. Make the server reachable over HTTPS when this app is served over HTTPS.
3. Configure the server's CORS policy for this site's origin. Do not expose an unauthenticated ComfyUI instance to the public internet.
4. In **Settings**, enter the server base URL and test the connection.
5. In **Workflow**, import a ComfyUI **API-format JSON** workflow (not the regular UI workflow export).
6. Map the positive prompt, negative prompt and seed inputs to the correct node IDs and input names in that workflow.
7. Open a shot and use **Send to render queue**.

ComfyUI's public API uses `POST /prompt` for submissions, `GET /history/{prompt_id}` for completed output metadata and `/ws` for execution events. The app uses these documented routes and falls back to polling history when WebSocket events are unavailable.

## Security and privacy

- Projects, assets, workflow JSON and job history are stored locally in this browser profile. They are not synced to a cloud account.
- Server URLs are stored in local settings. Optional bearer credentials are held in memory for the current page session only and are not persisted.
- Never paste personal passwords or unrelated secrets into the app.
- Only connect to a ComfyUI endpoint you control or are authorized to use. ComfyUI deployments may not provide authentication by default.
- This repository does not contain a GPU runtime or hosted inference capacity. Actual image/video generation requires a configured ComfyUI server with compatible models and nodes.

## Current implementation

- Responsive production workspace and installable PWA shell.
- IndexedDB persistence for projects, jobs and local assets.
- Scene and character management.
- Prompt composition from scene direction and project visual bible.
- JSON project export/import.
- ComfyUI API workflow import, input mapping, connectivity test, submission, live/polled job tracking and output preview.

## Development

No third-party runtime dependencies are used. Source code is plain JavaScript ES modules and CSS.
