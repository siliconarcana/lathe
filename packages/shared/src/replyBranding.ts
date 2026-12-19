import type { ReplyBranding } from "@lathe/contracts/settings";
import { msg } from "gt-i18n";

export const REPLY_BRANDING_LABELS = {
  icon: msg("Icon"),
  plain: msg({ context: "reply branding without decoration" })`Plain`,
  accentLine: msg("Accent line"),
  classic: msg({ context: "reply branding with the logo and name" })`Classic`,
} satisfies Record<ReplyBranding, unknown>;

export const REPLY_BRANDING_DESCRIPTION = msg(
  "Icon and Accent line mark the work summary. Classic shows the Lathe logo and name above replies.",
);
