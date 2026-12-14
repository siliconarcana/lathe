import * as Schema from "effect/Schema";
import { ProviderInstanceId } from "./providerInstance.ts";

export const CONNECT_CONVERSATION_PATH = "/api/connect/apps/v1/conversation";
export const CONNECT_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const ConnectAppKey = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_.:-]{1,160}$/));
const text = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(12000));
export const ConnectAppRequest = Schema.Struct({
  key: ConnectAppKey,
  reviewCommands: Schema.optional(Schema.Boolean),
  reviewFiles: Schema.optional(Schema.Boolean),
  target: Schema.optional(
    Schema.Struct({ instanceId: ProviderInstanceId, model: Schema.NonEmptyString }),
  ),
  command: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("observe") }),
    Schema.Struct({
      kind: Schema.Literal("reviews"),
      keys: Schema.NonEmptyArray(ConnectAppKey).check(Schema.isMaxLength(100)),
    }),
    Schema.Struct({
      kind: Schema.Literal("queue"),
      messageId: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
      decision: Schema.Literals(["start", "remove"]),
      text,
    }),
    Schema.Struct({
      kind: Schema.Literal("file-change"),
      requestId: Schema.NonEmptyString,
      digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
      decision: Schema.Literals(["accept", "cancel"]),
    }),
    Schema.Struct({
      kind: Schema.Literal("command"),
      requestId: Schema.NonEmptyString,
      decision: Schema.Literals(["accept", "cancel"]),
    }),
    Schema.Struct({
      kind: Schema.Literal("launch"),
      title: Schema.NonEmptyString.check(Schema.isMaxLength(160)),
      text,
      image: Schema.NullOr(
        Schema.Struct({
          mimeType: Schema.Literals(["image/png", "image/jpeg"]),
          data: Schema.String.check(Schema.isMaxLength(4 * Math.ceil(CONNECT_MAX_IMAGE_BYTES / 3))),
        }),
      ),
    }),
    Schema.Struct({
      kind: Schema.Literal("message"),
      id: ConnectAppKey,
      mode: Schema.Literals(["queue", "steer"]),
      text,
    }),
    Schema.Struct({
      kind: Schema.Literal("answer"),
      id: ConnectAppKey,
      requestId: Schema.NonEmptyString,
      text,
    }),
  ]),
});
