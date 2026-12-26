import * as Effect from "effect/Effect";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";

import { runReadoutCli } from "./readoutCli.ts";

/** Fork: readouts. bin.ts runs `readout` on a fast path; this lists it and keeps help working. */
export const readoutCommand = Command.make("readout", {
  args: Argument.String("args").pipe(Argument.variadic()),
}).pipe(
  Command.withDescription(
    "Show live progress in the Lathe thread whose agent started this process: readout set, or readout run -- <command>.",
  ),
  Command.withHandler(({ args }) =>
    Effect.promise(async () => {
      process.exitCode = await runReadoutCli(args);
    }),
  ),
);
