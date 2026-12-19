import { View } from "react-native";

export interface ThemeColorWellProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

export function ThemeColorWell(props: ThemeColorWellProps) {
  return (
    <View
      className="m-2 size-7 rounded-full border border-border"
      style={{ backgroundColor: props.value }}
    />
  );
}
