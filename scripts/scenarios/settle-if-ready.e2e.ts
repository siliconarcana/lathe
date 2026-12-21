import { expect } from "e2e";

import { test, WEB } from "./lathe.ts";

test(
  "Checking whether to settle sends a separate message and leaves the draft intact",
  WEB,
  async ({ lathe, app, browser, screen }) => {
    const project = await lathe.project("demo");
    const thread = await lathe.thread({
      project,
      title: "Release notes",
      messages: ["Review the notes"],
    });
    await lathe.open(thread);
    const composer = screen.getByTestId("composer-editor");
    await composer.tap();
    await composer.pressSequentially("Private draft");
    await screen.getByRole("button", "Settle if ready").tap();
    await screen.getByText("second fixture turn complete").waitFor();

    const sent = browser.locator("[data-user-message-body]").last();
    await expect(sent).toContainText("lathe_thread_organize");
    await expect(sent).not.toContainText("Private draft");
    await expect(composer).toHaveText("Private draft");
    await app.screenshot("draft-preserved");
  },
);
