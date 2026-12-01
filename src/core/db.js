const DB_NAME = "ai-film-studio";
const DB_VERSION = 2;
let dbPromise;

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error("Database transaction aborted"));
    transaction.onerror = () => reject(transaction.error || new Error("Database transaction failed"));
  });
}

export function openDatabase() {
  if (!("indexedDB" in globalThis)) {
    return Promise.reject(new Error("Este navegador no ofrece almacenamiento IndexedDB."));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("projects")) {
          const store = db.createObjectStore("projects", { keyPath: "id" });
          store.createIndex("updatedAt", "updatedAt");
        }
        if (!db.objectStoreNames.contains("jobs")) {
          const store = db.createObjectStore("jobs", { keyPath: "id" });
          store.createIndex("createdAt", "createdAt");
          store.createIndex("projectId", "projectId");
        }
        if (!db.objectStoreNames.contains("assets")) {
          const store = db.createObjectStore("assets", { keyPath: "id" });
          store.createIndex("createdAt", "createdAt");
          store.createIndex("projectId", "projectId");
        }
        if (!db.objectStoreNames.contains("workflows")) {
          db.createObjectStore("workflows", { keyPath: "id" });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error || new Error("No se pudo abrir la base de datos."));
      request.onblocked = () => reject(new Error("Cierra otras pestañas de AI Film Studio para completar la actualización."));
    });
  }
  return dbPromise;
}

async function run(storeName, mode, operation) {
  const db = await openDatabase();
  const tx = db.transaction(storeName, mode);
  const done = transactionDone(tx);
  const store = tx.objectStore(storeName);
  let result;
  try {
    result = await operation(store);
    await done;
    return result;
  } catch (error) {
    try { tx.abort(); } catch {}
    throw error;
  }
}

export const db = {
  async getAll(storeName) {
    return run(storeName, "readonly", store => requestResult(store.getAll()));
  },
  async get(storeName, id) {
    return run(storeName, "readonly", store => requestResult(store.get(id)));
  },
  async put(storeName, value) {
    return run(storeName, "readwrite", store => requestResult(store.put(value)));
  },
  async delete(storeName, id) {
    return run(storeName, "readwrite", store => requestResult(store.delete(id)));
  },
  async clear(storeName) {
    return run(storeName, "readwrite", store => requestResult(store.clear()));
  },
  async count(storeName) {
    return run(storeName, "readonly", store => requestResult(store.count()));
  }
};

export async function saveProject(project) {
  const normalized = { ...project, updatedAt: new Date().toISOString() };
  await db.put("projects", normalized);
  return normalized;
}

export async function createProject(data = {}) {
  const now = new Date().toISOString();
  const project = {
    id: crypto.randomUUID(),
    name: String(data.name || "Untitled production").trim().slice(0, 100),
    logline: String(data.logline || ""),
    genre: data.genre || "Science fiction",
    aspectRatio: data.aspectRatio || "16:9",
    visualStyle: String(data.visualStyle || ""),
    colorPalette: String(data.colorPalette || ""),
    continuityNotes: String(data.continuityNotes || ""),
    scenes: [],
    characters: [],
    createdAt: now,
    updatedAt: now
  };
  await db.put("projects", project);
  return project;
}

export async function saveWorkflow(workflow) {
  await db.put("workflows", { ...workflow, id: "active", updatedAt: new Date().toISOString() });
}

export async function getWorkflow() {
  return db.get("workflows", "active");
}

export async function saveJob(job) {
  const normalized = { ...job, updatedAt: new Date().toISOString() };
  await db.put("jobs", normalized);
  return normalized;
}

export async function saveAsset(asset) {
  const normalized = { ...asset, createdAt: asset.createdAt || new Date().toISOString() };
  await db.put("assets", normalized);
  return normalized;
}

export async function exportBackup() {
  const [projects, jobs, assets] = await Promise.all([
    db.getAll("projects"), db.getAll("jobs"), db.getAll("assets")
  ]);
  return {
    format: "ai-film-studio-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    projects,
    jobs,
    assets: assets.map(({ blob, ...asset }) => ({ ...asset, blob: undefined }))
  };
}

export async function importBackup(data) {
  if (!data || data.format !== "ai-film-studio-backup" || !Array.isArray(data.projects)) {
    throw new Error("El archivo no es una copia de seguridad válida de AI Film Studio.");
  }
  const projects = data.projects.filter(p => p && typeof p.id === "string" && typeof p.name === "string");
  for (const project of projects) await db.put("projects", project);
  if (Array.isArray(data.jobs)) {
    for (const job of data.jobs) if (job && typeof job.id === "string") await db.put("jobs", job);
  }
  return projects.length;
}

export async function getWorkspaceSnapshot() {
  const [projects, jobs, assets] = await Promise.all([
    db.getAll("projects"), db.getAll("jobs"), db.getAll("assets")
  ]);
  return { projects, jobs, assets };
}