import { toServerClock } from "@lathe/client-runtime/clock";
import type { EnvironmentId } from "@lathe/contracts/baseSchemas";
import { formatWholeSecondsDuration } from "@lathe/shared/orchestrationTimingCopy";
import type { M } from "gt-react";

export function formatWorkingTimerNow(
  startIso: string,
  environmentId: EnvironmentId,
  m: M,
): string {
  const startedAtMs = Date.parse(startIso);
  return formatWholeSecondsDuration(toServerClock(environmentId, Date.now()) - startedAtMs, m);
}
