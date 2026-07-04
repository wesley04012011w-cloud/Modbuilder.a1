import type { DumpChunk, DumpIndexEntry } from "./dump-parser.worker";

export type { DumpChunk, DumpIndexEntry };

const STOP = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "of",
  "to",
  "for",
  "with",
  "in",
  "on",
  "is",
  "are",
  "be",
  "adicione",
  "adicionar",
  "criar",
  "crie",
  "fazer",
  "faz",
  "novo",
  "nova",
  "como",
  "que",
  "tem",
  "um",
  "uma",
  "de",
  "do",
  "da",
  "no",
  "na",
  "por",
  "pra",
  "para",
  "quero",
  "gostaria",
  "favor",
  "por",
  "essa",
  "esse",
  "isso",
  "tudo",
  "voce",
  "você",
  "if",
]);

function tokenize(s: string): string[] {
  return Array.from(
    new Set(
      s
        .toLowerCase()
        .split(/[^a-z0-9_]+/i)
        .filter((t) => t.length >= 3 && !STOP.has(t)),
    ),
  );
}

export function scoreChunks(
  index: DumpIndexEntry[],
  query: string,
): { id: number; score: number }[] {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];
  const scored = index.map((c) => {
    const hay = (c.name + " " + c.ns + " " + c.methods.join(" ")).toLowerCase();
    let s = 0;
    for (const t of tokens) {
      if (c.name.toLowerCase() === t) s += 20;
      else if (c.name.toLowerCase().includes(t)) s += 8;
      if (hay.includes(t)) s += 1;
    }
    return { id: c.id, score: s };
  });
  return scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
}

/**
 * Build a compact text block for the AI:
 *  - always: a short outline of the dump (names + method counts)
 *  - plus: full bodies of the top-scored chunks within a byte budget
 */
export function buildDumpContext(
  chunks: DumpChunk[],
  query: string,
  budgetBytes = 30000,
): string | null {
  if (chunks.length === 0) return null;
  const index: DumpIndexEntry[] = chunks.map(({ body: _b, ...rest }) => rest);
  const scored = scoreChunks(index, query);

  // Outline: at most 200 entries, name + first few methods
  const outlineEntries = index.slice(0, 200).map((c) => {
    const head = `${c.kind} ${c.ns ? c.ns + "." : ""}${c.name}`;
    const methods = c.methods.slice(0, 5).join(", ");
    return methods ? `${head} { ${methods} }` : head;
  });
  let out = `--- DUMP OUTLINE (${index.length} tipos) ---\n${outlineEntries.join("\n")}`;

  if (scored.length === 0) return out;

  out += `\n\n--- CLASSES RELEVANTES AO PEDIDO ---`;
  let used = out.length;
  const byId = new Map(chunks.map((c) => [c.id, c]));
  for (const { id } of scored) {
    const c = byId.get(id);
    if (!c) continue;
    // Cap a single class to keep budget healthy
    const snippet = c.body.length > 8000 ? c.body.slice(0, 8000) + "\n// ...(truncado)" : c.body;
    const block = `\n\n// ${c.ns ? c.ns + "." : ""}${c.name}\n${snippet}`;
    if (used + block.length > budgetBytes) break;
    out += block;
    used += block.length;
  }
  return out;
}
