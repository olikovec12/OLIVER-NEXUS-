import { useEffect, useRef, useState } from "react";
import { getNexus } from "./nexus";
import { WorkflowStudio } from "./WorkflowStudio";
import { ApplicationManager } from "./ApplicationManager";
import { ProjectManager } from "./ProjectManager";
import { Settings } from "./Settings";
import { SystemTests } from "./SystemTests";
import { DeveloperCenter } from "./DeveloperCenter";
import { Providers } from "./Providers";
import { AgentCenter } from "./AgentCenter";
import { Viewer3D } from "./Viewer3D";
import { GameProjects } from "./GameProjects";
import { CreationPipeline } from "./CreationPipeline";
import { ExportPanel } from "./ExportPanel";
import { ModelLoader } from "./ModelLoader";
import { GameRuntime } from "./GameRuntime";
import { PublishPanel } from "./PublishPanel";
import { SceneEditor } from "./SceneEditor";
import { NotesPanel } from "./NotesPanel";
import { ShortcutsPanel } from "./ShortcutsPanel";
import { CalculatorPanel } from "./CalculatorPanel";
import { TimerPanel } from "./TimerPanel";
import { MarkdownPanel } from "./MarkdownPanel";
import { JsonViewerPanel } from "./JsonViewerPanel";
import { ColorPalettePanel } from "./ColorPalettePanel";
import { AboutPanel } from "./AboutPanel";
import { DateTimePanel } from "./DateTimePanel";
import { RandomPanel } from "./RandomPanel";
import { TextCasePanel } from "./TextCasePanel";
import { Base64Panel } from "./Base64Panel";
import { UrlEncodePanel } from "./UrlEncodePanel";
import { HashPanel } from "./HashPanel";
import { LoremPanel } from "./LoremPanel";
import { RegexPanel } from "./RegexPanel";
import { ColorConverterPanel } from "./ColorConverterPanel";
import { UnitConverterPanel } from "./UnitConverterPanel";
import { JwtPanel } from "./JwtPanel";
import { TimestampPanel } from "./TimestampPanel";
import { UuidPanel } from "./UuidPanel";
import { PasswordPanel } from "./PasswordPanel";
import { WordCountPanel } from "./WordCountPanel";
import { DiffPanel } from "./DiffPanel";
import { BaseConverterPanel } from "./BaseConverterPanel";
import { JsonFormatPanel } from "./JsonFormatPanel";
import { CronPanel } from "./CronPanel";
import { SlugPanel } from "./SlugPanel";
import { CsvJsonPanel } from "./CsvJsonPanel";
import { ColorPickerPanel } from "./ColorPickerPanel";
import { JsonCsvPanel } from "./JsonCsvPanel";

type Panel = "agents" | "chat" | "workflow" | "projects" | "settings" | "tests" | "developer" | "providers" | "viewer3d" | "games" | "pipeline" | "export" | "modelloader" | "gameruntime" | "publish" | "sceneeditor" | "notes" | "shortcuts" | "calculator" | "timer" | "markdown" | "json" | "colors" | "about" | "datetime" | "random" | "textcase" | "base64" | "urlencode" | "hash" | "lorem" | "regex" | "colorconv" | "unitconv" | "jwt" | "timestamp" | "uuid" | "password" | "wordcount" | "diff" | "baseconv" | "jsonfmt" | "cron" | "slug" | "csvjson" | "colorpicker" | "jsoncsv";
type Message = { id: number; role: "user" | "assistant"; text: string; attachment?: string };
type Conversation = { id: number; title: string };

const PANELS: { id: Panel; label: string }[] = [
  { id: "agents", label: "AI Agent Center" },
  { id: "chat", label: "AI Chat" },
  { id: "workflow", label: "Workflow Studio" },
  { id: "projects", label: "Projects" },
  { id: "settings", label: "Settings" },
  { id: "tests", label: "System Tests" },
  { id: "developer", label: "Developer Center" },
  { id: "providers", label: "AI Providers" },
  { id: "viewer3d", label: "3D Viewer" },
  { id: "games", label: "Game Projects" },
  { id: "pipeline", label: "Creation Pipeline" },
  { id: "export", label: "Export Data" },
  { id: "modelloader", label: "3D Model Loader" },
  { id: "gameruntime", label: "Game Runtime" },
  { id: "publish", label: "Publish" },
  { id: "sceneeditor", label: "Scene Editor" },
  { id: "notes", label: "Notes" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "calculator", label: "Calculator" },
  { id: "timer", label: "Timer" },
  { id: "markdown", label: "Markdown" },
  { id: "json", label: "JSON Viewer" },
  { id: "colors", label: "Color Palette" },
  { id: "about", label: "About" },
  { id: "datetime", label: "Date & Time" },
  { id: "random", label: "Random" },
  { id: "textcase", label: "Text Case" },
  { id: "base64", label: "Base64" },
  { id: "urlencode", label: "URL Encode" },
  { id: "hash", label: "Hash" },
  { id: "lorem", label: "Lorem" },
  { id: "regex", label: "Regex" },
  { id: "colorconv", label: "Color Converter" },
  { id: "unitconv", label: "Unit Converter" },
  { id: "jwt", label: "JWT Decoder" },
  { id: "timestamp", label: "Timestamp" },
  { id: "uuid", label: "UUID" },
  { id: "password", label: "Password" },
  { id: "wordcount", label: "Word Count" },
  { id: "diff", label: "Diff" },
  { id: "baseconv", label: "Base Converter" },
  { id: "jsonfmt", label: "JSON Format" },
  { id: "cron", label: "Cron" },
  { id: "slug", label: "Slug" },
  { id: "csvjson", label: "CSV to JSON" },
  { id: "colorpicker", label: "Color Picker" },
  { id: "jsoncsv", label: "JSON to CSV" },
];

const MODELS = ["gpt-4o", "claude-sonnet", "local-ollama"];

export function App() {
  const [panel, setPanel] = useState<Panel>("chat");
  const [models, setModels] = useState<string[]>(MODELS);
  const [model, setModel] = useState(MODELS[0]);
  const [connected, setConnected] = useState<boolean>(getNexus() !== null);
  const [coreState, setCoreState] = useState<string>("unknown");
  const [coreModules, setCoreModules] = useState<string[]>([]);
  const [coreErrors, setCoreErrors] = useState<string[]>([]);

  useEffect(() => {
    const bridge = getNexus();
    if (bridge === null) return;
    bridge.ai
      .models()
      .then((list) => {
        if (list.length > 0) {
          setModels(list);
          setModel(list[0]);
        }
      })
      .catch(() => {
      });
  }, []);
  useEffect(() => {
    const bridge = getNexus();
    if (bridge === null) {
      setConnected(false);
      setCoreState("browser");
      return;
    }
    setConnected(true);
    bridge.coreStatus()
      .then((status) => {
        setCoreState(status.state);
        setCoreModules(Array.isArray(status.modules) ? status.modules : []);
        setCoreErrors(Array.isArray((status as any).errors) ? (status as any).errors.map((e: any) => String(e && e.message ? e.message : e)) : []);
      })
      .catch(() => setCoreState("unknown"));
  }, []);
  const [conversations] = useState<Conversation[]>([
    { id: 1, title: "New chat" },
  ]);
  const [activeConversation, setActiveConversation] = useState(1);
  const [messages, setMessages] = useState<Message[]>([
    { id: 1, role: "assistant", text: "Hello. Describe what you want to build or attach a file." },
  ]);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<string | null>(null);
  const [attachmentName, setAttachmentName] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const chatRequestIdRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  function onFileSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file === undefined) return;
    const reader = new FileReader();
    reader.onload = () => {
      setAttachment(typeof reader.result === "string" ? reader.result : null);
      setAttachmentName(file.name);
    };
    reader.readAsText(file);
    event.target.value = "";
  }

  function send() {
    const text = input.trim();
    if (text.length === 0 && attachment === null) return;
    if (sending) return;
    const nextId = messages.length + 1;
    const userMessage: Message = {
      id: nextId,
      role: "user",
      text: text.length > 0 ? text : "(attached file)",
      attachment: attachmentName ?? undefined,
    };
    setMessages((current) => [...current, userMessage]);
    setInput("");
    const savedAttachment = attachment;
    setAttachment(null);
    setAttachmentName(null);
    setSending(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const bridge = getNexus();
    (async () => {
      try {
        let reply: string;
        if (bridge !== null) {
          const response = await bridge.ai.chat({
            messages: [...messages, userMessage].map((m) => ({ role: m.role, text: m.text })),
            model,
            attachment: savedAttachment ?? undefined,
          });
          chatRequestIdRef.current = response.requestId;
          if (controller.signal.aborted) return;
          reply = response.text;
        } else {
          await new Promise((resolve) => window.setTimeout(resolve, 600));
          if (controller.signal.aborted) return;
          reply = `Model ${model} received: ${text}${savedAttachment !== null ? " (with attachment)" : ""}`;
        }
        setMessages((current) => [
          ...current,
          { id: current.length + 1, role: "assistant", text: reply },
        ]);
      } catch (error) {
        if (controller.signal.aborted) return;
        setMessages((current) => [
          ...current,
          { id: current.length + 1, role: "assistant", text: `Error: ${String(error)}` },
        ]);
      } finally {
        chatRequestIdRef.current = null;
        if (!controller.signal.aborted) {
          setSending(false);
          abortRef.current = null;
        }
      }
    })();
    controller.signal.addEventListener("abort", () => {
      setMessages((current) => [...current, { id: current.length + 1, role: "assistant", text: "Stopped." }]);
      setSending(false);
      abortRef.current = null;
    });
  }

  function stop() {
    const requestId = chatRequestIdRef.current;
    if (requestId !== null) {
      const bridge = getNexus();
      if (bridge !== null) void bridge.ai.cancel(requestId);
      chatRequestIdRef.current = null;
    }
    abortRef.current?.abort();
  }

  return (
    <div style={{ display: "flex", height: "100vh", fontFamily: "system-ui, sans-serif" }}>
      <aside style={{ width: 240, borderRight: "1px solid #ddd", padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
        <h2 style={{ marginTop: 0 }}>OLIVER NEXUS</h2>
        <button style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #ddd", background: "#fff", cursor: "pointer" }}>
          + New chat
        </button>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 8 }}>
          {conversations.map((conversation) => (
            <button
              key={conversation.id}
              onClick={() => setActiveConversation(conversation.id)}
              style={{
                textAlign: "left",
                padding: "6px 8px",
                border: "none",
                borderRadius: 6,
                background: activeConversation === conversation.id ? "#eee" : "transparent",
                cursor: "pointer",
              }}
            >
              {conversation.title}
            </button>
          ))}
        </div>
        <nav style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: "auto" }}>
          {PANELS.map((item) => (
            <button
              key={item.id}
              onClick={() => setPanel(item.id)}
              style={{
                textAlign: "left",
                padding: "8px 10px",
                border: "none",
                borderRadius: 6,
                background: panel === item.id ? "#111" : "transparent",
                color: panel === item.id ? "#fff" : "#111",
                cursor: "pointer",
              }}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </aside>
      <main style={{ flex: 1, display: "flex", flexDirection: "column" }}>
        <header style={{ padding: 16, borderBottom: "1px solid #ddd", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong>{PANELS.find((item) => item.id === panel)?.label}</strong>
          <span style={{ fontSize: 12, padding: "4px 8px", borderRadius: 999, background: connected ? "#e6f4ea" : "#f2f2f2", color: connected ? "#137333" : "#555" }}>
            {connected ? `Core: ${coreState}${coreModules.length ? ` (${coreModules.length} modules)` : ""}${coreErrors.length ? ` - ${coreErrors.length} error(s)` : ""}` : "Browser mode"}
          </span>
          {panel === "chat" && (
            <select value={model} onChange={(event) => setModel(event.target.value)} style={{ padding: 6, borderRadius: 6 }}>
              {models.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          )}
        </header>
        <section style={{ flex: 1, padding: 16, overflow: "auto" }}>
          {panel === "agents" && <AgentCenter />}
          {panel === "chat" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {messages.map((message) => (
                <div key={message.id} style={{ alignSelf: message.role === "user" ? "flex-end" : "flex-start", maxWidth: "70%" }}>
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      background: message.role === "user" ? "#111" : "#f2f2f2",
                      color: message.role === "user" ? "#fff" : "#111",
                    }}
                  >
                    {message.text}
                    {message.attachment && (
                      <div style={{ marginTop: 6, fontSize: 12, opacity: 0.8 }}>Attachment: {message.attachment}</div>
                    )}
                  </div>
                </div>
              ))}
              {sending && (
                <div style={{ alignSelf: "flex-start", color: "#555", fontStyle: "italic" }}>Generating response...</div>
              )}
            </div>
          )}
          {panel === "workflow" && <WorkflowStudio />}
          {panel === "projects" && <ProjectManager />}
          {panel === "settings" && <Settings />}
          {panel === "tests" && <SystemTests />}
          {panel === "developer" && <DeveloperCenter />}
          {panel === "providers" && <Providers />}
          {panel === "viewer3d" && <Viewer3D />}
          {panel === "games" && <GameProjects />}
          {panel === "pipeline" && <CreationPipeline />}
          {panel === "export" && <ExportPanel />}
          {panel === "modelloader" && <ModelLoader />}
          {panel === "gameruntime" && <GameRuntime />}
          {panel === "publish" && <PublishPanel />}
          {panel === "publish" && <PublishPanel />}
          {panel === "sceneeditor" && <SceneEditor />}
          {panel === "notes" && <NotesPanel />}
          {panel === "shortcuts" && <ShortcutsPanel />}
          {panel === "calculator" && <CalculatorPanel />}
          {panel === "timer" && <TimerPanel />}
          {panel === "markdown" && <MarkdownPanel />}
          {panel === "json" && <JsonViewerPanel />}
          {panel === "colors" && <ColorPalettePanel />}
          {panel === "about" && <AboutPanel />}
          {panel === "datetime" && <DateTimePanel />}
          {panel === "random" && <RandomPanel />}
          {panel === "textcase" && <TextCasePanel />}
          {panel === "base64" && <Base64Panel />}
          {panel === "urlencode" && <UrlEncodePanel />}
          {panel === "hash" && <HashPanel />}
          {panel === "lorem" && <LoremPanel />}
          {panel === "regex" && <RegexPanel />}
          {panel === "colorconv" && <ColorConverterPanel />}
          {panel === "unitconv" && <UnitConverterPanel />}
          {panel === "jwt" && <JwtPanel />}
          {panel === "timestamp" && <TimestampPanel />}
          {panel === "uuid" && <UuidPanel />}
          {panel === "password" && <PasswordPanel />}
          {panel === "wordcount" && <WordCountPanel />}
          {panel === "diff" && <DiffPanel />}
          {panel === "baseconv" && <BaseConverterPanel />}
          {panel === "jsonfmt" && <JsonFormatPanel />}
          {panel === "cron" && <CronPanel />}
          {panel === "slug" && <SlugPanel />}
          {panel === "csvjson" && <CsvJsonPanel />}
          {panel === "colorpicker" && <ColorPickerPanel />}
          {panel === "jsoncsv" && <JsonCsvPanel />}
        </section>
        {panel === "chat" && (
          <footer style={{ padding: 16, borderTop: "1px solid #ddd", display: "flex", flexDirection: "column", gap: 8 }}>
            {attachmentName && (
              <div style={{ fontSize: 12, color: "#555" }}>
                Attached: {attachmentName}{" "}
                <button
                  onClick={() => {
                    setAttachment(null);
                    setAttachmentName(null);
                  }}
                  style={{ border: "none", background: "transparent", color: "#c00", cursor: "pointer" }}
                >
                  remove
                </button>
              </div>
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <input ref={fileInputRef} type="file" style={{ display: "none" }} onChange={onFileSelected} />
              <button
                onClick={() => fileInputRef.current?.click()}
                style={{ padding: "10px 12px", borderRadius: 8, border: "1px solid #ddd", background: "#fff", cursor: "pointer" }}
              >
                Attach
              </button>
              <input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") send();
                }}
                placeholder="Describe what you want to build..."
                style={{ flex: 1, padding: 10, borderRadius: 8, border: "1px solid #ddd" }}
              />
              {sending ? (
                <button onClick={stop} style={{ padding: "10px 16px", borderRadius: 8, border: "none", background: "#c00", color: "#fff" }}>
                  Stop
                </button>
              ) : (
                <button onClick={send} style={{ padding: "10px 16px", borderRadius: 8, border: "none", background: "#111", color: "#fff" }}>
                  Send
                </button>
              )}
            </div>
          </footer>
        )}
      </main>
    </div>
  );
}
