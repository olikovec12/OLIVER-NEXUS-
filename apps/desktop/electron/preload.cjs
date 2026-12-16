const { contextBridge, ipcRenderer } = require("electron");

function invoke(channel, ...args) {
  return ipcRenderer.invoke(channel, ...args);
}

contextBridge.exposeInMainWorld("nexus", {
  version: "0.1.0",
  ai: {
    models: () => invoke("ai:models"),
    chat: (input) => invoke("ai:chat", input),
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
  },
  settings: {
    get: () => invoke("settings:get"),
    set: (input) => invoke("settings:set", input),
  },
  tests: {
    run: (name) => invoke("tests:run", name),
  },
});
