# GitHub connector (Task 15)

`createGitHubConnector()` talks to the real GitHub REST API with the built-in
`fetch`. It reads repositories, issues, pull requests and files and creates
issues and commits files.

```ts
import { createConnectorManager } from "../index.ts";
import { createGitHubConnector } from "./index.ts";

const connectors = createConnectorManager({ logger, security });
connectors.register(createGitHubConnector({
  token: process.env.GITHUB_TOKEN, // never hard-code tokens
  owner: "olikovec12",
  repo: "OLIVER-NEXUS-",
}));
await connectors.connect("github");
await connectors.execute("github", "listIssues", { state: "open", perPage: 20 });
await connectors.execute("github", "createIssue", { title: "Bug", body: "Details" });
await connectors.disconnect("github");
```

## Options

`token` (or `GITHUB_TOKEN`), `owner`, `repo`, `baseUrl` (default
`https://api.github.com`), `fetchImpl` (for tests), `timeoutMs`, `logger`.

## Operations

| Operation | Input | Result |
| --- | --- | --- |
| `ping` | none | `{ ok, login }` from `GET /user`. |
| `getRepo` | optional `{ owner, repo }` | `{ fullName, defaultBranch, htmlUrl, private, openIssues }`. |
| `listIssues` | `{ owner?, repo?, state?, perPage? }` | Issues without pull requests: `{ number, title, state, htmlUrl }`. |
| `listPullRequests` | `{ owner?, repo?, state? }` | `{ number, title, state, htmlUrl }`. |
| `getFile` | `{ path, ref? }` | `{ path, sha, size, content }` with base64 decoded to UTF-8. |
| `createIssue` | `{ title, body?, labels? }` | `{ number, title, htmlUrl }`. Destructive. |
| `createOrUpdateFile` | `{ path, content, message, sha?, branch? }` | `{ path, sha, commitSha }`. Destructive. |

## Security and errors

- Tokens are read from options or `GITHUB_TOKEN`. They are sent only in the
  `Authorization` header and never logged or placed in errors.
- Requests send `Accept: application/vnd.github+json`,
  `X-GitHub-Api-Version: 2022-11-28` and a `User-Agent`.
- Non-2xx responses throw `CONN_EXECUTION_FAILED` with `status` and a short
  response snippet. Network errors become `CONN_EXECUTION_FAILED` with the
  cause.
- File paths must stay inside the repository. Invalid names throw
  `CONN_INVALID`.
- `createIssue` and `createOrUpdateFile` need confirmation when the connector
  is used through a security-enabled `ConnectorManager`.

## Error codes

`CONN_INVALID_OPTION`, `CONN_INVALID`, `CONN_CONNECTION_FAILED`,
`CONN_EXECUTION_FAILED`, `CONN_OPERATION_UNKNOWN`.
