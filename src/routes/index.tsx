import { createFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Wrench, Upload, Bot, Code2 } from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "ModForge AI — Construtor de mods com IA" },
      {
        name: "description",
        content:
          "Envie o ZIP do seu projeto, extraia arquivos e edite código C++, Java e mais com uma IA especializada em mods.",
      },
      { property: "og:title", content: "ModForge AI" },
      { property: "og:description", content: "Construtor de mods com IA." },
    ],
  }),
  component: Landing,
});

function Landing() {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/60">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-primary/10">
              <Wrench className="w-5 h-5 text-primary" />
            </div>
            <span className="font-bold">ModForge AI</span>
          </div>
          <Link to="/dashboard">
            <Button size="sm">Abrir dashboard</Button>
          </Link>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-20">
        <section className="text-center space-y-6 max-w-3xl mx-auto">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">
            <Bot className="w-3 h-3" /> Construtor de mods com IA
          </div>
          <h1 className="text-5xl md:text-6xl font-bold tracking-tight">
            Envie o ZIP.
            <br />
            <span className="text-primary">A IA edita o código.</span>
          </h1>
          <p className="text-lg text-muted-foreground">
            Faça upload do seu projeto, extraia os arquivos e converse com uma IA que entende{" "}
            <code className="text-foreground">.cpp</code>,{" "}
            <code className="text-foreground">.java</code>,{" "}
            <code className="text-foreground">.h</code> e mais para editar seu mod.
          </p>
          <div className="flex gap-3 justify-center pt-4">
            <Link to="/dashboard">
              <Button size="lg">Começar agora</Button>
            </Link>
          </div>
        </section>

        <section className="grid md:grid-cols-3 gap-6 mt-24">
          {[
            { icon: Upload, title: "Upload de ZIP", desc: "Envie o projeto completo do seu mod." },
            {
              icon: Code2,
              title: "Editor integrado",
              desc: "Edite arquivos C++, Java e cabeçalhos.",
            },
            { icon: Bot, title: "IA especialista", desc: "Peça mudanças em linguagem natural." },
          ].map((f) => (
            <div key={f.title} className="p-6 rounded-2xl border border-border/60 bg-card">
              <div className="p-2 rounded-lg bg-primary/10 w-fit mb-4">
                <f.icon className="w-5 h-5 text-primary" />
              </div>
              <h3 className="font-semibold mb-1">{f.title}</h3>
              <p className="text-sm text-muted-foreground">{f.desc}</p>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
