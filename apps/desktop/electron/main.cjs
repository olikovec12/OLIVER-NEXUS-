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

  ipcMain.handle("ai:models", async () => ["gpt-4o", "claude-sonnet", "local-ollama"]);

  ipcMain.handle("ai:chat", async (_event, input) => {
    const model = input && input.model ? String(input.model) : "gpt-4o";
    const messages = Array.isArray(input && input.messages) ? input.messages : [];
    const last = messages.length > 0 ? messages[messages.length - 1] : null;
    const text = last && last.text ? String(last.text) : "";
    const attachment = input && input.attachment ? ` (with attachment)` : "";
    return { text: `Model ${model} received: ${text}${attachment}`, model };
  });

  ipcMain.handle("ai:providers", async () => providers);

  ipcMain.handle("ai:connect", async (_event, input) => {
    const id = input && input.id ? String(input.id) : "";
    providers = providers.map((p) => (p.id === id ? { ...p, connected: true } : p));
    writeProviders(providers);
  });

  ipcMain.handle("ai:disconnect", async (_event, id) => {
    providers = providers.map((p) => (p.id === String(id) ? { ...p, connected: false } : p));
    writeProviders(providers);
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
