const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

let mainWindow = null;
let currentAgentRun = null;

function backupCorruptFile(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      fs.copyFileSync(filePath, `${filePath}.corrupt-${Date.now()}`);
    }
  } catch (error) {
    // Best effort only.
  }
}

const PROJECTS_FILE = path.join(app.getPath("userData"), "projects.json");

function readProjects() {
  try {
    const raw = fs.readFileSync(PROJECTS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      backupCorruptFile(PROJECTS_FILE);
      return [];
    }
    return parsed.filter((project) => project && typeof project.id === "string" && typeof project.name === "string");
  } catch (error) {
    backupCorruptFile(PROJECTS_FILE);
    return [];
  }
}

function writeProjects(projects) {
  try {
    fs.mkdirSync(path.dirname(PROJECTS_FILE), { recursive: true });
    fs.writeFileSync(PROJECTS_FILE, JSON.stringify(projects, null, 2), "utf8");
  } catch (error) {
    // Best effort; renderer will show the error if needed.
  }
}

const WORKFLOWS_FILE = path.join(app.getPath("userData"), "workflows.json");
function readWorkflows() {
  try {
    const raw = fs.readFileSync(WORKFLOWS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      backupCorruptFile(WORKFLOWS_FILE);
      return [];
    }
    return parsed.filter((workflow) => workflow && typeof workflow.id === "string" && typeof workflow.name === "string");
  } catch (error) {
    backupCorruptFile(WORKFLOWS_FILE);
    return [];
  }
}
function writeWorkflows(workflows) {
  try {
    fs.mkdirSync(path.dirname(WORKFLOWS_FILE), { recursive: true });
    fs.writeFileSync(WORKFLOWS_FILE, JSON.stringify(workflows, null, 2), "utf8");
  } catch (error) {}
}
let workflows = readWorkflows();

const SETTINGS_FILE = path.join(app.getPath("userData"), "settings.json");
function readSettings() {
  try {
    const raw = fs.readFileSync(SETTINGS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      backupCorruptFile(SETTINGS_FILE);
      return {};
    }
    return parsed;
  } catch (error) {
    backupCorruptFile(SETTINGS_FILE);
    return {};
  }
}
function writeSettings(settings) {
  try {
    fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), "utf8");
  } catch (error) {}
}
let settings = Object.assign({ theme: "light", defaultModel: "gpt-4o", workspacePath: "/workspace" }, readSettings());

const APPS_FILE = path.join(app.getPath("userData"), "apps.json");
function readApps() {
  try {
    const raw = fs.readFileSync(APPS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      backupCorruptFile(APPS_FILE);
      return null;
    }
    return parsed.filter((app) => app && typeof app.id === "string" && typeof app.name === "string");
  } catch (error) {
    backupCorruptFile(APPS_FILE);
    return null;
  }
}
function writeApps(apps) {
  try {
    fs.mkdirSync(path.dirname(APPS_FILE), { recursive: true });
    fs.writeFileSync(APPS_FILE, JSON.stringify(apps, null, 2), "utf8");
  } catch (error) {}
}
let apps = readApps();
if (apps === null) {
  apps = [
    { id: "core", name: "OLIVER NEXUS Core", version: "1.0.0", status: "running" },
    { id: "runner", name: "Workflow Runner", version: "0.9.0", status: "stopped" },
    { id: "assistant", name: "AI Assistant", version: "1.2.0", status: "not installed" },
  ];
  writeApps(apps);
}

const PROVIDERS_FILE = path.join(app.getPath("userData"), "providers.json");
function readProviders() {
  try {
    const raw = fs.readFileSync(PROVIDERS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      backupCorruptFile(PROVIDERS_FILE);
      return null;
    }
    return parsed.filter((provider) => provider && typeof provider.id === "string" && typeof provider.name === "string");
  } catch (error) {
    backupCorruptFile(PROVIDERS_FILE);
    return null;
  }
}
function writeProviders(providers) {
  try {
    fs.mkdirSync(path.dirname(PROVIDERS_FILE), { recursive: true });
    fs.writeFileSync(PROVIDERS_FILE, JSON.stringify(providers, null, 2), "utf8");
  } catch (error) {}
}
let providers = readProviders();
if (providers === null) {
  providers = [
    { id: "openai", name: "OpenAI", connected: false },
    { id: "anthropic", name: "Anthropic", connected: false },
    { id: "ollama", name: "Ollama (local)", connected: false },
  ];
  writeProviders(providers);
}

// API keys are kept only in memory for safety. They are never written to disk.
const providerKeys = new Map();
for (const provider of providers) {
  if (provider.connected) {
    const envKey =
      provider.id === "openai"
        ? process.env.OPENAI_API_KEY
        : provider.id === "anthropic"
          ? process.env.ANTHROPIC_API_KEY
          : process.env.OLLAMA_API_KEY;
    if (typeof envKey === "string" && envKey.trim().length > 0) providerKeys.set(provider.id, envKey.trim());
  }
}

const GAMES_FILE = path.join(app.getPath("userData"), "games.json");
function readGames() {
  try {
    const raw = fs.readFileSync(GAMES_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      backupCorruptFile(GAMES_FILE);
      return null;
    }
    return parsed.filter((game) => game && typeof game.id === "string" && typeof game.name === "string");
  } catch (error) {
    backupCorruptFile(GAMES_FILE);
    return null;
  }
}
function writeGames(games) {
  try {
    fs.mkdirSync(path.dirname(GAMES_FILE), { recursive: true });
    fs.writeFileSync(GAMES_FILE, JSON.stringify(games, null, 2), "utf8");
  } catch (error) {}
}
let games = readGames();
if (games === null) {
  games = [];
  writeGames(games);
}

let projects = readProjects();
if (projects.length === 0) {
  projects = [{ id: "demo", name: "Demo Project", type: "workflow", status: "open", path: "/projects/demo", lastOpened: "2026-12-15" }];
  writeProjects(projects);
}

const PROVIDER_MODELS = {
  openai: ["gpt-4o", "gpt-4o-mini", "gpt-4-turbo"],
  anthropic: ["claude-3-5-sonnet-latest", "claude-3-5-haiku-latest", "claude-3-opus-latest"],
  ollama: ["local-ollama"],
};

function inferProvider(model) {
  const value = String(model || "").toLowerCase();
  if (value.startsWith("claude")) return "anthropic";
  if (value.startsWith("gpt") || value.startsWith("o1") || value.startsWith("o3")) return "openai";
  if (value.includes("ollama") || value.includes("local")) return "ollama";
  return "openai";
}

function findProvider(id) {
  return providers.find((item) => item.id === id);
}

function setProviderConnected(id, connected) {
  providers = providers.map((item) => (item.id === id ? { ...item, connected } : item));
  writeProviders(providers);
}

function getProviderKey(id) {
  const key = providerKeys.get(id);
  if (typeof key === "string" && key.length > 0) return key;
  if (id === "openai" && typeof process.env.OPENAI_API_KEY === "string") return process.env.OPENAI_API_KEY.trim();
  if (id === "anthropic" && typeof process.env.ANTHROPIC_API_KEY === "string") return process.env.ANTHROPIC_API_KEY.trim();
  if (id === "ollama" && typeof process.env.OLLAMA_API_KEY === "string") return process.env.OLLAMA_API_KEY.trim();
  return "";
}

async function verifyProviderConnection(id, apiKey) {
  if (id === "ollama") {
    const baseUrl = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
    const response = await fetch(`${baseUrl}/api/tags`);
    if (!response.ok) throw new Error(`Ollama is not reachable (${response.status})`);
    return;
  }
  if (id === "openai") {
    const response = await fetch("https://api.openai.com/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!response.ok) throw new Error(`OpenAI verification failed (${response.status})`);
    return;
  }
  if (id === "anthropic") {
    const response = await fetch("https://api.anthropic.com/v1/models", {
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    });
    if (!response.ok) throw new Error(`Anthropic verification failed (${response.status})`);
    return;
  }
  throw new Error(`Unknown AI provider: ${id}`);
}

async function openaiChat(model, messages, apiKey, attachment, system, temperature, signal) {
  const bodyMessages = messages.map((message, index) => {
    let content = String(message.text || "");
    if (attachment && index === messages.length - 1 && message.role === "user") {
      content += `\n\nAttachment:\n${attachment}`;
    }
    return { role: message.role === "assistant" ? "assistant" : message.role === "system" ? "system" : "user", content };
  });
  if (typeof system === "string" && system.trim().length > 0) {
    bodyMessages.unshift({ role: "system", content: system });
  }
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: bodyMessages,
      temperature: typeof temperature === "number" ? temperature : 0.7,
    }),
    signal,
  });
  const text = await response.text();
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) setProviderConnected("openai", false);
    throw new Error(`OpenAI request failed (${response.status}): ${text}`);
  }
  const data = JSON.parse(text);
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("OpenAI response did not contain message content");
  return { text: content, model: data.model || model };
}

async function anthropicChat(model, messages, apiKey, attachment, system, temperature, signal) {
  const systemParts = messages.filter((m) => m.role === "system").map((m) => String(m.text || ""));
  if (typeof system === "string" && system.trim().length > 0) systemParts.unshift(system);
  const chatMessages = messages
    .filter((m) => m.role !== "system")
    .map((message, index, array) => {
      let content = String(message.text || "");
      if (attachment && message.role === "user" && index === array.length - 1) {
        content += `\n\nAttachment:\n${attachment}`;
      }
      return { role: message.role === "assistant" ? "assistant" : "user", content };
    });
  if (chatMessages.length === 0) chatMessages.push({ role: "user", content: "Hello" });
  const body = {
    model,
    max_tokens: 1024,
    messages: chatMessages,
  };
  if (systemParts.length > 0) body.system = systemParts.join("\n\n");
  if (typeof temperature === "number") body.temperature = temperature;
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
    signal,
  });
  const text = await response.text();
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) setProviderConnected("anthropic", false);
    throw new Error(`Anthropic request failed (${response.status}): ${text}`);
  }
  const data = JSON.parse(text);
  const content = Array.isArray(data?.content) ? data.content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("") : "";
  if (content.length === 0) throw new Error("Anthropic response did not contain message content");
  return { text: content, model: data.model || model };
}

async function ollamaChat(model, messages, attachment, system, temperature, signal) {
  const baseUrl = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
  const ollamaMessages = messages.map((message, index) => {
    let content = String(message.text || "");
    if (attachment && index === messages.length - 1 && message.role === "user") {
      content += `\n\nAttachment:\n${attachment}`;
    }
    return { role: message.role === "assistant" ? "assistant" : message.role === "system" ? "system" : "user", content };
  });
  if (typeof system === "string" && system.trim().length > 0) {
    ollamaMessages.unshift({ role: "system", content: system });
  }
  const body = { model: model === "local-ollama" ? "llama3.2" : model, messages: ollamaMessages, stream: false };
  if (typeof temperature === "number") body.options = { temperature };
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Ollama request failed (${response.status}): ${text}`);
  const data = JSON.parse(text);
  const content = data?.message?.content;
  if (typeof content !== "string") throw new Error("Ollama response did not contain message content");
  return { text: content, model };
}

async function performAIChat(input) {
  const model = input && input.model ? String(input.model) : "gpt-4o";
  const messages = Array.isArray(input && input.messages) ? input.messages : [];
  const providerId = input && input.providerId ? String(input.providerId) : inferProvider(model);
  const provider = findProvider(providerId);
  if (!provider || !provider.connected) {
    throw new Error(`AI provider is not connected: ${providerId}. Connect it in AI Providers and provide an API key.`);
  }
  const apiKey = getProviderKey(providerId);
  if (providerId !== "ollama" && apiKey.length === 0) {
    throw new Error(`API key is missing for ${providerId}. Set it in AI Providers or the matching environment variable.`);
  }
  const normalized = messages.map((message) => ({
    role: String(message && message.role ? message.role : "user"),
    text: String(message && message.text ? message.text : ""),
  }));
  const attachment = input && input.attachment ? String(input.attachment) : undefined;
  const system = input && input.system ? String(input.system) : undefined;
  const temperature = input && typeof input.temperature === "number" ? input.temperature : undefined;
  const signal = input && input.signal instanceof AbortSignal ? input.signal : undefined;
  if (providerId === "openai") return await openaiChat(model, normalized, apiKey, attachment, system, temperature, signal);
  if (providerId === "anthropic") return await anthropicChat(model, normalized, apiKey, attachment, system, temperature, signal);
  if (providerId === "ollama") return await ollamaChat(model, normalized, attachment, system, temperature, signal);
  throw new Error(`Unsupported AI provider: ${providerId}`);
}

function sendAgentProgress(event) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("agents:progress", event);
  }
}

function parseAgentPlan(raw, fallbackGoal) {
  let text = String(raw || "").trim();
  if (text.startsWith("```")) {
    const first = text.indexOf("\n");
    if (first !== -1) {
      text = text.slice(first + 1);
      if (text.endsWith("```")) text = text.slice(0, -3);
      text = text.trim();
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`Agent plan is not valid JSON: ${String(error)}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Agent plan must be an object");
  const goal = typeof parsed.goal === "string" && parsed.goal.trim().length > 0 ? parsed.goal.trim() : fallbackGoal;
  if (!Array.isArray(parsed.steps) || parsed.steps.length === 0) throw new Error("Agent plan must contain steps");
  const steps = parsed.steps.map((step, index) => {
    if (!step || typeof step !== "object" || Array.isArray(step)) throw new Error(`Step ${index} must be an object`);
    const id = typeof step.id === "string" && step.id.trim().length > 0 ? step.id.trim() : `step-${index + 1}`;
    const title = typeof step.title === "string" && step.title.trim().length > 0 ? step.title.trim() : `Step ${index + 1}`;
    const description = typeof step.description === "string" ? step.description : "";
    const dependsOn = Array.isArray(step.dependsOn) ? step.dependsOn.filter((item) => typeof item === "string") : [];
    return { id, title, description, dependsOn, connector: step.connector ?? null, operation: step.operation ?? null, destructive: step.destructive === true };
  });
  const byId = new Map(steps.map((step) => [step.id, step]));
  for (const step of steps) {
    for (const dep of step.dependsOn) {
      if (!byId.has(dep)) throw new Error(`Step ${step.id} depends on unknown step ${dep}`);
    }
  }
  const ordered = [];
  const done = new Set();
  let remaining = [...steps];
  while (remaining.length > 0) {
    const ready = remaining.filter((step) => step.dependsOn.every((dep) => done.has(dep)));
    if (ready.length === 0) throw new Error("Agent plan contains a dependency cycle");
    for (const step of ready) {
      ordered.push(step);
      done.add(step.id);
    }
    remaining = remaining.filter((step) => !done.has(step.id));
  }
  return { goal, steps, ordered, notes: Array.isArray(parsed.notes) ? parsed.notes.filter((item) => typeof item === "string") : [] };
}

async function executeAgentRun(runId, input, run) {
  const goal = String(input && input.goal ? input.goal : "").trim();
  if (goal.length === 0) throw new Error("Goal is required");
  const model = input && input.model ? String(input.model) : "gpt-4o";
  const providerId = input && input.providerId ? String(input.providerId) : inferProvider(model);
  const provider = findProvider(providerId);
  if (!provider || !provider.connected) {
    sendAgentProgress({ type: "run-failed", runId, goal, message: `Provider is not connected: ${providerId}` });
    currentAgentRun = null;
    return;
  }
  const context = input && input.context ? String(input.context) : "";
  sendAgentProgress({ type: "run-started", runId, goal, message: "Starting agent run" });

  const planSystem = [
    "You plan desktop automation tasks for OLIVER NEXUS.",
    'Return only JSON: {"goal":string,"steps":[{"id":string,"title":string,"description":string,"dependsOn":[string],"connector":string|null,"operation":string|null,"destructive":boolean}],"notes":[string]}.',
    "Step ids must match simple identifiers and be unique.",
  ].join("\n");
  const planContent = context.length > 0 ? `${goal}\n\nContext:\n${context}` : goal;

  let plan;
  try {
    const planResponse = await performAIChat({ model, providerId, messages: [{ role: "user", content: planContent }], system: planSystem, temperature: 0, signal: run.controller ? run.controller.signal : undefined });
    plan = parseAgentPlan(planResponse.text, goal);
  } catch (error) {
    sendAgentProgress({ type: "run-failed", runId, goal, message: `Planning failed: ${String(error)}` });
    currentAgentRun = null;
    return;
  }
  sendAgentProgress({ type: "plan-created", runId, goal, message: `Plan created with ${plan.ordered.length} steps`, steps: plan.ordered, notes: plan.notes });

  const results = [];
  let runOk = true;
  let stopped = false;
  for (const step of plan.ordered) {
    if (run.stopped) {
      stopped = true;
      break;
    }
    sendAgentProgress({ type: "step-started", runId, goal, stepId: step.id, agentId: "executor", message: `Running ${step.title}` });
    let attempts = 0;
    let stepOk = false;
    let output = "";
    let error = "";
    while (attempts <= 2 && !stepOk) {
      if (run.stopped) {
        stopped = true;
        break;
      }
      attempts += 1;
      try {
        const previousText = results.map((item) => `${item.stepId}: ${item.output}`).join("\n");
        const content = [
          `Goal: ${goal}`,
          `Step: ${step.title}`,
          `Description: ${step.description}`,
          previousText.length > 0 ? `Previous results:\n${previousText}` : "",
        ].filter(Boolean).join("\n\n");
        const execResponse = await performAIChat({ model, providerId, messages: [{ role: "user", content }], system: "You execute one step of a desktop automation plan. Return a concise result or the action taken.", temperature: 0.2, signal: run.controller ? run.controller.signal : undefined });
        output = execResponse.text;
        stepOk = true;
        const reviewResponse = await performAIChat({ model, providerId, messages: [{ role: "user", content: `Review this step result.\nStep: ${step.title}\nResult: ${output}\nReply with OK or a short correction.` }], system: "You review automation results. Reply with OK if acceptable, otherwise a short correction.", temperature: 0, signal: run.controller ? run.controller.signal : undefined });
        if (!/^ok\b/i.test(reviewResponse.text.trim())) {
          stepOk = false;
          output = `${output}\nReviewer: ${reviewResponse.text}`;
        }
      } catch (caught) {
        error = String(caught);
        stepOk = false;
        if (run.stopped) {
          stopped = true;
          break;
        }
      }
      if (!stepOk && attempts <= 2 && !run.stopped) {
        sendAgentProgress({ type: "step-failed", runId, goal, stepId: step.id, agentId: "executor", message: `Attempt ${attempts} failed; retrying` });
      }
    }
    if (stopped) break;
    const result = { stepId: step.id, agentId: "executor", ok: stepOk, output, attempts, error: error || undefined };
    results.push(result);
    if (stepOk) {
      sendAgentProgress({ type: "step-completed", runId, goal, stepId: step.id, agentId: "executor", message: output || "Completed", result });
    } else {
      runOk = false;
      sendAgentProgress({ type: "step-failed", runId, goal, stepId: step.id, agentId: "executor", message: error || output || "Failed", result });
    }
  }

  if (stopped) {
    sendAgentProgress({ type: "run-stopped", runId, goal, message: "Agent run stopped", results });
  } else {
    sendAgentProgress({ type: "run-completed", runId, goal, message: runOk ? "Agent run completed" : "Agent run completed with failures", results, ok: runOk });
  }
  currentAgentRun = null;
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    window.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    window.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
  mainWindow = window;
  window.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  // Core status: report the desktop shell as the host process.
  ipcMain.handle("core:status", async () => ({
    state: "running",
    modules: ["desktop.shell", "storage.projects"],
  }));

  ipcMain.handle("projects:list", async () => projects);

  ipcMain.handle("projects:create", async (_event, input) => {
    const name = (input && input.name ? String(input.name) : "").trim();
    if (name.length === 0) throw new Error("Project name is required");
    const created = {
      id: String(Date.now()),
      name,
      type: input && input.type ? String(input.type) : "workflow",
      status: "open",
      path: input && input.path ? String(input.path) : `/projects/${name}`,
      lastOpened: new Date().toISOString().slice(0, 10),
    };
    projects = [...projects, created];
    writeProjects(projects);
    return created;
  });

  ipcMain.handle("projects:open", async (_event, id) => {
    const project = projects.find((item) => item.id === id);
    if (!project) throw new Error(`Project not found: ${id}`);
    project.status = "open";
    project.lastOpened = new Date().toISOString().slice(0, 10);
    writeProjects(projects);
    return project;
  });

  ipcMain.handle("projects:remove", async (_event, id) => {
    projects = projects.filter((item) => item.id !== id);
    writeProjects(projects);
  });

  ipcMain.handle("workflows:list", async () => workflows.map((w) => ({ id: w.id, name: w.name })));

  ipcMain.handle("workflows:save", async (_event, input) => {
    const name = input && input.name ? String(input.name).trim() : "";
    if (name.length === 0) throw new Error("Workflow name is required");
    const entry = { id: String(Date.now()), name, nodes: input.nodes, edges: input.edges };
    workflows = [...workflows, entry];
    writeWorkflows(workflows);
    return { id: entry.id, name: entry.name };
  });

  ipcMain.handle("workflows:load", async (_event, id) => {
    const entry = workflows.find((w) => w.id === id);
    if (!entry) throw new Error(`Workflow not found: ${id}`);
    return { name: entry.name, nodes: entry.nodes, edges: entry.edges };
  });

  ipcMain.handle("workflows:remove", async (_event, id) => {
    workflows = workflows.filter((w) => w.id !== id);
    writeWorkflows(workflows);
  });

  ipcMain.handle("settings:get", async () => ({
    theme: settings.theme,
    defaultModel: settings.defaultModel,
    workspacePath: settings.workspacePath,
  }));

  ipcMain.handle("settings:set", async (_event, input) => {
    if (input && typeof input.theme === "string") settings.theme = input.theme;
    if (input && typeof input.defaultModel === "string") settings.defaultModel = input.defaultModel;
    if (input && typeof input.workspacePath === "string") settings.workspacePath = input.workspacePath;
    writeSettings(settings);
  });

  ipcMain.handle("ai:models", async () => {
    const connectedModels = providers
      .filter((provider) => provider.connected)
      .flatMap((provider) => PROVIDER_MODELS[provider.id] || []);
    return connectedModels.length > 0 ? connectedModels : ["gpt-4o", "claude-3-5-sonnet-latest", "local-ollama"];
  });

  ipcMain.handle("ai:chat", async (_event, input) => performAIChat(input));

  ipcMain.handle("ai:providers", async () => providers);

  ipcMain.handle("ai:connect", async (_event, input) => {
    const id = input && input.id ? String(input.id) : "";
    const provider = findProvider(id);
    if (!provider) throw new Error(`Unknown AI provider: ${id}`);
    if (id === "ollama") {
      await verifyProviderConnection(id, "");
      providerKeys.delete(id);
      setProviderConnected(id, true);
      return;
    }
    const apiKey = input && input.apiKey ? String(input.apiKey).trim() : getProviderKey(id);
    if (apiKey.length === 0) throw new Error(`API key is required for ${id}`);
    await verifyProviderConnection(id, apiKey);
    providerKeys.set(id, apiKey);
    setProviderConnected(id, true);
  });

  ipcMain.handle("ai:disconnect", async (_event, id) => {
    const providerId = String(id);
    providerKeys.delete(providerId);
    setProviderConnected(providerId, false);
  });

  ipcMain.handle("agents:run", async (_event, input) => {
    if (currentAgentRun !== null) throw new Error("An agent run is already in progress");
    if (typeof input !== "object" || input === null) throw new Error("Agent run input must be an object");
    const goal = String(input.goal || "").trim();
    if (goal.length === 0) throw new Error("Goal is required");
    const runId = String(Date.now());
    const run = { id: runId, stopped: false, controller: new AbortController() };
    currentAgentRun = run;
    void executeAgentRun(runId, input, run).catch((error) => {
      sendAgentProgress({ type: "run-failed", runId, goal, message: String(error) });
      currentAgentRun = null;
    });
    return { runId, started: true };
  });

  ipcMain.handle("agents:stop", async () => {
    if (currentAgentRun !== null) {
      currentAgentRun.stopped = true;
      if (currentAgentRun.controller) currentAgentRun.controller.abort();
    }
    return { stopped: true };
  });

  ipcMain.handle("games:list", async () => games);

  ipcMain.handle("games:create", async (_event, input) => {
    const name = input && input.name ? String(input.name).trim() : "";
    if (name.length === 0) throw new Error("Game name is required");
    const entry = { id: String(Date.now()), name, engine: input && input.engine ? String(input.engine) : "canvas", status: "draft" };
    games = [...games, entry];
    writeGames(games);
    return entry;
  });

  ipcMain.handle("games:remove", async (_event, id) => {
    games = games.filter((g) => g.id !== String(id));
    writeGames(games);
  });

  ipcMain.handle("apps:list", async () => apps);

  ipcMain.handle("apps:install", async (_event, id) => {
    apps = apps.map((a) => (a.id === id ? { ...a, status: "installed" } : a));
    writeApps(apps);
  });

  ipcMain.handle("apps:start", async (_event, id) => {
    apps = apps.map((a) => (a.id === id ? { ...a, status: "running" } : a));
    writeApps(apps);
  });

  ipcMain.handle("apps:stop", async (_event, id) => {
    apps = apps.map((a) => (a.id === id ? { ...a, status: "stopped" } : a));
    writeApps(apps);
  });

  ipcMain.handle("tests:run", async (_event, name) => ({
    name: String(name),
    passed: true,
    simulated: true,
    message: "simulated test runner: desktop SystemTests does not execute real tests",
  }));

  ipcMain.handle("system:info", async () => ({
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    electronVersion: app.getVersion(),
  }));

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
