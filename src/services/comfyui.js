const REQUEST_TIMEOUT = 18000;
const TRACK_INTERVAL = 1800;

function normalizeBaseUrl(value) {
  const parsed = new URL(String(value || "").trim());
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("La URL del motor debe comenzar con http:// o https://.");
  }
  return parsed.href.replace(/\/+$/, "");
}

function withTimeout(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateApiWorkflow(workflow) {
  if (!isPlainObject(workflow) || Object.keys(workflow).length === 0) {
    throw new Error("El workflow está vacío o no es un objeto JSON.");
  }
  const nodes = Object.entries(workflow);
  const invalid = nodes.filter(([, node]) => !isPlainObject(node) || typeof node.class_type !== "string" || !isPlainObject(node.inputs));
  if (invalid.length) {
    throw new Error("El archivo no parece un workflow en formato API de ComfyUI. Exporta el workflow desde ComfyUI usando el formato API; el formato visual normal no sirve para /prompt.");
  }
  return true;
}

function applyBinding(workflow, binding, value, fieldName) {
  if (!binding?.nodeId || !binding?.input) return;
  const node = workflow[String(binding.nodeId)];
  if (!node) throw new Error(`No existe el nodo ${binding.nodeId} asignado a ${fieldName}.`);
  if (!Object.hasOwn(node.inputs, binding.input)) {
    throw new Error(`El nodo ${binding.nodeId} no tiene una entrada llamada "${binding.input}".`);
  }
  node.inputs[binding.input] = value;
}

export function bindWorkflowInputs(apiWorkflow, mapping, values) {
  validateApiWorkflow(apiWorkflow);
  const workflow = structuredClone(apiWorkflow);
  applyBinding(workflow, mapping?.positive, values.positive, "positive prompt");
  applyBinding(workflow, mapping?.negative, values.negative, "negative prompt");
  if (mapping?.seed?.nodeId && mapping?.seed?.input) {
    const seed = Number.isSafeInteger(values.seed) ? values.seed : Math.floor(Math.random() * 2 ** 31);
    applyBinding(workflow, mapping.seed, seed, "seed");
  }
  return workflow;
}

function findHistoryRecord(payload, promptId) {
  if (!payload || typeof payload !== "object") return null;
  return payload[promptId] || (payload.prompt_id === promptId ? payload : null);
}

function mediaFromOutputs(outputs, baseUrl) {
  const found = [];
  const seen = new Set();
  const mediaPattern = /\.(png|jpe?g|webp|gif|mp4|webm|mov|m4v)$/i;
  const visit = value => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (typeof value.filename === "string" && mediaPattern.test(value.filename)) {
      const key = [value.filename, value.subfolder || "", value.type || "output"].join("|");
      if (!seen.has(key)) {
        seen.add(key);
        const query = new URLSearchParams({
          filename: value.filename,
          subfolder: value.subfolder || "",
          type: value.type || "output"
        });
        found.push({
          filename: value.filename,
          kind: /\.(mp4|webm|mov|m4v)$/i.test(value.filename) ? "video" : "image",
          url: `${baseUrl}/view?${query.toString()}`
        });
      }
    }
    Object.values(value).forEach(visit);
  };
  visit(outputs || {});
  return found;
}

export class ComfyUIClient {
  constructor(baseUrl, { bearerToken = "" } = {}) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.bearerToken = bearerToken;
    this.clientId = globalThis.crypto?.randomUUID?.() || `studio-${Date.now()}`;
  }

  async request(path, options = {}) {
    const timeout = withTimeout(options.timeout || REQUEST_TIMEOUT);
    const headers = new Headers(options.headers || {});
    headers.set("Accept", "application/json");
    if (this.bearerToken) headers.set("Authorization", `Bearer ${this.bearerToken}`);
    if (options.body && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...options,
        headers,
        signal: timeout.signal,
        mode: "cors",
        credentials: "omit"
      });
      const text = await response.text();
      let data;
      try { data = text ? JSON.parse(text) : {}; }
      catch { data = { message: text.slice(0, 1000) }; }
      if (!response.ok) {
        const detail = data?.error?.message || data?.message || data?.error || response.statusText;
        throw new Error(`ComfyUI respondió ${response.status}: ${String(detail).slice(0, 600)}`);
      }
      return data;
    } catch (error) {
      if (error.name === "AbortError") throw new Error("Tiempo de espera agotado al contactar con ComfyUI.");
      if (error instanceof TypeError) {
        throw new Error("No se pudo conectar. Comprueba la URL, HTTPS y CORS del servidor ComfyUI.");
      }
      throw error;
    } finally {
      timeout.clear();
    }
  }

  async testConnection() {
    const [stats, features] = await Promise.all([
      this.request("/system_stats"),
      this.request("/features").catch(() => ({}))
    ]);
    return { stats, features, connected: true };
  }

  async getObjectInfo(nodeClass = "") {
    const suffix = nodeClass ? `/${encodeURIComponent(nodeClass)}` : "";
    return this.request(`/object_info${suffix}`);
  }

  async submitWorkflow(apiWorkflow, mapping, values) {
    const workflow = bindWorkflowInputs(apiWorkflow, mapping, values);
    const result = await this.request("/prompt", {
      method: "POST",
      body: JSON.stringify({ prompt: workflow, client_id: this.clientId })
    });
    if (!result?.prompt_id) {
      const nodeErrors = result?.node_errors ? JSON.stringify(result.node_errors, null, 2) : "";
      throw new Error(`ComfyUI no aceptó el workflow. ${nodeErrors.slice(0, 900)}`);
    }
    return { promptId: result.prompt_id, queuePosition: result.number ?? null };
  }
  connectEvents(onMessage) {
    const url = new URL(this.baseUrl);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = `${url.pathname.replace(/\/$/, "")}/ws`;
    url.searchParams.set("clientId", this.clientId);
    const socket = new WebSocket(url);
    socket.addEventListener("message", event => {
      try {
        const payload = JSON.parse(event.data);
        onMessage(payload);
      } catch { /* Ignore non-JSON frames. */ }
    });
    return socket;
  }

  async track(promptId, onUpdate = () => {}) {
    let lastProgress = -1;
    let socket;
    let socketOpen = false;
    try {
      socket = this.connectEvents(message => {
        const data = message?.data || {};
        if (data.prompt_id && data.prompt_id !== promptId) return;
        if (message.type === "progress" && Number.isFinite(data.value) && Number.isFinite(data.max)) {
          const progress = data.max > 0 ? Math.min(99, Math.round((data.value / data.max) * 100)) : 0;
          lastProgress = progress;
          onUpdate({ status: "running", progress, detail: "Rendering…" });
        } else if (message.type === "execution_start") {
          onUpdate({ status: "running", progress: Math.max(1, lastProgress), detail: "Execution started" });
        } else if (message.type === "execution_error") {
          onUpdate({ status: "error", progress: lastProgress, detail: data.exception_message || "Execution error" });
        }
      });
      socket.addEventListener("open", () => { socketOpen = true; });
      socket.addEventListener("error", () => { socketOpen = false; });
      socket.addEventListener("close", () => { socketOpen = false; });
    } catch { /* Polling remains available if WebSocket cannot be created. */ }

    const startedAt = Date.now();
    let result = null;
    try {
      while (Date.now() - startedAt < 4 * 60 * 60 * 1000) {
        const [historyResult, queueResult] = await Promise.allSettled([
          this.request(`/history/${encodeURIComponent(promptId)}`),
          this.request("/queue")
        ]);
        if (historyResult.status === "rejected" && queueResult.status === "rejected") {
          throw historyResult.reason || queueResult.reason || new Error("No se pudo consultar el estado del trabajo.");
        }
        const history = historyResult.status === "fulfilled" ? historyResult.value : null;
        const queue = queueResult.status === "fulfilled" ? queueResult.value : null;
        const record = findHistoryRecord(history, promptId);
        if (record) {
          const status = record.status || {};
          if (status.status_str === "error" || status.completed === false && Array.isArray(status.messages) && status.messages.some(item => JSON.stringify(item).includes("execution_error"))) {
            const detail = status.messages ? JSON.stringify(status.messages).slice(0, 1200) : "ComfyUI marcó el trabajo como fallido.";
            result = { status: "error", progress: lastProgress, error: detail, outputs: [], record };
            onUpdate(result);
            break;
          }
          if (status.completed === true || status.status_str === "success" || record.outputs) {
            const outputs = mediaFromOutputs(record.outputs, this.baseUrl);
            result = { status: "completed", progress: 100, detail: "Render complete", outputs, record };
            onUpdate(result);
            break;
          }
        }
        const running = Array.isArray(queue?.queue_running) && queue.queue_running.some(item => JSON.stringify(item).includes(promptId));
        const pending = Array.isArray(queue?.queue_pending) && queue.queue_pending.some(item => JSON.stringify(item).includes(promptId));
        const status = pending ? "queued" : "running";
        const progress = status === "queued" ? 0 : Math.max(1, lastProgress);
        onUpdate({
          status,
          progress,
          detail: pending ? "Waiting in queue" : (socketOpen ? "Rendering · live connection" : "Rendering · checking server")
        });
        await new Promise(resolve => setTimeout(resolve, TRACK_INTERVAL));
      }
      if (!result) {
        result = { status: "unknown", progress: lastProgress, error: "Se agotó el tiempo de seguimiento. Consulta el historial de ComfyUI.", outputs: [] };
        onUpdate(result);
      }
      return result;
    } finally {
      try { socket?.close(); } catch {}
    }
  }

  async interrupt() {
    return this.request("/interrupt", { method: "POST", body: JSON.stringify({}) });
  }
}

export function inspectWorkflow(workflow) {
  validateApiWorkflow(workflow);
  return Object.entries(workflow).map(([id, node]) => ({
    id,
    type: node.class_type,
    inputs: Object.keys(node.inputs)
  }));
}

export { validateApiWorkflow };