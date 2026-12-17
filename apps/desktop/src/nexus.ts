// Shared contract for the Electron <-> NEXUS CORE bridge.
// The renderer never imports core modules directly; it talks through window.nexus.

export type NexusProject = {
  id: string;
  name: string;
  type: string;
  status: "open" | "closed" | "archived";
  path: string;
  lastOpened: string;
};

export type NexusCoreStatus = {
  state: "created" | "starting" | "running" | "stopping" | "stopped" | "failed" | "unavailable" | "initializing" | "degraded" | "error" | "shutting_down";
  modules: string[];
};

export type NexusBridge = {
  version: string;
  agents: {
    run: (input: { goal: string; context?: string; model?: string; providerId?: string }) => Promise<{ runId: string; started: boolean }>;
    stop: () => Promise<{ stopped: boolean }>;
    onProgress: (callback: (event: any) => void) => () => void;
  };
  coreStatus: () => Promise<NexusCoreStatus>;
  projects: {
    list: () => Promise<NexusProject[]>;
    create: (input: { name: string; type: string; path?: string }) => Promise<NexusProject>;
    open: (id: string) => Promise<NexusProject>;
    remove: (id: string) => Promise<void>;
  };
  apps: {
    list: () => Promise<{ id: string; name: string; version: string; status: string }[]>;
    install: (id: string) => Promise<void>;
    start: (id: string) => Promise<void>;
    stop: (id: string) => Promise<void>;
  };
  workflows: {
    list: () => Promise<{ id: string; name: string }[]>;
    save: (input: { name: string; nodes: unknown; edges: unknown }) => Promise<{ id: string; name: string }>;
    load: (id: string) => Promise<{ name: string; nodes: unknown; edges: unknown }>;
    remove: (id: string) => Promise<void>;
  };
  ai: {
    models: () => Promise<string[]>;
    chat: (input: { messages: { role: string; text: string }[]; model: string; attachment?: string }) => Promise<{ text: string; model: string; requestId: string }>;
    cancel: (requestId: string) => Promise<{ requestId: string; cancelled: boolean }>;
    providers: () => Promise<{ id: string; name: string; connected: boolean }[]>;
    connect: (input: { id: string; apiKey?: string }) => Promise<void>;
    disconnect: (id: string) => Promise<void>;
  };
  settings: {
    get: () => Promise<{ theme: string; defaultModel: string; workspacePath: string }>;
    set: (input: { theme?: string; defaultModel?: string; workspacePath?: string }) => Promise<void>;
  };
  tests: {
    run: (name: string) => Promise<{ name: string; passed: boolean; simulated?: boolean; message: string }>;
  };
  system: {
    info: () => Promise<{ platform: string; arch: string; nodeVersion: string; electronVersion: string }>;
  };
  games: {
    list: () => Promise<{ id: string; name: string; engine: string; status: string }[]>;
    create: (input: { name: string; engine: string }) => Promise<{ id: string; name: string; engine: string; status: string }>;
    remove: (id: string) => Promise<void>;
  };
};

declare global {
  interface Window {
    nexus?: NexusBridge;
  }
}

export function getNexus(): NexusBridge | null {
  if (typeof window === "undefined") return null;
  return window.nexus ?? null;
}

export function isElectron(): boolean {
  return getNexus() !== null;
}
