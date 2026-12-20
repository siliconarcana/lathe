import * as Schema from "effect/Schema";
import { isMacDesktop } from "../env";
import { useLocalStorage } from "./useLocalStorage";

// Only the Mac desktop header is tall. Every other client already uses one row.
export function useSidebarHeaderMinimized() {
  const [stored, setMinimized] = useLocalStorage(
    "lathe.sidebarHeaderMinimized",
    false,
    Schema.Boolean,
  );
  return [isMacDesktop() && stored, setMinimized] as const;
}
