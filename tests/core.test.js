import test from "node:test";
import assert from "node:assert/strict";
import {
  escapeHTML, formatBytes, makeScene, composePrompt, validateProject, uid, slugify
} from "../src/core/utils.js";

test("escapeHTML encodes markup-sensitive characters", () => {
  assert.equal(escapeHTML('<script title="x">&\'hi\'</script>'), "&lt;script title=&quot;x&quot;&gt;&amp;&#39;hi&#39;&lt;/script&gt;");
});

test("formatBytes returns stable human-readable sizes", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(1024 * 1024), "1.0 MB");
});

test("makeScene creates a usable scene with an isolated id", () => {
  const a = makeScene(0);
  const b = makeScene(1);
  assert.equal(a.title, "Scene 1");
  assert.equal(b.title, "Scene 2");
  assert.notEqual(a.id, b.id);
  assert.equal(a.duration, 6);
});

test("composePrompt includes project visual rules and scene direction", () => {
  const prompt = composePrompt(
    { visualStyle: "cinematic realism", colorPalette: "amber and teal", continuityNotes: "same coat" },
    { description: "A train arrives", action: "She steps onto the platform", shotSize: "Wide shot", cameraMovement: "Tracking shot", lens: "35mm", lighting: "Golden hour", mood: "Hopeful", prompt: "wet pavement" },
    [{ name: "Mara", appearance: "short dark hair", wardrobe: "red coat" }]
  );
  for (const phrase of ["cinematic realism", "A train arrives", "Mara", "red coat", "35mm", "wet pavement"]) {
    assert.ok(prompt.includes(phrase), `Expected prompt to contain: ${phrase}`);
  }
});

test("validateProject accepts valid structures and rejects missing collections", () => {
  assert.equal(validateProject({ name: "Test", scenes: [], characters: [] }), true);
  assert.throws(() => validateProject({ name: "Broken", scenes: [] }), /estructura/);
  assert.throws(() => validateProject({ name: "   ", scenes: [], characters: [] }), /nombre/);
});

test("uid creates different ids and slugify normalizes project names", () => {
  assert.notEqual(uid(), uid());
  assert.equal(slugify("Entre Cráteres & Bosque"), "entre-crateres-bosque");
});

test("composePrompt includes only characters assigned to the shot", () => {
  const characters = [
    { id: "lead", name: "Mara", appearance: "short dark hair", wardrobe: "red coat" },
    { id: "other", name: "Ivo", appearance: "tall", wardrobe: "blue jacket" }
  ];
  const prompt = composePrompt(
    { visualStyle: "cinematic" },
    { description: "Mara enters the station", characterIds: ["lead"] },
    characters
  );
  assert.ok(prompt.includes("Mara"));
  assert.ok(!prompt.includes("Ivo"));
});

test("legacy scenes without characterIds retain their existing character context", () => {
  const prompt = composePrompt({}, { description: "A meeting" }, [
    { id: "one", name: "Mara", appearance: "dark hair" }
  ]);
  assert.ok(prompt.includes("Mara"));
});