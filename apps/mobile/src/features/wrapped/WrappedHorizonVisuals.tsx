import { WRAPPED_START as START } from "@lathe/client-runtime/state/wrapped";
import { View } from "react-native";
import Svg, { Defs, G, LinearGradient, Mask, Path, Rect, Stop } from "react-native-svg";

import {
  LATHE_WORDMARK_GLYPHS,
  LATHE_WORDMARK_CARET_PATH,
  LATHE_WORDMARK_TIP_PATH,
} from "@lathe/shared/forkBrandMark";

function Mark() {
  return (
    <G fill={START.accent}>
      <Path d={LATHE_WORDMARK_CARET_PATH} />
      <Path d={LATHE_WORDMARK_TIP_PATH} />
      {LATHE_WORDMARK_GLYPHS.map(({ x, y, d }) => (
        <Path key={x} d={d} transform={`translate(${x} ${y}) scale(1 -1)`} />
      ))}
    </G>
  );
}
export function LatheReflection({ width }: { readonly width: number }) {
  const mark = Math.min(300, Math.round(width * 0.74));
  const height = Math.round((mark * 1268) / 3389);
  const depth = Math.round(height * 0.86);
  return (
    <View>
      <View style={{ paddingHorizontal: 24 }}>
        <Svg width={mark} height={height} viewBox="160 160 3389 1268">
          <Mark />
        </Svg>
      </View>
      <View
        style={{
          borderTopWidth: 3,
          borderTopColor: START.accent,
          experimental_backgroundImage: `linear-gradient(${START.water}, ${START.bg} 85%)`,
          paddingHorizontal: 24,
          height: depth,
          overflow: "hidden",
        }}
      >
        <Svg width={mark} height={height} viewBox="160 160 3389 1268">
          <Defs>
            <LinearGradient id="depth" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#fff" stopOpacity="0.42" />
              <Stop offset="0.72" stopColor="#fff" stopOpacity="0" />
            </LinearGradient>
            <Mask id="fade">
              <Rect x="160" y="160" width="3389" height="1268" fill="url(#depth)" />
            </Mask>
          </Defs>
          <G mask="url(#fade)">
            <G transform="translate(0 2856) scale(1 -1)">
              <Mark />
            </G>
          </G>
        </Svg>
      </View>
    </View>
  );
}
