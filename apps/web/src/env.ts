// Preload installs desktopBridge before web code runs, so module-load detection is reliable.
export const isElectron = typeof window !== "undefined" && window.desktopBridge !== undefined;
export function isMacDesktop() {
  return typeof window !== "undefined" && window.desktopBridge?.getClientPlatform?.() === "darwin";
}
