import { formatDiffCount } from "@lathe/client-runtime/diff-count";
import type { RepositorySectionSummary } from "@lathe/client-runtime/state/thread-repositories";
import { part, plural, useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";

export function WorkingTreeReview({
  summary,
  onReview,
}: {
  readonly summary: RepositorySectionSummary;
  readonly onReview: () => void;
}) {
  const gt = useGT();
  const count = summary.changedFiles;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onReview}
      className="my-3 gap-3 rounded-2xl border border-border bg-grouped-card p-4 active:opacity-70"
    >
      <View className="flex-row flex-wrap items-center gap-2">
        <Text className="mr-auto font-lathe-medium text-sm text-foreground">
          {gt`${plural(
            { count },
            {
              one: part`${{ count }} file changed`,
              other: part`${{ count }} files changed`,
            },
          )}`}
        </Text>
        <Text className="font-lathe-bold text-xs text-adaptive-emerald-700-300">
          +{formatDiffCount(summary.insertions)}
        </Text>
        <Text className="font-lathe-bold text-xs text-adaptive-rose-700-300">
          −{formatDiffCount(summary.deletions)}
        </Text>
      </View>
      <Text className="font-lathe-bold text-sm text-primary-text">{gt`Review changes`}</Text>
    </Pressable>
  );
}
