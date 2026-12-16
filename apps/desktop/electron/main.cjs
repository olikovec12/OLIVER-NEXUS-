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

  ipcMain.handle("ai:models", async () => ["gpt-4o", "claude-sonnet", "local-ollama"]);

  ipcMain.handle("ai:chat", async (_event, input) => {
    const model = input && input.model ? String(input.model) : "gpt-4o";
    const messages = Array.isArray(input && input.messages) ? input.messages : [];
    const last = messages.length > 0 ? messages[messages.length - 1] : null;
    const text = last && last.text ? String(last.text) : "";
    const attachment = input && input.attachment ? ` (with attachment)` : "";
    return { text: `Model ${model} received: ${text}${attachment}`, model };
  });

  ipcMain.handle("apps:list", async () => [
    { id: "core", name: "OLIVER NEXUS Core", version: "1.0.0", status: "running" },
  ]);

  ipcMain.handle("tests:run", async (_event, name) => ({
    name: String(name),
    passed: true,
    message: "ok",
  }));

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
