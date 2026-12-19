import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The active shell index stays covering. Read just the starred ids alongside it.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE INDEX IF NOT EXISTS lathe_threads_starred_idx
    ON orchestration_v2_projection_threads(thread_id)
    WHERE deleted_at IS NULL AND archived_at IS NULL
      AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.starred') END = 1
  `;
});
