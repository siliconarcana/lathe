import { OrchestratorMcpFailure } from "@lathe/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import * as ReadoutHub from "../../../fork/readout/ReadoutHub.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ReadoutToolkit } from "./tools.ts";

const handlers = {
  readout: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const threadId = scope.thread?.threadId;
      if (threadId === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "parent_not_active",
          message: "Readouts show in a Lathe thread; this client is not running in one.",
        });
      }
      const hub = yield* ReadoutHub.ReadoutHub;
      const readout = yield* hub
        .update(threadId, input)
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
          ),
        );
      return { id: readout.id, state: readout.state };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof ReadoutToolkit.tools>;

export const layer = McpToolAccess.toLayer(ReadoutToolkit, handlers);
