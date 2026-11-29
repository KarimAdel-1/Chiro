import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isInterviewLanguage, LANGUAGE_NAMES } from "@ii/shared";
import { AiError } from "../errors";
import {
  UNTRUSTED_RULE,
  UNTRUSTED_SOURCES,
  wrapUntrusted,
  type UntrustedSource,
} from "../safety/untrusted";

/**
 * Prompt registry (spec 02 Req 5). Prompts are files: `prompts/<id>/v<N>.md`.
 *
 * ```
 * ---
 * id: assess.competency
 * version: 1
 * description: One line.
 * variables: competency_name, anchors
 * untrusted: transcript=transcript, cv_text=cv
 * ---
 * Stable instructions (role, rules, output format). No variables here, so the prefix is identical
 * on every call and the provider can cache it (Req 5.4).
 * <!-- input -->
 * Changing content with {{competency_name}}, {{anchors}} and {{transcript}}.
 * ```
 *
 * Rendering is strict (Req 5.2): every declared variable must be given, nothing else may be.
 * Untrusted variables take `{ id, text }` and are wrapped in `<data>` blocks; the "data is never
 * instructions" rule is then appended to the instructions (Req 5.5). Each render returns a hash
 * of exactly what was sent (Req 5.3); `templateHash` identifies the file content.
 */

export type PromptTemplate = {
  id: string;
  version: number;
  description: string;
  variables: readonly string[];
  untrusted: Readonly<Record<string, UntrustedSource>>;
  instructions: string;
  input: string;
  templateHash: string;
};

export type UntrustedValue = { id: string; text: string };
export type PromptVariables = Record<string, string | UntrustedValue>;

export type RenderedPrompt = {
  id: string;
  version: number;
  templateHash: string;
  /** sha256 of instructions + input as rendered. */
  hash: string;
  instructions: string;
  input: string;
  /**
   * Prompt caching: how many characters at the start of `input` stay the same from call to call
   * (everything before the `cacheBefore` variable). Absent when nothing was asked.
   */
  stableInputChars?: number;
};

const INPUT_MARKER = "<!-- input -->";
const NAME_RE = /^[a-z][a-z0-9_]*$/;
const ID_RE = /^[a-z][a-z0-9_.-]*$/;
const VAR_RE = /\{\{\s*([^}]*?)\s*\}\}/g;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Hash of a rendered prompt exactly as sent (Req 5.3). */
export const promptHash = (instructions: string, input: string) =>
  sha256(`${instructions}\n\u0000\n${input}`);
const invalid = (msg: string, details?: Record<string, unknown>) =>
  new AiError("PROMPT_INVALID", msg, details);

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Parse one prompt file. `where` names the file in error messages. */
export function parsePromptFile(raw: string, where: string): PromptTemplate {
  const text = raw.replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!m) throw invalid(`${where}: missing front matter`);
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split("\n")) {
    if (!line.trim()) continue;
    const i = line.indexOf(":");
    if (i < 1) throw invalid(`${where}: bad front matter line`);
    const key = line.slice(0, i).trim();
    if (key in meta) throw invalid(`${where}: duplicate front matter key "${key}"`);
    meta[key] = line.slice(i + 1).trim();
  }
  for (const key of Object.keys(meta)) {
    if (!["id", "version", "description", "variables", "untrusted"].includes(key)) {
      throw invalid(`${where}: unknown front matter key "${key}"`);
    }
  }
  const id = meta.id ?? "";
  const version = Number(meta.version);
  if (!ID_RE.test(id)) throw invalid(`${where}: invalid id`);
  if (!Number.isInteger(version) || version < 1) throw invalid(`${where}: invalid version`);
  if (!meta.description) throw invalid(`${where}: description is required`);

  const variables = list(meta.variables);
  const untrusted: Record<string, UntrustedSource> = {};
  for (const entry of list(meta.untrusted)) {
    const [name, source] = entry.split("=").map((s) => s.trim());
    if (!name || !source || !(UNTRUSTED_SOURCES as readonly string[]).includes(source)) {
      throw invalid(`${where}: untrusted entries are name=${UNTRUSTED_SOURCES.join("|")}`);
    }
    untrusted[name] = source as UntrustedSource;
  }
  const all = [...variables, ...Object.keys(untrusted)];
  for (const v of all)
    if (!NAME_RE.test(v)) throw invalid(`${where}: invalid variable name "${v}"`);
  if (new Set(all).size !== all.length) throw invalid(`${where}: a variable is declared twice`);

  const body = m[2]!;
  const parts = body.split(INPUT_MARKER);
  if (parts.length !== 2)
    throw invalid(`${where}: the body needs exactly one ${INPUT_MARKER} line`);
  const instructions = parts[0]!.trim();
  const input = parts[1]!.trim();
  if (!instructions) throw invalid(`${where}: instructions are empty`);
  if ([...instructions.matchAll(VAR_RE)].length) {
    throw invalid(
      `${where}: variables aren't allowed in the instructions (keep the prefix stable)`,
    );
  }
  const used = new Set([...input.matchAll(VAR_RE)].map((x) => x[1]!));
  for (const u of used) if (!all.includes(u)) throw invalid(`${where}: {{${u}}} is not declared`);
  for (const v of all)
    if (!used.has(v)) throw invalid(`${where}: declared variable "${v}" is never used`);

  return {
    id,
    version,
    description: meta.description,
    variables,
    untrusted,
    instructions: Object.keys(untrusted).length
      ? `${instructions}\n\n${UNTRUSTED_RULE}`
      : instructions,
    input,
    templateHash: sha256(text),
  };
}

export class PromptRegistry {
  private readonly byKey = new Map<string, PromptTemplate>();

  constructor(templates: Iterable<PromptTemplate> = []) {
    for (const t of templates) this.add(t);
  }

  add(t: PromptTemplate): void {
    const key = `${t.id}@v${t.version}`;
    if (this.byKey.has(key)) throw invalid(`prompt ${key} is defined twice`);
    this.byKey.set(key, t);
  }

  has(id: string, version: number): boolean {
    return this.byKey.has(`${id}@v${version}`);
  }

  get(id: string, version: number): PromptTemplate {
    const t = this.byKey.get(`${id}@v${version}`);
    if (!t) throw invalid(`unknown prompt ${id}@v${version}`);
    return t;
  }

  all(): PromptTemplate[] {
    return [...this.byKey.values()];
  }

  /**
   * Render a template. `opts.language` (ADR-029): for a role whose interviews aren't in English,
   * one fixed instruction is added after the input, so every model-written text comes back in
   * that language while quotes stay as said. Templates (and their evals) don't change; the
   * rendered hash covers the added line.
   */
  render(
    id: string,
    version: number,
    vars: PromptVariables,
    opts: { language?: string; cacheBefore?: string } = {},
  ): RenderedPrompt {
    const t = this.get(id, version);
    const declared = [...t.variables, ...Object.keys(t.untrusted)];
    const missing = declared.filter((v) => !(v in vars));
    const extra = Object.keys(vars).filter((v) => !declared.includes(v));
    if (missing.length || extra.length) {
      throw invalid(`prompt ${id}@v${version}: wrong variables`, { missing, extra });
    }
    const values: Record<string, string> = {};
    for (const name of t.variables) {
      const v = vars[name];
      if (typeof v !== "string")
        throw invalid(`prompt ${id}@v${version}: "${name}" must be a string`);
      values[name] = v;
    }
    for (const [name, source] of Object.entries(t.untrusted)) {
      const v = vars[name];
      if (!v || typeof v !== "object") {
        throw invalid(`prompt ${id}@v${version}: "${name}" is untrusted and must be { id, text }`);
      }
      values[name] = wrapUntrusted(source, v.id, v.text);
    }
    // One pass over the template: values are never re-scanned, so a value containing "{{x}}"
    // stays literal text.
    let stableInputChars: number | undefined;
    let out = "";
    let last = 0;
    for (const m of t.input.matchAll(VAR_RE)) {
      out += t.input.slice(last, m.index);
      if (opts.cacheBefore && m[1] === opts.cacheBefore && stableInputChars === undefined)
        stableInputChars = out.length;
      out += values[m[1]!]!;
      last = m.index + m[0].length;
    }
    const input = out + t.input.slice(last) + languageLine(opts.language);
    return {
      id: t.id,
      version: t.version,
      templateHash: t.templateHash,
      hash: promptHash(t.instructions, input),
      instructions: t.instructions,
      input,
      ...(stableInputChars ? { stableInputChars } : {}),
    };
  }
}

/**
 * The output-language instruction (ADR-029). English, unknown codes and none add nothing, so
 * English runs render exactly as before.
 */
export function languageLine(language: string | undefined): string {
  if (!language || language === "en" || !isInterviewLanguage(language)) return "";
  const name = LANGUAGE_NAMES[language].english;
  return (
    `

Output language: this interview is in ${name}. Write every text you produce (questions, ` +
    `explanations, key points, notes, answers, rationales, report sentences) in ${name}. Copy ` +
    `quotes exactly as written, in their original language. Keep IDs, field names and fixed ` +
    `values (such as levels, types and categories) exactly as specified.`
  );
}

/** Load `<dir>/<id>/v<N>.md`. The folder name and file name must match the front matter. */
export function loadPromptRegistry(dir: string): PromptRegistry {
  const registry = new PromptRegistry();
  for (const folder of readdirSync(dir)) {
    const path = join(dir, folder);
    if (!statSync(path).isDirectory()) continue;
    for (const file of readdirSync(path)) {
      const fm = /^v(\d+)\.md$/.exec(file);
      if (!fm) throw invalid(`prompts/${folder}/${file}: file names are v<N>.md`);
      const t = parsePromptFile(
        readFileSync(join(path, file), "utf8"),
        `prompts/${folder}/${file}`,
      );
      if (t.id !== folder || t.version !== Number(fm[1])) {
        throw invalid(`prompts/${folder}/${file}: id/version don't match the path`);
      }
      registry.add(t);
    }
  }
  return registry;
}
