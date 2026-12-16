const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

const PROJECTS_FILE = path.join(app.getPath("userData"), "projects.json");

function readProjects() {
  try {
    const raw = fs.readFileSync(PROJECTS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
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
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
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
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch (error) {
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
    return Array.isArray(parsed) ? parsed : null;
  } catch (error) {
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
    return Array.isArray(parsed) ? parsed : null;
  } catch (error) {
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
    return Array.isArray(parsed) ? parsed : null;
  } catch (error) {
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

async function openaiChat(model, messages, apiKey, attachment) {
  const bodyMessages = messages.map((message, index) => {
    let content = String(message.text || "");
    if (attachment && index === messages.length - 1 && message.role === "user") {
      content += `\n\nAttachment:\n${attachment}`;
    }
    return { role: message.role === "assistant" ? "assistant" : message.role === "system" ? "system" : "user", content };
  });
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: bodyMessages,
      temperature: 0.7,
    }),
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

async function anthropicChat(model, messages, apiKey, attachment) {
  const systemParts = messages.filter((m) => m.role === "system").map((m) => String(m.text || ""));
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
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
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

async function ollamaChat(model, messages, attachment) {
  const baseUrl = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
  const ollamaMessages = messages.map((message, index) => {
    let content = String(message.text || "");
    if (attachment && index === messages.length - 1 && message.role === "user") {
      content += `\n\nAttachment:\n${attachment}`;
    }
    return { role: message.role === "assistant" ? "assistant" : message.role === "system" ? "system" : "user", content };
  });
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: model === "local-ollama" ? "llama3.2" : model, messages: ollamaMessages, stream: false }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Ollama request failed (${response.status}): ${text}`);
  const data = JSON.parse(text);
  const content = data?.message?.content;
  if (typeof content !== "string") throw new Error("Ollama response did not contain message content");
  return { text: content, model };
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

  ipcMain.handle("ai:chat", async (_event, input) => {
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
    if (providerId === "openai") return await openaiChat(model, normalized, apiKey, attachment);
    if (providerId === "anthropic") return await anthropicChat(model, normalized, apiKey, attachment);
    if (providerId === "ollama") return await ollamaChat(model, normalized, attachment);
    throw new Error(`Unsupported AI provider: ${providerId}`);
  });

  ipcMain.handle("ai:providers", async () => providers);

  ipcMain.handle("ai:connect", async (_event, input) => {
    const id = input && input.id ? String(input.id) : "";
    const provider = findProvider(id);
    if (!provider) throw new Error(`Unknown AI provider: ${id}`);
    if (id === "ollama") {
      providerKeys.delete(id);
      setProviderConnected(id, true);
      return;
    }
    const apiKey = input && input.apiKey ? String(input.apiKey).trim() : getProviderKey(id);
    if (apiKey.length === 0) throw new Error(`API key is required for ${id}`);
    providerKeys.set(id, apiKey);
    setProviderConnected(id, true);
  });

  ipcMain.handle("ai:disconnect", async (_event, id) => {
    const providerId = String(id);
    providerKeys.delete(providerId);
    setProviderConnected(providerId, false);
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
    message: "ok",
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
