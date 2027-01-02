import { describe, expect, it } from "vite-plus/test";
import { questionMarkdown, questionOptionParts } from "./questionPresentation.ts";

import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  resolvePendingUserInputAnswer,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "./pendingUserInput.ts";

const singleSelectQuestion = {
  id: "scope",
  header: "Scope",
  question: "What should the plan target first?",
  options: [
    { label: "Orchestration-first", description: "Focus on orchestration first" },
    { label: "Node.js", description: "Reuse TypeScript" },
  ],
  multiSelect: false,
} as const;

const nativeChoiceQuestion = {
  id: "result",
  header: "Result",
  question: "Which result should be used?",
  options: [
    { value: " first\t", label: "Result", description: "First result" },
    { value: "second", label: "Result", description: "Second result" },
  ],
  allowCustomAnswer: false,
  multiSelect: false,
} as const;

describe("resolvePendingUserInputAnswer", () => {
  it("prefers a custom answer over selected options", () => {
    expect(
      resolvePendingUserInputAnswer(singleSelectQuestion, {
        selectedOptionValues: ["Orchestration-first"],
        customAnswer: "Keep the existing envelope for one release",
      }),
    ).toBe("Keep the existing envelope for one release");
  });

  it("lets an optional text question stay blank", () => {
    const textQuestion = { id: "notes", options: [] };
    expect(resolvePendingUserInputAnswer({ ...textQuestion, required: false }, undefined)).toBe("");
    expect(
      resolvePendingUserInputAnswer({ ...textQuestion, required: false }, { customAnswer: " " }),
    ).toBe("");
    expect(resolvePendingUserInputAnswer(textQuestion, { customAnswer: " " })).toBeNull();
    expect(
      resolvePendingUserInputAnswer({ ...textQuestion, required: true }, { customAnswer: "" }),
    ).toBeNull();
  });
});

describe("togglePendingUserInputOptionSelection", () => {
  it("selects and removes options with the same label independently", () => {
    const question = { ...nativeChoiceQuestion, multiSelect: true };
    const firstSelected = togglePendingUserInputOptionSelection(question, undefined, " first\t");
    const bothSelected = togglePendingUserInputOptionSelection(question, firstSelected, "second");

    expect(buildPendingUserInputAnswers([question], { result: bothSelected })).toEqual({
      result: [" first\t", "second"],
    });

    const limited = { ...question, maxSelections: 1 };
    expect(buildPendingUserInputAnswers([limited], { result: bothSelected })).toBeNull();

    const secondSelected = togglePendingUserInputOptionSelection(
      question,
      bothSelected,
      " first\t",
    );
    expect(buildPendingUserInputAnswers([limited], { result: secondSelected })).toEqual({
      result: ["second"],
    });
  });

  it("submits raw option values and leaves the draft alone for an unknown option", () => {
    const first = togglePendingUserInputOptionSelection(
      nativeChoiceQuestion,
      undefined,
      " first\t",
    );
    expect(isPendingUserInputOptionSelected(nativeChoiceQuestion, first, " first\t")).toBe(true);
    expect(isPendingUserInputOptionSelected(nativeChoiceQuestion, first, "second")).toBe(false);
    expect(buildPendingUserInputAnswers([nativeChoiceQuestion], { result: first })).toEqual({
      result: " first\t",
    });
    expect(togglePendingUserInputOptionSelection(nativeChoiceQuestion, first, "Result")).toBe(
      first,
    );
  });
});

describe("setPendingUserInputCustomAnswer", () => {
  it("rejects arbitrary text when the provider only accepts offered options", () => {
    expect(setPendingUserInputCustomAnswer(nativeChoiceQuestion, undefined, "Other")).toEqual({});
    expect(
      buildPendingUserInputAnswers([nativeChoiceQuestion], { result: { customAnswer: "Other" } }),
    ).toBeNull();
    expect(
      buildPendingUserInputAnswers([nativeChoiceQuestion], {
        result: { selectedOptionValues: ["second"], customAnswer: "stale draft" },
      }),
    ).toEqual({ result: "second" });
  });
});

const compatQuestion = {
  id: "compat",
  header: "Compat",
  question: "How strict should compatibility be?",
  options: [{ label: "Keep current envelope", description: "Preserve current wire format" }],
  multiSelect: false,
} as const;

describe("buildPendingUserInputAnswers", () => {
  it("returns a canonical answer map for complete prompts", () => {
    expect(
      buildPendingUserInputAnswers([singleSelectQuestion, compatQuestion], {
        scope: { selectedOptionValues: ["Orchestration-first"] },
        compat: { customAnswer: "Keep the current envelope for one release window" },
      }),
    ).toEqual({
      scope: "Orchestration-first",
      compat: "Keep the current envelope for one release window",
    });
  });

  it("answers a multi-select question with no options checked as an empty list", () => {
    const extrasQuestion = {
      id: "extras",
      header: "Extras",
      question: "Which extras do you want?",
      options: [{ label: "Lint" }, { label: "Tests" }, { label: "CI" }],
      multiSelect: true,
    } as const;
    const uncheckedAgain = togglePendingUserInputOptionSelection(
      extrasQuestion,
      togglePendingUserInputOptionSelection(extrasQuestion, undefined, "Lint"),
      "Lint",
    );
    const scope = { selectedOptionValues: ["Node.js"] };

    expect(buildPendingUserInputAnswers([singleSelectQuestion, extrasQuestion], { scope })).toEqual(
      { scope: "Node.js", extras: [] },
    );
    expect(
      buildPendingUserInputAnswers([singleSelectQuestion, extrasQuestion], {
        scope,
        extras: uncheckedAgain,
      }),
    ).toEqual({ scope: "Node.js", extras: [] });
    expect(
      buildPendingUserInputAnswers([singleSelectQuestion, extrasQuestion], { extras: {} }),
    ).toBeNull();
    expect(
      buildPendingUserInputAnswers([singleSelectQuestion, { ...extrasQuestion, required: true }], {
        scope,
      }),
    ).toBeNull();
  });
});

describe("question presentation", () => {
  it("separates long prose and highlights literal values without rewriting provider answers", () => {
    const status = "The gateway is healthy and both locations are reporting. ".repeat(4).trim();
    const prompt =
      status +
      ' Set CLUSTER_TOOLS_DESTINATION=vin-01 in infra/origin/CLUSTER_TOOLS.md. Keep "staging only" and $HOME?';
    const shown = questionMarkdown(prompt);
    expect(shown).toContain("\n\n");
    expect(shown).toContain("`CLUSTER_TOOLS_DESTINATION=vin-01`");
    expect(shown).toContain("`infra/origin/CLUSTER_TOOLS.md`");
    expect(shown).toContain('Keep `"staging only"` and `$HOME`?');
    expect(shown.replaceAll("`", "").replaceAll("\n\n", " ")).toBe(prompt);
  });
});

it("keeps authored Markdown intact and displays pasted assignment lines as a code block", () => {
  const authored =
    'See [ENV_VAR](https://example.org/ENV_VAR), `ENV_VAR` and **details**.\n\n```sh\necho "$HOST_NAME"\n```';
  expect(questionMarkdown(authored)).toBe(authored);
  expect(
    questionMarkdown("Apply these?\nAPI_URL=https://example.org\nREGION=west\nKeep the original?"),
  ).toBe("Apply these?\n```\nAPI_URL=https://example.org\nREGION=west\n```\nKeep the original?");
});

it("styles code in choices without changing the label sent to the provider", () => {
  const label = "Use `npm run check` with API_KEY or ‘dry run’";
  expect(questionOptionParts(label).map(({ text, code }) => ({ text, code }))).toEqual([
    { text: "Use ", code: false },
    { text: "npm run check", code: true },
    { text: " with ", code: false },
    { text: "API_KEY", code: true },
    { text: " or ", code: false },
    { text: "‘dry run’", code: true },
  ]);
  const question = { id: "command", options: [{ label }] };
  expect(
    buildPendingUserInputAnswers([question], { command: { selectedOptionValues: [label] } }),
  ).toEqual({ command: label });
});

it("keeps punctuation outside code and recognizes common identifiers without marking prose", () => {
  expect(
    questionMarkdown("Keep ProbeAgentBundle and targetHost. Set PROD_TARGET=vin-01. It’s $5."),
  ).toBe("Keep `ProbeAgentBundle` and `targetHost`. Set `PROD_TARGET=vin-01`. It’s $5.");
  expect(questionMarkdown('Keep the quoted block?\n"echo one\necho two"')).toBe(
    'Keep the quoted block?\n```\n"echo one\necho two"\n```',
  );
});

it("leaves external URLs and email intact next to code", () => {
  const text = "Read https://example.org/API_DOCS.md or email ops_team@example.org for API_TOKEN.";
  expect(questionMarkdown(text)).toBe(text.replace("API_TOKEN", "`API_TOKEN`"));
});
