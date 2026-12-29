/**
 * Fork: readouts. Credentials for the process feed, which lets a process an agent starts post
 * readouts to its thread over HTTP. A token names one thread and grants nothing else, so it can
 * sit in every agent process's environment where the thread's MCP credential cannot.
 */
import { ThreadId } from "@lathe/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";

import * as PayloadSigner from "../../auth/PayloadSigner.ts";
import type * as ServerSecretStore from "../../auth/ServerSecretStore.ts";

export const READOUT_FEED_PATH = "/api/readouts";

export interface ReadoutFeedShape {
  readonly token: (threadId: ThreadId) => Effect.Effect<string>;
  /** The thread a token was issued for, or undefined for any token this server did not sign. */
  readonly verify: (
    token: string,
  ) => Effect.Effect<ThreadId | undefined, ServerSecretStore.SecretStoreError>;
}

export class ReadoutFeed extends Context.Service<ReadoutFeed, ReadoutFeedShape>()(
  "lathe/fork/readout/ReadoutFeed",
) {}

// The prefix keeps a feed signature from ever matching another use of the key.
const signedPayload = (threadId: string) => `readout-feed:v1:${threadId}`;

export const fromSigner = (
  signer: PayloadSigner.PayloadSigner<ServerSecretStore.SecretStoreError>,
) =>
  ReadoutFeed.of({
    token: Effect.fn("ReadoutFeed.token")(function* (threadId) {
      const signature = yield* signer.sign(signedPayload(threadId)).pipe(Effect.orDie);
      return `${Base64Url.encode(new TextEncoder().encode(threadId))}.${signature}`;
    }),
    verify: Effect.fn("ReadoutFeed.verify")(function* (token) {
      const [encodedThread, signature, ...rest] = token.split(".");
      if (!encodedThread || !signature || rest.length > 0) return undefined;
      const decoded = Base64Url.decode(encodedThread);
      if (Result.isFailure(decoded)) return undefined;
      const threadId = new TextDecoder().decode(decoded.success);
      const valid = yield* signer.verify(signedPayload(threadId), signature);
      return valid ? ThreadId.make(threadId) : undefined;
    }),
  });

export const layer = Layer.effect(
  ReadoutFeed,
  PayloadSigner.make("readout-feed-signing-key").pipe(Effect.map(fromSigner)),
);
