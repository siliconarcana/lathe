import { Image } from "expo-image";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { FullWindowOverlay } from "react-native-screens";
import { useLaunchSplashHidden } from "../../lib/launch-splash";
import { LatheWordmark } from "../LatheWordmark";

// The launch storyboard and this overlay share a centered 240 pt square. The atlas
// has 48 perspective renders, eight per row, with the easing baked into the rotation.
const size = 168;
const duration = 2150;

export function ChuckLaunch() {
  const hidden = useLaunchSplashHidden();
  const reduced = useReducedMotion();
  const [finished, setFinished] = useState(hidden);
  const finish = useCallback(() => setFinished(true), []);
  if (reduced || finished) return null;
  return <LaunchFrames playing={hidden} onFinish={finish} />;
}

function LaunchFrames({ playing, onFinish }: { playing: boolean; onFinish: () => void }) {
  const clock = useSharedValue(0);
  const [loaded, setLoaded] = useState(false);
  // oxlint-disable-next-line lathe/no-unreasoned-state-sync -- Start at native splash dismissal, and release the overlay even if image decoding fails.
  useEffect(() => {
    if (!playing) return;
    clock.set(withTiming(duration, { duration, easing: Easing.linear }));
    const timer = setTimeout(onFinish, duration);
    return () => {
      clearTimeout(timer);
      cancelAnimation(clock);
    };
  }, [playing, clock, onFinish]);
  const rotation = useAnimatedStyle(() => {
    const index = Math.min(47, Math.max(0, Math.floor((clock.get() - 180) * 0.03)));
    return {
      transform: [
        { translateX: -(index % 8) * size },
        { translateY: -Math.floor(index / 8) * size },
      ],
    };
  });
  const fade = useAnimatedStyle(() => ({ opacity: Math.min(1, (duration - clock.get()) / 200) }));
  return (
    <FullWindowOverlay>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: "#201b29" }, fade]}>
        <Pressable
          onPress={onFinish}
          accessible={false}
          accessibilityElementsHidden
          className="flex-1 items-center justify-center"
        >
          <View style={{ height: 240, width: 240, alignItems: "center" }}>
            {!loaded ? (
              <Image
                source={require("../../../assets/splash/chuck.png")}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            <View style={{ width: size, height: size, overflow: "hidden" }}>
              <Animated.View style={[{ width: size * 8, height: size * 6 }, rotation]}>
                <Image
                  source={require("../../../assets/splash/chuck-spin.webp")}
                  onLoad={() => setLoaded(true)}
                  onError={onFinish}
                  contentFit="fill"
                  allowDownscaling={false}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>
            </View>
            {loaded ? (
              <View style={{ marginTop: 18 }}>
                <LatheWordmark lettersOnly color="#f4f2f7" height={25} />
              </View>
            ) : null}
          </View>
        </Pressable>
      </Animated.View>
    </FullWindowOverlay>
  );
}
