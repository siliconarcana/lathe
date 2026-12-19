import { describe, expect, it } from "vite-plus/test";

import { codeFenceRenderer, fencedCodeMarkdown } from "./codeBlockMarkdown";

describe("fencedCodeMarkdown", () => {
  it.each([["a longer fence than the code's", "```\nx\n```", "md", "````md\n```\nx\n```\n````"]])(
    "writes %s",
    (_, code, language, expected) => {
      expect(fencedCodeMarkdown(code, language)).toBe(expected);
    },
  );
});

describe("codeFenceRenderer", () => {
  it.each([
    ["mermaid", true, { kind: "mermaid" }],
    ["math", true, { kind: "math" }],
    ["math", false, { kind: "native" }],
    ["kotlin", true, { kind: "highlight", language: "kotlin" }],
    ["ts", true, { kind: "native" }],
    ["", true, { kind: "native" }],
  ])("draws %j with math rendering %s as %j", (fence, mathRenderingEnabled, expected) => {
    expect(codeFenceRenderer(fence, mathRenderingEnabled)).toEqual(expected);
  });
});

it("uses the wrappable renderer for question code without replacing diagrams", () => {
  expect(codeFenceRenderer("sh", true, true)).toEqual({ kind: "highlight", language: "sh" });
  expect(codeFenceRenderer("", true, true)).toEqual({ kind: "highlight", language: "text" });
  expect(codeFenceRenderer("mermaid", true, true)).toEqual({ kind: "mermaid" });
});
