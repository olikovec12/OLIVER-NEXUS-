import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { createCloudConnections, CloudConnectionsImpl, type CloudConnectionInput } from "../modules/storage/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function input(overrides: Partial<CloudConnectionInput> = {}): CloudConnectionInput {
  return {
    id: "nextcloud-home",
    name: "Home Nextcloud",
    provider: "webdav",
    baseUrl: "https://cloud.example.com/remote.php/dav/files/me/",
    rootPath: "OLIVER-NEXUS/",
    usernameEnv: "CLOUD_USERNAME",
    passwordEnv: "CLOUD_PASSWORD",
    ...overrides,
  };
}

describe("storage: cloud connections (Task 30)", () => {
  it("adds, lists, removes and tracks state", () => {
    let tick = 0;
    const clock = () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++));
    const env = { CLOUD_USERNAME: "me", CLOUD_PASSWORD: "secret", CLOUD_TOKEN: "tok" };
    const cloud = createCloudConnections({ env, clock });
    assert.ok(cloud instanceof CloudConnectionsImpl);
    const added = cloud.add(input());
    assert.equal(added.baseUrl, "https://cloud.example.com/remote.php/dav/files/me");
    assert.equal(added.rootPath, "OLIVER-NEXUS");
    assert.equal(added.state, "disconnected");
    assert.equal(added.createdAt, "2026-01-01T00:00:00.000Z");
    assert.equal(Object.isFrozen(added), true);
    assert.equal(JSON.stringify(added).includes("secret"), false);
    cloud.add(input({ id: "backup", name: "Backup", tokenEnv: "CLOUD_TOKEN", usernameEnv: undefined, passwordEnv: undefined, rootPath: undefined }));
    assert.deepEqual(cloud.list().map((item) => item.id), ["nextcloud-home", "backup"]);
    assert.equal(cloud.list({ provider: "webdav" }).length, 2);
    assert.equal(cloud.list({ provider: "other" }).length, 0);
    assert.equal(cloud.list({ state: "connected" }).length, 0);
    assert.equal(cloud.get("backup").rootPath, "");
    assert.deepEqual(cloud.credentials("nextcloud-home"), { username: "me", password: "secret" });
    assert.deepEqual(cloud.credentials("backup"), { token: "tok" });
    const connected = cloud.connect("nextcloud-home");
    assert.equal(connected.state, "connected");
    assert.equal(cloud.isConnected("nextcloud-home"), true);
    assert.deepEqual(cloud.list({ state: "connected" }).map((item) => item.id), ["nextcloud-home"]);
    assert.equal(cloud.credentials("nextcloud-home", { CLOUD_USERNAME: "u" }).username, "u");
    assert.deepEqual(cloud.credentials("nextcloud-home", {}), {});
    const disconnected = cloud.disconnect("nextcloud-home");
    assert.equal(disconnected.state, "disconnected");
    assert.equal(cloud.isConnected("nextcloud-home"), false);
    cloud.remove("backup");
    assert.deepEqual(cloud.list().map((item) => item.id), ["nextcloud-home"]);
    assert.throws(() => cloud.get("backup"), code("CLOUD_NOT_FOUND"));
    assert.throws(() => cloud.remove("backup"), code("CLOUD_NOT_FOUND"));
    assert.throws(() => cloud.add(input()), code("CLOUD_DUPLICATE"));
    const loaded = createCloudConnections({ connections: [input()], env: {} });
    assert.equal(loaded.list().length, 1);
    assert.throws(() => loaded.connect("nextcloud-home"), code("CLOUD_AUTH_FAILED"));
    assert.equal(loaded.isConnected("nextcloud-home"), false);
  });

  it("validates connection fields", () => {
    const cloud = createCloudConnections({ env: {} });
    const bad = (overrides: Partial<CloudConnectionInput>) => () => cloud.add(input(overrides));
    assert.throws(() => cloud.add(null as never), code("CLOUD_INVALID"));
    assert.throws(() => cloud.add([] as never), code("CLOUD_INVALID"));
    assert.throws(bad({ id: "Bad Id" }), code("CLOUD_INVALID"));
    assert.throws(bad({ id: "" }), code("CLOUD_INVALID"));
    assert.throws(bad({ name: "  " }), code("CLOUD_INVALID"));
    assert.throws(bad({ provider: "WebDAV" }), code("CLOUD_INVALID"));
    assert.throws(bad({ baseUrl: "not a url" }), code("CLOUD_INVALID"));
    assert.throws(bad({ baseUrl: "ftp://example.com" }), code("CLOUD_INVALID"));
    assert.throws(bad({ baseUrl: "https://user:pass@example.com" }), code("CLOUD_INVALID"));
    assert.throws(bad({ baseUrl: "" }), code("CLOUD_INVALID"));
    assert.throws(bad({ rootPath: "../outside" }), code("CLOUD_INVALID"));
    assert.throws(bad({ rootPath: "/absolute" }), code("CLOUD_INVALID"));
    assert.throws(bad({ rootPath: "a\\b" }), code("CLOUD_INVALID"));
    assert.throws(bad({ rootPath: "a//b" }), code("CLOUD_INVALID"));
    assert.throws(bad({ rootPath: "a/./b" }), code("CLOUD_INVALID"));
    assert.throws(bad({ rootPath: "a\0b" }), code("CLOUD_INVALID"));
    assert.throws(bad({ usernameEnv: "lowercase" }), code("CLOUD_INVALID"));
    assert.throws(bad({ usernameEnv: undefined }), code("CLOUD_INVALID"));
    assert.throws(bad({ passwordEnv: undefined }), code("CLOUD_INVALID"));
    assert.throws(bad({ usernameEnv: undefined, passwordEnv: undefined, tokenEnv: undefined }), code("CLOUD_INVALID"));
    assert.equal(cloud.add(input({ rootPath: "" })).rootPath, "");
  });

  it("validates options and filters", () => {
    assert.equal(createCloudConnections().list().length, 0);
    assert.throws(() => createCloudConnections(null as never), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createCloudConnections([] as never), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createCloudConnections({ env: null as never }), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createCloudConnections({ env: [] as never }), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createCloudConnections({ clock: 1 as never }), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => createCloudConnections({ connections: "no" as never }), code("CLOUD_INVALID_OPTION"));
    const cloud = createCloudConnections({ env: {} });
    assert.throws(() => cloud.list(null as never), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => cloud.list({ provider: 1 as never }), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => cloud.list({ state: "bad" as never }), code("CLOUD_INVALID_OPTION"));
    assert.throws(() => cloud.credentials("nextcloud-home"), code("CLOUD_NOT_FOUND"));
  });
});
