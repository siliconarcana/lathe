import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse);
const LONG_QUESTION_LENGTH = 280;

export function hasDistantOptions(question: { question: string; options: readonly unknown[] }) {
  return (
    question.options.length > 0 &&
    (question.question.length > LONG_QUESTION_LENGTH ||
      question.question.split("\n", 9).length >= 9)
  );
}

export function isAtQuestionOptions(input: {
  scrollTop: number;
  optionsFromTop: number;
  height: number;
  contentHeight: number;
}) {
  return (
    input.scrollTop > 0 &&
    (input.optionsFromTop <= input.height / 2 ||
      input.scrollTop + input.height >= input.contentHeight - 1)
  );
}

const literal =
  /(^|[\s([{])("[^"\n`]+"|'[^'\n`]+'|“[^”\n`]+”|‘[^’\n`]+’|\$(?:[a-z_]\w*|\{[a-z_]\w*\})|[a-z_]\w*\(\)|[\w./-]+(?:=[:\w./-]+)?)(?=$|[\s)\]},.!?:;])/giu;

function markLiterals(text: string) {
  return text.replace(literal, (match, prefix: string, token: string) => {
    const value = token.endsWith(".") ? token.slice(0, -1) : token;
    if (
      /^["'“‘$]/u.test(value) ||
      /^[a-z_]\w*(?:=|\(\))/iu.test(value) ||
      (/^[a-z]\w+$/iu.test(value) && (value.includes("_") || /[a-z][A-Z]/u.test(value))) ||
      (value.includes("/") && /\.\w+$/u.test(value))
    ) {
      return prefix + "`" + value + "`" + token.slice(value.length);
    }
    return match;
  });
}

const codeLines = /^(?:[A-Za-z_]\w*=[^\s`]+\r?\n)+[A-Za-z_]\w*=[^\s`]+$|^"[^"`\n]*\n[^"`]+"$/gm;

function formatProse(source: string, plain: boolean) {
  if (!plain) return markLiterals(source);
  if (source.includes("\n")) {
    let result = "";
    let offset = 0;
    for (const match of source.matchAll(codeLines)) {
      result += markLiterals(source.slice(offset, match.index));
      result += "```\n" + match[0] + "\n```";
      offset = match.index + match[0].length;
    }
    return result + markLiterals(source.slice(offset));
  }
  const marked = markLiterals(source);
  if (source.length <= LONG_QUESTION_LENGTH) return marked;
  let lastBreak = 0;
  return marked.replace(/`[^`]*`|[.!?] (?=[A-Z])/g, (match, index: number) => {
    if (match.startsWith("`") || index - lastBreak < 135) return match;
    lastBreak = index;
    return match.trimEnd() + "\n\n";
  });
}

// A question may itself be the provider's answer key. Only transform its display copy.
export function questionMarkdown(text: string) {
  if (text.length <= LONG_QUESTION_LENGTH && !/["'‘“$\n`_=()/]|[a-z][A-Z]/u.test(text)) return text;
  let result = "";
  let offset = 0;
  for (const paragraph of parser.parse(text).children) {
    if (paragraph.type !== "paragraph") continue;
    for (const node of paragraph.children) {
      if (node.type !== "text") continue;
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start === undefined || end === undefined) continue;
      const raw = text.slice(start, end);
      if (raw !== node.value) continue;
      const prose = formatProse(raw, paragraph.children.length === 1);
      result += text.slice(offset, start) + prose;
      offset = end;
    }
  }
  return result + text.slice(offset);
}

// Options are controls. Render only code spans, never interactive links inside a choice.
export function questionOptionParts(label: string) {
  const parts: Array<{ text: string; code: boolean; offset: number }> = [];
  let offset = 0;
  const marked = questionMarkdown(label);
  for (const match of marked.matchAll(/```[^\n]*\n([\s\S]*?)\n```|`([^`\n]+)`/gu)) {
    if (match.index > offset)
      parts.push({ text: marked.slice(offset, match.index), code: false, offset });
    parts.push({ text: match[1] ?? match[2]!, code: true, offset: match.index });
    offset = match.index + match[0].length;
  }
  if (offset < marked.length) parts.push({ text: marked.slice(offset), code: false, offset });
  return parts;
}
