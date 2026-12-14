// Smoke test for run_multiple_commands aggregation and preflight safety.
const fs = require("fs");

const source = fs.readFileSync(__dirname + "/core/main.js", "utf8");
const start = source.indexOf("  const RUN_MULTIPLE_COMMANDS");
const end = source.indexOf("  async function runTool");
if (start === -1 || end === -1) throw new Error("run_multiple_commands helper not found");
const helperSource = source.slice(start, end);

function ok(name, condition) {
  console.log((condition ? "PASS" : "FAIL") + "  " + name);
  if (!condition) process.exitCode = 1;
}

function makeRunner(A) {
  const feedbackIsError = (text) => String(text || "").startsWith("ERROR");
  return new Function("A", "feedbackIsError", helperSource + "; return runMultipleCommands;")(A, feedbackIsError);
}

function output(name, body = "ok") { return `Output of '${name}':\n${body}`; }
function payload(result) { return JSON.parse(result.replace(/^Output of 'run_multiple_commands':\n/, "")); }

(async () => {
  // One malformed child anywhere means no child runs.
  let calls = [];
  let A = { stop: false, pendingImages: null, toolList: [] };
  let run = makeRunner(A);
  let result = await run(
    { commands: [{ command: "first", params: {} }, { command: "", params: {} }, { command: "third", params: {} }] },
    async (call) => { calls.push(call); return output(call.tool); }
  );
  ok("malformed child rejects entire bundle", result.startsWith("ERROR"));
  ok("malformed child causes no side effects", calls.length === 0);

  // Full schema-known child preflight across the whole bundle.
  calls = [];
  A = {
    stop: false,
    pendingImages: null,
    toolList: [{ name: "needs_id", inputSchema: { required: ["studio_id"], properties: { studio_id: { type: "string" } } } }],
  };
  run = makeRunner(A);
  result = await run(
    { commands: [{ command: "needs_id", params: { studio_id: "one" } }, { command: "needs_id", params: {} }] },
    async (call) => { calls.push(call); return output(call.tool); }
  );
  ok("malformed later child stops first child", calls.length === 0);
  ok("missing required param rejects bundle", /commands\[1\]\.params\.studio_id is required/.test(result));

  calls = [];
  result = await run(
    { commands: [{ command: "needs_id", params: { studio_id: 4 } }] },
    async (call) => { calls.push(call); return output(call.tool); }
  );
  ok("invalid param type rejects bundle", result.includes("invalid type") && calls.length === 0);

  // Valid bundle: strict order; runtime error doesn't stop later children.
  calls = [];
  A = { stop: false, pendingImages: null, toolList: [] };
  run = makeRunner(A);
  result = await run(
    { commands: [{ command: "a", params: { n: 1 } }, { command: "b", params: { n: 2 } }, { command: "c" }] },
    async (call) => {
      calls.push(call.tool);
      if (call.tool === "b") return `ERROR calling 'b': nope`;
      return output(call.tool, `${call.tool} result`);
    }
  );
  let p = payload(result);
  ok("sequential order", calls.join(",") === "a,b,c");
  ok("waits for every child", p.count === 3 && p.results.length === 3);
  ok("original order", p.results.map((x) => x.command).join(",") === "a,b,c");
  ok("raw output per child", p.results[0].output === output("a", "a result") && p.results[2].output === output("c", "c result"));
  ok("runtime error recorded", p.results[1].ok === false && p.results[1].status === "error");
  ok("later children still run", p.results[2].ok === true);
  ok("overall ok false if any child failed", p.ok === false);

  // Unknown valid-shaped child gets its own error; valid later child runs.
  calls = [];
  result = await run(
    { commands: [{ command: "missing" }, { command: "later" }] },
    async (call) => { calls.push(call.tool); return call.tool === "missing" ? `ERROR unknown command` : output(call.tool); }
  );
  p = payload(result);
  ok("unknown command per child", p.results[0].ok === false && p.results[1].ok === true && calls.length === 2);

  // Empty / malformed root / nested bundle rejection.
  for (const bad of [{}, { commands: [] }, { commands: [{ command: "x", params: [] }] }, { commands: [{ command: "x", params: null }] }]) {
    calls = [];
    result = await run(bad, async (call) => { calls.push(call); return output(call.tool); });
    ok("reject invalid root/child", result.startsWith("ERROR") && calls.length === 0);
  }
  calls = [];
  result = await run({ commands: [{ command: "run_multiple_commands", params: { commands: [] } }] }, async (call) => { calls.push(call); return output(call.tool); });
  ok("nested run_multiple_commands rejected", result.includes("nested") && calls.length === 0);

  // Images from every child are accumulated rather than overwritten.
  calls = [];
  A = { stop: false, pendingImages: null, toolList: [] };
  run = makeRunner(A);
  result = await run(
    { commands: [{ command: "shot1" }, { command: "shot2" }, { command: "plain" }] },
    async (call) => {
      A.pendingImages = call.tool.startsWith("shot") ? [{ data: call.tool }] : null;
      return output(call.tool);
    }
  );
  ok("combine images from children", A.pendingImages.length === 2 && A.pendingImages[0].data === "shot1" && A.pendingImages[1].data === "shot2");
})().catch((e) => { console.error(e); process.exitCode = 1; });
