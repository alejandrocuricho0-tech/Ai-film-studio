export function uid() {
  return globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

export function formatDate(value, withTime = false) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-EC", withTime
    ? { dateStyle: "medium", timeStyle: "short" }
    : { dateStyle: "medium" }).format(date);
}

export function formatBytes(bytes = 0) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function slugify(value = "project") {
  return String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64) || "project";
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadJSON(value, filename) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  downloadBlob(blob, filename);
}

export function readJSONFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try { resolve(JSON.parse(String(reader.result))); }
      catch { reject(new Error("El archivo no contiene JSON válido.")); }
    };
    reader.onerror = () => reject(new Error("No se pudo leer el archivo."));
    reader.readAsText(file);
  });
}

export function truncate(value = "", length = 120) {
  const text = String(value);
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

export function safeError(error) {
  if (!error) return "Error desconocido.";
  if (error.name === "AbortError") return "La solicitud tardó demasiado. Comprueba el servidor.";
  return String(error.message || error).slice(0, 1200);
}

export function debounce(fn, delay = 250) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

export function clone(value) {
  return structuredClone(value);
}

export function makeScene(index = 0) {
  const now = new Date().toISOString();
  return {
    id: uid(),
    title: `Scene ${index + 1}`,
    description: "",
    duration: 6,
    shotSize: "Medium shot",
    cameraMovement: "Slow dolly in",
    lens: "35mm",
    lighting: "Cinematic soft light",
    mood: "Atmospheric",
    action: "",
    dialogue: "",
    prompt: "",
    negativePrompt: "low quality, blurry, distorted anatomy, inconsistent character, text, watermark",
    notes: "",
    characterIds: [],
    createdAt: now,
    updatedAt: now
  };
}

export function makeCharacter() {
  return {
    id: uid(),
    name: "New character",
    role: "Supporting",
    appearance: "",
    wardrobe: "",
    personality: "",
    referenceNotes: "",
    createdAt: new Date().toISOString()
  };
}

export function composePrompt(project, scene, characters = []) {
  const assignedCharacters = Array.isArray(scene?.characterIds)
    ? characters.filter(character => scene.characterIds.includes(character.id))
    : characters;
  const characterText = assignedCharacters.map(character => [
    character.name,
    character.appearance,
    character.wardrobe
  ].filter(Boolean).join(", ")).filter(Boolean).join(". ");
  return [
    project?.visualStyle && `VISUAL STYLE: ${project.visualStyle}`,
    project?.colorPalette && `COLOR PALETTE: ${project.colorPalette}`,
    scene?.description && `SCENE: ${scene.description}`,
    scene?.action && `ACTION: ${scene.action}`,
    characterText && `CHARACTER CONTINUITY: ${characterText}`,
    scene?.shotSize && `SHOT: ${scene.shotSize}`,
    scene?.cameraMovement && `CAMERA: ${scene.cameraMovement}`,
    scene?.lens && `LENS: ${scene.lens}`,
    scene?.lighting && `LIGHTING: ${scene.lighting}`,
    scene?.mood && `MOOD: ${scene.mood}`,
    scene?.dialogue && `DIALOGUE / AUDIO DIRECTION: ${scene.dialogue}`,
    project?.continuityNotes && `CONTINUITY: ${project.continuityNotes}`,
    scene?.prompt && `ADDITIONAL DIRECTION: ${scene.prompt}`
  ].filter(Boolean).join("\n\n");
}

export function validateProject(project) {
  if (!project || typeof project !== "object") throw new Error("Proyecto inválido.");
  if (!String(project.name || "").trim()) throw new Error("El proyecto necesita un nombre.");
  if (!Array.isArray(project.scenes) || !Array.isArray(project.characters)) {
    throw new Error("La estructura de escenas o personajes no es válida.");
  }
  if (project.scenes.length > 500) throw new Error("El proyecto supera el límite de 500 escenas.");
  return true;
}