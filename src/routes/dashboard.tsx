import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useState, useRef } from "react";
import JSZip from "jszip";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { toast } from "sonner";
import { Upload, Wrench, FileCode, Trash2, Loader2 } from "lucide-react";

export const Route = createFileRoute("/dashboard")({
  head: () => ({ meta: [{ title: "Meus mods — ModForge AI" }] }),
  component: Dashboard,
});

type ProjectRow = {
  id: string;
  name: string;
  files: Record<string, string>;
  created_at: string;
  updated_at: string;
};

const TEXT_EXT =
  /\.(cpp|c|h|hpp|hxx|cc|java|kt|kts|json|xml|yml|yaml|txt|md|properties|gradle|toml|cfg|ini|mcmeta|lang|js|ts|tsx|jsx|html|css|py|sh)$/i;

async function extractZip(file: File): Promise<Record<string, string>> {
  const zip = await JSZip.loadAsync(file);
  const files: Record<string, string> = {};
  const entries = Object.values(zip.files);
  for (const entry of entries) {
    if (entry.dir) continue;
    if (!TEXT_EXT.test(entry.name)) continue;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((entry as any)._data && (entry as any)._data.uncompressedSize > 200_000) continue;
    try {
      files[entry.name] = await entry.async("string");
    } catch {
      // skip binaries
    }
  }
  return files;
}

function Dashboard() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("mod_projects")
      .select("*")
      .order("updated_at", { ascending: false });
    if (error) toast.error(error.message);
    else setProjects((data ?? []) as ProjectRow[]);
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const handleUpload = async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".zip")) {
      toast.error("Envie um arquivo .zip");
      return;
    }
    setUploading(true);
    try {
      const files = await extractZip(file);
      const count = Object.keys(files).length;
      if (count === 0) {
        toast.error("Nenhum arquivo de texto encontrado no ZIP");
        return;
      }
      const { data, error } = await supabase
        .from("mod_projects")
        .insert({
          name: file.name.replace(/\.zip$/i, ""),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          files: files as any,
        })
        .select()
        .single();
      if (error) throw error;
      toast.success(`Projeto criado com ${count} arquivo(s)`);
      navigate({ to: "/project/$id", params: { id: data.id } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Falha ao extrair ZIP");
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Excluir este projeto?")) return;
    const { error } = await supabase.from("mod_projects").delete().eq("id", id);
    if (error) toast.error(error.message);
    else {
      toast.success("Projeto excluído");
      load();
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/60 sticky top-0 bg-background/95 backdrop-blur z-10">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <Link to="/dashboard" className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-primary/10">
              <Wrench className="w-5 h-5 text-primary" />
            </div>
            <span className="font-bold">ModForge AI</span>
          </Link>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-10 space-y-8">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div>
            <h1 className="text-3xl font-bold">Meus mods</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Envie um ZIP para começar a editar com a IA.
            </p>
          </div>
          <Button size="lg" onClick={() => fileInput.current?.click()} disabled={uploading}>
            {uploading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Extraindo...
              </>
            ) : (
              <>
                <Upload className="w-4 h-4 mr-2" /> Enviar ZIP
              </>
            )}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleUpload(f);
              e.target.value = "";
            }}
          />
        </div>

        {loading ? (
          <div className="text-center py-20 text-muted-foreground">Carregando...</div>
        ) : projects.length === 0 ? (
          <Card className="p-12 text-center border-dashed">
            <FileCode className="w-10 h-10 mx-auto text-muted-foreground mb-4" />
            <h3 className="font-semibold">Nenhum projeto ainda</h3>
            <p className="text-sm text-muted-foreground mt-1">Envie um ZIP para começar.</p>
          </Card>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.map((p) => (
              <Card key={p.id} className="p-5 hover:border-primary/50 transition-colors group">
                <div className="flex items-start justify-between gap-2">
                  <Link to="/project/$id" params={{ id: p.id }} className="flex-1 min-w-0">
                    <div className="p-2 rounded-lg bg-primary/10 w-fit mb-3">
                      <FileCode className="w-4 h-4 text-primary" />
                    </div>
                    <h3 className="font-semibold truncate">{p.name}</h3>
                    <p className="text-xs text-muted-foreground mt-1">
                      {Object.keys(p.files ?? {}).length} arquivo(s)
                    </p>
                  </Link>
                  <button
                    onClick={() => handleDelete(p.id)}
                    className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive"
                    aria-label="Excluir"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
