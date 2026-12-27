import { describe, expect, it } from "@effect/vitest";
import {
  IRIS_EGRESS_METHOD_HEADER,
  IRIS_EGRESS_RELAYED_HEADER,
  IRIS_EGRESS_SIG_HEADER,
  IRIS_EGRESS_TARGET_HEADER,
  IRIS_EGRESS_TS_HEADER,
  verifyEgressRequest,
} from "@lathe/iris-core/egress/hmac";
import { EgressTransport } from "@lathe/iris-core/egress/transport";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import { makeEgressTransportLayer } from "./EgressTransportLive.ts";

const macLayer = Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));
const TEST_SECRET = Redacted.make("iris-worker-egress-test-secret-0123456789");
const FIXED_TIME_MS = 1_765_465_200_000;

describe("@lathe/iris EgressTransportLive", () => {
  it.effect(
    "signs and forwards requests via fly-relay when provider policy selects fly-relay",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(FIXED_TIME_MS);
        const calls: Array<{ readonly url: string; readonly init: RequestInit | undefined }> = [];

        const transportLayer = makeEgressTransportLayer({
          flyShimOrigin: "https://iris-egress.fly.dev",
          sharedSecret: TEST_SECRET,
          resolveMode: (provider) =>
            Effect.succeed(provider === "openrouter" ? "direct" : "fly-relay"),
          fetcher: async (input, init) => {
            const url =
              typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            calls.push({ url, init });
            return new Response("event: ping\ndata: {}\n\n", {
              status: 200,
              headers: { "content-type": "text/event-stream" },
            });
          },
        }).pipe(Layer.provide(macLayer));

        const response = yield* Effect.gen(function* () {
          const transport = yield* EgressTransport;
          return yield* transport.fetch(
            "openai_codex",
            new Request("https://chatgpt.com/backend-api/codex/responses", {
              method: "POST",
              headers: {
                authorization: "Bearer codex-token",
                "content-type": "application/json",
              },
              body: '{"model":"gpt-5.4"}',
            }),
          );
        }).pipe(Effect.provide(transportLayer));

        expect(response.status).toBe(200);
        expect(calls).toHaveLength(1);
        expect(calls[0]?.url).toBe("https://iris-egress.fly.dev/relay");
        const sentHeaders = new Headers(calls[0]?.init?.headers);
        expect(sentHeaders.get(IRIS_EGRESS_TARGET_HEADER)).toBe(
          "https://chatgpt.com/backend-api/codex/responses",
        );
        expect(sentHeaders.get(IRIS_EGRESS_METHOD_HEADER)).toBe("POST");
        expect(sentHeaders.get(IRIS_EGRESS_TS_HEADER)).toBe(String(FIXED_TIME_MS));
        expect(sentHeaders.get(IRIS_EGRESS_SIG_HEADER)).toMatch(/^[0-9a-f]{64}$/);
        expect(sentHeaders.get("authorization")).toBe("Bearer codex-token");

        const verified = yield* verifyEgressRequest({
          headers: sentHeaders,
          secret: TEST_SECRET,
        });
        expect(verified.target).toBe("https://chatgpt.com/backend-api/codex/responses");
      }).pipe(Effect.provide(macLayer)),
  );

  it.effect("tells a relay that is down apart from an upstream error it relayed", () =>
    Effect.gen(function* () {
      const fetchWith = (mode: "fly-relay" | "direct", upstream: Response) =>
        Effect.gen(function* () {
          const transport = yield* EgressTransport;
          return yield* transport.fetch(
            "anthropic",
            new Request("https://api.anthropic.com/v1/messages", { method: "POST", body: "{}" }),
          );
        }).pipe(
          Effect.provide(
            makeEgressTransportLayer({
              flyShimOrigin: "https://iris-egress.fly.dev",
              sharedSecret: TEST_SECRET,
              resolveMode: () => Effect.succeed(mode),
              fetcher: async () => upstream,
            }).pipe(Layer.provide(macLayer)),
          ),
        );
      const relayed = { headers: { [IRIS_EGRESS_RELAYED_HEADER]: "1" } };

      // Fly's proxy answers 502 to 504 itself, and the relay answers 401 to a request that queued too long.
      for (const status of [401, 502, 503, 504]) {
        const error = yield* fetchWith("fly-relay", new Response("", { status })).pipe(Effect.flip);
        expect(error.mode).toBe("fly-relay");
        expect(error.status).toBe(status);

        const passed = yield* fetchWith("fly-relay", new Response("", { status, ...relayed }));
        expect(passed.status).toBe(status);
        const direct = yield* fetchWith("direct", new Response("", { status }));
        expect(direct.status).toBe(status);
      }
    }),
  );

  it.effect("sends directly to upstream when provider policy selects direct", () =>
    Effect.gen(function* () {
      const urls: Array<string> = [];

      const transportLayer = makeEgressTransportLayer({
        flyShimOrigin: "https://iris-egress.fly.dev",
        sharedSecret: TEST_SECRET,
        resolveMode: () => Effect.succeed("direct"),
        fetcher: async (input) => {
          const url =
            typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
          urls.push(url);
          return new Response('{"data":[]}', { status: 200 });
        },
      }).pipe(Layer.provide(macLayer));

      const response = yield* Effect.gen(function* () {
        const transport = yield* EgressTransport;
        return yield* transport.fetch(
          "openrouter",
          new Request("https://openrouter.ai/api/v1/models", { method: "GET" }),
        );
      }).pipe(Effect.provide(transportLayer));

      expect(response.status).toBe(200);
      expect(urls).toEqual(["https://openrouter.ai/api/v1/models"]);
    }),
  );
});
