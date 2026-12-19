import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

// src/tui.ts
import { Plugin } from "@opencode/plugin/tui";
import { createSignal } from "solid-js";

// src/constants.ts
var SERVER_NAME = "psychoengine";
var errorText = (code, message, nextStep) => `${code}: ${message} Next step: ${nextStep}`;

// src/redact.ts
var SECRETS = [
  [/\b(bearer|basic|token)\s+[\w.~+/=-]{8,}/gi, "$1 [redacted]"],
  [/\b([\w-]*(?:api[_-]?key|access[_-]?key|private[_-]?key|token|secret|password|signature|credential)["']?\s*[:=]\s*)["']?[^\s"'&,;]+["']?/gi, "$1[redacted]"],
  [/\beyJ[\w-]{4,}\.[\w-]{4,}\.[\w-]{4,}/g, "[redacted]"],
  [/\b(?:tvly|sk|pk|rk|ghp|gho|ghu|ghs|ghr|github_pat|glpat|xox[abposr]|lin_api|lin_oauth)[-_][\w-]{8,}/gi, "[redacted]"],
  [/[\w+=-]{40,}/g, "[redacted]"]
];
var REASON_LIMIT = 160;
var CONTROLS = /[\u0000-\u001f\u007f-\u009f]+/g;
var BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
var withoutUrlSecrets = (text) => text.replace(/\bhttps?:\/\/[^\s"'<>]+/gi, (url) => url.replace(/^(https?:\/\/)[^/?#@]*@/i, "$1").replace(/[?#].*$/s, ""));
var oneLine = (text) => text.replace(BIDI, "").replace(CONTROLS, " ").replace(/\s+/g, " ").trim();
function cut(text, limit) {
  const characters = Array.from(text);
  return characters.length > limit ? `${characters.slice(0, limit - 1).join("")}\u2026` : text;
}
function shortReason(text) {
  const reason = oneLine(SECRETS.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), withoutUrlSecrets(text))).replace(/[.\s]+$/, "");
  if (reason === "") return void 0;
  return cut(reason, REASON_LIMIT);
}

// src/report.ts
var strings = { type: "array", items: { type: "string" } };
var count = { type: "integer", minimum: 0 };
var nullableString = { type: ["string", "null"] };
var nullableBoolean = { type: ["boolean", "null"] };
var STATE_TEXT = {
  connected: "connected",
  connecting: "connecting",
  failed: "failed",
  disabled: "disabled",
  not_configured: "not configured",
  conflict: "conflict",
  host_untested: "host untested"
};
function sourceText(source) {
  if (source.type === "plugin") return `${source.command}, registered by this plugin`;
  if (source.type === "adopted") return `${source.command}, adopted from mcp.servers.psychoengine`;
  return `your mcp.servers.psychoengine points at ${source.command}`;
}
function binaryText({ binary }) {
  const { path, version, source, verified, tested } = binary;
  if (path === null) return "none";
  const flags = [verified ? "verified SHA-256" : "unverified", tested ? "pinned" : "untested"].join(", ");
  const origin = source === "option" ? "your path option" : source === "environment" ? "PSYCHOENGINE_BIN" : "the pinned release";
  return `pe ${version ?? "unknown version"} (${flags}; ${origin}) at ${path}`;
}
var flag = (value, yes, no, unknown = "unknown") => value === null ? unknown : value ? yes : no;
function doctorText({ doctor }) {
  if (doctor.ready === null && doctor.reason !== null) return `unavailable (${doctor.reason})`;
  const inventory = doctor.inventory.verified === null ? "unknown" : doctor.inventory.verified ? `verified (${doctor.inventory.files ?? "?"} files)` : "unverified";
  return `ready=${flag(doctor.ready, "yes", "no")}, inventory ${inventory}, player ${flag(doctor.player.ready, "ready", "not ready")}, skill ${flag(doctor.skillReady, "ready", "missing")}`;
}
function browserText({ browser }) {
  if (!browser.available) return `unavailable (${browser.reason ?? "browser status failed"})`;
  const component = (name, value) => `${name} ${flag(value.ready, "ready", "missing")}${value.version ? ` ${value.version}` : ""}`;
  const webgpu = browser.webgpu.available === null ? "unknown" : browser.webgpu.available ? `available${browser.webgpu.adapter ? ` (${browser.webgpu.adapter})` : ""}` : `unavailable${browser.webgpu.reason ? ` (${browser.webgpu.reason})` : ""}`;
  return `${flag(browser.ready, "ready", "incomplete")}; ${component("node", browser.components.node)}, ${component("playwright", browser.components.playwright)}, ${component("chromium", browser.components.chromium)}; WebGPU ${webgpu}`;
}
function formatReport(status) {
  const details = [status.error, status.source && sourceText(status.source)].filter(Boolean).join("; ");
  const lines = [
    "PsychoEngine status",
    `- Connection: ${STATE_TEXT[status.state]}${details ? ` (${details})` : ""}`,
    `- Access: ${status.access.run} run, ${status.access.ask} ask, ${status.access.off} off; option access is "${status.accessMode}"`,
    `- Binary: ${binaryText(status)}`,
    `- Doctor: ${doctorText(status)}`,
    `- Browser: ${browserText(status)}`,
    `- Tools: ${status.tools} available, ${status.unknownCount} unknown`,
    `- Agents without default rules: ${status.unguardedAgents.length ? status.unguardedAgents.join(", ") : "none"}`,
    `- OpenCode: ${status.host.version ?? "unknown version"} (${status.host.tested ? "tested" : "untested"}; supported range ${status.host.range})${status.problems.length ? `. ${status.problems.join(" ")}` : ""}`,
    `- Next step: ${status.nextStep}`
  ];
  return lines.join("\n");
}
var componentSchema = {
  type: "object",
  required: ["ready", "version"],
  properties: { ready: nullableBoolean, version: nullableString }
};
var REPORT_SCHEMA = {
  type: "object",
  required: [
    "version",
    "state",
    "host",
    "binary",
    "doctor",
    "browser",
    "tools",
    "unknownCount",
    "unknownTools",
    "unguardedAgents",
    "access",
    "accessMode",
    "problems",
    "nextStep"
  ],
  properties: {
    version: { type: "string" },
    state: { enum: ["connected", "connecting", "failed", "disabled", "not_configured", "conflict", "host_untested"] },
    error: { type: "string" },
    source: {
      type: "object",
      required: ["type"],
      properties: { type: { enum: ["plugin", "adopted", "conflict"] }, command: { type: "string" }, expected: { type: "string" } }
    },
    host: {
      type: "object",
      required: ["version", "range", "tested"],
      properties: { version: nullableString, range: { type: "string" }, tested: { type: "boolean" } }
    },
    binary: {
      type: "object",
      required: ["path", "version", "source", "verified", "tested", "supported"],
      properties: {
        path: nullableString,
        version: nullableString,
        source: { enum: ["package", "option", "environment", null] },
        verified: { type: "boolean" },
        tested: { type: "boolean" },
        supported: { type: "boolean" }
      }
    },
    doctor: {
      type: "object",
      required: ["ready", "version", "mode", "inventory", "player", "skillReady", "reason"],
      properties: {
        ready: nullableBoolean,
        version: nullableString,
        mode: nullableString,
        inventory: {
          type: "object",
          required: ["verified", "files"],
          properties: { verified: nullableBoolean, files: { type: ["integer", "null"], minimum: 0 } }
        },
        player: {
          type: "object",
          required: ["ready"],
          properties: { ready: nullableBoolean }
        },
        skillReady: nullableBoolean,
        reason: nullableString
      }
    },
    browser: {
      type: "object",
      required: ["available", "ready", "host", "components", "webgpu", "downloadBytes", "reason"],
      properties: {
        available: { type: "boolean" },
        ready: nullableBoolean,
        host: nullableString,
        components: {
          type: "object",
          required: ["node", "playwright", "chromium"],
          properties: { node: componentSchema, playwright: componentSchema, chromium: componentSchema }
        },
        webgpu: {
          type: "object",
          required: ["available", "adapter", "reason"],
          properties: { available: nullableBoolean, adapter: nullableString, reason: nullableString }
        },
        downloadBytes: { type: ["integer", "null"], minimum: 0 },
        reason: nullableString
      }
    },
    tools: count,
    unknownCount: count,
    unknownTools: strings,
    unguardedAgents: strings,
    access: {
      type: "object",
      required: ["run", "ask", "off"],
      properties: { run: count, ask: count, off: count }
    },
    accessMode: { enum: ["all", "ask-changes", "read-only"] },
    problems: strings,
    nextStep: { type: "string" }
  }
};
var ReportRpc = {
  id: "psychoengine",
  methods: {
    report: {
      input: { type: "object", properties: {}, additionalProperties: false },
      output: REPORT_SCHEMA
    }
  },
  events: {}
};

// src/tui.ts
var TUI_ID = "psychoengine.tui";
var TITLE = "PsychoEngine status";
var KEYS = "r refresh \xB7 esc close";
function viewMessage(result) {
  return `${reportOf(result)}

${KEYS}`;
}
function reportOf(result) {
  if ("status" in result) return formatReport(result.status).split("\n").slice(1).join("\n");
  const { error } = result;
  const type = typeof error === "object" && error !== null && "type" in error ? error.type : void 0;
  if (type === "unavailable") {
    const { message, data } = error;
    if (typeof message === "string" && typeof data?.nextStep === "string") return `${message} Next step: ${data.nextStep}`;
  }
  if (type === "rpc.unavailable" || type === "rpc.method_not_found") {
    return errorText("STATUS_UNAVAILABLE", "The PsychoEngine plugin is not running on this OpenCode server.", "Run /plugins to see why it did not start.");
  }
  const reason = shortReason(typeof error === "object" && error !== null && "message" in error ? String(error.message) : String(error));
  return errorText("STATUS_UNAVAILABLE", `Could not read PsychoEngine's status${reason ? ` (${reason})` : ""}.`, "Restart OpenCode, then run /psychoengine again.");
}
function setupView(context) {
  let open;
  let latest = 0;
  let stops = [];
  const unsubscribe = () => {
    for (const stop of stops.splice(0)) stop();
  };
  const subscribe = () => {
    if (stops.length) return;
    stops = [
      context.data.on("mcp.status.changed", (event) => {
        if (event.data.server === SERVER_NAME) refresh();
      }),
      context.data.on("server.connected", refresh),
      context.data.on("agent.updated", refresh)
    ];
  };
  const [shown, setShown] = createSignal(false);
  const show = async (refresh2) => {
    if (refresh2 && open === void 0) return;
    const request = ++latest;
    const location = context.location;
    const result = await context.client.rpc(ReportRpc).report({}, location ? { location } : {}).then((status) => ({ status }), (error) => ({ error }));
    if (request !== latest || refresh2 && open === void 0) return;
    open = request;
    setShown(true);
    subscribe();
    void context.ui.dialog.alert({ title: TITLE, message: viewMessage(result) }).then(() => {
      if (open !== request) return;
      open = void 0;
      setShown(false);
      unsubscribe();
    });
    context.ui.dialog.set({ size: "large" });
  };
  const refresh = () => void show(true);
  context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "psychoengine.status",
        title: "PsychoEngine: Status",
        description: "Binary, pe doctor, browser and WebGPU state, tools and next step for PsychoEngine",
        group: "PsychoEngine",
        palette: true,
        slash: { name: "psychoengine" },
        run: () => show(false)
      },
      { id: "psychoengine.status.refresh", title: "Refresh PsychoEngine status", group: "PsychoEngine", bind: "r", enabled: shown, run: refresh }
    ]
  }));
  return () => {
    unsubscribe();
    if (open === void 0) return;
    open = void 0;
    setShown(false);
    context.ui.dialog.clear();
  };
}
var tui_default = Plugin.define({ id: TUI_ID, setup: setupView });
export {
  tui_default as default,
  setupView,
  viewMessage
};
