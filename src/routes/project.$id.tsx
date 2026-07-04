import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import Editor from "@monaco-editor/react";
import { supabase } from "@/integrations/supabase/client";
import { useServerFn } from "@tanstack/react-start";
import { chatWithMod } from "@/lib/mod-ai.functions";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import * as LucideIcons from "lucide-react";
import {
  ArrowLeft,
  Download,
  Save,
  Send,
  Loader2,
  File as FileIcon,
  Folder,
  ChevronRight,
  ChevronDown,
  Sparkles,
  PanelLeft,
  X,
  MessageSquare,
  Upload,
  Database,
  Trash2,
} from "lucide-react";
import DumpWorker from "@/lib/dump-parser.worker?worker";
import type { DumpChunk } from "@/lib/dump-parser.worker";
import { buildDumpContext } from "@/lib/dump-retrieval";

export const Route = createFileRoute("/project/$id")({
  component: ProjectPage,
});

type ProjectData = {
  id: string;
  name: string;
  files: Record<string, string>;
};

type Step = { icon: string; name: string };
type ChatMsg = {
  role: "user" | "assistant";
  content: string;
  edited?: string[];
  steps?: Step[];
};

function languageFor(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    java: "java",
    kt: "kotlin",
    kts: "kotlin",
    cpp: "cpp",
    cc: "cpp",
    cxx: "cpp",
    h: "cpp",
    hpp: "cpp",
    hxx: "cpp",
    c: "c",
    json: "json",
    xml: "xml",
    yml: "yaml",
    yaml: "yaml",
    md: "markdown",
    js: "javascript",
    ts: "typescript",
    tsx: "typescript",
    jsx: "javascript",
    html: "html",
    css: "css",
    py: "python",
    sh: "shell",
    gradle: "groovy",
    properties: "ini",
    toml: "ini",
    cfg: "ini",
    ini: "ini",
  };
  return map[ext] ?? "plaintext";
}

type TreeNode = { name: string; path: string; children?: TreeNode[] };

function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", children: [] };
  for (const p of paths.sort()) {
    const parts = p.split("/");
    let cur = root;
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i];
      const isLeaf = i === parts.length - 1;
      cur.children = cur.children ?? [];
      let next = cur.children.find((c) => c.name === name);
      if (!next) {
        next = { name, path: parts.slice(0, i + 1).join("/"), children: isLeaf ? undefined : [] };
        cur.children.push(next);
      }
      cur = next;
    }
  }
  return root.children ?? [];
}

function DynIcon({ name, className }: { name: string; className?: string }) {
  const Icon =
    (LucideIcons as unknown as Record<string, React.ComponentType<{ className?: string }>>)[name] ??
    LucideIcons.Sparkles;
  return <Icon className={className} />;
}

function FileTree({
  nodes,
  activePath,
  onSelect,
  depth = 0,
}: {
  nodes: TreeNode[];
  activePath: string | null;
  onSelect: (path: string) => void;
  depth?: number;
}) {
  return (
    <ul className="space-y-0.5">
      {nodes.map((n) =>
        n.children ? (
          <FolderNode
            key={n.path}
            node={n}
            activePath={activePath}
            onSelect={onSelect}
            depth={depth}
          />
        ) : (
          <li key={n.path}>
            <button
              onClick={() => onSelect(n.path)}
              className={`w-full text-left flex items-center gap-1.5 px-2 py-1 rounded text-sm hover:bg-accent/60 transition-colors ${
                activePath === n.path
                  ? "bg-primary/15 text-primary font-medium"
                  : "text-foreground/85"
              }`}
              style={{ paddingLeft: 8 + depth * 12 }}
            >
              <FileIcon className="w-3.5 h-3.5 shrink-0 opacity-70" />
              <span className="truncate">{n.name}</span>
            </button>
          </li>
        ),
      )}
    </ul>
  );
}

function FolderNode({
  node,
  activePath,
  onSelect,
  depth,
}: {
  node: TreeNode;
  activePath: string | null;
  onSelect: (path: string) => void;
  depth: number;
}) {
  const [open, setOpen] = useState(depth < 1);
  return (
    <li>
      <button
        onClick={() => setOpen(!open)}
        className="w-full text-left flex items-center gap-1 px-2 py-1 rounded text-sm hover:bg-accent/60 text-foreground/90"
        style={{ paddingLeft: 8 + depth * 12 }}
      >
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        <Folder className="w-3.5 h-3.5 text-primary/80" />
        <span className="truncate">{node.name}</span>
      </button>
      {open && node.children && (
        <FileTree
          nodes={node.children}
          activePath={activePath}
          onSelect={onSelect}
          depth={depth + 1}
        />
      )}
    </li>
  );
}

function ProjectPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const [project, setProject] = useState<ProjectData | null>(null);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [dirty, setDirty] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [treeOpen, setTreeOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const chatFn = useServerFn(chatWithMod);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const dumpDirInputRef = useRef<HTMLInputElement>(null);
  const metaDirInputRef = useRef<HTMLInputElement>(null);

  const onPickDumpTree = () => dumpDirInputRef.current?.click();
  const onPickMetaTree = () => metaDirInputRef.current?.click();

  const handleUploadDir = async (files: FileList | null, prefix: string) => {
    if (!files || !project) return;
    const newDirty = { ...dirty };
    const newFiles = { ...project.files };
    let count = 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (file.webkitRelativePath.includes("/.")) continue;

      let path = file.webkitRelativePath || file.name;
      path = prefix + path;

      if (file.size > 2 * 1024 * 1024) {
        toast.warning(`Arquivo ${file.name} ignorado (> 2MB)`);
        continue;
      }

      const isBinary =
        file.name.endsWith(".dat") ||
        file.name.endsWith(".bin") ||
        file.name.endsWith(".so") ||
        file.name.endsWith(".dll");
      let content = "";
      if (isBinary) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const limit = Math.min(bytes.length, 200 * 1024); // 200KB limits hex text to ~800KB
        content += `// Hex dump of ${file.name} (${bytes.length} bytes)\n`;
        if (limit < bytes.length) content += `// Showing first 200KB\n`;
        for (let j = 0; j < limit; j += 16) {
          const chunk = bytes.subarray(j, j + 16);
          const hex = Array.from(chunk)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join(" ");
          const ascii = Array.from(chunk)
            .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : "."))
            .join("");
          content += `${j.toString(16).padStart(8, "0")}: ${hex.padEnd(48, " ")} | ${ascii}\n`;
        }
      } else {
        content = await file.text();
      }
      newDirty[path] = content;
      newFiles[path] = content;
      count++;
    }

    if (count > 0) {
      setDirty(newDirty);
      setProject({ ...project, files: newFiles });
      toast.success(`${count} arquivo(s) carregado(s) em ${prefix.replace("/", "")}`);
    }
  };

  const [dumpName, setDumpName] = useState<string | null>(null);
  const [dumpChunks, setDumpChunks] = useState<DumpChunk[] | null>(null);
  const [dumpProgress, setDumpProgress] = useState<number | null>(null);
  const dumpInputRef = useRef<HTMLInputElement>(null);

  const onPickDump = () => dumpInputRef.current?.click();

  const onDumpFile = (file: File) => {
    if (!file) return;
    if (file.size > 40 * 1024 * 1024) {
      toast.error("Arquivo muito grande (>40MB)");
      return;
    }
    setDumpProgress(0);
    setDumpName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      const w = new DumpWorker();
      w.onmessage = (e: MessageEvent) => {
        const msg = e.data as
          | { type: "progress"; percent: number }
          | { type: "done"; chunks: DumpChunk[] }
          | { type: "error"; error: string };
        if (msg.type === "progress") setDumpProgress(msg.percent);
        else if (msg.type === "done") {
          setDumpChunks(msg.chunks);
          setDumpProgress(null);
          toast.success(`Dump indexada: ${msg.chunks.length} tipos`);
          w.terminate();
        } else if (msg.type === "error") {
          toast.error(`Erro ao analisar dump: ${msg.error}`);
          setDumpProgress(null);
          setDumpName(null);
          w.terminate();
        }
      };
      w.postMessage({ type: "parse", text });
    };
    reader.onerror = () => {
      toast.error("Falha ao ler o arquivo");
      setDumpProgress(null);
      setDumpName(null);
    };
    reader.readAsText(file);
  };

  const clearDump = () => {
    setDumpChunks(null);
    setDumpName(null);
    setDumpProgress(null);
  };

  const load = async () => {
    const { data, error } = await supabase
      .from("mod_projects")
      .select("id, name, files")
      .eq("id", id)
      .single();
    if (error || !data) {
      toast.error("Projeto não encontrado");
      navigate({ to: "/dashboard" });
      return;
    }
    setProject({
      id: data.id,
      name: data.name,
      files: (data.files ?? {}) as Record<string, string>,
    });
    const paths = Object.keys((data.files ?? {}) as object);
    setActivePath((prev) => prev ?? paths[0] ?? null);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat, sending]);

  const modTree = useMemo(
    () =>
      project
        ? buildTree(
            Object.keys(project.files).filter(
              (p) => !p.startsWith("dump/") && !p.startsWith("metadata/"),
            ),
          )
        : [],
    [project],
  );
  const dumpTree = useMemo(
    () =>
      project ? buildTree(Object.keys(project.files).filter((p) => p.startsWith("dump/"))) : [],
    [project],
  );
  const metaTree = useMemo(
    () =>
      project ? buildTree(Object.keys(project.files).filter((p) => p.startsWith("metadata/"))) : [],
    [project],
  );

  const currentContent = useMemo(() => {
    if (!project || !activePath) return "";
    return dirty[activePath] ?? project.files[activePath] ?? "";
  }, [project, activePath, dirty]);

  const hasChanges = Object.keys(dirty).length > 0;

  const saveAll = async () => {
    if (!project || !hasChanges) return;
    setSaving(true);
    const newFiles = { ...project.files, ...dirty };
    const { error } = await supabase
      .from("mod_projects")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .update({ files: newFiles as any, updated_at: new Date().toISOString() })
      .eq("id", project.id);
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setProject({ ...project, files: newFiles });
    setDirty({});
    toast.success("Salvo");
  };

  const downloadZip = async () => {
    if (!project) return;
    const zip = new JSZip();
    const files = { ...project.files, ...dirty };
    for (const [path, content] of Object.entries(files)) {
      zip.file(path, content);
    }
    const blob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project.name}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sendPrompt = async () => {
    if (!prompt.trim() || !project || sending) return;
    const message = prompt.trim();
    setPrompt("");

    // Add user message and a placeholder for assistant message
    setChat((c) => [
      ...c,
      { role: "user", content: message },
      { role: "assistant", content: "", steps: [] },
    ]);
    setSending(true);

    try {
      if (hasChanges) await saveAll();
      const dumpSnippets =
        dumpChunks && dumpChunks.length > 0 ? buildDumpContext(dumpChunks, message, 30000) : null;

      const stream = await chatFn({
        data: {
          projectId: project.id,
          message,
          activeFile: activePath,
          dumpSnippets,
        },
      });

      let editedFiles: string[] = [];
      let raw = "";

      // Iterate through the async generator
      for await (const msg of stream) {
        if (msg.type === "chunk") {
          raw += msg.delta;

          // Parse steps
          const steps: { icon: string; name: string }[] = [];
          const stepRe = /```step\s+([^\n]*)\n?([\s\S]*?)```/g;
          let m: RegExpExecArray | null;
          while ((m = stepRe.exec(raw))) {
            const line = (m[1] + " " + m[2]).trim();
            const iconMatch = line.match(/icon\s*=\s*([A-Za-z0-9_]+)/);
            const nameMatch = line.match(/name\s*=\s*(.+?)(?:\s+icon=|$)/);
            steps.push({
              icon: iconMatch?.[1] ?? "Sparkles",
              name: (nameMatch?.[1] ?? "Trabalhando").trim(),
            });
          }

          // Safely remove unclosed blocks at the end
          let clean = raw;
          const lastEdit = clean.lastIndexOf("```edit");
          if (lastEdit >= 0 && clean.indexOf("```", lastEdit + 7) === -1) {
            clean = clean.substring(0, lastEdit);
          }
          const lastStep = clean.lastIndexOf("```step");
          if (lastStep >= 0 && clean.indexOf("```", lastStep + 7) === -1) {
            clean = clean.substring(0, lastStep);
          }

          // Strip closed blocks
          clean = clean
            .replace(/```edit\s+[^\n]+\n[\s\S]*?```/g, "")
            .replace(/```step[\s\S]*?```/g, "")
            .replace(/\n{3,}/g, "\n\n")
            .trim();

          // Update the last message
          setChat((c) => {
            const newChat = [...c];
            newChat[newChat.length - 1] = {
              ...newChat[newChat.length - 1],
              content: clean,
              steps,
            };
            return newChat;
          });
        } else if (msg.type === "done") {
          editedFiles = msg.editedFiles;
          setChat((c) => {
            const newChat = [...c];
            newChat[newChat.length - 1] = {
              ...newChat[newChat.length - 1],
              edited: editedFiles,
            };
            return newChat;
          });
        }
      }

      if (editedFiles.length > 0) {
        toast.success(`IA editou ${editedFiles.length} arquivo(s)`);
        await load();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro";
      // Update the last message to show the error
      setChat((c) => {
        const newChat = [...c];
        newChat[newChat.length - 1] = {
          ...newChat[newChat.length - 1],
          content: `❌ ${msg}`,
        };
        return newChat;
      });
    } finally {
      setSending(false);
    }
  };

  if (!project) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-6 h-6 animate-spin text-primary" />
      </div>
    );
  }

  const treePanel = (
    <div className="h-full flex flex-col bg-sidebar">
      <div className="h-10 px-3 flex items-center justify-between border-b border-border/60 text-xs uppercase tracking-wider text-muted-foreground">
        <span>Arquivos</span>
        <button
          onClick={() => setTreeOpen(false)}
          className="md:hidden p-1 rounded hover:bg-accent"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-2">
        <FileTree
          nodes={tree}
          activePath={activePath}
          onSelect={(p) => {
            setActivePath(p);
            setTreeOpen(false);
          }}
        />
      </div>
    </div>
  );

  const chatPanel = (
    <div className="h-full flex flex-col bg-card">
      <div className="h-10 px-3 flex items-center justify-between border-b border-border/60">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Sparkles className="w-4 h-4 text-primary" /> IA construtora
        </div>
        <button
          onClick={() => setChatOpen(false)}
          className="md:hidden p-1 rounded hover:bg-accent"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {chat.length === 0 && (
          <div className="text-xs text-muted-foreground p-3 rounded-lg border border-border/60 bg-muted/30">
            Peça mudanças em linguagem natural. Ex:{" "}
            <em>"adicione uma espada de diamante refletora"</em>.
          </div>
        )}
        {chat.map((m, i) => (
          <div key={i} className="space-y-2">
            {m.role === "user" ? (
              <div className="text-sm rounded-2xl px-3.5 py-2 bg-primary text-primary-foreground ml-8 shadow-sm">
                <div className="whitespace-pre-wrap break-words">{m.content}</div>
              </div>
            ) : (
              <div className="space-y-1.5">
                {m.steps && m.steps.length > 0 && (
                  <ol className="space-y-1 mr-4">
                    {m.steps.map((s, j) => (
                      <li
                        key={j}
                        className="flex items-center gap-2 text-xs rounded-lg px-2.5 py-1.5 bg-primary/10 border border-primary/20 text-foreground/90"
                      >
                        <DynIcon name={s.icon} className="w-3.5 h-3.5 text-primary shrink-0" />
                        <span className="truncate">{s.name}</span>
                      </li>
                    ))}
                  </ol>
                )}
                {m.content && (
                  <div className="text-sm rounded-2xl px-3.5 py-2 bg-muted/60 mr-4 border border-border/40">
                    <div className="whitespace-pre-wrap break-words">{m.content}</div>
                    {m.edited && m.edited.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-border/40 text-xs text-primary/90">
                        ✓ {m.edited.length} arquivo(s) atualizado(s)
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
        {sending && chat[chat.length - 1]?.role !== "assistant" && (
          <div className="text-sm mr-4 rounded-2xl px-3.5 py-2 bg-muted/60 border border-border/40 flex items-center gap-2 text-muted-foreground">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
            <span>Pensando...</span>
          </div>
        )}
        {sending &&
          chat[chat.length - 1]?.role === "assistant" &&
          !chat[chat.length - 1]?.content &&
          (!chat[chat.length - 1]?.steps || chat[chat.length - 1]?.steps?.length === 0) && (
            <div className="text-sm mr-4 rounded-2xl px-3.5 py-2 bg-muted/60 border border-border/40 flex items-center gap-2 text-muted-foreground">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
              <span>Pensando...</span>
            </div>
          )}
        <div ref={chatEndRef} />
      </div>
      <div className="border-t border-border/60 p-2.5 bg-background/40">
        <div className="mb-2 flex items-center gap-2">
          <input
            ref={dumpDirInputRef}
            type="file"
            {...{ webkitdirectory: "", directory: "" }}
            multiple
            className="hidden"
            onChange={(e) => {
              handleUploadDir(e.target.files, "dump/");
              e.target.value = "";
            }}
          />
          <input
            ref={metaDirInputRef}
            type="file"
            {...{ webkitdirectory: "", directory: "" }}
            multiple
            className="hidden"
            onChange={(e) => {
              handleUploadDir(e.target.files, "metadata/");
              e.target.value = "";
            }}
          />
          <input
            ref={dumpInputRef}
            type="file"
            accept=".cs,.txt,.dump,text/plain"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onDumpFile(f);
              e.target.value = "";
            }}
          />
          {!dumpName ? (
            <Button size="sm" variant="outline" onClick={onPickDump} className="text-xs h-8">
              <Upload className="w-3.5 h-3.5 mr-1.5" />
              Enviar dump.cs
            </Button>
          ) : dumpProgress !== null ? (
            <div className="flex-1 text-xs text-muted-foreground flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
              Indexando {dumpName}… {dumpProgress}%
            </div>
          ) : (
            <div className="flex-1 flex items-center gap-2 text-xs">
              <Database className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="truncate text-foreground/90">
                {dumpName} · {dumpChunks?.length ?? 0} tipos
              </span>
              <button
                onClick={clearDump}
                className="ml-auto p-1 rounded hover:bg-accent text-muted-foreground"
                aria-label="Remover dump"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
        <div className="flex gap-2 items-end">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendPrompt();
              }
            }}
            placeholder="O que a IA deve mudar?"
            rows={2}
            className="flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/60"
          />
          <Button size="icon" onClick={sendPrompt} disabled={sending || !prompt.trim()}>
            <Send className="w-4 h-4" />
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="h-[100dvh] flex flex-col bg-background text-foreground">
      <header className="h-12 border-b border-border/60 flex items-center justify-between px-2 sm:px-4 shrink-0 bg-card/60 backdrop-blur">
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          <button
            onClick={() => setTreeOpen(true)}
            className="md:hidden p-2 rounded-md hover:bg-accent"
            aria-label="Abrir árvore de arquivos"
          >
            <PanelLeft className="w-4 h-4" />
          </button>
          <Link to="/dashboard" className="p-2 rounded-md hover:bg-accent" aria-label="Voltar">
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <div className="text-sm font-semibold truncate">{project.name}</div>
            {activePath && (
              <div className="text-[10px] text-muted-foreground truncate">{activePath}</div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2">
          <Button size="sm" variant="ghost" onClick={saveAll} disabled={!hasChanges || saving}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span className="hidden sm:inline ml-1.5">Salvar</span>
          </Button>
          <Button size="sm" variant="ghost" onClick={downloadZip}>
            <Download className="w-4 h-4" />
            <span className="hidden sm:inline ml-1.5">ZIP</span>
          </Button>
          <button
            onClick={() => setChatOpen(true)}
            className="md:hidden p-2 rounded-md hover:bg-accent"
            aria-label="Abrir chat"
          >
            <MessageSquare className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 grid md:grid-cols-[240px_1fr_360px]">
        <aside className="hidden md:block border-r border-border/60 min-h-0">{treePanel}</aside>

        <section className="min-h-0 min-w-0">
          {activePath ? (
            <Editor
              height="100%"
              theme="vs-dark"
              language={languageFor(activePath)}
              value={currentContent}
              onChange={(v) => {
                if (v == null) return;
                setDirty((d) => ({ ...d, [activePath]: v }));
              }}
              options={{
                minimap: { enabled: false },
                fontSize: 13,
                wordWrap: "on",
                automaticLayout: true,
                scrollBeyondLastLine: false,
              }}
            />
          ) : (
            <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
              Selecione um arquivo
            </div>
          )}
        </section>

        <aside className="hidden md:block border-l border-border/60 min-h-0">{chatPanel}</aside>
      </div>

      {treeOpen && (
        <div className="md:hidden fixed inset-0 z-40">
          <div className="absolute inset-0 bg-black/60" onClick={() => setTreeOpen(false)} />
          <div className="absolute left-0 top-0 bottom-0 w-72 max-w-[85%] shadow-xl">
            {treePanel}
          </div>
        </div>
      )}
      {chatOpen && (
        <div className="md:hidden fixed inset-0 z-40">
          <div className="absolute inset-0 bg-black/60" onClick={() => setChatOpen(false)} />
          <div className="absolute right-0 top-0 bottom-0 w-[92%] max-w-md shadow-xl">
            {chatPanel}
          </div>
        </div>
      )}
    </div>
  );
}
