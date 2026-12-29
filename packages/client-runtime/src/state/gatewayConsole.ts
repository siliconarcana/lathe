/**
 * The mobile Iris screen's view of an `iris` usage-limit source: how long the pool lasts, what
 * needs the operator, and each account with what can be done to it. Both mobile clients draw it.
 */
import type { EnvironmentId } from "@lathe/contracts/baseSchemas";
import type { UsageLimitSourceAccountControlInput } from "@lathe/contracts/forkUsageGateway";
import type {
  UsageLimitSourceProxyFallback,
  UsageLimitSourceRunway,
  UsageLimitSourceSnapshot,
} from "@lathe/contracts/providerUsageLimits";
import type { UsageLimitSourceId } from "@lathe/contracts/usageLimitSourceId";
import { formatDuration } from "@lathe/shared/usageLimitsCopy";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import {
  gatewayProviderLabel,
  relayHealthView,
  relayNotice,
  type RelayHealthView,
} from "./gatewayRelay.ts";
import {
  deriveProxyPill,
  gatewayWindowTone,
  type GatewayAccountStatus,
  type ProxyAccountView,
  type ProxyPillView,
  type ProxyTone,
} from "./gatewayStatus.ts";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
  type AtomCommandResult,
} from "./runtime.ts";

export type GatewayStateTone = "live" | "muted" | "info" | "warn" | "crit";

interface GatewayConsoleWindow {
  readonly key: string;
  /** `5h`, `7d`, `Fable`, or a metered account's `Day`. */
  readonly label: string;
  readonly title: string;
  readonly usedPercent: number;
  readonly tone: ProxyTone;
  /** Time until the window resets, or what a metered account has spent of its cap. */
  readonly detail: string;
  /** `detail` cut to fit a narrow column. */
  readonly shortDetail: string;
}

export interface GatewayAccountControl {
  readonly action: UsageLimitSourceAccountControlInput["action"];
  readonly title: string;
  readonly detail: string;
  readonly button: string;
}

export interface GatewayConsoleAccount {
  readonly id: string;
  readonly name: string;
  /** The driver to draw the provider's icon for; `null` when Lathe has none. */
  readonly driver: string | null;
  readonly providerLabel: string;
  readonly state: string;
  readonly stateTone: GatewayStateTone;
  readonly stateDetail: string;
  readonly pinned: boolean;
  readonly windows: ReadonlyArray<GatewayConsoleWindow>;
  /** Said in place of the windows when there are none. */
  readonly noWindows: string | null;
  readonly controls: ReadonlyArray<GatewayAccountControl>;
  /** The pooled account behind this row, for its login and reset credits; `null` when metered. */
  readonly pooled: ProxyAccountView | null;
}

interface GatewayConsoleGroup {
  readonly key: string;
  readonly driver: string | null;
  readonly label: string;
  readonly note: string;
  readonly accounts: ReadonlyArray<GatewayConsoleAccount>;
}

interface GatewayConsoleNotice {
  readonly key: string;
  readonly tone: "warn" | "crit";
  readonly title: string;
  readonly detail: string;
  /** The account to open for more, and whether it is a sign-in it needs. */
  readonly account: { readonly id: string; readonly signIn: boolean } | null;
}

export interface GatewayConsoleView {
  readonly sourceId: string;
  readonly label: string;
  readonly status: ProxyPillView["status"];
  readonly pending: ProxyPillView["pending"];
  readonly error: string | null;
  readonly runway: string;
  readonly runwayDetail: string | null;
  readonly inflight: number;
  readonly spend: { readonly amount: string; readonly cap: string | null } | null;
  readonly relay: RelayHealthView | null;
  /** The server can pause and pin accounts and read the relay's history. */
  readonly controllable: boolean;
  readonly notices: ReadonlyArray<GatewayConsoleNotice>;
  readonly groups: ReadonlyArray<GatewayConsoleGroup>;
  /** One line for the row that opens the screen. */
  readonly summary: string;
  readonly summaryTone: "muted" | "warn" | "crit";
}

const usd = (amount: number, digits = 2) => `$${amount.toFixed(digits)}`;
const capitalize = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

function runwayText(runway: UsageLimitSourceRunway | undefined, now: number): string {
  switch (runway?.kind) {
    case "at": {
      const left = Date.parse(runway.at ?? "") - now;
      return left > 0 ? `${formatDuration(left)} of runway` : "No runway left";
    }
    case "resetsFirst":
      return "Limits reset before they run out";
    case "beyondHorizon":
      return "Over 7 days of runway";
    case "idle":
      return "No recent use";
    default:
      return "Runway unknown";
  }
}

/** Fable is worth a line only when it runs out before the pool does. */
function fableText(
  fable: UsageLimitSourceRunway | undefined,
  fleet: UsageLimitSourceRunway | undefined,
  now: number,
): string | null {
  if (fable?.kind !== "at") return null;
  const at = Date.parse(fable.at ?? "");
  if (!Number.isFinite(at)) return null;
  if (fleet?.kind === "at" && Date.parse(fleet.at ?? "") <= at) return null;
  return at > now ? `Fable runs out sooner, in ${formatDuration(at - now)}` : "Fable is used up";
}

function accountState(
  status: GatewayAccountStatus,
  now: number,
): { readonly state: string; readonly stateTone: GatewayStateTone; readonly stateDetail: string } {
  const back = (until: number | null) =>
    until !== null && until > now ? `, back in ${formatDuration(until - now)}` : "";
  switch (status.kind) {
    case "live":
      return {
        state:
          status.inflight > 0
            ? `Live, ${status.inflight} ${status.inflight === 1 ? "request" : "requests"}`
            : "Live",
        stateTone: "live",
        stateDetail: "Requests go to this account now.",
      };
    case "ready":
      return {
        state: "Ready",
        stateTone: "muted",
        stateDetail: "The gateway can pick this account next.",
      };
    case "cooling":
      return {
        state: `Cooling${back(status.until)}`,
        stateTone: "info",
        stateDetail: "The provider turned a request away, so the gateway is giving it a rest.",
      };
    case "spent":
      return {
        state: `${capitalize(status.window)} limit used${back(status.until)}`,
        stateTone: "warn",
        stateDetail: "The gateway skips this account until the limit resets.",
      };
    case "onCredits":
      return {
        state: "On credits",
        stateTone: "warn",
        stateDetail: "The limit is used up, so requests spend purchased credits.",
      };
    case "paused":
      return {
        state: "Paused",
        stateTone: "muted",
        stateDetail: "The gateway skips this account until you resume.",
      };
    case "signedOut":
      return {
        state: "Signed out",
        stateTone: "warn",
        stateDetail: "Requests skip this account until you sign in again.",
      };
    case "suspended":
      return {
        state: "Suspended",
        stateTone: "crit",
        stateDetail: "The provider suspended this subscription, so requests skip it.",
      };
  }
}

/** The gateway keeps one pin for the whole pool, so pinning says what it replaces. */
export function accountControls(
  status: GatewayAccountStatus["kind"],
  pinned: boolean,
): ReadonlyArray<GatewayAccountControl> {
  const pin: GatewayAccountControl = pinned
    ? {
        action: "unpin",
        title: "Pinned",
        detail: "Requests this account can serve go here first.",
        button: "Unpin",
      }
    : {
        action: "pin",
        title: "Pin this account",
        detail:
          "Requests it can serve go here first. Only one account can be pinned, so this replaces any other pin.",
        button: "Pin",
      };
  if (status === "paused") {
    const resume: GatewayAccountControl = {
      action: "resume",
      title: "Resume this account",
      detail: "The gateway can send requests to it again.",
      button: "Resume",
    };
    return pinned ? [resume, pin] : [resume];
  }
  // An account that cannot serve has nothing to pause, but a pin on it can still be taken off.
  if (status === "signedOut" || status === "suspended") return pinned ? [pin] : [];
  return [
    pin,
    {
      action: "pause",
      title: "Pause this account",
      detail: "The gateway skips it until you resume.",
      button: "Pause",
    },
  ];
}

function pooledAccount(
  account: ProxyAccountView,
  providerLabel: string,
  controllable: boolean,
  now: number,
): GatewayConsoleAccount {
  const { kind } = account.status;
  const state = accountState(account.status, now);
  return {
    id: account.id,
    name: account.name,
    driver: account.driver,
    providerLabel,
    ...state,
    stateDetail: account.message ?? state.stateDetail,
    pinned: account.pinned,
    // A signed-out account's last reading is out of date.
    windows:
      kind === "signedOut"
        ? []
        : account.windows.map((window) => ({
            key: window.key,
            label: capitalize(window.label),
            title: window.title,
            usedPercent: Math.round(window.usedPercent),
            tone: window.tone,
            detail: window.resetText,
            shortDetail: window.resetText,
          })),
    noWindows:
      kind === "signedOut"
        ? "Usage unknown until you sign in"
        : account.windows.length === 0
          ? "No usage reported yet"
          : null,
    controls: controllable ? accountControls(kind, account.pinned) : [],
    pooled: account,
  };
}

const METERED_STATUS = {
  live: "live",
  ready: "ready",
  cooling: "cooling",
  paused: "paused",
  reauthentication: "signedOut",
  suspended: "suspended",
} as const;

function meteredAccount(
  metered: UsageLimitSourceProxyFallback,
  threshold: number,
  controllable: boolean,
  now: number,
): GatewayConsoleAccount {
  const kind = METERED_STATUS[metered.state ?? "ready"];
  const status: GatewayAccountStatus =
    kind === "live" ? { kind, inflight: 0 } : kind === "cooling" ? { kind, until: null } : { kind };
  const pinned = metered.pinned === true;
  const { capUsd } = metered;
  const usedPercent =
    capUsd === undefined ? 0 : Math.min(100, Math.round((metered.spendUsd / capUsd) * 100));
  const label = metered.window ? capitalize(metered.window) : "Spend";
  return {
    id: metered.name,
    name: metered.label ?? metered.name,
    driver: null,
    providerLabel: gatewayProviderLabel(metered.provider),
    ...accountState(status, now),
    pinned,
    windows:
      capUsd === undefined
        ? []
        : [
            {
              key: "spend",
              label,
              title: metered.window ? `Spend per ${metered.window}` : "Spend",
              usedPercent,
              tone: gatewayWindowTone(usedPercent, threshold),
              detail: `${usd(metered.spendUsd)} of ${usd(capUsd, 0)}`,
              shortDetail: usd(metered.spendUsd),
            },
          ],
    noWindows:
      capUsd === undefined
        ? `${usd(metered.spendUsd)} spent${metered.window ? ` this ${metered.window}` : ""}, no cap`
        : null,
    controls: controllable && metered.state !== undefined ? accountControls(kind, pinned) : [],
    pooled: null,
  };
}

/** `null` for a source that is not an Iris gateway. */
export function deriveGatewayConsole(
  snapshot: UsageLimitSourceSnapshot,
  now: number,
): GatewayConsoleView | null {
  const pill = deriveProxyPill(snapshot, now);
  if (!pill) return null;
  const { proxy } = snapshot;
  const controllable = proxy?.controllable === true;
  const metered = proxy?.fallback ?? [];
  const groups: GatewayConsoleGroup[] = pill.groups.map((group) => {
    const label =
      group.label === "Anthropic" ? "Claude" : group.label === "OpenAI" ? "Codex" : group.label;
    const accounts = [...group.available, ...group.unavailable];
    return {
      key: group.driver,
      driver: group.driver,
      label,
      note: `${group.available.length} of ${accounts.length} serving`,
      accounts: accounts.map((account) => pooledAccount(account, label, controllable, now)),
    };
  });
  if (metered.length > 0) {
    groups.push({
      key: "metered",
      driver: null,
      label: "Metered",
      note: "Billed by use",
      accounts: metered.map((account) =>
        meteredAccount(account, proxy?.rotationThresholdPercent ?? 90, controllable, now),
      ),
    });
  }

  const relay = relayNotice(proxy?.relay, now);
  const notices: GatewayConsoleNotice[] = relay ? [{ key: "relay", ...relay, account: null }] : [];
  for (const account of pill.accounts) {
    const { kind } = account.status;
    if (kind !== "signedOut" && kind !== "suspended") continue;
    notices.push({
      key: account.id,
      tone: kind === "suspended" ? "crit" : "warn",
      title: `${account.name} is ${kind === "suspended" ? "suspended" : "signed out"}`,
      detail: account.message ?? accountState(account.status, now).stateDetail,
      account: { id: account.id, signIn: kind === "signedOut" },
    });
  }

  const spend = metered.reduce((total, account) => total + account.spendUsd, 0);
  const cap = metered.reduce((total, account) => total + (account.capUsd ?? 0), 0);
  const runway = runwayText(proxy?.runway, now);
  const serving = pill.accounts.filter((account) => account.available).length;
  const live = pill.status === "live";
  return {
    sourceId: pill.sourceId,
    label: pill.label,
    status: pill.status,
    pending: pill.pending,
    error: pill.error,
    runway,
    runwayDetail: fableText(proxy?.fableRunway, proxy?.runway, now),
    inflight: proxy?.inflightTotal ?? 0,
    spend: metered.length > 0 ? { amount: usd(spend), cap: cap > 0 ? usd(cap, 0) : null } : null,
    relay: relayHealthView(proxy?.relay, now),
    controllable,
    notices: live ? notices : [],
    groups: live ? groups : [],
    summary: !live
      ? pill.status === "signedOut"
        ? "Sign in to see your accounts"
        : pill.status === "pending"
          ? "Finish signing in"
          : "Could not be read"
      : notices.length > 0
        ? notices.map((notice) => notice.title).join(", ")
        : `${runway}, ${serving} of ${pill.accounts.length} accounts serving`,
    summaryTone:
      live && notices.length > 0
        ? notices.some((notice) => notice.tone === "crit")
          ? "crit"
          : "warn"
        : pill.status === "offline"
          ? "warn"
          : "muted",
  };
}

export interface GatewayTarget {
  readonly environmentId: EnvironmentId;
  readonly sourceId: UsageLimitSourceId;
}

export interface GatewaySelection {
  readonly selectedEnvironmentIds?: ReadonlySet<EnvironmentId> | null;
  readonly target?: GatewayTarget | undefined;
}

interface GatewaySource {
  readonly target: GatewayTarget;
  readonly snapshot: UsageLimitSourceSnapshot;
  readonly connected: boolean;
}

// Once a row is open, reconnecting or reordering environments must not redirect its commands.
export function selectGateway(
  presentations: ReadonlyMap<
    EnvironmentId,
    {
      readonly connection: Pick<EnvironmentPresentation["connection"], "phase">;
      readonly serverConfig: {
        readonly usageLimitSources?: readonly UsageLimitSourceSnapshot[] | undefined;
      } | null;
    }
  >,
  { target, selectedEnvironmentIds }: GatewaySelection = {},
): GatewaySource | null {
  let connected: GatewaySource | null = null;
  let cached: GatewaySource | null = null;
  for (const [environmentId, presentation] of presentations) {
    if (target && target.environmentId !== environmentId) continue;
    if (selectedEnvironmentIds && !selectedEnvironmentIds.has(environmentId)) continue;
    for (const snapshot of presentation.serverConfig?.usageLimitSources ?? []) {
      if (snapshot.kind !== "iris" || (target && snapshot.id !== target.sourceId)) continue;
      const source = {
        target: { environmentId, sourceId: snapshot.id },
        snapshot,
        connected: presentation.connection.phase === "connected",
      };
      const signedIn = snapshot.proxy?.auth.state === "signedIn";
      if (source.connected) {
        if (signedIn && !snapshot.error) return source;
        connected ??= source;
      } else if (!cached || (signedIn && cached.snapshot.proxy?.auth.state !== "signedIn")) {
        cached = source;
      }
    }
  }
  return connected ?? cached;
}

export function gatewayFor(
  presentations: ReadonlyMap<EnvironmentId, EnvironmentPresentation>,
  now: number,
  selection?: GatewaySelection,
) {
  const source = selectGateway(presentations, selection);
  if (!source) return null;
  const view = deriveGatewayConsole(source.snapshot, now);
  if (!view) return null;
  const { environmentId } = source.target;
  return {
    target: source.target,
    environmentId,
    environmentLabel: presentations.get(environmentId)?.entry.target.label ?? "",
    connected: source.connected,
    view,
    now,
  };
}

export type Gateway = NonNullable<ReturnType<typeof gatewayFor>>;

/** The account a route names, while the gateway still has it. */
export function findGatewayAccount(
  view: GatewayConsoleView | null,
  accountId: string,
): GatewayConsoleAccount | null {
  for (const group of view?.groups ?? []) {
    const account = group.accounts.find((candidate) => candidate.id === accountId);
    if (account) return account;
  }
  return null;
}

/** What to say after a gateway command, or `null` once it worked. */
export function gatewayCommandFailure(result: AtomCommandResult<unknown, unknown>): string | null {
  if (result._tag === "Success") return null;
  // An interrupted command has no message of its own, only Effect's.
  return isAtomCommandInterrupted(result)
    ? "The connection dropped before this finished."
    : atomCommandFailureMessage(result);
}
