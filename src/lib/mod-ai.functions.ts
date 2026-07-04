import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { streamText } from "ai";
import { z } from "zod";
import { createLovableAiGatewayProvider } from "./ai-gateway.server";
import { createGoogleGenerativeAI } from "@ai-sdk/google";

const Input = z.object({
  projectId: z.string().uuid(),
  message: z.string().min(1),
  activeFile: z.string().nullable().optional(),
  dumpSnippets: z.string().max(120000).nullable().optional(),
});

const SYSTEM = `Você é um assistente de programação especializado em mods (Minecraft Forge/Fabric, mods C++, plugins Java, etc).

FORMATO DE RESPOSTA — SIGA À RISCA:

1) Antes de cada ação, emita um "next step" numa linha própria no formato:
\`\`\`step icon=NOME_LUCIDE name=Texto curto do que está fazendo
\`\`\`
Escolha o ícone da biblioteca lucide-react que combine com a ação. Exemplos de ícones válidos:
Search, FileSearch, Code, FileEdit, Save, Wrench, Hammer, Bug, Sparkles, Package, Folder, FileCode, Zap, CheckCircle2, Cog, Brain, Rocket, GitBranch, Play, Terminal.
O "name" deve ser curto (máx 5 palavras), em português, criativo e específico à tarefa — NÃO use termos genéricos como "pesquisando"/"editando"/"salvando" isoladamente; prefira algo como "Mapeando itens do mod", "Injetando novo bloco", "Ajustando registro Forge".

2) Para editar um arquivo, use:
\`\`\`edit path/to/File.java
// conteúdo COMPLETO e novo do arquivo
\`\`\`
Sempre devolva o arquivo INTEIRO. Não use "diff"/"java"/"cpp" no lugar de "edit".

3) NÃO cole trechos de código soltos na resposta — o usuário não quer ver código na tela, NENHUM. NUNCA use blocos de código (como \`\`\`java, \`\`\`cpp, \`\`\`typescript, etc) na sua explicação textual. Fora dos blocos \`edit\`, escreva apenas uma explicação curta em texto (2-4 linhas) do que foi feito.

4) Emita 2 a 5 blocos "step" ao longo da resposta, distribuídos naturalmente antes das ações correspondentes.`;

export const chatWithMod = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => Input.parse(data))
  .handler(async function* ({ data }) {
    const lovableKey = process.env.LOVABLE_API_KEY;
    const geminiKey = process.env.GEMINI_API_KEY;
    if (!lovableKey && !geminiKey)
      throw new Error("Nenhuma API Key encontrada (nem Lovable nem Gemini)");

    const supabase = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_PUBLISHABLE_KEY!,
      { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
    );

    const { data: project, error } = await supabase
      .from("mod_projects")
      .select("id, files")
      .eq("id", data.projectId)
      .single();
    if (error || !project) throw new Error("Projeto não encontrado");

    const files = (project.files ?? {}) as Record<string, string>;
    const paths = Object.keys(files);

    const active = data.activeFile && files[data.activeFile] ? data.activeFile : null;
    let context_block = `Estrutura do projeto (${paths.length} arquivos):\n${paths.slice(0, 200).join("\n")}\n`;
    if (active) {
      context_block += `\n\n--- ARQUIVO ATIVO: ${active} ---\n${files[active].slice(0, 40000)}`;
    }
    let extraBudget = 40000;
    for (const p of paths) {
      if (p === active) continue;
      const c = files[p];
      if (c.length > 8000) continue;
      if (extraBudget - c.length < 0) break;
      context_block += `\n\n--- ${p} ---\n${c}`;
      extraBudget -= c.length;
    }

    if (data.dumpSnippets && data.dumpSnippets.trim().length > 0) {
      context_block += `\n\n${data.dumpSnippets}`;
    }

    try {
      let model;
      if (lovableKey) {
        const gateway = createLovableAiGatewayProvider(lovableKey);
        model = gateway("google/gemini-3-flash-preview");
      } else {
        const google = createGoogleGenerativeAI({ apiKey: geminiKey });
        model = google("gemini-2.5-flash");
      }

      const result = streamText({
        model,
        system: SYSTEM,
        prompt: `${context_block}\n\n--- PEDIDO DO USUÁRIO ---\n${data.message}`,
      });

      let raw = "";
      for await (const delta of result.textStream) {
        raw += delta;

        // We will just yield the delta,
        // the client can reconstruct the raw text.
        yield { type: "chunk", delta } as const;
      }

      // Parse final edits
      const edits: Record<string, string> = {};
      const editRe = /```edit\s+([^\n]+)\n([\s\S]*?)```/g;
      let m: RegExpExecArray | null;
      while ((m = editRe.exec(raw))) {
        let editPath = m[1].trim();
        const content = m[2];

        // Se o AI enviar um caminho diferente, tentar achar o correspondente exato
        if (!(editPath in files)) {
          const matchedPath = paths.find(
            (p) =>
              p.toLowerCase() === editPath.toLowerCase() ||
              p.endsWith("/" + editPath) ||
              p.endsWith("\\" + editPath),
          );
          if (matchedPath) {
            editPath = matchedPath;
          }
        }
        edits[editPath] = content;
      }

      if (Object.keys(edits).length > 0) {
        const newFiles = { ...files, ...edits };
        await supabase
          .from("mod_projects")
          .update({ files: newFiles, updated_at: new Date().toISOString() })
          .eq("id", data.projectId);
      }

      yield { type: "done", editedFiles: Object.keys(edits) } as const;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro na IA";
      if (msg.includes("429")) throw new Error("Muitas requisições. Aguarde e tente novamente.");
      if (msg.includes("402"))
        throw new Error("Créditos de IA esgotados. Adicione créditos no workspace.");
      throw new Error(msg);
    }
  });
