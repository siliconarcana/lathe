# Lathe Connect setup

Deployment and client configuration for Lathe Connect. See [Lathe Connect](../internals/06_lathe-connect.md) for trust boundaries and [infra/relay/README.md](../../infra/relay/README.md#deployment) for relay provisioning.

## Public application configuration

Lathe Connect is disabled in a fresh clone. Copy `.env.example` to `.env` for production, or set these public identifiers in `.env` / `.env.local` (process env > `.env.local` > `.env`):

```dotenv
LATHE_CLERK_PUBLISHABLE_KEY=<publishable key>
LATHE_CLERK_JWT_TEMPLATE=<JWT template name>
LATHE_CLERK_CLI_OAUTH_CLIENT_ID=<public OAuth application client ID>
LATHE_RELAY_URL=https://relay.example.com
```

`CLERK_SECRET_KEY` belongs only in relay secrets, never in client config. Client and bundled-server builds embed these values at build time; EAS preview/production environments need the publishable key, JWT template, and relay URL.

## Clerk setup

### CLI OAuth application

Create a public OAuth application in Clerk (authorization code + PKCE):

1. Redirect URI: `http://127.0.0.1:34338/callback`
2. Scopes: `openid`, `profile`, `email`, `offline_access`
3. Enable **Device authorization grant** (required for headless/SSH login; Clerk enables it per account on request).
4. Set `LATHE_CLERK_CLI_OAUTH_CLIENT_ID` to its public client ID.

### JWT template

Create a Clerk JWT template named `lathe-connect` with `{ "aud": "lathe-connect" }`. Set `LATHE_CLERK_JWT_TEMPLATE=lathe-connect` on clients and `CLERK_JWT_AUDIENCE=lathe-connect` on the relay.

### Desktop OAuth redirects

Enable Clerk's Native API, add `lathe-dev://app/` and `lathe://app/` to the SSO redirect allowlist, and add `lathe-dev://app` and `lathe://app` to `allowed_origins` via `PATCH https://api.clerk.com/v1/instance` (preserving existing entries).

### Android native sign-in redirects

In Clerk **Native applications > Allowlist for mobile SSO redirect**, allow each variant's callback:

| Variant     | Callback                                     |
| ----------- | -------------------------------------------- |
| Development | `clerk://us.ainslies.lathe.dev.callback`     |
| Preview     | `clerk://us.ainslies.lathe.preview.callback` |
| Production  | `clerk://us.ainslies.lathe.callback`         |

### Restricting sign-ups

Use Clerk's allowlist or Restricted mode for new sign-ups (an enabled empty allowlist blocks all sign-ups). Ban the account in Clerk to revoke existing sessions.

### Account deletion webhook

Under Clerk **Webhooks**, add an endpoint at `https://<relay domain>/v1/webhooks/clerk` subscribed to `user.deleted`, and set its signing secret as `CLERK_WEBHOOK_SIGNING_SECRET` on the relay. Deleting a user in Clerk then records the deletion, and the relay's five-minute cron tears down their managed tunnels and deletes their relay rows, retrying until a pass succeeds after the user's relay tokens have expired. Each deletion is a row in `relay_account_deletions`: pending while `completed_at` is null (`attempts` climbing means it keeps failing), then kept as the record of which account was deleted and when. Before restoring the relay database from a backup, export `relay_account_deletions`: the backup may predate some requests. After the restore, insert the exported rows that are missing, then set `completed_at` back to null on every row so the restored data is deleted again. Without the secret the route answers 404.

Each deletion whose `user.deleted` event carries the user's primary email address gets a notice once it completes, saying the account's data will be gone within 30 days. The address is kept in `notify_email` only until then. The relay sends through Cloudflare Email Sending from `noreply@mail.<RELAY_API_ZONE_NAME>`. The `prod` stage creates that sending subdomain, and every other stage sends from it, so those stages can send only after `prod` has deployed it. A notice that keeps failing is retried on each sweep and given up after a day; `notify_email` is cleared either way.

## Android FCM push setup

The relay sends Android push notifications directly via FCM HTTP v1 (no Expo Push account required):

1. Register each Android package (`us.ainslies.lathe.{dev,preview}` / `us.ainslies.lathe`) in Firebase and download `google-services.json`.
2. Pass `LATHE_ANDROID_GOOGLE_SERVICES_FILE=/abs/path/google-services.json` when prebuilding/building locally or as an EAS file variable (available to fingerprint generation as well).
3. Enable the FCM API and store the Firebase service-account JSON only in the relay's `FCM_SERVICE_ACCOUNT` secret (never in EAS app env or the repo). Set `APNS_ENABLED=false` for an Android-only relay stage.
4. For local smoke/watch verification without deploying a relay, use `vp run push:android:smoke` and `vp run push:android:watch` from `infra/relay`.

## Desktop passkeys

For a signed macOS build (`com.lathetools.lathe`):

1. Create an explicit macOS App ID with **Associated Domains** and a matching distribution provisioning profile.
2. In Clerk Native API settings, add an iOS app with the same Apple Team ID and bundle ID, and verify `https://<frontend-api>/.well-known/apple-app-site-association` includes `<TEAM_ID>.com.lathetools.lathe`.
3. Configure signing per [Apple signing and notarization](./03_release.md#apple-signing-and-notarization-macos). Local signed builds use `LATHE_APPLE_TEAM_ID`, `LATHE_MACOS_PROVISIONING_PROFILE`, and optionally `LATHE_CLERK_PASSKEY_RP_DOMAINS`. Bump the build version after changing Associated Domains so macOS refreshes cached Shared Web Credentials.

Unsigned `dev:desktop` cannot exercise passkeys. For renderer HMR with passkeys, launch an installed signed build against `vp run dev:web`:

```sh
VITE_DEV_SERVER_URL=http://127.0.0.1:5733 LATHE_PORT=13773 \
  "/Applications/T3 Code (Alpha).app/Contents/MacOS/T3 Code (Alpha)"
```

## Application grant for the Teeming pilot

Connect supplies the environment's managed HTTPS hostname. Teeming calls the environment there. Lathe runs the thread on the selected project and provider, including an Iris route if configured. Application credentials are independent of browser sessions and device pairing.

1. Use a dedicated test environment and a project with a Git origin. Verify the chosen provider instance and model in Lathe, including any routing and billing rules. For a zero-cost trial choose the local replay provider. On the running host, run `lathe connect status --json` with the same `--base-dir` as the server. Check that `reachability.status` is `reachable` and use `managedOrigin` as Teeming's HTTPS origin. The relay URL is shared across hosts. A publish-only link cannot receive application calls.
2. Generate a random 32-byte application token encoded as unpadded base64url. Give the token only to the Teeming API secret store. Hash the UTF-8 token string with SHA-256 and encode the digest as unpadded base64url.
3. Create a private `connect-app.json` in the server's base directory, outside the repository. Use the actual project and instance IDs. Start with only `observe` and grant the additional operations when ready.

```json
{
  "app": "teeming",
  "casePrefix": "staging:",
  "tokenHash": "<digest>",
  "projectId": "<project id>",
  "instanceId": "<provider instance id>",
  "model": "<approved model>",
  "baseRef": "origin/main",
  "permissions": ["observe", "launch", "interact"]
}
```

The API at `POST /api/connect/apps/v1/conversation` authenticates this grant on each request. Observation is required for every command. Launch creates an isolated worktree and an approval-required thread. Interact covers queued messages, supported live steering and simple live questions. Approvals stay in Lathe. Native participants should expect the application to see their conversation text, the proposed plan and linked reviews.

The app name, project and case key identify the conversation. The grant restricts all operations to case keys starting with its stage prefix. Use a separate environment for each trust boundary.

When the same people administer both stages and may see both sets of threads in Lathe, the file can instead contain a JSON array of grants. Give each stage its own random token, project and prefix, such as `staging:` and `prod:`. The host rejects the whole file for repeated token hashes or duplicate combinations of app, project and prefix. The grants limit application calls. Native clients on this host share access to its projects.

Replace the file atomically. Rotating a token hash preserves case links. Removing one entry revokes that grant on the next request. Removing the file revokes all grants. Neither action stops existing work or deletes history. To retire the integration, also remove the secret from the Teeming API and review any active threads.
