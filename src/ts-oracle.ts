import ts from "typescript";
import type { ColorBucket } from "./shaper.ts";

export interface OracleToken {
  text: string;
  start: number;
  end: number;
  bucket: ColorBucket;
  isWhitespace: boolean;
}

export interface OracleChar {
  char: string;
  index: number;
  bucket: ColorBucket;
}

interface RawToken {
  kind: ts.SyntaxKind;
  text: string;
  start: number;
  end: number;
}

const KEYWORD_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.ConstKeyword,
  ts.SyntaxKind.LetKeyword,
  ts.SyntaxKind.VarKeyword,
  ts.SyntaxKind.FunctionKeyword,
  ts.SyntaxKind.AsyncKeyword,
  ts.SyntaxKind.AwaitKeyword,
  ts.SyntaxKind.ReturnKeyword,
  ts.SyntaxKind.ImportKeyword,
  ts.SyntaxKind.ExportKeyword,
  ts.SyntaxKind.FromKeyword,
  ts.SyntaxKind.IfKeyword,
  ts.SyntaxKind.ElseKeyword,
  ts.SyntaxKind.SwitchKeyword,
  ts.SyntaxKind.CaseKeyword,
  ts.SyntaxKind.DefaultKeyword,
  ts.SyntaxKind.ForKeyword,
  ts.SyntaxKind.WhileKeyword,
  ts.SyntaxKind.DoKeyword,
  ts.SyntaxKind.BreakKeyword,
  ts.SyntaxKind.ContinueKeyword,
  ts.SyntaxKind.TryKeyword,
  ts.SyntaxKind.CatchKeyword,
  ts.SyntaxKind.FinallyKeyword,
  ts.SyntaxKind.ThrowKeyword,
  ts.SyntaxKind.NewKeyword,
  ts.SyntaxKind.ClassKeyword,
  ts.SyntaxKind.ExtendsKeyword,
  ts.SyntaxKind.ImplementsKeyword,
  ts.SyntaxKind.InterfaceKeyword,
  ts.SyntaxKind.TypeKeyword,
  ts.SyntaxKind.EnumKeyword,
  ts.SyntaxKind.NamespaceKeyword,
  ts.SyntaxKind.ReadonlyKeyword,
  ts.SyntaxKind.KeyOfKeyword,
  ts.SyntaxKind.TypeOfKeyword,
  ts.SyntaxKind.InferKeyword,
  ts.SyntaxKind.SatisfiesKeyword,
  ts.SyntaxKind.AsKeyword,
  ts.SyntaxKind.IsKeyword,
  ts.SyntaxKind.PublicKeyword,
  ts.SyntaxKind.PrivateKeyword,
  ts.SyntaxKind.ProtectedKeyword,
  ts.SyntaxKind.AbstractKeyword,
  ts.SyntaxKind.OverrideKeyword,
  ts.SyntaxKind.DeclareKeyword,
  ts.SyntaxKind.DeleteKeyword,
  ts.SyntaxKind.InKeyword,
  ts.SyntaxKind.OfKeyword,
  ts.SyntaxKind.InstanceOfKeyword,
  ts.SyntaxKind.YieldKeyword,
  ts.SyntaxKind.StaticKeyword,
  ts.SyntaxKind.GetKeyword,
  ts.SyntaxKind.SetKeyword,
  ts.SyntaxKind.DebuggerKeyword,
  ts.SyntaxKind.WithKeyword,
  ts.SyntaxKind.AssertsKeyword,
  ts.SyntaxKind.OutKeyword,
  ts.SyntaxKind.UsingKeyword,
  ts.SyntaxKind.AccessorKeyword,
  ts.SyntaxKind.ModuleKeyword,
  ts.SyntaxKind.RequireKeyword,
]);

const PRIMITIVE_TYPE_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.StringKeyword,
  ts.SyntaxKind.NumberKeyword,
  ts.SyntaxKind.BooleanKeyword,
  ts.SyntaxKind.UnknownKeyword,
  ts.SyntaxKind.NeverKeyword,
  ts.SyntaxKind.AnyKeyword,
  ts.SyntaxKind.VoidKeyword,
  ts.SyntaxKind.ObjectKeyword,
  ts.SyntaxKind.SymbolKeyword,
  ts.SyntaxKind.BigIntKeyword,
]);

const LITERAL_NUM_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.NumericLiteral,
  ts.SyntaxKind.BigIntLiteral,
  ts.SyntaxKind.TrueKeyword,
  ts.SyntaxKind.FalseKeyword,
  ts.SyntaxKind.NullKeyword,
  ts.SyntaxKind.UndefinedKeyword,
]);

const LITERAL_NUM_IDENTIFIERS: ReadonlySet<string> = new Set(["undefined", "NaN", "Infinity"]);

const CONTEXTUAL_KEYWORD_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.AsyncKeyword,
  ts.SyntaxKind.FromKeyword,
  ts.SyntaxKind.TypeKeyword,
  ts.SyntaxKind.NamespaceKeyword,
  ts.SyntaxKind.ReadonlyKeyword,
  ts.SyntaxKind.KeyOfKeyword,
  ts.SyntaxKind.InferKeyword,
  ts.SyntaxKind.SatisfiesKeyword,
  ts.SyntaxKind.AsKeyword,
  ts.SyntaxKind.IsKeyword,
  ts.SyntaxKind.AbstractKeyword,
  ts.SyntaxKind.OverrideKeyword,
  ts.SyntaxKind.DeclareKeyword,
  ts.SyntaxKind.OfKeyword,
  ts.SyntaxKind.GetKeyword,
  ts.SyntaxKind.SetKeyword,
  ts.SyntaxKind.AssertsKeyword,
  ts.SyntaxKind.OutKeyword,
  ts.SyntaxKind.UsingKeyword,
  ts.SyntaxKind.AccessorKeyword,
  ts.SyntaxKind.ModuleKeyword,
  ts.SyntaxKind.RequireKeyword,
]);

const REGEX_PREV_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.OpenParenToken,
  ts.SyntaxKind.OpenBracketToken,
  ts.SyntaxKind.OpenBraceToken,
  ts.SyntaxKind.CommaToken,
  ts.SyntaxKind.SemicolonToken,
  ts.SyntaxKind.ColonToken,
  ts.SyntaxKind.QuestionToken,
  ts.SyntaxKind.ExclamationToken,
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.EqualsGreaterThanToken,
  ts.SyntaxKind.ReturnKeyword,
  ts.SyntaxKind.CaseKeyword,
  ts.SyntaxKind.ThrowKeyword,
]);

const DEC_KEYWORD_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.ThisKeyword,
  ts.SyntaxKind.SuperKeyword,
]);

const PASCAL_CASE_RE = /^[A-Z][A-Za-z0-9_$]*[a-z][A-Za-z0-9_$]*$/;
const SINGLE_UPPER_RE = /^[A-Z]$/;

const TYPE_PREFIX_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.ColonToken,
  ts.SyntaxKind.AsKeyword,
  ts.SyntaxKind.IsKeyword,
  ts.SyntaxKind.KeyOfKeyword,
  ts.SyntaxKind.InferKeyword,
  ts.SyntaxKind.ExtendsKeyword,
  ts.SyntaxKind.ImplementsKeyword,
  ts.SyntaxKind.BarToken,
]);

function isWhitespaceKind(kind: ts.SyntaxKind): boolean {
  return kind === ts.SyntaxKind.WhitespaceTrivia || kind === ts.SyntaxKind.NewLineTrivia;
}

function isCommentKind(kind: ts.SyntaxKind): boolean {
  return (
    kind === ts.SyntaxKind.SingleLineCommentTrivia || kind === ts.SyntaxKind.MultiLineCommentTrivia
  );
}

function isPunctuationKind(kind: ts.SyntaxKind): boolean {
  return (
    (kind >= ts.SyntaxKind.FirstPunctuation && kind <= ts.SyntaxKind.LastPunctuation) ||
    kind === ts.SyntaxKind.AtToken
  );
}

function isMemberAccessOp(kind: ts.SyntaxKind | undefined): boolean {
  return kind === ts.SyntaxKind.DotToken || kind === ts.SyntaxKind.QuestionDotToken;
}

function scanRawTokens(line: string): RawToken[] {
  const scanner = ts.createScanner(
    ts.ScriptTarget.ESNext,
    false,
    ts.LanguageVariant.Standard,
    line,
  );
  const tokens: RawToken[] = [];
  const templateBraceDepths: number[] = [];
  let braceDepth = 0;

  let kind = scanner.scan();
  let lastNonWsKind: ts.SyntaxKind | undefined;
  while (kind !== ts.SyntaxKind.EndOfFileToken) {
    if (
      kind === ts.SyntaxKind.SlashToken &&
      (lastNonWsKind === undefined || REGEX_PREV_KINDS.has(lastNonWsKind))
    ) {
      kind = scanner.reScanSlashToken();
    } else if (kind === ts.SyntaxKind.TemplateHead) {
      templateBraceDepths.push(braceDepth);
      braceDepth += 1;
    } else if (kind === ts.SyntaxKind.OpenBraceToken) {
      braceDepth += 1;
    } else if (kind === ts.SyntaxKind.CloseBraceToken) {
      const top = templateBraceDepths.at(-1);
      if (top !== undefined && braceDepth - 1 === top) {
        templateBraceDepths.pop();
        braceDepth -= 1;
        kind = scanner.reScanTemplateToken(false);
        if (kind === ts.SyntaxKind.TemplateMiddle) {
          templateBraceDepths.push(braceDepth);
          braceDepth += 1;
        }
      } else if (braceDepth > 0) {
        braceDepth -= 1;
      }
    }

    const start = scanner.getTokenStart();
    const end = scanner.getTextPos();
    tokens.push({ kind, text: line.slice(start, end), start, end });
    if (!isWhitespaceKind(kind)) {
      lastNonWsKind = kind;
    }
    kind = scanner.scan();
  }

  return tokens;
}

function findPrevNonWhitespace(tokens: readonly RawToken[], index: number): RawToken | undefined {
  for (let i = index - 1; i >= 0; i -= 1) {
    const tok = tokens[i];
    if (tok && !isWhitespaceKind(tok.kind)) {
      return tok;
    }
  }
  return undefined;
}

function findNextNonWhitespace(tokens: readonly RawToken[], index: number): RawToken | undefined {
  for (let i = index + 1; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok && !isWhitespaceKind(tok.kind)) {
      return tok;
    }
  }
  return undefined;
}

function isFollowedByCallParen(tokens: readonly RawToken[], index: number): boolean {
  const next = findNextNonWhitespace(tokens, index);
  if (!next) {
    return false;
  }
  if (next.kind === ts.SyntaxKind.OpenParenToken) {
    return true;
  }
  if (next.kind !== ts.SyntaxKind.LessThanToken) {
    return false;
  }
  let depth = 0;
  for (let i = index + 1; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (!tok || isWhitespaceKind(tok.kind)) {
      continue;
    }
    if (tok.kind === ts.SyntaxKind.LessThanToken) {
      depth += 1;
    } else if (tok.kind === ts.SyntaxKind.GreaterThanToken) {
      depth -= 1;
      if (depth === 0) {
        return findNextNonWhitespace(tokens, i)?.kind === ts.SyntaxKind.OpenParenToken;
      }
    } else if (
      tok.kind === ts.SyntaxKind.SemicolonToken ||
      tok.kind === ts.SyntaxKind.OpenBraceToken
    ) {
      return false;
    }
  }
  return false;
}

function classifyIdentifierLike(
  tokens: readonly RawToken[],
  index: number,
  prev: RawToken | undefined,
  next: RawToken | undefined,
): ColorBucket {
  const tok = tokens[index];
  if (!tok) {
    return "plain";
  }
  if (prev?.kind === ts.SyntaxKind.AtToken) {
    return "dec";
  }
  const afterDot = isMemberAccessOp(prev?.kind);
  if (!afterDot && LITERAL_NUM_IDENTIFIERS.has(tok.text)) {
    return "num";
  }
  if (PASCAL_CASE_RE.test(tok.text)) {
    return "type";
  }
  if (
    !afterDot &&
    SINGLE_UPPER_RE.test(tok.text) &&
    ((prev && TYPE_PREFIX_KINDS.has(prev.kind)) || next?.kind === ts.SyntaxKind.GreaterThanToken)
  ) {
    return "type";
  }
  if (isFollowedByCallParen(tokens, index)) {
    return "fn";
  }
  return "plain";
}

const VAR_DECL_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.ConstKeyword,
  ts.SyntaxKind.LetKeyword,
  ts.SyntaxKind.VarKeyword,
]);

function isObjectPropertyKey(
  tokens: readonly RawToken[],
  tok: RawToken,
  prev: RawToken | undefined,
  next: RawToken | undefined,
): boolean {
  if (next?.kind !== ts.SyntaxKind.ColonToken) {
    return false;
  }
  if (
    tok.kind === ts.SyntaxKind.DefaultKeyword &&
    tokens.some((t) => t.kind === ts.SyntaxKind.SwitchKeyword)
  ) {
    return false;
  }
  return prev?.kind === ts.SyntaxKind.OpenBraceToken || prev?.kind === ts.SyntaxKind.CommaToken;
}

function isContextualIdentifierUse(
  prev: RawToken | undefined,
  next: RawToken | undefined,
): boolean {
  if (isMemberAccessOp(next?.kind)) {
    return true;
  }
  if (prev && VAR_DECL_KINDS.has(prev.kind)) {
    return true;
  }
  const afterBraceOrComma =
    prev?.kind === ts.SyntaxKind.OpenBraceToken || prev?.kind === ts.SyntaxKind.CommaToken;
  const beforeDestructureEnd =
    next?.kind === ts.SyntaxKind.CommaToken ||
    next?.kind === ts.SyntaxKind.CloseBraceToken ||
    next?.kind === ts.SyntaxKind.EqualsToken;
  return afterBraceOrComma && beforeDestructureEnd;
}

function classifyToken(
  tokens: readonly RawToken[],
  index: number,
  prev: RawToken | undefined,
  next: RawToken | undefined,
): ColorBucket {
  const tok = tokens[index];
  if (!tok || isWhitespaceKind(tok.kind)) {
    return "plain";
  }
  if (isCommentKind(tok.kind)) {
    return "cmt";
  }
  if (
    tok.kind === ts.SyntaxKind.StringLiteral ||
    tok.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral ||
    tok.kind === ts.SyntaxKind.TemplateHead ||
    tok.kind === ts.SyntaxKind.TemplateMiddle ||
    tok.kind === ts.SyntaxKind.TemplateTail ||
    tok.kind === ts.SyntaxKind.RegularExpressionLiteral
  ) {
    return "str";
  }
  if (tok.kind === ts.SyntaxKind.AtToken) {
    return next && (next.kind === ts.SyntaxKind.Identifier || KEYWORD_KINDS.has(next.kind))
      ? "dec"
      : "op";
  }
  if (LITERAL_NUM_KINDS.has(tok.kind)) {
    return isMemberAccessOp(prev?.kind) ? classifyIdentifierLike(tokens, index, prev, next) : "num";
  }
  if (DEC_KEYWORD_KINDS.has(tok.kind)) {
    return isMemberAccessOp(prev?.kind) ? classifyIdentifierLike(tokens, index, prev, next) : "dec";
  }
  if (PRIMITIVE_TYPE_KINDS.has(tok.kind)) {
    return isMemberAccessOp(prev?.kind)
      ? classifyIdentifierLike(tokens, index, prev, next)
      : "type";
  }
  if (KEYWORD_KINDS.has(tok.kind)) {
    if (isMemberAccessOp(prev?.kind)) {
      return classifyIdentifierLike(tokens, index, prev, next);
    }
    if (isObjectPropertyKey(tokens, tok, prev, next)) {
      return "plain";
    }
    if (CONTEXTUAL_KEYWORD_KINDS.has(tok.kind) && isContextualIdentifierUse(prev, next)) {
      return "plain";
    }
    return "kw";
  }
  if (isPunctuationKind(tok.kind)) {
    return "op";
  }
  if (
    tok.kind === ts.SyntaxKind.Identifier ||
    tok.kind === ts.SyntaxKind.PrivateIdentifier ||
    tok.kind === ts.SyntaxKind.ConstructorKeyword
  ) {
    return classifyIdentifierLike(tokens, index, prev, next);
  }
  return "plain";
}

export function tokenizeLine(line: string): OracleToken[] {
  const rawTokens = scanRawTokens(line);
  const result: OracleToken[] = [];

  for (let i = 0; i < rawTokens.length; i += 1) {
    const tok = rawTokens[i];
    if (!tok) {
      continue;
    }
    const prev = findPrevNonWhitespace(rawTokens, i);
    const next = findNextNonWhitespace(rawTokens, i);
    const bucket = classifyToken(rawTokens, i, prev, next);
    result.push({
      text: tok.text,
      start: tok.start,
      end: tok.end,
      bucket,
      isWhitespace: isWhitespaceKind(tok.kind),
    });
  }

  return result;
}

export function classifyLine(line: string): OracleChar[] {
  const tokens = tokenizeLine(line);
  const chars: OracleChar[] = [];

  for (const token of tokens) {
    for (let i = token.start; i < token.end; i += 1) {
      chars.push({
        char: line[i] ?? "",
        index: i,
        bucket: token.bucket,
      });
    }
  }

  return chars;
}
