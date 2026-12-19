import { ColorPicker } from "@expo/ui/swift-ui";
import { accessibilityLabel, labelsHidden } from "@expo/ui/swift-ui/modifiers";
import { NativeThemeHost } from "./NativeThemeHost";
import type { ThemeColorWellProps } from "./ThemeColorWell";

export function ThemeColorWell(props: ThemeColorWellProps) {
  return (
    <NativeThemeHost style={{ width: 44, height: 44 }}>
      <ColorPicker
        selection={props.value}
        supportsOpacity={false}
        label={props.label}
        modifiers={[labelsHidden(), accessibilityLabel(props.label)]}
        onSelectionChange={props.onChange}
      />
    </NativeThemeHost>
  );
}
