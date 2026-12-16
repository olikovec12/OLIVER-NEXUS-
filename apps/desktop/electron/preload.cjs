const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("nexus", {
  version: "0.0.0",
});
