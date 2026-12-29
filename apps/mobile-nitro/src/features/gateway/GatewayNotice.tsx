import { Text, View } from "nitro-ui-renderer";

import { Button } from "../../ui/Button.tsx";
import { useTheme } from "../../ui/theme.ts";

/** apps/mobile's Notice, with the one thing to do about it. */
export function GatewayNotice(props: {
  readonly tone: "warn" | "crit";
  readonly title?: string;
  readonly message: string;
  readonly action?: { readonly label: string; readonly onPress: () => void } | undefined;
}) {
  const theme = useTheme();
  const crit = props.tone === "crit";
  const color = crit ? theme.danger : theme.warningForeground;
  return (
    <View layout={{ gap: 8 }}>
      <View
        layout={{
          gap: 2,
          paddingLeft: 14,
          paddingRight: 14,
          paddingTop: 12,
          paddingBottom: 12,
          borderWidth: 1,
        }}
        style={{
          background: crit ? theme.dangerBackground : theme.warningBackground,
          borderColor: crit ? theme.dangerBorder : theme.warningBorder,
          cornerRadius: 16,
        }}
      >
        {props.title === undefined ? null : (
          <Text fontSize={16} fontWeight="semibold" color={color} numberOfLines={0}>
            {props.title}
          </Text>
        )}
        <Text fontSize={13} color={color} numberOfLines={0}>
          {props.message}
        </Text>
      </View>
      {props.action === undefined ? null : (
        <Button label={props.action.label} tone="primary" onPress={props.action.onPress} />
      )}
    </View>
  );
}
