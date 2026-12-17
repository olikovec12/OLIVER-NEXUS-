const { contextBridge, ipcRenderer } = require("electron");

function invoke(channel, ...args) {
  return ipcRenderer.invoke(channel, ...args);
}

contextBridge.exposeInMainWorld("nexus", {
  version: "2.0.0",
  agents: {
    run: (input) => invoke("agents:run", input),
    stop: () => invoke("agents:stop"),
    onProgress: (callback) => {
      const handler = (_event, data) => {
        if (typeof callback === "function") callback(data);
      };
      ipcRenderer.on("agents:progress", handler);
      return () => ipcRenderer.removeListener("agents:progress", handler);
    },
  },
  ai: {
    models: () => invoke("ai:models"),
    chat: (input) => invoke("ai:chat", input),
    cancel: (requestId) => invoke("ai:cancel", requestId),
    providers: () => invoke("ai:providers"),
    connect: (input) => invoke("ai:connect", input),
    disconnect: (id) => invoke("ai:disconnect", id),
  },
  coreStatus: () => invoke("core:status"),
  workflows: {
    list: () => invoke("workflows:list"),
    save: (input) => invoke("workflows:save", input),
    load: (id) => invoke("workflows:load", id),
    remove: (id) => invoke("workflows:remove", id),
  },
  projects: {
    list: () => invoke("projects:list"),
    create: (input) => invoke("projects:create", input),
    open: (id) => invoke("projects:open", id),
    remove: (id) => invoke("projects:remove", id),
  },
  apps: {
    list: () => invoke("apps:list"),
    install: (id) => invoke("apps:install", id),
    start: (id) => invoke("apps:start", id),
    stop: (id) => invoke("apps:stop", id),
  },
  settings: {
    get: () => invoke("settings:get"),
    set: (input) => invoke("settings:set", input),
  },
  tests: {
    run: (name) => invoke("tests:run", name),
  },
  system: {
    info: () => invoke("system:info"),
  },
  games: {
    list: () => invoke("games:list"),
    create: (input) => invoke("games:create", input),
    remove: (id) => invoke("games:remove", id),
  },
});
