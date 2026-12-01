import {
  db, createProject, saveProject, saveJob, saveAsset, exportBackup, importBackup,
  getWorkspaceSnapshot, saveWorkflow, getWorkflow
} from "./core/db.js";
import {
  escapeHTML as e, formatDate, formatBytes, downloadJSON, readJSONFile,
  makeScene, makeCharacter, composePrompt, validateProject, uid, safeError, truncate
} from "./core/utils.js";
import { ComfyUIClient, inspectWorkflow } from "./services/comfyui.js";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const ROOT = $("#app");
const ROUTES = new Set(["dashboard", "projects", "studio", "characters", "assets", "workflow", "queue", "settings"]);
const state = {
  route: location.hash.replace("#", "") || "dashboard",
  projects: [], jobs: [], assets: [], activeProjectId: null, activeSceneId: null,
  workflow: null, baseUrl: localStorage.getItem("afs-comfy-url") || "",
  sessionToken: "", connected: false, connectionError: "", tracked: new Set(),
  assetUrls: new Map(), saveTimer: null, menuOpen: false
};

function project() {
  return state.projects.find(item => item.id === state.activeProjectId) || null;
}
function scene() {
  const current = project();
  return current?.scenes.find(item => item.id === state.activeSceneId) || current?.scenes[0] || null;
}
function sortNewest(items) {
  return [...items].sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
}
function toast(message, type = "success") {
  const region = $("#toastRegion");
  const node = document.createElement("div");
  node.className = `toast ${type}`;
  node.textContent = message;
  region.append(node);
  setTimeout(() => node.remove(), 4200);
}
function setSaveIndicator(label = "Saved to this device") {
  const el = $("#saveIndicator");
  if (el) el.innerHTML = `<i></i> ${e(label)}`;
}
async function refreshData() {
  const snapshot = await getWorkspaceSnapshot();
  state.projects = sortNewest(snapshot.projects);
  state.jobs = sortNewest(snapshot.jobs);
  state.assets = sortNewest(snapshot.assets);
  if (!state.activeProjectId || !state.projects.some(p => p.id === state.activeProjectId)) {
    state.activeProjectId = state.projects[0]?.id || null;
  }
  if (state.activeProjectId) {
    const current = project();
    if (!current?.scenes.some(s => s.id === state.activeSceneId)) state.activeSceneId = current?.scenes[0]?.id || null;
  }
  $("#queueCount").textContent = String(state.jobs.filter(job => ["queued", "running"].includes(job.status)).length);
  updateEngineStatus();
}
function updateEngineStatus() {
  const dot = $("#engineDot");
  const label = $("#engineLabel");
  const sub = $("#engineSub");
  if (dot) dot.classList.toggle("connected", state.connected);
  if (label) label.textContent = state.connected ? "Engine connected" : "Engine disconnected";
  if (sub) sub.textContent = state.connected ? new URL(state.baseUrl).host : "Connect a render server";
}
function navigate(route) {
  state.route = ROUTES.has(route) ? route : "dashboard";
  if (location.hash !== `#${state.route}`) history.replaceState(null, "", `#${state.route}`);
  render();
  $("#sidebar").classList.remove("open");
}
function pageHeading(kicker, title, description, actions = "") {
  return `<div class="page-heading"><div><div class="eyebrow">${e(kicker)}</div><h1>${e(title)}</h1><p>${e(description)}</p></div><div class="heading-actions">${actions}</div></div>`;
}
function panel(title, subtitle, body, actions = "") {
  return `<section class="panel"><div class="panel-header"><div><h2 class="panel-title">${title}</h2>${subtitle ? `<div class="panel-subtitle">${subtitle}</div>` : ""}</div>${actions}</div><div class="panel-body">${body}</div></section>`;
}
function emptyState(icon, title, description, action = "") {
  return `<div class="empty-state"><div class="empty-icon">${icon}</div><h3>${e(title)}</h3><p>${e(description)}</p>${action}</div>`;
}
function projectCard(item) {
  const initials = String(item.name || "AF").split(/\s+/).slice(0, 2).map(word => word[0] || "").join("").toUpperCase();
  return `<div class="project-row">
    <span class="project-thumb">${e(initials)}</span>
    <button class="project-row-main" data-action="open-project" data-id="${e(item.id)}" style="text-align:left;background:transparent;border:0;color:inherit;cursor:pointer">
      <strong>${e(item.name)}</strong><small>${e(item.genre || "Unclassified")} · ${item.scenes.length} scenes · Updated ${e(formatDate(item.updatedAt))}</small>
    </button>
    <span class="project-row-meta">${e(item.aspectRatio || "16:9")}<br><span>OPEN ↗</span></span>
    <button class="btn btn-small btn-danger" data-action="delete-project" data-id="${e(item.id)}" aria-label="Delete ${e(item.name)}">Delete</button>
  </div>`;
}
function renderDashboard() {
  const totalScenes = state.projects.reduce((sum, item) => sum + item.scenes.length, 0);
  const running = state.jobs.filter(job => ["queued", "running"].includes(job.status)).length;
  const completed = state.jobs.filter(job => job.status === "completed").length;
  const latest = state.projects.slice(0, 4);
  const recentJobs = state.jobs.slice(0, 4);
  const actions = `<button class="btn btn-primary" data-action="new-project">＋ New project</button>`;
  return pageHeading("PRODUCTION OVERVIEW", "Your creative workspace", "A structured space to develop stories, direct scenes and manage AI render pipelines.", actions) +
    `<div class="stat-grid">
      <div class="stat-card"><div class="stat-label">Active projects</div><div class="stat-value">${state.projects.length}</div><div class="stat-foot">Saved on this device</div></div>
      <div class="stat-card"><div class="stat-label">Scenes designed</div><div class="stat-value">${totalScenes}</div><div class="stat-foot">Across all productions</div></div>
      <div class="stat-card"><div class="stat-label">Jobs in progress</div><div class="stat-value stat-accent">${running}</div><div class="stat-foot">In the render pipeline</div></div>
      <div class="stat-card"><div class="stat-label">Completed renders</div><div class="stat-value">${completed}</div><div class="stat-foot">Outputs returned by ComfyUI</div></div>
    </div>
    <div class="dashboard-grid">
      <div>${panel("Recent projects", "Continue where you left off", latest.length
        ? `<div class="project-list">${latest.map(projectCard).join("")}</div>`
        : emptyState("▤", "Start with a blank canvas", "Create a production to organize its visual direction, characters and scenes.", `<button class="btn btn-primary" data-action="new-project">Create first project</button>`),
        `<a class="btn btn-small btn-quiet" href="#projects">View all →</a>`)}
      </div>
      <div>${panel("Pipeline activity", "Render jobs from your projects", recentJobs.length
        ? `<div class="activity-list">${recentJobs.map(job => `<div class="activity-item"><span class="activity-bullet" style="background:${job.status === "completed" ? "var(--green)" : job.status === "error" ? "var(--red)" : "var(--accent)"}"></span><span><strong>${e(job.sceneTitle || "Render job")}</strong><small>${e(job.status)} · ${e(formatDate(job.createdAt, true))}</small></span></div>`).join("")}</div>`
        : emptyState("⌘", "No render activity", "Completed and running jobs will appear here.", `<a class="btn btn-small" href="#workflow">Configure workflow</a>`),
        `<a class="btn btn-small btn-quiet" href="#queue">Open queue →</a>`)}
      </div>
    </div>
    <div style="margin-top:16px">${panel("Production principles", "", `<div class="form-grid"><div><div class="section-label">LOCAL-FIRST WORKSPACE</div><p class="muted tiny">Your projects, scene notes, imported workflows and asset files stay in this browser profile. Export backups regularly before clearing browser data.</p></div><div><div class="section-label">REAL RENDER PIPELINE</div><p class="muted tiny">Generation requires a reachable ComfyUI server and a valid API-format workflow. The workspace never fabricates render results.</p></div></div>`)}</div>`;
}
function renderProjects() {
  return pageHeading("YOUR WORKSPACE", "Projects", "Each production holds its own visual bible, characters, scenes and render history.",
    `<button class="btn" data-action="import-backup">Import backup</button><button class="btn btn-primary" data-action="new-project">＋ New project</button>`) +
    (state.projects.length ? `<div class="project-list">${state.projects.map(projectCard).join("")}</div>`
      : emptyState("▤", "No productions yet", "Create a project to start shaping your film.", `<button class="btn btn-primary" data-action="new-project">Create project</button>`));
}
function selectOptions(values, current) {
  return values.map(value => `<option value="${e(value)}" ${value === current ? "selected" : ""}>${e(value)}</option>`).join("");
}
function field(label, name, value, { type = "text", placeholder = "", full = false, hint = "", options = null, rows = 3, scope = "scene" } = {}) {
  const cls = full ? "field full" : "field";
  const data = scope === "project" ? "data-project-field" : "data-scene-field";
  const control = options
    ? `<select class="select" ${data}="${e(name)}">${selectOptions(options, value)}</select>`
    : type === "textarea"
      ? `<textarea class="textarea" rows="${rows}" placeholder="${e(placeholder)}" ${data}="${e(name)}">${e(value || "")}</textarea>`
      : `<input class="input" type="${e(type)}" value="${e(value ?? "")}" placeholder="${e(placeholder)}" ${data}="${e(name)}">`;
  return `<div class="${cls}"><label>${e(label)}</label>${control}${hint ? `<small class="field-hint">${e(hint)}</small>` : ""}</div>`;
}
function renderStudio() {
  const current = project();
  if (!current) return pageHeading("DIRECTOR'S ROOM", "Scene editor", "Choose a project before designing shots.") +
    emptyState("▧", "No project selected", "The scene editor is organized inside each production.", `<button class="btn btn-primary" data-action="new-project">Create project</button>`);
  const active = scene();
  const castBlock = current.characters.length
    ? `<div class="field full"><label>CAST IN THIS SHOT</label><div class="cast-picker">${current.characters.map(character => `<label class="cast-option"><input type="checkbox" data-scene-character="${e(character.id)}" ${Array.isArray(active?.characterIds) && active.characterIds.includes(character.id) ? "checked" : ""}><span><strong>${e(character.name)}</strong><small>${e(character.role)} · ${e(truncate(character.appearance || "Appearance not described", 66))}</small></span></label>`).join("")}</div><small class="field-hint">Only selected characters are inserted into this shot's continuity prompt.</small></div>`
    : `<div class="field full"><div class="info-box">No characters in this project yet. Add them in the Characters section, then assign them to individual shots.</div></div>`;
  const sceneItems = current.scenes.map((item, index) => `<button class="scene-item ${active?.id === item.id ? "active" : ""}" data-action="select-scene" data-id="${e(item.id)}"><span class="scene-number">${String(index + 1).padStart(2, "0")}</span><span><strong>${e(item.title || "Untitled scene")}</strong><small>${e(item.shotSize || "Medium shot")} · ${Number(item.duration || 0)}s</small></span></button>`).join("");
  const scenePanel = `<section class="panel scene-sidebar"><div class="panel-header"><div><h2 class="panel-title">Scenes & shots</h2><div class="panel-subtitle">${current.scenes.length} planned</div></div><button class="btn btn-small btn-primary" data-action="add-scene">＋ Add</button></div><div class="scene-list">${sceneItems || `<div class="empty-state"><p>No scenes in this production yet.</p></div>`}</div></section>`;
  const stylePanel = `<div class="panel"><div class="panel-header"><div><h2 class="panel-title">Project & visual bible</h2><div class="panel-subtitle">Production identity and shared direction for every shot</div></div></div><div class="panel-body"><div class="form-grid">
    ${field("Project title", "name", current.name, {scope:"project",placeholder:"Production title",full:true})}
    ${field("Logline", "logline", current.logline, {scope:"project",type:"textarea",rows:2,placeholder:"One-sentence premise",full:true})}
    ${field("Genre", "genre", current.genre, {scope:"project",options:["Science fiction","Drama","Fantasy","Thriller","Mystery","Documentary","Animation","Adventure","Horror","Other"]})}
    ${field("Frame ratio", "aspectRatio", current.aspectRatio, {scope:"project",options:["16:9","9:16","1:1","2.39:1","4:3","3:2"]})}
    ${field("Visual style", "visualStyle", current.visualStyle, {scope:"project",placeholder:"e.g. grounded cinematic realism",full:true})}
    ${field("Color palette", "colorPalette", current.colorPalette, {scope:"project",placeholder:"e.g. cobalt shadows, warm amber highlights",full:true})}
    ${field("Continuity notes", "continuityNotes", current.continuityNotes, {scope:"project",type:"textarea",rows:3,placeholder:"Recurring wardrobe, props, environment and lighting rules",full:true})}
  </div></div></div>`;
  if (!active) return pageHeading("DIRECTOR'S ROOM", current.name, "Shape the project's look, then create its first shot.") +
    `<div class="studio-layout">${scenePanel}<div class="scene-editor">${stylePanel}${emptyState("＋", "Add your first scene", "Create a shot to begin directing this production.", `<button class="btn btn-primary" data-action="add-scene">Add first scene</button>`)}</div></div>`;
  const positive = composePrompt(current, active, current.characters);
  const negative = active.negativePrompt || "";
  return pageHeading("DIRECTOR'S ROOM", current.name, `${e(current.genre)} · ${e(current.aspectRatio)} · ${current.scenes.length} scenes`,
    `<button class="btn btn-quiet" data-action="export-project">Export project</button><button class="btn btn-primary" data-action="queue-render">◉ Send to render queue</button>`) +
    `<div class="studio-layout">${scenePanel}<div class="scene-editor">
      ${stylePanel}
      <div class="panel">
        <div class="panel-header"><div><h2 class="panel-title">Shot design</h2><div class="panel-subtitle">Scene ${String(current.scenes.indexOf(active) + 1).padStart(2,"0")} · Update fields to autosave locally</div></div><button class="btn btn-small btn-danger" data-action="delete-scene" data-id="${e(active.id)}">Delete scene</button></div>
        <div class="panel-body"><div class="form-grid">
          ${field("Scene title", "title", active.title, {full:true,placeholder:"Name this scene"})}
          ${field("Scene description", "description", active.description, {type:"textarea",rows:3,full:true,placeholder:"Where are we? What is visible in the frame?"})}
          ${field("Action / blocking", "action", active.action, {type:"textarea",rows:3,full:true,placeholder:"Describe the visible action and movement"})}
          ${field("Dialogue / audio direction", "dialogue", active.dialogue, {type:"textarea",rows:2,full:true,placeholder:"Optional dialogue, ambience or sound direction"})}
          ${castBlock}
          <div class="field full"><label>SHOT PARAMETERS</label><div class="shot-meta">
            ${field("Shot size","shotSize",active.shotSize,{options:["Extreme wide shot","Wide shot","Full shot","Medium shot","Medium close-up","Close-up","Extreme close-up"]})}
            ${field("Camera move","cameraMovement",active.cameraMovement,{options:["Static","Slow dolly in","Slow dolly out","Tracking shot","Pan left","Pan right","Tilt up","Tilt down","Handheld","Crane shot","Orbit"]})}
            ${field("Lens","lens",active.lens,{options:["18mm","24mm","28mm","35mm","50mm","85mm","100mm macro","Anamorphic 40mm"]})}
            ${field("Lighting","lighting",active.lighting,{options:["Natural daylight","Golden hour","Cinematic soft light","Hard side light","Low-key lighting","Neon practicals","Overcast diffuse","Backlit silhouette"]})}
            ${field("Mood","mood",active.mood,{options:["Atmospheric","Tense","Hopeful","Melancholic","Mysterious","Epic","Intimate","Dreamlike","Documentary"]})}
            ${field("Duration (seconds)","duration",active.duration,{type:"number",hint:"Editorial target, not a guarantee from the model"})}
          </div></div>
          ${field("Additional visual direction", "prompt", active.prompt, {type:"textarea",rows:3,full:true,placeholder:"Texture, composition, environmental detail or other direction"})}
          ${field("Negative prompt", "negativePrompt", active.negativePrompt, {type:"textarea",rows:2,full:true})}
          ${field("Director notes", "notes", active.notes, {type:"textarea",rows:2,full:true,placeholder:"Continuity checks, edit notes, sound cues"})}
        </div></div>
      </div>
      <div class="panel"><div class="panel-header"><div><h2 class="panel-title">Prompt composer</h2><div class="panel-subtitle">Assembled from the visual bible, characters and shot direction</div></div><button class="btn btn-small" data-action="copy-positive">Copy prompt</button></div><div class="panel-body"><div class="prompt-preview" id="promptPreview">${e(positive || "Add scene direction to compose a prompt.")}</div><div class="divider"></div><div class="section-label">NEGATIVE PROMPT</div><div class="prompt-preview">${e(negative || "No negative prompt specified.")}</div></div></div>
    </div></div>`;
}
function renderCharacters() {
  const current = project();
  const characters = state.projects.flatMap(p => p.characters.map(c => ({...c, projectName:p.name, projectId:p.id})));
  return pageHeading("CAST & CONTINUITY", "Characters", "Maintain consistent character descriptions across a production.",
    `<button class="btn btn-primary" data-action="add-character" ${current ? "" : "disabled"}>＋ Add character</button>`) +
    (current ? `<div class="panel" style="margin-bottom:15px"><div class="panel-body"><div class="section-label">CURRENT PROJECT</div><strong>${e(current.name)}</strong><span class="muted tiny"> · ${current.characters.length} characters</span></div></div>` : "") +
    (characters.length ? `<div class="character-grid">${characters.map(character => `<article class="character-card"><div class="character-avatar">${e(String(character.name || "?").slice(0,1).toUpperCase())}</div><h3>${e(character.name)}</h3><p>${e(character.role)} · ${e(character.projectName)}</p><div class="character-card-footer"><span class="tag">${e(truncate(character.appearance || "No appearance notes", 32))}</span><button class="btn btn-small" data-action="edit-character" data-id="${e(character.id)}" data-project-id="${e(character.projectId)}">Edit</button></div></article>`).join("")}</div>`
      : emptyState("◉", "No characters defined", "Create a project and add character descriptions to carry visual continuity into your prompts."));
}
function assetUrl(asset) {
  if (!asset.blob) return "";
  if (!state.assetUrls.has(asset.id)) state.assetUrls.set(asset.id, URL.createObjectURL(asset.blob));
  return state.assetUrls.get(asset.id);
}
function renderAssets() {
  return pageHeading("PRODUCTION LIBRARY", "Assets", "Reference images, video and audio saved locally in this browser.",
    `<button class="btn btn-primary" data-action="add-assets">＋ Import assets</button>`) +
    (state.assets.length ? `<div class="asset-grid">${state.assets.map(asset => {
      const url = assetUrl(asset);
      const preview = asset.kind === "image" && url ? `<img src="${url}" alt="">` : asset.kind === "video" && url ? `<video src="${url}" muted playsinline></video>` : asset.kind === "audio" ? "♫ AUDIO FILE" : "FILE";
      return `<article class="asset-card"><div class="asset-preview">${preview}</div><strong>${e(asset.name)}</strong><small>${e(formatBytes(asset.size))} · ${e(formatDate(asset.createdAt))}</small><div class="character-card-footer" style="margin-top:12px"><span class="tag">${e(asset.kind)}</span><button class="btn btn-small btn-danger" data-action="delete-asset" data-id="${e(asset.id)}">Remove</button></div></article>`;
    }).join("")}</div>`
      : emptyState("▦", "Your library is empty", "Add reference material here. Files are stored in this browser and are not automatically uploaded to a render server.", `<button class="btn btn-primary" data-action="add-assets">Import files</button>`));
}
function nodeInputOptions(nodeId) {
  const node = state.workflow?.workflow?.[String(nodeId)];
  return node ? Object.keys(node.inputs || {}) : [];
}
function mappingControl(label, key, hint = "") {
  const mapping = state.workflow?.mapping?.[key] || {nodeId:"",input:""};
  const nodes = state.workflow ? Object.entries(state.workflow.workflow).map(([id,node]) => ({id,type:node.class_type})) : [];
  const inputs = nodeInputOptions(mapping.nodeId);
  return `<div class="field"><label>${e(label)}</label><select class="select" data-map-node="${e(key)}"><option value="">Select node…</option>${nodes.map(node => `<option value="${e(node.id)}" ${node.id === mapping.nodeId ? "selected" : ""}>${e(node.id)} · ${e(node.type)}</option>`).join("")}</select><select class="select" data-map-input="${e(key)}" style="margin-top:6px"><option value="">Select input…</option>${inputs.map(input => `<option value="${e(input)}" ${input === mapping.input ? "selected" : ""}>${e(input)}</option>`).join("")}</select>${hint ? `<small class="field-hint">${e(hint)}</small>` : ""}</div>`;
}
function renderWorkflow() {
  const workflow = state.workflow;
  const summary = workflow ? `<div class="info-box"><strong>${e(workflow.name)}</strong><br>${Object.keys(workflow.workflow).length} nodes · API format · Updated ${e(formatDate(workflow.updatedAt))}</div>` : emptyState("⌘", "No workflow imported", "Import an API-format workflow exported by ComfyUI. The ordinary visual workflow JSON is not accepted.");
  return pageHeading("RENDER PIPELINE", "Workflow", "Connect the production workspace to an actual ComfyUI rendering workflow.",
    `<button class="btn btn-primary" data-action="import-workflow">＋ Import API workflow</button>`) +
    `<div class="workflow-layout">
      <div class="panel"><div class="panel-header"><div><h2 class="panel-title">Workflow definition</h2><div class="panel-subtitle">Imported workflow graph and parameter bindings</div></div>${workflow ? `<span class="tag tag-green">Loaded</span>` : ""}</div><div class="panel-body">
        ${workflow ? `<div class="workflow-summary">${e(Object.keys(workflow.workflow).length)} nodes detected. Workflow JSON is stored in IndexedDB on this device.</div><div class="divider"></div><div class="section-label">INPUT MAPPING</div><p class="field-hint" style="margin:0 0 13px">Select the node and input field that should receive each value. Node IDs must match the imported API workflow.</p><div class="mapping-grid">
          ${mappingControl("Positive prompt","positive","The main visual prompt")}
          ${mappingControl("Negative prompt","negative","Things the model should avoid")}
          ${mappingControl("Seed (optional)","seed","Random seed value")}
        </div><div class="divider"></div><button class="btn btn-small btn-danger" data-action="remove-workflow">Remove workflow</button>`
        : `<div class="workflow-drop"><div class="empty-icon">⌘</div><strong>Bring your own ComfyUI workflow</strong><p>Upload JSON exported in API format. Compatible models and custom nodes are determined by your ComfyUI server.</p><button class="btn btn-primary" data-action="import-workflow">Select workflow JSON</button></div>`}
      </div></div>
      <div class="panel"><div class="panel-header"><div><h2 class="panel-title">Rendering requirements</h2><div class="panel-subtitle">What must be ready before a render</div></div></div><div class="panel-body">
        <div class="activity-list">
          <div class="activity-item"><span class="activity-bullet" style="background:${state.connected ? "var(--green)" : "var(--amber)"}"></span><span><strong>ComfyUI server</strong><small>${state.connected ? "Connected and responding" : "Not connected yet"}</small></span></div>
          <div class="activity-item"><span class="activity-bullet" style="background:${workflow ? "var(--green)" : "var(--amber)"}"></span><span><strong>API workflow</strong><small>${workflow ? "Workflow imported" : "Import a workflow definition"}</small></span></div>
          <div class="activity-item"><span class="activity-bullet" style="background:${workflow?.mapping?.positive?.nodeId && workflow?.mapping?.positive?.input ? "var(--green)" : "var(--amber)"}"></span><span><strong>Prompt mapping</strong><small>${workflow?.mapping?.positive?.nodeId ? "Positive prompt mapped" : "Map positive prompt node and input"}</small></span></div>
        </div><div class="divider"></div><div class="info-box warning">A workflow can depend on model weights, custom nodes, VRAM and server configuration. Importing JSON does not install those dependencies or provide GPU capacity.</div>
      </div></div>
    </div>`;
}
function jobStatusTag(status) {
  const type = status === "completed" ? "tag-green" : status === "error" ? "tag-red" : status === "queued" ? "tag-amber" : "";
  return `<span class="tag ${type}">${e(status || "unknown")}</span>`;
}
function renderQueue() {
  const active = state.jobs.filter(job => ["queued", "running"].includes(job.status));
  const done = state.jobs.filter(job => !["queued", "running"].includes(job.status));
  const renderJob = job => `<article class="job-card"><div class="job-head"><strong>${e(job.sceneTitle || "Render job")}</strong>${jobStatusTag(job.status)}</div><div class="job-meta">${e(job.projectName || "Unknown project")} · ${e(formatDate(job.createdAt, true))} · ID ${e(String(job.promptId || job.id).slice(0,12))}</div><div class="progress-track"><div class="progress-fill" style="width:${Math.min(100,Math.max(0,Number(job.progress)||0))}%"></div></div><div class="job-meta" style="margin:7px 0 0">${e(job.detail || (job.progress + "%"))}</div>
    ${job.error ? `<div class="job-error">${e(job.error)}</div>` : ""}
    ${job.status === "unknown" && job.promptId ? `<button class="btn btn-small" style="margin-top:10px" data-action="resume-job" data-id="${e(job.id)}">Resume tracking</button>` : ""}
    ${job.outputs?.length ? `<div class="job-output-grid">${job.outputs.map(output => `<div class="job-output">${output.kind === "video" ? `<video src="${e(output.url)}" controls playsinline preload="metadata"></video>` : `<a href="${e(output.url)}" target="_blank" rel="noopener"><img src="${e(output.url)}" alt="${e(output.filename)}" loading="lazy"></a>`}</div>`).join("")}</div>` : ""}
  </article>`;
  return pageHeading("RENDER PIPELINE", "Render queue", "Jobs submitted to ComfyUI and the outputs returned by the server.",
    `<a class="btn btn-primary" href="#workflow">Configure workflow →</a>`) +
    `<div class="dashboard-grid"><div>${panel("Active jobs", `${active.length} pending or running`, active.length ? `<div class="queue-list">${active.map(renderJob).join("")}</div>` : emptyState("◷","No active jobs","A shot can be submitted from the Director's room after configuring the server and workflow."))}</div><div>${panel("Job history", `${done.length} finished jobs`, done.length ? `<div class="queue-list">${done.map(renderJob).join("")}</div>` : emptyState("☷","No completed jobs","Finished jobs and output links will be retained here."))}</div></div>`;
}
function renderSettings() {
  return pageHeading("WORKSPACE CONFIGURATION", "Settings", "Set the rendering endpoint and manage local project data.") +
    `<div class="settings-columns">
      <div class="panel"><div class="panel-header"><div><h2 class="panel-title">ComfyUI connection</h2><div class="panel-subtitle">Connect to a server you control or are authorized to use</div></div>${state.connected ? '<span class="tag tag-green">Connected</span>' : '<span class="tag tag-amber">Disconnected</span>'}</div><div class="panel-body">
        <div class="field"><label>SERVER BASE URL</label><input class="input" id="serverUrl" type="url" placeholder="https://your-comfyui-server.example" value="${e(state.baseUrl)}"><small class="field-hint">Use the server root URL, without /prompt or /ws.</small></div>
        <div class="field" style="margin-top:13px"><label>SESSION TOKEN (OPTIONAL)</label><input class="input" id="sessionToken" type="password" autocomplete="off" placeholder="Only if your reverse proxy expects Bearer auth" value=""><small class="field-hint">Kept in page memory only. It is not saved to local storage.</small></div>
        <div class="heading-actions" style="margin-top:15px"><button class="btn btn-primary" data-action="test-connection">Test connection</button><button class="btn" data-action="disconnect">Disconnect</button></div>
        ${state.connectionError ? `<div class="job-error">${e(state.connectionError)}</div>` : ""}
        <div class="divider"></div><div class="info-box warning">Security: a public, unauthenticated ComfyUI server can allow other people to submit jobs or access server resources. Do not expose a server directly to the public internet. Configure HTTPS, access control and CORS on infrastructure you administer.</div>
      </div></div>
      <div class="panel"><div class="panel-header"><div><h2 class="panel-title">Local workspace data</h2><div class="panel-subtitle">Stored in this Safari/browser profile</div></div></div><div class="panel-body">
        <div class="activity-list">
          <div class="activity-item"><span class="activity-bullet"></span><span><strong>${state.projects.length} projects</strong><small>Project details, scenes and characters</small></span></div>
          <div class="activity-item"><span class="activity-bullet"></span><span><strong>${state.assets.length} assets</strong><small>Reference files in local browser storage</small></span></div>
          <div class="activity-item"><span class="activity-bullet"></span><span><strong>${state.jobs.length} jobs</strong><small>Render status and output metadata</small></span></div>
        </div><div class="divider"></div><button class="btn" data-action="export-backup">Export workspace backup</button><button class="btn" data-action="import-backup" style="margin-left:6px">Import backup</button>
        <p class="field-hint" style="margin-top:12px">Backups preserve project and job metadata. Large binary asset files are not included; download those separately before clearing browser data.</p>
      </div></div>
    </div>`;
}
function render() {
  const page = {
    dashboard: renderDashboard, projects: renderProjects, studio: renderStudio,
    characters: renderCharacters, assets: renderAssets, workflow: renderWorkflow,
    queue: renderQueue, settings: renderSettings
  }[state.route] || renderDashboard;
  ROOT.innerHTML = page();
  const labels = {dashboard:"Overview",projects:"Projects",studio:"Director's room",characters:"Characters",assets:"Asset library",workflow:"Workflow",queue:"Render queue",settings:"Settings"};
  $("#currentSection").textContent = labels[state.route] || "Overview";
  $$("[data-route]").forEach(link => link.classList.toggle("active", link.dataset.route === state.route));
  $("#queueCount").textContent = String(state.jobs.filter(job => ["queued","running"].includes(job.status)).length);
  $("#app").focus({preventScroll:true});
}
function showModal(title, body, submitLabel = "Save", action = "modal-submit") {
  $("#modalHost")?.remove();
  const host = document.createElement("div");
  host.id = "modalHost";
  host.innerHTML = `<div class="modal-backdrop" data-action="close-modal"><section class="modal" role="dialog" aria-modal="true" aria-label="${e(title)}"><div class="modal-header"><h2>${e(title)}</h2><button class="icon-button" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body">${body}</div><div class="modal-footer"><button class="btn" data-action="close-modal">Cancel</button><button class="btn btn-primary" data-action="${e(action)}">${e(submitLabel)}</button></div></section></div>`;
  document.body.append(host);
  $(".modal-backdrop", host).addEventListener("click", event => {
    if (event.target.classList.contains("modal-backdrop")) host.remove();
  });
}
async function persistCurrentProject() {
  const current = project();
  if (!current) return;
  try {
    const saved = await saveProject(current);
    const index = state.projects.findIndex(item => item.id === saved.id);
    if (index >= 0) state.projects[index] = saved;
    else state.projects.unshift(saved);
    setSaveIndicator("Saved on this device");
  } catch (error) {
    setSaveIndicator("Save failed");
    toast(safeError(error), "error");
  }
}
function scheduleProjectSave() {
  setSaveIndicator("Saving…");
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(persistCurrentProject, 350);
}
function updatePromptPreview() {
  const current = project(), active = scene(), preview = $("#promptPreview");
  if (current && active && preview) preview.textContent = composePrompt(current, active, current.characters) || "Add scene direction to compose a prompt.";
}
function startTracking(job) {
  if (!job.promptId || state.tracked.has(job.promptId) || !state.baseUrl) return;
  state.tracked.add(job.promptId);
  const client = new ComfyUIClient(state.baseUrl, { bearerToken: state.sessionToken });
  client.track(job.promptId, async update => {
    const current = state.jobs.find(item => item.id === job.id);
    if (!current) return;
    Object.assign(current, update, { updatedAt: new Date().toISOString() });
    await saveJob(current).catch(error => toast(safeError(error), "error"));
    $("#queueCount").textContent = String(state.jobs.filter(item => ["queued","running"].includes(item.status)).length);
    if (state.route === "queue" || state.route === "dashboard") render();
  }).then(async result => {
    const current = state.jobs.find(item => item.id === job.id);
    if (current) {
      Object.assign(current, result, { updatedAt: new Date().toISOString() });
      await saveJob(current);
      if (state.route === "queue" || state.route === "dashboard") render();
      if (result.status === "completed") toast(`Render completed: ${current.sceneTitle}`, "success");
      else if (result.status === "error") toast(`Render failed: ${current.sceneTitle}`, "error");
    }
  }).catch(error => {
    const current = state.jobs.find(item => item.id === job.id);
    if (current) {
      current.status = "unknown";
      current.error = safeError(error);
      saveJob(current).catch(() => {});
    }
    toast(safeError(error), "error");
  }).finally(() => state.tracked.delete(job.promptId));
}
async function deleteProject(id) {
  const item = state.projects.find(entry => entry.id === id);
  if (!item) return;
  if (!confirm(`Delete "${item.name}" and its locally stored assets? Render history will be kept.`)) return;
  const linkedAssets = state.assets.filter(asset => asset.projectId === id);
  await Promise.all([
    db.delete("projects", id),
    ...linkedAssets.map(asset => db.delete("assets", asset.id))
  ]);
  for (const asset of linkedAssets) {
    const url = state.assetUrls.get(asset.id);
    if (url) URL.revokeObjectURL(url);
    state.assetUrls.delete(asset.id);
  }
  if (state.activeProjectId === id) {
    state.activeProjectId = null;
    state.activeSceneId = null;
  }
  await refreshData();
  render();
  toast("Project and its local assets deleted. Render history was preserved.");
}

async function addProject() {
  const name = $("#newProjectName")?.value.trim();
  if (!name) return toast("Add a project name first.", "error");
  const item = await createProject({
    name, genre: $("#newProjectGenre").value, aspectRatio: $("#newProjectRatio").value,
    logline: $("#newProjectLogline").value.trim()
  });
  state.projects.unshift(item);
  state.activeProjectId = item.id;
  state.activeSceneId = null;
  $("#modalHost")?.remove();
  navigate("studio");
  toast("Project created and saved locally.");
}
async function addScene() {
  const current = project();
  if (!current) return;
  const item = makeScene(current.scenes.length);
  current.scenes.push(item);
  state.activeSceneId = item.id;
  await persistCurrentProject();
  render();
  toast("Scene added.");
}
async function deleteScene(id) {
  const current = project();
  if (!current || !confirm("Delete this scene? This cannot be undone.")) return;
  current.scenes = current.scenes.filter(item => item.id !== id);
  state.activeSceneId = current.scenes[0]?.id || null;
  await persistCurrentProject();
  render();
}
function openCharacterModal(character = null, projectId = state.activeProjectId) {
  const target = state.projects.find(item => item.id === projectId);
  if (!target) return toast("Create or select a project first.", "error");
  const existing = character || makeCharacter();
  showModal(character ? "Edit character" : "Add character", `<div class="form-grid">
    <div class="field full"><label>CHARACTER NAME</label><input class="input" id="charName" value="${e(existing.name)}" placeholder="Name"></div>
    <div class="field"><label>ROLE</label><select class="select" id="charRole">${selectOptions(["Lead","Supporting","Antagonist","Background"],existing.role)}</select></div>
    <div class="field"><label>WARDROBE</label><input class="input" id="charWardrobe" value="${e(existing.wardrobe || "")}" placeholder="Wardrobe continuity"></div>
    <div class="field full"><label>PHYSICAL / VISUAL APPEARANCE</label><textarea class="textarea" id="charAppearance" rows="3" placeholder="Stable visible traits and silhouette">${e(existing.appearance || "")}</textarea></div>
    <div class="field full"><label>PERSONALITY / BEHAVIOR</label><textarea class="textarea" id="charPersonality" rows="2">${e(existing.personality || "")}</textarea></div>
    <div class="field full"><label>REFERENCE NOTES</label><textarea class="textarea" id="charReference" rows="2">${e(existing.referenceNotes || "")}</textarea></div>
    </div>`, "Save character", "save-character");
  $("#modalHost").dataset.characterId = character?.id || "";
  $("#modalHost").dataset.projectId = target.id;
}
async function saveCharacterFromModal() {
  const current = state.projects.find(item => item.id === $("#modalHost").dataset.projectId);
  if (!current) return;
  const id = $("#modalHost").dataset.characterId;
  const existing = current.characters.find(item => item.id === id);
  const value = {
    ...(existing || makeCharacter()),
    name: $("#charName").value.trim() || "Unnamed character",
    role: $("#charRole").value,
    wardrobe: $("#charWardrobe").value.trim(),
    appearance: $("#charAppearance").value.trim(),
    personality: $("#charPersonality").value.trim(),
    referenceNotes: $("#charReference").value.trim()
  };
  if (existing) Object.assign(existing, value);
  else current.characters.push(value);
  state.activeProjectId = current.id;
  await persistCurrentProject();
  $("#modalHost")?.remove();
  render();
  toast("Character saved.");
}
async function handleAssetFiles(files) {
  const currentId = state.activeProjectId;
  let count = 0;
  for (const file of files) {
    if (!file || file.size > 80 * 1024 * 1024) {
      toast(`${file?.name || "File"} is larger than the 80 MB local limit.`, "error");
      continue;
    }
    const kind = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : "file";
    const asset = { id: uid(), name: file.name, type: file.type, size: file.size, kind, projectId: currentId, blob: file, createdAt: new Date().toISOString() };
    await saveAsset(asset);
    count++;
  }
  await refreshData();
  render();
  if (count) toast(`${count} asset(s) saved locally.`);
}
async function handleWorkflowFile(file) {
  if (!file) return;
  const data = await readJSONFile(file);
  const nodes = inspectWorkflow(data);
  const workflow = {
    name: file.name,
    workflow: data,
    mapping: {
      positive: { nodeId: "", input: "" },
      negative: { nodeId: "", input: "" },
      seed: { nodeId: "", input: "" }
    }
  };
  const textNodes = nodes.filter(node => node.inputs.includes("text"));
  if (textNodes[0]) workflow.mapping.positive = { nodeId: textNodes[0].id, input: "text" };
  if (textNodes[1]) workflow.mapping.negative = { nodeId: textNodes[1].id, input: "text" };
  const seedNode = nodes.find(node => node.inputs.includes("seed") || node.inputs.includes("noise_seed"));
  if (seedNode) workflow.mapping.seed = { nodeId: seedNode.id, input: seedNode.inputs.includes("seed") ? "seed" : "noise_seed" };
  await saveWorkflow(workflow);
  state.workflow = workflow;
  render();
  toast(`Workflow imported: ${nodes.length} nodes. Review the input mappings before rendering.`);
}
async function testConnection() {
  const url = $("#serverUrl")?.value.trim();
  if (!url) return toast("Enter the ComfyUI server URL.", "error");
  state.baseUrl = url;
  state.sessionToken = $("#sessionToken")?.value.trim() || "";
  state.connectionError = "";
  localStorage.setItem("afs-comfy-url", url);
  try {
    const client = new ComfyUIClient(url, { bearerToken: state.sessionToken });
    const result = await client.testConnection();
    state.connected = true;
    state.connectionError = "";
    updateEngineStatus();
    toast("ComfyUI responded successfully.", "success");
    render();
  } catch (error) {
    state.connected = false;
    state.connectionError = safeError(error);
    updateEngineStatus();
    render();
    toast(state.connectionError, "error");
  }
}
async function submitRender() {
  const current = project(), active = scene();
  if (!current || !active) return toast("Select a project and scene first.", "error");
  if (!state.workflow) return toast("Import a ComfyUI API workflow first.", "error");
  const mapping = state.workflow.mapping || {};
  if (!mapping.positive?.nodeId || !mapping.positive?.input) return toast("Map the positive prompt to a node and input first.", "error");
  if (!state.baseUrl) return toast("Set the ComfyUI server URL in Settings.", "error");
  try {
    const client = new ComfyUIClient(state.baseUrl, { bearerToken: state.sessionToken });
    if (!state.connected) {
      await client.testConnection();
      state.connected = true;
      updateEngineStatus();
    }
    const positive = composePrompt(current, active, current.characters);
    const negative = active.negativePrompt || "";
    const result = await client.submitWorkflow(state.workflow.workflow, mapping, { positive, negative });
    const job = {
      id: uid(), promptId: result.promptId, projectId: current.id, projectName: current.name,
      sceneId: active.id, sceneTitle: active.title, status: "queued", progress: 0,
      detail: result.queuePosition != null ? `Queue position ${result.queuePosition}` : "Submitted to ComfyUI",
      outputs: [], createdAt: new Date().toISOString()
    };
    await saveJob(job);
    state.jobs.unshift(job);
    navigate("queue");
    toast("Workflow accepted by ComfyUI. Tracking the render job.");
    startTracking(job);
  } catch (error) {
    state.connectionError = safeError(error);
    state.connected = false;
    updateEngineStatus();
    toast(safeError(error), "error");
  }
}
async function exportCurrentProject() {
  const current = project();
  if (!current) return;
  validateProject(current);
  downloadJSON({ format: "ai-film-studio-project", version: 1, project: current }, `${current.name.toLowerCase().replace(/[^a-z0-9]+/g,"-") || "project"}.json`);
}
async function exportWorkspace() {
  const backup = await exportBackup();
  downloadJSON(backup, "ai-film-studio-backup.json");
}
async function handleProjectImport(file) {
  if (!file) return;
  const data = await readJSONFile(file);
  if (data.format === "ai-film-studio-backup") {
    const count = await importBackup(data);
    await refreshData();
    render();
    return toast(`Imported ${count} project(s).`);
  }
  const imported = data.project || data;
  validateProject(imported);
  const safe = { ...imported, id: uid(), name: `${imported.name} (imported)` };
  await saveProject(safe);
  await refreshData();
  state.activeProjectId = safe.id;
  navigate("studio");
  toast("Project imported.");
}
function handleClick(event) {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  if (action === "close-modal") { $("#modalHost")?.remove(); return; }
  if (action === "new-project") {
    showModal("Create a production", `<div class="form-grid">
      <div class="field full"><label>PROJECT NAME</label><input class="input" id="newProjectName" maxlength="100" placeholder="e.g. The city beneath the rain" autofocus></div>
      <div class="field"><label>GENRE</label><select class="select" id="newProjectGenre">${selectOptions(["Science fiction","Drama","Fantasy","Thriller","Mystery","Documentary","Animation","Adventure","Horror","Other"],"Science fiction")}</select></div>
      <div class="field"><label>FRAME RATIO</label><select class="select" id="newProjectRatio">${selectOptions(["16:9","9:16","1:1","2.39:1","4:3","3:2"],"16:9")}</select></div>
      <div class="field full"><label>LOGLINE</label><textarea class="textarea" id="newProjectLogline" rows="2" placeholder="One-sentence premise"></textarea></div>
    </div>`, "Create project", "create-project");
    return;
  }
  if (action === "create-project") { addProject().catch(error => toast(safeError(error), "error")); return; }
  if (action === "delete-project") { deleteProject(target.dataset.id).catch(error => toast(safeError(error), "error")); return; }
  if (action === "open-project") {
    state.activeProjectId = target.dataset.id;
    state.activeSceneId = project()?.scenes[0]?.id || null;
    navigate("studio"); return;
  }
  if (action === "add-scene") { addScene().catch(error => toast(safeError(error), "error")); return; }
  if (action === "select-scene") { state.activeSceneId = target.dataset.id; render(); return; }
  if (action === "delete-scene") { deleteScene(target.dataset.id).catch(error => toast(safeError(error), "error")); return; }
  if (action === "add-character") { openCharacterModal(); return; }
  if (action === "edit-character") {
    const targetProject = state.projects.find(p => p.id === target.dataset.projectId);
    const character = targetProject?.characters.find(c => c.id === target.dataset.id);
    if (character) openCharacterModal(character, targetProject.id);
    return;
  }
  if (action === "save-character") { saveCharacterFromModal().catch(error => toast(safeError(error), "error")); return; }
  if (action === "add-assets") { $("#assetImportInput").click(); return; }
  if (action === "delete-asset") {
    if (!confirm("Remove this file from the local asset library?")) return;
    const url = state.assetUrls.get(target.dataset.id);
    if (url) URL.revokeObjectURL(url);
    state.assetUrls.delete(target.dataset.id);
    db.delete("assets", target.dataset.id).then(async () => { await refreshData(); render(); toast("Asset removed."); });
    return;
  }
  if (action === "import-workflow") { $("#workflowImportInput").click(); return; }
  if (action === "remove-workflow") {
    if (!confirm("Remove the imported workflow from this device?")) return;
    db.delete("workflows", "active").then(() => { state.workflow = null; render(); toast("Workflow removed."); });
    return;
  }
  if (action === "test-connection") { testConnection(); return; }
  if (action === "disconnect") {
    state.connected = false; state.sessionToken = ""; state.connectionError = "";
    updateEngineStatus(); render(); toast("Disconnected from ComfyUI."); return;
  }
  if (action === "resume-job") {
    const job = state.jobs.find(item => item.id === target.dataset.id);
    if (!job) return;
    if (!state.connected) return toast("Reconnect to ComfyUI in Settings before resuming this job.", "error");
    job.status = "queued";
    job.error = "";
    saveJob(job).then(() => { render(); startTracking(job); toast("Resuming render tracking."); })
      .catch(error => toast(safeError(error), "error"));
    return;
  }
  if (action === "queue-render") { submitRender(); return; }
  if (action === "copy-positive") {
    const current = project(), active = scene();
    const text = current && active ? composePrompt(current, active, current.characters) : "";
    navigator.clipboard?.writeText(text).then(() => toast("Prompt copied to clipboard.")).catch(() => toast("Clipboard access is not available in this browser.", "error"));
    return;
  }
  if (action === "export-project") { exportCurrentProject(); return; }
  if (action === "export-backup") { exportWorkspace().catch(error => toast(safeError(error), "error")); return; }
  if (action === "import-backup") { $("#projectImportInput").click(); return; }
  if (action === "help") {
    showModal("AI Film Studio · Quick guide", `<div class="help-copy">
      <p><strong>1. Start a project.</strong> Define the genre, frame ratio and visual bible.</p>
      <p><strong>2. Design scenes.</strong> Add shots, describe the action, camera, lens, lighting and mood. The prompt composer combines the project and scene direction.</p>
      <p><strong>3. Configure the render pipeline.</strong> Connect a ComfyUI server, import an API-format workflow and map its prompt inputs.</p>
      <p><strong>4. Submit a render.</strong> A successful response from ComfyUI creates a job in the queue. The server provides progress and output files.</p>
      <p><strong>Local data:</strong> Most content is saved in this browser profile. Export backups and keep separate copies of large assets.</p>
    </div>`, "Close", "close-modal");
    return;
  }
  if (action === "menu") { $("#sidebar").classList.toggle("open"); return; }
}
function handleInput(event) {
  const target = event.target;
  if (target.matches("[data-project-field]")) {
    const current = project();
    if (!current) return;
    current[target.dataset.projectField] = target.value;
    scheduleProjectSave();
    updatePromptPreview();
  }
  if (target.matches("[data-scene-field]")) {
    const active = scene();
    if (!active) return;
    const key = target.dataset.sceneField;
    active[key] = key === "duration" ? Math.max(0, Math.min(3600, Number(target.value) || 0)) : target.value;
    active.updatedAt = new Date().toISOString();
    scheduleProjectSave();
    updatePromptPreview();
  }
  if (target.matches("[data-scene-character]")) {
    const active = scene();
    if (!active) return;
    const selected = new Set(Array.isArray(active.characterIds) ? active.characterIds : []);
    if (target.checked) selected.add(target.dataset.sceneCharacter);
    else selected.delete(target.dataset.sceneCharacter);
    active.characterIds = [...selected];
    scheduleProjectSave();
    updatePromptPreview();
  }
  if (target.matches("[data-map-node]")) {
    const key = target.dataset.mapNode;
    state.workflow.mapping[key] = { nodeId: target.value, input: "" };
    saveWorkflow(state.workflow).then(render).catch(error => toast(safeError(error), "error"));
  }
  if (target.matches("[data-map-input]")) {
    const key = target.dataset.mapInput;
    state.workflow.mapping[key].input = target.value;
    saveWorkflow(state.workflow).then(() => toast("Workflow mapping saved."));
  }
}
function handleFiles() {
  $("#assetImportInput").addEventListener("change", async event => {
    try { await handleAssetFiles([...event.target.files]); }
    catch (error) { toast(safeError(error), "error"); }
    event.target.value = "";
  });
  $("#workflowImportInput").addEventListener("change", async event => {
    try { await handleWorkflowFile(event.target.files[0]); }
    catch (error) { toast(safeError(error), "error"); }
    event.target.value = "";
  });
  $("#projectImportInput").addEventListener("change", async event => {
    try { await handleProjectImport(event.target.files[0]); }
    catch (error) { toast(safeError(error), "error"); }
    event.target.value = "";
  });
}
async function init() {
  try {
    await refreshData();
    state.workflow = await getWorkflow();
    if (!ROUTES.has(state.route)) state.route = "dashboard";
    document.addEventListener("click", handleClick);
    document.addEventListener("input", handleInput);
    document.addEventListener("change", handleInput);
    $("#menuToggle").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
    $("#helpButton").addEventListener("click", () => handleClick({target:{closest:()=>({dataset:{action:"help"}})}}));
    window.addEventListener("hashchange", () => {
      const route = location.hash.replace("#", "");
      if (ROUTES.has(route)) { state.route = route; render(); }
    });
    handleFiles();
    render();
    for (const job of state.jobs.filter(item => ["queued","running"].includes(item.status))) startTracking(job);
  } catch (error) {
    ROOT.innerHTML = `<div class="panel"><div class="panel-body"><h2>Workspace could not start</h2><p class="muted">${e(safeError(error))}</p><button class="btn" onclick="location.reload()">Try again</button></div></div>`;
  }
}
init();