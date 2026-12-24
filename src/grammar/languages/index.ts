import type { LanguageGrammar } from "../ir.ts";
import { BASH_GRAMMAR } from "./bash.ts";
import { CSS_GRAMMAR } from "./css.ts";
import { GO_GRAMMAR } from "./go.ts";
import { HTML_GRAMMAR } from "./html.ts";
import { JSON_GRAMMAR } from "./json.ts";
import { PYTHON_GRAMMAR } from "./python.ts";
import { SQL_GRAMMAR } from "./sql.ts";
import { TYPESCRIPT_GRAMMAR } from "./typescript.ts";

export const LANGUAGES: readonly LanguageGrammar[] = [
  TYPESCRIPT_GRAMMAR,
  JSON_GRAMMAR,
  HTML_GRAMMAR,
  PYTHON_GRAMMAR,
  CSS_GRAMMAR,
  SQL_GRAMMAR,
  BASH_GRAMMAR,
  GO_GRAMMAR,
];

const LANGUAGE_MAP = new Map<string, LanguageGrammar>(LANGUAGES.map((lang) => [lang.id, lang]));

export function getLanguage(id: string): LanguageGrammar {
  const found = LANGUAGE_MAP.get(id);
  if (!found) {
    const available = LANGUAGES.map((l) => l.id).join(", ");
    throw new Error(`Unknown language "${id}". Available: ${available}`);
  }
  return found;
}

export function listLanguages(): readonly LanguageGrammar[] {
  return LANGUAGES;
}
