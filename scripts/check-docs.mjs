// Checks that the learning docs still match the code (spec §14, M5).
//
//   npm run check:docs
//
// Docs rot quietly: a function moves 20 lines down and the tour now points at
// nothing. This script reads the docs and fails loudly when:
//   - a referenced file doesn't exist,
//   - a `path:line (symbol)` reference no longer has `symbol` on that line,
//   - an ADR listed in docs/adr/README.md is missing (or an ADR file isn't listed),
//   - GLOSSARY.md isn't in alphabetical order.
import { existsSync, readdirSync, readFileSync } from "node:fs";

const problems = [];
const read = (p) => readFileSync(p, "utf8");

// Paths the docs mention on purpose although they don't exist in the repo:
// generated-and-gitignored files, and a hypothetical example in an ADR.
const EXPECTED_MISSING = new Set(["supabase/cron.local.sql", "app/api/items/route.ts"]);

/** "lib/actions/{a,b}.ts" -> ["lib/actions/a.ts", "lib/actions/b.ts"] */
function expandBraces(path) {
  const m = path.match(/^(.*)\{([^}]+)\}(.*)$/);
  return m ? m[2].split(",").map((part) => `${m[1]}${part}${m[3]}`) : [path];
}

// 1. File and line references in the docs, e.g. `lib/rules.ts:42` (checkCanGoLive)
const DOCS = ["docs/CODE_TOUR.md", "docs/ARCHITECTURE.md", "README.md", ...readdirSync("docs/adr").map((f) => `docs/adr/${f}`)];
const PATH_RE = /`((?:app|lib|components|tests|supabase|scripts|public|docs)\/[^`\s:]+|proxy\.ts|instrumentation\.ts|next\.config\.ts|vercel\.json)(?::(\d+))?`(?:\s*\(`?([A-Za-z_][\w.]*)`?\))?/g;
let refs = 0;
for (const doc of DOCS) {
  const text = read(doc);
  for (const m of text.matchAll(PATH_RE)) {
    const [, rawPath, line, symbol] = m;
    // Globs and folders ("app/(app)/stuck/") are fine if the folder exists.
    const path = rawPath.replace(/\*.*$/, "").replace(/\/$/, "");
    refs++;
    if (EXPECTED_MISSING.has(path)) continue;
    const missing = expandBraces(path).filter((p) => !existsSync(p));
    if (missing.length > 0) {
      problems.push(`${doc}: \`${missing.join("`, `")}\` does not exist`);
      continue;
    }
    if (line && symbol) {
      const lines = read(path).split("\n");
      const at = lines[Number(line) - 1] ?? "";
      if (!at.includes(symbol)) {
        const found = lines.findIndex((l) => l.includes(`function ${symbol}`) || l.includes(`${symbol} =`) || l.includes(`${symbol}(`));
        problems.push(
          `${doc}: \`${rawPath}:${line}\` should show "${symbol}"` + (found >= 0 ? ` (now at line ${found + 1})` : " (not found)"),
        );
      }
    }
  }
}

// 2. The ADR index and the ADR files agree.
const indexText = read("docs/adr/README.md");
const adrFiles = readdirSync("docs/adr").filter((f) => /^\d{4}-.*\.md$/.test(f));
for (const f of adrFiles) if (!indexText.includes(`(${f})`)) problems.push(`docs/adr/README.md doesn't list ${f}`);
for (const m of indexText.matchAll(/\((\d{4}-[^)]+\.md)\)/g)) if (!adrFiles.includes(m[1])) problems.push(`docs/adr/README.md lists missing ${m[1]}`);

// 3. Every ADR has the five required headings (spec §13.1).
for (const f of adrFiles) {
  const t = read(`docs/adr/${f}`);
  for (const h of ["## Context", "## Options considered", "## Decision", "## Consequences", "## What would make us revisit this"]) {
    if (!t.includes(h)) problems.push(`docs/adr/${f} is missing "${h}"`);
  }
}

// 4. The glossary is alphabetical (so terms are easy to find).
const terms = [...read("docs/GLOSSARY.md").matchAll(/^\*\*(.+?)\*\*/gm)].map((m) => m[1].toLowerCase().replace(/[^a-z0-9]/g, ""));
terms.forEach((t, i) => {
  if (i > 0 && t < terms[i - 1]) problems.push(`docs/GLOSSARY.md: "${t}" is out of alphabetical order`);
});

if (problems.length > 0) {
  console.error(`Docs are out of date (${problems.length}):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`Docs OK: ${refs} code references, ${adrFiles.length} ADRs, ${terms.length} glossary terms.`);
