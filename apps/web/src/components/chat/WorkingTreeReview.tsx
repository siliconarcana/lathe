import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { vcsEnvironment } from "../../state/vcs";
import {
  repositorySectionSummary,
  type RepositorySectionSummary,
} from "@lathe/client-runtime/state/thread-repositories";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, FilesIcon } from "lucide-react";
import { Button } from "../ui/button";
import { DiffStatLabel } from "./DiffStatLabel";

// Keep changing file and line totals out of ChatView's subscription.
export function LiveWorkingTreeReview({
  status,
  onReview,
}: {
  status: ReturnType<typeof vcsEnvironment.status>;
  onReview: () => void;
}) {
  const result = useAtomValue(status);
  const summary = repositorySectionSummary(AsyncResult.getOrElse(result, () => null));
  return summary?.isRepository && summary.changedFiles > 0 ? (
    <WorkingTreeReview summary={summary} onReview={onReview} />
  ) : null;
}

function WorkingTreeReview({
  summary,
  onReview,
}: {
  summary: Pick<RepositorySectionSummary, "changedFiles" | "insertions" | "deletions">;
  onReview: () => void;
}) {
  const gt = useGT();
  return (
    <div className="mx-auto my-3 flex w-full max-w-(--chat-content-max-width) flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3 text-sm">
      <span className="flex items-center gap-1.5 font-medium">
        <FilesIcon aria-hidden className="size-4 text-muted-foreground" />
        {gt`Files`}
        <span className="text-muted-foreground tabular-nums">{summary.changedFiles}</span>
      </span>
      <DiffStatLabel layout="inline" additions={summary.insertions} deletions={summary.deletions} />
      <div className="ml-auto">
        <Button variant="secondary" size="sm" onClick={onReview}>
          {gt`Review changes`} <ArrowUpRightIcon aria-hidden />
        </Button>
      </div>
    </div>
  );
}
