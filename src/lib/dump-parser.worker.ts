/// <reference lib="webworker" />
// Web worker that parses a C# dump (IL2CPP / decompiled) into per-type chunks
// and builds a compact index (names + method signatures). Runs off the main
// thread so 10k+ line files don't freeze the UI.

export type DumpChunk = {
  id: number;
  kind: string; // class | struct | interface | enum
  name: string;
  ns: string;
  size: number;
  methods: string[]; // short signatures
  body: string; // full text of the type
};

export type DumpIndexEntry = Omit<DumpChunk, "body">;

type InMsg = { type: "parse"; text: string };
type OutMsg =
  | { type: "progress"; percent: number }
  | { type: "done"; chunks: DumpChunk[] }
  | { type: "error"; error: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

function countBraces(line: string): number {
  let d = 0;
  let inStr: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inStr) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      continue;
    }
    if (ch === "/" && line[i + 1] === "/") break; // rest is comment
    if (ch === "{") d++;
    else if (ch === "}") d--;
  }
  return d;
}

const TYPE_RE =
  /^\s*(?:\[[^\]]*\]\s*)*(?:public|internal|private|protected|static|sealed|abstract|readonly|partial|unsafe|new|\s)*\s+(class|struct|interface|enum)\s+([A-Za-z_][\w`]*)/;

const METHOD_RE =
  /^\s*(?:\[[^\]]*\]\s*)*(?:public|internal|private|protected|static|virtual|override|abstract|sealed|extern|async|unsafe|new|readonly|partial|\s)+[\w<>?,.[\]]+\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/;

ctx.onmessage = (e: MessageEvent<InMsg>) => {
  const msg = e.data;
  if (msg.type !== "parse") return;
  try {
    const text = msg.text;
    const lines = text.split("\n");
    const total = lines.length;
    const chunks: DumpChunk[] = [];
    let ns = "";
    let cur: {
      kind: string;
      name: string;
      ns: string;
      buf: string[];
      depth: number;
      methods: string[];
      seen: boolean; // seen first opening brace
    } | null = null;

    let lastPct = -1;
    for (let i = 0; i < total; i++) {
      const line = lines[i];
      if (!cur) {
        const nsm = line.match(/\/\/\s*Namespace:\s*(.*)/);
        if (nsm) ns = nsm[1].trim();
        const tm = line.match(TYPE_RE);
        if (tm) {
          cur = {
            kind: tm[1],
            name: tm[2],
            ns,
            buf: [line],
            depth: 0,
            methods: [],
            seen: false,
          };
          const d = countBraces(line);
          cur.depth += d;
          if (line.includes("{")) cur.seen = true;
          if (cur.seen && cur.depth <= 0) {
            chunks.push(finalize(cur, chunks.length));
            cur = null;
          }
        }
      } else {
        cur.buf.push(line);
        const d = countBraces(line);
        if (!cur.seen && line.includes("{")) cur.seen = true;
        cur.depth += d;
        if (cur.depth === 1 || (cur.depth === 0 && !cur.seen)) {
          const mm = line.match(METHOD_RE);
          if (mm) cur.methods.push(`${mm[1]}(${mm[2].trim()})`);
        }
        if (cur.seen && cur.depth <= 0) {
          chunks.push(finalize(cur, chunks.length));
          cur = null;
        }
      }

      if (i % 500 === 0) {
        const pct = Math.floor((i / total) * 100);
        if (pct !== lastPct) {
          lastPct = pct;
          const out: OutMsg = { type: "progress", percent: pct };
          ctx.postMessage(out);
        }
      }
    }
    if (cur) chunks.push(finalize(cur, chunks.length));

    const done: OutMsg = { type: "done", chunks };
    ctx.postMessage(done);
  } catch (err) {
    const out: OutMsg = {
      type: "error",
      error: err instanceof Error ? err.message : String(err),
    };
    ctx.postMessage(out);
  }
};

function finalize(
  cur: {
    kind: string;
    name: string;
    ns: string;
    buf: string[];
    methods: string[];
  },
  id: number,
): DumpChunk {
  const body = cur.buf.join("\n");
  return {
    id,
    kind: cur.kind,
    name: cur.name,
    ns: cur.ns,
    size: body.length,
    methods: cur.methods.slice(0, 40),
    body,
  };
}

export {};
