import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";

import { describe, expect, it } from "@effect/vitest";
import { IRIS_EGRESS_RELAYED_HEADER, signEgressRequest } from "@lathe/iris-core/egress/hmac";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { createEgressServer, EGRESS_REPLAY_WINDOW_MS } from "./server.ts";

const macLayer = Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));
const TEST_SECRET = "iris-egress-test-secret-0123456789";
const FIXED_NOW_MS = 1_765_465_200_000;

interface CapturedUpstream {
  readonly url: string;
  readonly method: string | undefined;
  readonly headers: Headers;
  readonly body: string;
}

const startTestServer = (
  onFetch?: (captured: CapturedUpstream) => Response,
  nowMs: number = FIXED_NOW_MS,
) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const captured: Array<CapturedUpstream> = [];
      const server = createEgressServer({
        secret: TEST_SECRET,
        requestLimit: 60,
        now: () => nowMs,
        fetcher: async (url, init) => {
          const body = init.body ? await new Response(init.body).text() : "";
          const entry: CapturedUpstream = {
            url,
            method: init.method,
            headers: new Headers(init.headers),
            body,
          };
          captured.push(entry);
          if (onFetch) return onFetch(entry);
          return new Response("ok", { status: 200 });
        },
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address() as NodeNet.AddressInfo;
      return {
        server,
        captured,
        baseUrl: `http://127.0.0.1:${address.port}`,
      };
    }),
    ({ server }) =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            server.close(() => resolve());
          }),
      ),
  );

describe("@lathe/iris-egress shim", () => {
  it.effect("reports its memory and the requests in progress on /healthz", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let finish = () => undefined as void;
        const { baseUrl } = yield* startTestServer(
          () =>
            new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  controller.enqueue(new Uint8Array([1]));
                  finish = () => controller.close();
                },
              }),
            ),
        );
        const health = () => Effect.promise(async () => (await fetch(`${baseUrl}/healthz`)).json());

        const idle = yield* health();
        expect(idle).toMatchObject({ ok: true, requests: 0, requestLimit: 60 });
        expect(idle.memoryFreeBytes).toBeGreaterThan(0);
        expect(idle.memoryTotalBytes).toBeGreaterThan(idle.memoryFreeBytes);
        expect(idle.startedAt).toBeLessThanOrEqual(FIXED_NOW_MS);

        const headers = yield* signEgressRequest({
          method: "GET",
          target: "https://api.anthropic.com/v1/models",
          secret: Redacted.make(TEST_SECRET),
          timestampMs: FIXED_NOW_MS,
        });
        const streaming = yield* Effect.promise(() =>
          fetch(`${baseUrl}/relay`, { method: "POST", headers }),
        );
        expect((yield* health()).requests).toBe(1);
        finish();
        yield* Effect.promise(() => streaming.arrayBuffer());
        expect((yield* health()).requests).toBe(0);
      }),
    ).pipe(Effect.provide(macLayer)),
  );

  it.effect("forwards HMAC-signed streaming requests and strips proxy headers", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { baseUrl, captured } = yield* startTestServer(() => {
          const encoder = new TextEncoder();
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode("event: message_start\ndata: {}\n\n"));
              controller.enqueue(encoder.encode("event: message_stop\ndata: {}\n\n"));
              controller.close();
            },
          });
          return new Response(stream, {
            status: 200,
            headers: {
              "content-type": "text/event-stream",
              "x-upstream-quota": "0.25",
            },
          });
        });

        const target = "https://chatgpt.com/backend-api/codex/responses";
        const signedHeaders = yield* signEgressRequest({
          method: "POST",
          target,
          secret: Redacted.make(TEST_SECRET),
          timestampMs: FIXED_NOW_MS,
        });

        const res = yield* Effect.promise(() =>
          fetch(`${baseUrl}/relay`, {
            method: "POST",
            headers: {
              ...signedHeaders,
              authorization: "Bearer upstream-token",
              "content-type": "application/json",
              "cf-connecting-ip": "203.0.113.10",
              "fly-region": "iad",
              traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
            },
            body: JSON.stringify({ model: "gpt-5.4", stream: true }),
          }),
        );

        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toBe("text/event-stream");
        expect(res.headers.get("x-upstream-quota")).toBe("0.25");
        expect(res.headers.get(IRIS_EGRESS_RELAYED_HEADER)).toBe("1");
        const sseBody = yield* Effect.promise(() => res.text());
        expect(sseBody).toContain("event: message_start");
        expect(sseBody).toContain("event: message_stop");

        expect(captured).toHaveLength(1);
        const upstream = captured[0]!;
        expect(upstream.url).toBe(target);
        expect(upstream.method).toBe("POST");
        expect(upstream.body).toBe('{"model":"gpt-5.4","stream":true}');
        expect(upstream.headers.get("authorization")).toBe("Bearer upstream-token");
        expect(upstream.headers.get("x-iris-egress-sig")).toBeNull();
        expect(upstream.headers.get("cf-connecting-ip")).toBeNull();
        expect(upstream.headers.get("fly-region")).toBeNull();
        expect(upstream.headers.get("traceparent")).toBeNull();
      }),
    ).pipe(Effect.provide(macLayer)),
  );

  it.effect("rejects replay-window skew, bad HMAC, and non-allowlisted hosts", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { baseUrl, captured } = yield* startTestServer();
        const target = "https://api.anthropic.com/v1/messages";

        const staleHeaders = yield* signEgressRequest({
          method: "POST",
          target,
          secret: Redacted.make(TEST_SECRET),
          timestampMs: FIXED_NOW_MS - EGRESS_REPLAY_WINDOW_MS - 1_000,
        });
        const staleRes = yield* Effect.promise(() =>
          fetch(`${baseUrl}/relay`, { method: "POST", headers: staleHeaders }),
        );
        expect(staleRes.status).toBe(401);
        expect(staleRes.headers.get(IRIS_EGRESS_RELAYED_HEADER)).toBeNull();

        const validHeaders = yield* signEgressRequest({
          method: "POST",
          target,
          secret: Redacted.make(TEST_SECRET),
          timestampMs: FIXED_NOW_MS,
        });
        const tamperedRes = yield* Effect.promise(() =>
          fetch(`${baseUrl}/relay`, {
            method: "POST",
            headers: {
              ...validHeaders,
              "x-iris-egress-sig": "0".repeat(64),
            },
          }),
        );
        expect(tamperedRes.status).toBe(401);

        const disallowedRes = yield* Effect.promise(() =>
          fetch(`${baseUrl}/relay`, {
            method: "POST",
            headers: {
              ...validHeaders,
              "x-iris-egress-target": "https://evil.example.com/v1/messages",
            },
          }),
        );
        expect(disallowedRes.status).toBe(403);

        const httpRes = yield* Effect.promise(() =>
          fetch(`${baseUrl}/relay`, {
            method: "POST",
            headers: {
              ...validHeaders,
              "x-iris-egress-target": "http://api.anthropic.com/v1/messages",
            },
          }),
        );
        expect(httpRes.status).toBe(403);

        expect(captured).toHaveLength(0);
      }),
    ).pipe(Effect.provide(macLayer)),
  );
});

// Keep NodeHttp referenced for typecheck parity when server.ts returns NodeHttp.Server.
export type TestServer = NodeHttp.Server;
