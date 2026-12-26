import { useAtomValue } from "@effect/atom-react";
import {
  MOBILE_DEFAULT_STORED_LAYOUT,
  IPHONE_DEFAULT_STORED_LAYOUT,
  resolveSidebarRowLayout,
  withoutSidebarRowItem,
} from "@lathe/client-runtime/thread-row-layout";
import { DEFAULT_THREAD_SWIPES } from "@lathe/client-runtime/state/thread-list";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Platform } from "react-native";
import { useDeviceType } from "../../native/native-layout-metrics";
import { useMemo } from "react";

import { mobilePreferencesAtom } from "../../state/preferences";

const EMPTY_LAYOUT = {};

export function useThreadRowDefaults() {
  const device = useDeviceType();
  return Platform.OS === "ios" && device === "phone"
    ? IPHONE_DEFAULT_STORED_LAYOUT
    : MOBILE_DEFAULT_STORED_LAYOUT;
}

/** The thread list card layout saved on this device, resolved against mobile's defaults. */
export function useThreadRowLayout() {
  const defaults = useThreadRowDefaults();
  const stored = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences)
      ? (preferences.value.threadRowLayout ?? EMPTY_LAYOUT)
      : EMPTY_LAYOUT,
  );
  // The thread list does not track terminals, so the item never takes a line here.
  return useMemo(
    () => withoutSidebarRowItem(resolveSidebarRowLayout(stored, defaults), "terminals"),
    [stored, defaults],
  );
}

export function useThreadSwipes() {
  return useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences)
      ? (preferences.value.threadSwipes ?? DEFAULT_THREAD_SWIPES)
      : DEFAULT_THREAD_SWIPES,
  );
}
