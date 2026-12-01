import test from "node:test";
import assert from "node:assert/strict";
import { inspectWorkflow, validateApiWorkflow } from "../src/services/comfyui.js";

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