import * as languages from "linguist-languages";
import type { Language } from "linguist-languages";

const byName: Readonly<Record<string, Language>> = languages;
const names = new Map<string, Language>();
const extensions = new Map<string, Language>();
for (const language of Object.values(byName)) {
  if (language.type !== "programming" && language.type !== "markup") continue;
  for (const name of language.filenames ?? []) names.set(name, language);
  for (const [index, extension] of (language.extensions ?? []).entries()) {
    if (index === 0 || !extensions.has(extension)) extensions.set(extension, language);
  }
}

// Ambiguous suffixes need a default because the inventory never reads file contents.
extensions.delete(".md");
extensions.set(".rs", languages.Rust);
extensions.set(".r", languages.R);
extensions.set(".h", languages.C);
extensions.set(".m", languages["Objective-C"]);
extensions.set(".pl", languages.Perl);
extensions.set(".html", languages.HTML);
extensions.set(".sql", languages.SQL);

const excluded =
  /(?:^|\/)(?:node_modules|vendor|vendored|third_party|third-party|dist|build|coverage|generated|__generated__|\.repos|\.next|target)\/|\.(?:min|generated|gen|pb)\./i;

interface SourceFile {
  language: Language;
  bytes: number;
}

export function sourceFiles(tree: string) {
  const files = new Map<string, SourceFile>();
  for (const record of tree.split("\0")) {
    const match = /^100(?:644|755) (\d+) (.+)$/s.exec(record);
    if (!match) continue;
    const path = match[2]!;
    const bytes = Number(match[1]);
    if (!bytes || excluded.test(path)) continue;
    const name = path.slice(path.lastIndexOf("/") + 1);
    let language = names.get(name);
    for (let dot = name.indexOf("."); !language && dot !== -1; dot = name.indexOf(".", dot + 1)) {
      const suffix = name.slice(dot);
      language = extensions.get(suffix) ?? extensions.get(suffix.toLowerCase());
    }
    if (language) files.set(path, { language, bytes });
  }
  return files;
}

export function languageTotals(files: Map<string, SourceFile>, attributes: string) {
  const fields = attributes.split("\0");
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (["set", "true", "1"].includes(fields[i + 2]!)) files.delete(fields[i]!);
  }
  const totals = new Map<string, { name: string; color: string; bytes: number }>();
  for (const { language, bytes } of files.values()) {
    const name = language.group ?? language.name;
    const color = byName[name]?.color ?? language.color ?? "#8b949e";
    const current = totals.get(name);
    if (current) current.bytes += bytes;
    else totals.set(name, { name, color, bytes });
  }
  return [...totals.values()].sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
}
