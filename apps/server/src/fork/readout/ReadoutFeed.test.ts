import { assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@lathe/contracts/baseSchemas";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as PayloadSigner from "../../auth/PayloadSigner.ts";
import * as ReadoutFeed from "./ReadoutFeed.ts";

const THREAD = ThreadId.make("mcp:0570c5e1-thread");
const OTHER = ThreadId.make("thread-other");

const feed = (secret: number) =>
  PayloadSigner.fromSecret(new Uint8Array(32).fill(secret)).pipe(
    Effect.map(ReadoutFeed.fromSigner),
  );

const withMac = <A, E>(effect: Effect.Effect<A, E, Mac.Mac>) =>
  effect.pipe(Effect.provide(Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))));

describe("ReadoutFeed", () => {
  it.effect("verifies a token back to the thread it was issued for", () =>
    withMac(
      Effect.gen(function* () {
        const readoutFeed = yield* feed(1);
        const token = yield* readoutFeed.token(THREAD);
        assert.strictEqual(yield* readoutFeed.verify(token), THREAD);
      }),
    ),
  );

  it.effect("rejects a token moved to another thread, a forged one, and garbage", () =>
    withMac(
      Effect.gen(function* () {
        const readoutFeed = yield* feed(1);
        const [, signature] = (yield* readoutFeed.token(THREAD)).split(".");
        const moved = `${Buffer.from(OTHER).toString("base64url")}.${signature}`;
        const forged = yield* (yield* feed(2)).token(THREAD);
        assert.isUndefined(yield* readoutFeed.verify(moved));
        assert.isUndefined(yield* readoutFeed.verify(forged));
        assert.isUndefined(yield* readoutFeed.verify(""));
        assert.isUndefined(yield* readoutFeed.verify("no-dot"));
        assert.isUndefined(yield* readoutFeed.verify(".sig"));
      }),
    ),
  );

  it.effect("signs a payload no other signer of the same key would produce", () =>
    withMac(
      Effect.gen(function* () {
        const signer = yield* PayloadSigner.fromSecret(new Uint8Array(32).fill(1));
        const [, signature] = (yield* ReadoutFeed.fromSigner(signer).token(THREAD)).split(".");
        assert.isFalse(yield* signer.verify(THREAD, signature!));
      }),
    ),
  );
});
