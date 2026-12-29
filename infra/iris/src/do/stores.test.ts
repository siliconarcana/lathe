import { describe, expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@lathe/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as ConnectStore from "./ConnectStore.ts";
import * as GatewayStore from "./GatewayStore.ts";
import * as LogStore from "./LogStore.ts";

const TS = 1_765_465_200_000;

const withSqlite = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" })));

describe("@lathe/iris DO SQLite stores", () => {
  it.effect(
    "persists accounts, encrypted credentials, quota, routes, spend, and retirement in GatewayStore",
    () =>
      withSqlite(
        Effect.gen(function* () {
          yield* GatewayStore.migrate;

          yield* GatewayStore.upsertAccount({
            id: "acc-1",
            name: "claude-1",
            provider: "anthropic",
            type: "oauth",
            priority: 1,
            disabled: false,
            pendingLogin: false,
            createdAt: TS,
            updatedAt: TS,
          });
          yield* GatewayStore.putCredential({
            accountId: "acc-1",
            cipherBlob: new Uint8Array([1, 2, 3, 4]),
            iv: new Uint8Array([9, 8, 7, 6]),
            keyVersion: 1,
            fingerprint: "fp-abc",
            expiresAt: TS + 3_600_000,
            updatedAt: TS,
          });
          yield* GatewayStore.upsertQuotaState({
            accountId: "acc-1",
            util5h: 0.35,
            has5h: true,
            reset5h: TS + 18_000_000,
            util7d: 0.12,
            has7d: true,
            reset7d: TS + 604_800_000,
            observedAt: TS,
          });
          yield* GatewayStore.upsertRoute({
            kind: "codex",
            fromModel: "gpt-5.4",
            toModel: "openai/gpt-5.4",
            provider: "openrouter",
            pricing: { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10 },
            updatedAt: TS,
          });
          yield* GatewayStore.addWindowSpend({
            provider: "openrouter",
            accountId: "or-1",
            windowKey: "2026-12-11",
            deltaUsd: 1.25,
            updatedAt: TS,
          });
          yield* GatewayStore.addWindowSpend({
            provider: "openrouter",
            accountId: "or-1",
            windowKey: "2026-12-11",
            deltaUsd: 0.75,
            updatedAt: TS + 1_000,
          });

          const accounts = yield* GatewayStore.listAccounts;
          expect(accounts).toHaveLength(1);
          expect(accounts[0]?.name).toBe("claude-1");

          const cred = yield* GatewayStore.getCredential("acc-1");
          expect(cred?.fingerprint).toBe("fp-abc");
          expect(cred?.keyVersion).toBe(1);

          const quotas = yield* GatewayStore.listQuotaStates;
          expect(quotas.get("acc-1")?.util5h).toBe(0.35);

          const routes = yield* GatewayStore.listRoutes;
          expect(routes).toHaveLength(1);
          expect(routes[0]?.pricing?.inputPerMillionUsd).toBe(2.5);

          const spend = yield* GatewayStore.getProviderWindowSpend("openrouter", "2026-12-11");
          expect(spend).toBeCloseTo(2.0);

          const policy = yield* GatewayStore.getEgressPolicy(TS);
          expect(policy.providers.openai_codex).toBe("fly-relay");
          yield* GatewayStore.putEgressPolicy({
            ...policy,
            providers: { ...policy.providers, openrouter: "fly-relay" },
            updatedAt: TS + 5_000,
          });
          expect((yield* GatewayStore.getEgressPolicy(TS + 5_000)).providers.openrouter).toBe(
            "fly-relay",
          );

          yield* GatewayStore.retireAccount("acc-1", TS + 10_000);
          expect(yield* GatewayStore.isAccountRetired("acc-1")).toBe(true);
          expect(yield* GatewayStore.listAccounts).toHaveLength(0);
        }),
      ),
  );

  it.effect(
    "updates requests and spend_rollups_hourly atomically in LogStore and prunes raw rows",
    () =>
      withSqlite(
        Effect.gen(function* () {
          yield* LogStore.migrate;

          const attempts = [
            {
              account: "claude-2",
              provider: "anthropic",
              accountType: "oauth",
              model: "claude-opus-4-6",
              status: 429,
              latencyMs: 30,
              requestId: "req_first",
            },
            {
              account: "claude-1",
              provider: "anthropic",
              accountType: "oauth",
              model: "claude-opus-4-6",
              status: 200,
              latencyMs: 90,
            },
          ] as const;
          yield* LogStore.appendRequest({
            id: "req-1",
            attempts,
            timestampMs: TS,
            kind: "messages",
            provider: "anthropic",
            model: "claude-opus-4-6",
            account: "claude-1",
            accountType: "oauth",
            identity: "zeus",
            traceId: "trace-1",
            status: 200,
            latencyMs: 850,
            ttftMs: 120,
            inputTokens: 10_000,
            outputTokens: 2_000,
            cacheReadTokens: 5_000,
            cacheCreationTokens: 1_000,
            costUsd: 0.42,
          });
          yield* LogStore.appendRequest({
            id: "req-2",
            timestampMs: TS + 60_000,
            kind: "messages",
            provider: "anthropic",
            model: "claude-opus-4-6",
            account: "claude-1",
            accountType: "oauth",
            identity: "zeus",
            status: 500,
            latencyMs: 300,
            inputTokens: 500,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
            error: "upstream_error",
          });

          expect(yield* LogStore.countRequests).toBe(2);
          yield* LogStore.migrate;
          const history = yield* LogStore.listRecentRequests({ account: "claude-2" });
          expect(history).toHaveLength(1);
          expect(history[0]?.attempts).toEqual(attempts);
          expect((yield* LogStore.listRecentRequests({ statusMin: 429 })).map((r) => r.id)).toEqual(
            ["req-2"],
          );
          const recentErrors = yield* LogStore.listRecentRequests({ errorsOnly: true });
          expect(recentErrors).toHaveLength(1);
          expect(recentErrors[0]?.id).toBe("req-2");
          expect(recentErrors[0]).not.toHaveProperty("attempts");

          const rollup = yield* LogStore.querySpendRollups({
            fromMs: TS - 3_600_000,
            toMs: TS + 3_600_000,
            groupBy: "provider",
            bucket: "hour",
          });
          expect(rollup.rows).toHaveLength(1);
          expect(rollup.totals.reqCount).toBe(2);
          expect(rollup.totals.errCount).toBe(1);
          expect(rollup.totals.costUnknownCount).toBe(1);
          expect(rollup.totals.costUsd).toBeCloseTo(0.42);

          const pruned = yield* LogStore.pruneOlderThan(TS + 120_000);
          expect(pruned).toBe(2);
          expect(yield* LogStore.countRequests).toBe(0);
          // Hourly spend rollups survive raw request retention pruning.
          const postPruneRollup = yield* LogStore.querySpendRollups({
            fromMs: TS - 3_600_000,
            toMs: TS + 3_600_000,
            groupBy: "identity",
          });
          expect(postPruneRollup.totals.reqCount).toBe(2);

          // Idempotent historical rollup import adds once and skips duplicate batchId.
          const firstBatch = yield* LogStore.importSpendRollupsBatch({
            batchId: "legacy-batch-1",
            importedAtMs: TS + 200_000,
            rows: [
              {
                hourMs: Math.floor(TS / 3_600_000) * 3_600_000,
                kind: "messages",
                provider: "anthropic",
                model: "claude-opus-4-6",
                account: "claude-1",
                accountType: "oauth",
                identity: "zeus",
                reqCount: 10,
                errCount: 0,
                inputTokens: 50_000,
                outputTokens: 5_000,
                cacheReadTokens: 0,
                cacheCreationTokens: 0,
                costUsd: 1.5,
                costUnknownCount: 0,
                questions: 0,
              },
            ],
          });
          expect(firstBatch).toEqual({
            batchId: "legacy-batch-1",
            applied: true,
            rowsUpserted: 1,
          });
          const dupBatch = yield* LogStore.importSpendRollupsBatch({
            batchId: "legacy-batch-1",
            importedAtMs: TS + 201_000,
            rows: [
              {
                hourMs: Math.floor(TS / 3_600_000) * 3_600_000,
                kind: "messages",
                provider: "anthropic",
                model: "claude-opus-4-6",
                account: "claude-1",
                accountType: "oauth",
                identity: "zeus",
                reqCount: 10,
                errCount: 0,
                inputTokens: 50_000,
                outputTokens: 5_000,
                cacheReadTokens: 0,
                cacheCreationTokens: 0,
                costUsd: 1.5,
                costUnknownCount: 0,
                questions: 0,
              },
            ],
          });
          expect(dupBatch.applied).toBe(false);

          const mergedRollup = yield* LogStore.querySpendRollups({
            fromMs: TS - 3_600_000,
            toMs: TS + 3_600_000,
            groupBy: "provider",
          });
          expect(mergedRollup.totals.reqCount).toBe(12);
          expect(mergedRollup.totals.costUsd).toBeCloseTo(1.92);

          // Historical request import populates Traffic without altering spend_rollups_hourly.
          const reqImport = yield* LogStore.importHistoricalRequestsBatch([
            {
              id: "legacy_1",
              timestampMs: TS - 10_000,
              kind: "messages",
              provider: "anthropic",
              model: "claude-opus-4-6",
              account: "claude-1",
              accountType: "oauth",
              identity: "zeus",
              status: 200,
              latencyMs: 500,
              inputTokens: 1_000,
              outputTokens: 200,
              cacheReadTokens: 0,
              cacheCreationTokens: 0,
              costUsd: 0.1,
            },
          ]);
          expect(reqImport.insertedCount).toBe(1);
          expect(yield* LogStore.countRequests).toBe(1);
          const afterReqImport = yield* LogStore.querySpendRollups({
            fromMs: TS - 3_600_000,
            toMs: TS + 3_600_000,
            groupBy: "provider",
          });
          expect(afterReqImport.totals.reqCount).toBe(12);
        }),
      ),
  );

  it.effect(
    "manages environment links, DPoP replay guards, and mobile devices in ConnectStore",
    () =>
      withSqlite(
        Effect.gen(function* () {
          yield* ConnectStore.migrate;

          yield* ConnectStore.upsertEnvironmentLink({
            userId: "user-james",
            environmentId: "env-zeus",
            label: "zeus",
            publicKey: "ed25519-pub-zeus",
            endpointHttp: "https://zeus.tunnels.ainslies.us",
            endpointWs: "wss://zeus.tunnels.ainslies.us/ws",
            providerKind: "cloudflare_tunnel",
            notificationsEnabled: true,
            liveActivitiesEnabled: true,
            managedTunnelsEnabled: true,
            holdWebhooksEnabled: true,
            nowMs: TS,
          });
          yield* ConnectStore.upsertManagedAllocation({
            userId: "user-james",
            environmentId: "env-zeus",
            hostname: "zeus.tunnels.ainslies.us",
            tunnelId: "tun-1",
            tunnelName: "iris-zeus",
            readyAt: TS,
            originJson: '{"localHttpHost":"127.0.0.1","localHttpPort":3773}',
            generation: 1,
          });

          const envs = yield* ConnectStore.listEnvironments("user-james", new Set(["env-zeus"]));
          expect(envs).toHaveLength(1);
          expect(envs[0]?.status).toBe("online");
          expect(envs[0]?.tunnelReady).toBe(true);

          const firstDpop = yield* ConnectStore.recordDpopProof({
            thumbprint: "jkt-1",
            jti: "nonce-1",
            iat: TS,
            expiresAt: TS + 60_000,
          });
          const replayDpop = yield* ConnectStore.recordDpopProof({
            thumbprint: "jkt-1",
            jti: "nonce-1",
            iat: TS,
            expiresAt: TS + 60_000,
          });
          expect(firstDpop).toBe(true);
          expect(replayDpop).toBe(false);
          expect(yield* ConnectStore.pruneExpiredDpopProofs(TS + 120_000)).toBe(1);

          yield* ConnectStore.upsertMobileDevice({
            userId: "user-james",
            deviceId: "iphone-1",
            label: "James iPhone",
            platform: "ios",
            pushToken: "apns-tok",
            apsEnvironment: "production",
            preferencesJson: '{"notificationsEnabled":true}',
            updatedAt: TS,
          });
          const devices = yield* ConnectStore.listMobileDevices("user-james");
          expect(devices).toHaveLength(1);
          expect(devices[0]?.label).toBe("James iPhone");
        }),
      ),
  );

  it.effect("answers the relay history in the detail each range needs", () =>
    withSqlite(
      Effect.gen(function* () {
        yield* GatewayStore.migrate;
        const second = 1_000;
        const minute = 60 * second;
        const hour = 60 * minute;
        const day = 24 * hour;
        const noon = Math.floor(TS / day) * day + 12 * hour;
        const now = noon + 5 * minute + 20 * second;
        const check = (at: number, over: Partial<GatewayStore.RelayCheck> = {}) =>
          GatewayStore.recordRelayCheck({ at, failed: false, restarted: false, ...over });

        yield* check(now - 40 * day, { memoryUsed: 0.99 });
        yield* check(now - 20 * day, { memoryUsed: 0.9, requests: 30 });
        yield* check(now - 2 * hour, { failed: true });
        yield* check(now - 90 * second, { memoryUsed: 0.4, requests: 8 });
        yield* check(now - 60 * second, { memoryUsed: 0.97, requests: 21 });
        yield* check(now - 30 * second, { failed: true });
        yield* check(now, { failed: true });

        const answered = { checks: 1, failedChecks: 0, restarts: 0, down: false };
        const missed = { checks: 1, failedChecks: 1, restarts: 0, down: true };
        expect(yield* GatewayStore.getRelayHistory("5m", now)).toEqual({
          range: "5m",
          fromMs: now + 30 * second - 5 * minute,
          toMs: now + 30 * second,
          periodMs: 30 * second,
          periods: [
            { ...answered, startsAt: now - 90 * second, peakMemoryUsed: 0.4, peakRequests: 8 },
            { ...answered, startsAt: now - 60 * second, peakMemoryUsed: 0.97, peakRequests: 21 },
            { ...missed, startsAt: now - 30 * second },
            { ...missed, startsAt: now },
          ],
        });

        const halfHour = yield* GatewayStore.getRelayHistory("30m", now);
        expect(halfHour.toMs).toBe(noon + 6 * minute);
        expect(halfHour.toMs - halfHour.fromMs).toBe(30 * minute);
        expect(halfHour.periods).toEqual([
          { ...answered, startsAt: noon + 3 * minute, peakMemoryUsed: 0.4, peakRequests: 8 },
          {
            startsAt: noon + 4 * minute,
            checks: 2,
            failedChecks: 1,
            restarts: 0,
            down: true,
            peakMemoryUsed: 0.97,
            peakRequests: 21,
          },
          { ...missed, startsAt: noon + 5 * minute },
        ]);
        expect((yield* GatewayStore.getRelayHistory("1h", now)).periods).toEqual(halfHour.periods);

        const latest = {
          startsAt: noon,
          checks: 4,
          failedChecks: 2,
          restarts: 0,
          down: true,
          peakMemoryUsed: 0.97,
          peakRequests: 21,
        };
        // One missed check on its own is not an outage.
        const blip = { checks: 1, failedChecks: 1, restarts: 0, down: false };
        expect((yield* GatewayStore.getRelayHistory("1d", now)).periods).toEqual([
          { ...blip, startsAt: noon - 2 * hour },
          latest,
        ]);
        expect((yield* GatewayStore.getRelayHistory("7d", now)).periods).toEqual([
          { ...blip, startsAt: noon - 2 * hour },
          latest,
        ]);
        expect((yield* GatewayStore.getRelayHistory("30d", now)).periods).toEqual([
          { ...answered, startsAt: noon - 20 * day, peakMemoryUsed: 0.9, peakRequests: 30 },
          { ...blip, startsAt: noon - 6 * hour },
          latest,
        ]);
      }),
    ),
  );

  it.effect(
    "calls two missed checks in a row an outage in every range, and two apart in none",
    () =>
      withSqlite(
        Effect.gen(function* () {
          yield* GatewayStore.migrate;
          const second = 1_000;
          const hour = 3_600 * second;
          const start = Math.floor(TS / hour) * hour;
          const check = (at: number, failed: boolean) =>
            GatewayStore.recordRelayCheck({ at, failed, restarted: false });
          const outages = Effect.forEach(["1d", "7d", "30d"] as const, (range) =>
            GatewayStore.getRelayHistory(range, start + 60 * second).pipe(
              Effect.map(({ periods }) => periods.filter((period) => period.down).length),
            ),
          );

          yield* check(start - 180 * second, true);
          yield* check(start - 150 * second, false);
          yield* check(start - 120 * second, true);
          yield* check(start - 90 * second, false);
          expect(yield* outages).toEqual([0, 0, 0]);

          // The outage begins with the last check of one hour and goes on in the next.
          yield* check(start - 10 * second, true);
          yield* check(start + 20 * second, true);
          for (const count of yield* outages) expect(count).toBeGreaterThan(0);
        }),
      ),
  );

  it.effect("keeps the outages in relay hours recorded before they were counted", () =>
    withSqlite(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const hour = 3_600_000;
        const start = Math.floor(TS / hour) * hour;
        yield* sql`
          CREATE TABLE relay_hours (
            starts_at INTEGER PRIMARY KEY,
            checks INTEGER NOT NULL,
            failed_checks INTEGER NOT NULL,
            restarts INTEGER NOT NULL,
            peak_memory_used REAL,
            peak_requests INTEGER
          )
        `;
        yield* sql`INSERT INTO relay_hours VALUES (${start - hour}, 120, 9, 1, 0.97, 21)`;
        yield* sql`INSERT INTO relay_hours VALUES (${start}, 120, 1, 0, 0.4, 8)`;

        yield* GatewayStore.migrate;
        yield* GatewayStore.migrate;
        const { periods } = yield* GatewayStore.getRelayHistory("7d", start);
        expect(periods.map((period) => [period.failedChecks, period.down])).toEqual([
          [9, true],
          [1, false],
        ]);
      }),
    ),
  );

  it.effect("counts restarts, and drops relay checks and hours no range shows", () =>
    withSqlite(
      Effect.gen(function* () {
        yield* GatewayStore.migrate;
        const day = 24 * 3_600_000;
        const check = (at: number, over: Partial<GatewayStore.RelayCheck> = {}) =>
          GatewayStore.recordRelayCheck({ at, failed: false, restarted: false, ...over });
        yield* check(TS - 40 * day);
        yield* check(TS - 2 * day);
        yield* check(TS, { restarted: true });

        const sql = yield* SqlClient.SqlClient;
        expect(yield* sql`SELECT at FROM relay_checks`).toEqual([{ at: TS }]);
        expect(yield* sql`SELECT starts_at FROM relay_hours`).toHaveLength(2);
        const { periods } = yield* GatewayStore.getRelayHistory("5m", TS);
        expect(periods.map((period) => period.restarts)).toEqual([1]);
      }),
    ),
  );
});
