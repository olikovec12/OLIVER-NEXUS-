const { execFileSync } = require("node:child_process");

const SERVICE = "OLIVER NEXUS";

function platform() {
  return process.platform;
}

function runTool(file, args) {
  try {
    return execFileSync(file, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 });
  } catch (error) {
    return null;
  }
}

function isAvailable() {
  if (platform() === "darwin") {
    return true;
  }
  if (platform() === "linux") {
    return runTool("secret-tool", ["--version"]) !== null;
  }
  if (platform() === "win32") {
    return true;
  }
  return false;
}

function getSecret(account) {
  if (!isAvailable()) return null;
  if (platform() === "darwin") {
    const out = runTool("security", ["find-generic-password", "-s", SERVICE, "-a", account, "-w"]);
    return typeof out === "string" ? out.trim() : null;
  }
  if (platform() === "linux") {
    const out = runTool("secret-tool", ["lookup", "service", SERVICE, "account", account]);
    return typeof out === "string" && out.trim().length > 0 ? out.trim() : null;
  }
  if (platform() === "win32") {
    const out = runTool("powershell.exe", ["-NoProfile", "-Command", `$c = Get-StoredCredential -Target '${SERVICE}:${account}' -ErrorAction SilentlyContinue; if ($c) { $c.GetNetworkCredential().Password }`]);
    return typeof out === "string" && out.trim().length > 0 ? out.trim() : null;
  }
  return null;
}

function setSecret(account, secret) {
  if (!isAvailable()) return false;
  if (typeof secret !== "string" || secret.length === 0) return false;
  if (platform() === "darwin") {
    runTool("security", ["delete-generic-password", "-s", SERVICE, "-a", account]);
    const r = runTool("security", ["add-generic-password", "-s", SERVICE, "-a", account, "-w", secret, "-U"]);
    return r !== null;
  }
  if (platform() === "linux") {
    try {
      const { spawnSync } = require("node:child_process");
      const res = spawnSync("secret-tool", ["store", "--label", `${SERVICE} ${account}`, "service", SERVICE, "account", account], { input: secret, encoding: "utf8", timeout: 5000 });
      return res.status === 0;
    } catch (e) {
      return false;
    }
  }
  if (platform() === "win32") {
    const r = runTool("cmdkey", [`/generic:${SERVICE}:${account}`, `/user:${account}`, `/pass:${secret}`]);
    return r !== null;
  }
  return false;
}

function deleteSecret(account) {
  if (!isAvailable()) return false;
  if (platform() === "darwin") {
    runTool("security", ["delete-generic-password", "-s", SERVICE, "-a", account]);
    return true;
  }
  if (platform() === "linux") {
    const r = runTool("secret-tool", ["clear", "service", SERVICE, "account", account]);
    return r !== null;
  }
  if (platform() === "win32") {
    runTool("cmdkey", [`/delete:${SERVICE}:${account}`]);
    return true;
  }
  return false;
}

module.exports = { isAvailable, getSecret, setSecret, deleteSecret };