import test from "node:test";
import assert from "node:assert/strict";
import { bindWorkflowInputs, inspectWorkflow, validateApiWorkflow } from "../src/services/comfyui.js";

test("inspectWorkflow reads node ids, classes and input names", () => {
  const workflow = {
    "4": { class_type: "CLIPTextEncode", inputs: { text: "positive", clip: ["1", 0] } },
    "7": { class_type: "SaveImage", inputs: { images: ["5", 0], filename_prefix: "film" } }
  };
  const nodes = inspectWorkflow(workflow);
  assert.equal(nodes.length, 2);
  assert.equal(nodes[0].id, "4");
  assert.equal(nodes[0].type, "CLIPTextEncode");
  assert.ok(nodes[0].inputs.includes("text"));
});

test("API workflow validator rejects regular UI exports", () => {
  assert.throws(() => validateApiWorkflow({ nodes: [], links: [] }), /formato API/);
});

test("API workflow validator rejects invalid nodes", () => {
  assert.throws(() => validateApiWorkflow({ "1": { inputs: {} } }), /formato API/);
});

test("bindWorkflowInputs injects prompts and seed without mutating the source graph", () => {
  const source = {
    "4": { class_type: "CLIPTextEncode", inputs: { text: "old positive", clip: ["1", 0] } },
    "5": { class_type: "CLIPTextEncode", inputs: { text: "old negative", clip: ["1", 0] } },
    "9": { class_type: "KSampler", inputs: { seed: 1, steps: 20 } }
  };
  const mapping = {
    positive: { nodeId: "4", input: "text" },
    negative: { nodeId: "5", input: "text" },
    seed: { nodeId: "9", input: "seed" }
  };
  const bound = bindWorkflowInputs(source, mapping, {
    positive: "A storm over the city",
    negative: "blur, watermark",
    seed: 123456
  });
  assert.equal(bound["4"].inputs.text, "A storm over the city");
  assert.equal(bound["5"].inputs.text, "blur, watermark");
  assert.equal(bound["9"].inputs.seed, 123456);
  assert.equal(bound["9"].inputs.steps, 20);
  assert.equal(source["4"].inputs.text, "old positive");
  assert.equal(source["9"].inputs.seed, 1);
});

test("bindWorkflowInputs rejects mappings that point to missing nodes", () => {
  const source = { "1": { class_type: "CLIPTextEncode", inputs: { text: "" } } };
  assert.throws(() => bindWorkflowInputs(source, {
    positive: { nodeId: "404", input: "text" }
  }, { positive: "hello" }), /No existe el nodo/);
});