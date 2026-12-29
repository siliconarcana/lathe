// The bundled gzip captures predate the rename. Restore the markers the runner
// uses to discard captured tools and inject the current checkout's context.
export const normalizeBundledCapture = (json: string) =>
  json
    .replaceAll("mcp__t3-code__", "mcp__lathe__")
    .replaceAll("mcp__t3_code__", "mcp__lathe__")
    .replaceAll("<t3_code_runtime></t3_code_runtime>", "<lathe_runtime></lathe_runtime>")
    .replaceAll("/.t3/worktrees/t3code/t3-", "/.lathe/worktrees/lathe/lathe-")
    .replaceAll("/.t3/userdata/", "/.lathe/userdata/");
