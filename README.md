# Converse

Converse is a React/Vite social app with an Express API and a local SQLite database.

## Run locally

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env`. The app can use optional Google/Apple OAuth, passkeys (Face ID, Touch ID, Windows Hello or a device PIN), OpenAI image generation, and Replicate video generation. Configure the corresponding server-side variables below to enable each provider. Groq chat uses `GROQ_API_KEY`; the default `GROQ_MODEL` is `openai/gpt-oss-120b`.
3. Start the app and API together with `npm run dev`.

The development command waits for the API health endpoint before starting Vite, preventing sign-in requests from racing API startup. For API-only work, `npm run dev:server` is still available. The Vite development server proxies `/api` requests to `127.0.0.1:3001`. The API creates `backend/data/converse.sqlite` automatically. Set `DATABASE_PATH` to change its location. In production, `npm start` serves the built frontend and API from the same origin. Build first with `npm run build`, set `NODE_ENV=production`, and use HTTPS.

### Try it on a phone on your local network

For a temporary preview on a phone connected to your trusted home Wi-Fi or your own hotspot:

1. Stop the existing development app in its terminal with **Ctrl+C** (and stop any separate API-only terminal too).
2. Start both app and API with `npm run dev:phone`. This exposes the Vite frontend on your local network; the development API remains bound to this computer.
3. In PowerShell, find your computer's Wi-Fi address with `Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254*' } | Select-Object -ExpandProperty IPAddress`.
4. On your phone, open `http://<computer-ip>:5174` (for example, `http://192.168.1.20:5174`). Keep the computer and phone on the same network and keep the computer awake.
5. On iPhone, use Safari's **Share → Add to Home Screen**. On Android, use Chrome's **⋮ → Add to Home screen**.

This local HTTP preview is only for a trusted private network; it is not a public website or a secure production PWA. Some phone browser features, including camera access and full PWA installation, require HTTPS and may not work on a local HTTP address. For a reliable installation that works away from your Wi-Fi, deploy the app to an HTTPS host after production storage and database migration are complete. Do not use this preview on public Wi-Fi.

If Windows cannot connect to the preview, check that your Wi-Fi profile is **Private** only when it is your own trusted network, and allow Node.js through Windows Firewall on private networks if prompted. Do not open firewall access on public networks.

## Publish on Render

The root `render.yaml` defines a no-cost demo/beta web service only: the free web instance can sleep and has limited compute, Supabase Free can pause after inactivity and does not include automatic backups, and free Upstash has command/storage limits. This setup is not suitable for dependable production or sensitive public use. Production startup requires PostgreSQL, shared Upstash rate limiting, Supabase Storage, and an HTTPS origin, so it refuses to fall back to local SQLite or process-local counters. Do not enter real payment, identity, or other sensitive user data into a free-tier demo. Upgrade services and test backup/restore before treating the app as production.

The Supabase project selected for this beta was verified to have zero public tables before setup. The checked-in schema has now been applied there: it contains 54 public tables, all with RLS enabled, and the required non-user seed rows. The private `converse-media` bucket is also created with an 8 MB object limit and the supported media MIME types. Do not rerun the initial schema migration on this initialized project. To continue the free demo setup, create an Upstash Redis database and connect the GitHub repository to Render using its Blueprint flow. Render will prompt for the database URL, Supabase project reference/URL/service-role key, and Upstash URL/token; the HTTPS `PUBLIC_ORIGIN` is populated from the generated Render service URL. Keep secrets out of Git and chat. Optional paid features remain unavailable unless separately configured with real provider credentials and verified in provider sandboxes.

### Supabase free-beta migration status

`backend/app.js` selects the asynchronous PostgreSQL adapter when `DATABASE_URL` is configured; SQLite remains the local-development default. The PostgreSQL adapter includes SQLite-query compatibility translation, and unit tests cover the adapter and schema, but this repository has not been verified against a live PostgreSQL deployment. Production startup requires `DATABASE_URL`, the matching `SUPABASE_PROJECT_REF`, an exact HTTPS `PUBLIC_ORIGIN`, both Upstash Redis credentials, and all three Supabase Storage settings. New media uploads are stored under owner-scoped paths and returned as short-lived signed URLs. Existing base64 media copied from SQLite is not automatically externalized; plan and test a separate media migration before relying on Storage for historical uploads. The checked-in migration is schema-only and defines 54 public tables with row-level security; it is for a new, empty project only. The previously used Supabase project was reported to have 53 tables, so inspect and reconcile that project's schema before connecting or migrating data. Do not rerun the initial schema migration against an initialized project. **Do not invite public users until PostgreSQL end-to-end testing, migration verification, backup/restore testing, account-deletion testing on the deployed service, and production privacy/terms/support information are complete.** Keep using local SQLite for development. Do not paste Supabase passwords, service-role keys, or database URLs into chat or source control; configure secrets locally and in the eventual host's secret manager only. Check the current Supabase dashboard for free-plan storage and inactivity limits before beta deployment.

The schema command is intentionally opt-in. For a new, empty project, verify the target and only then run `node scripts/migrate-postgres.js --apply`; it applies all DDL in one transaction. Configure `DATABASE_URL` and `SUPABASE_PROJECT_REF` in the local environment first. Do not apply this initial migration to a project that already contains application tables.

Set `DATABASE_URL`, `SUPABASE_PROJECT_REF`, and the three Storage settings only in your ignored local `.env` file; the migration tools check the database host/user against that project reference before connecting. `node scripts/migrate-sqlite-data.js --apply --confirm-target` creates a consistent temporary SQLite backup, checks that the PostgreSQL application tables contain no existing account data (apart from the schema's default seed rows), copies data within one transaction, verifies row counts, and removes the temporary backup. It never deletes or modifies the original SQLite database. Run it only after verifying that the configured URL is for the intended new Supabase project. Add `--externalize-media` to upload historical base64 media to the configured Storage bucket during the copy; uploads use deterministic owner-scoped keys so failed runs can be retried. The target database must be empty, and the existing SQLite source is left unchanged.

For Google/Apple login, register the matching callback URLs shown above using the deployed `PUBLIC_ORIGIN`. OAuth buttons report unavailable until provider credentials are configured. Do not put secret values in frontend variables or source control.

The site has a Progressive Web App manifest and symbol-only mobile home-screen icons for browser installation on supported HTTPS origins. This repository does not contain Android/iOS native projects, app-store signing configuration, or mobile store billing. A PWA/web deployment is not a Google Play or Apple App Store release. Native releases require separate platform projects, store accounts, signing assets, privacy disclosures, and device testing.

Profile settings toggles are stored per account and private profiles are filtered from profile lookup, search, and the feed unless the viewer follows them; blocks also hide profile data. Settings are available from the user's Profile page, and Creator Studio is available from Settings. Account deletion requires the signed-in user to enter their username, removes authored posts/messages and account credentials, and anonymizes the retained account key for linked payment, payout, and moderation records. Deletion is blocked while a paid verification subscription is scheduled to renew or unresolved financial actions remain. This retention behavior must be described in the published privacy policy. Martin AI conversations, titles, and text messages are stored per account and can be reopened, renamed, or deleted; its header shows the profile image and offers conversation and shared-link history. Chat backgrounds, sent/received bubble colours, and bubble shapes persist in account preferences and are shared by direct, group, and Martin AI chats. The composer includes original CSS filters and browser-rendered slideshow templates; these are original variations, not TikTok's proprietary effects or templates. Group conversations and reusable user-uploaded post sounds are persisted server-side; group membership and message access are checked on every request. The Create control opens a Reel, photo, or write-up flow, supports in-browser camera capture where the browser grants permission, and can render a short slideshow from selected photos as WebM. Reel uploads and generated template files are limited to 3.5 MB because media is currently stored in the database; supported recording/export formats and camera permissions vary by browser. Filters are stored with posts; template exports render their selected effects into the resulting video. Music is limited to user-provided audio the uploader confirms they have rights to share; no commercial music catalogue is bundled. Stories are available from Chats. Notifications, calls, password recovery, and AI media retention are not implemented as production backend features. OAuth, passkeys, and generated media require provider setup and should be tested on the deployed HTTPS origin. Before inviting the public, publish counsel-reviewed privacy/terms/support information, configure backups, and run end-to-end testing on the deployed service.

## API

All social endpoints require the `converse_session` HttpOnly cookie issued by signup/login. Passwords are scrypt-hashed; session tokens are random, stored as hashes, and expire after one day or 30 days depending on “Remember me”.

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/signup` | Create an account (`identifier`, `password`, `name`, optional `dateOfBirth`, `gender`, `location`, and `rememberMe`) |
| `POST` | `/api/auth/login` | Sign in (`identifier`, `password`, optional `rememberMe`) |
| `GET` | `/api/auth/me` | Get the current user |
| `POST` | `/api/auth/logout` | Revoke the current session |
| `GET` | `/api/auth/providers` | Check configured Google and Apple sign-in providers |
| `GET` | `/api/auth/google` / `/api/auth/apple` | Start provider sign-in |
| `POST` | `/api/auth/passkeys/registration/options` and `/verify` | Enroll a passkey for the signed-in account |
| `POST` | `/api/auth/passkeys/authentication/options` and `/verify` | Sign in using a passkey |
| `GET` / `DELETE` | `/api/auth/passkeys` / `/api/auth/passkeys/:credentialId` | List or remove the signed-in user's passkeys |
| `GET` / `PUT` | `/api/users/me` | Read/update the current profile |
| `DELETE` | `/api/users/me` | Delete account content and credentials; requires exact username confirmation and may be blocked by an active subscription or unresolved financial action |
| `GET` / `PUT` | `/api/users/me/preferences` | Read/update validated per-account settings |
| `GET` | `/api/users/me/posts` | List all posts authored by the current user |
| `GET` | `/api/users/search?q=...` | Search accounts |
| `GET` | `/api/users/:username` | Read a public profile or a private profile summary; private posts are visible only to approved followers |
| `POST` / `DELETE` | `/api/users/:userId/follow` | Follow/unfollow public accounts or request/cancel a follow to a private account |
| `GET` | `/api/users/me/follow-requests` | List pending requests to follow the signed-in user |
| `POST` / `DELETE` | `/api/users/me/follow-requests/:followerId/accept` / `:followerId` | Approve or reject a follow request |
| `POST` / `DELETE` | `/api/users/:userId/block` | Block/unblock; blocks are enforced for direct messages |
| `GET` | `/api/users/:userId/followers` | List followers |
| `GET` | `/api/users/:userId/following` | List followed accounts |
| `GET` | `/api/feed` | Read a cursor-paginated feed |
| `POST` | `/api/posts` | Create a post |
| `GET` / `PATCH` / `DELETE` | `/api/posts/:postId` | Read, edit, or delete a post |
| `POST` / `DELETE` | `/api/posts/:postId/likes` | Like/unlike a post |
| `POST` / `DELETE` | `/api/posts/:postId/bookmarks` | Save/unsave a post |
| `POST` / `DELETE` | `/api/posts/:postId/reposts` | Repost/remove a repost |
| `GET` / `POST` | `/api/posts/:postId/comments` | List/add comments |
| `DELETE` | `/api/comments/:commentId` | Delete your own comment |
| `GET` | `/api/search?q=...` | Search visible profiles and posts/media, hashtags in post captions, and groups the signed-in user belongs to |
| `GET` / `POST` | `/api/conversations` | List/start direct conversations (`userId` to start) |
| `GET` / `POST` | `/api/conversations/:conversationId/messages` | List/send messages |
| `PATCH` / `DELETE` | `/api/conversations/:conversationId/messages/:messageId` | Edit/delete your own message |
| `POST` | `/api/conversations/:conversationId/messages/:messageId/votes` | Vote on a message poll |
| `POST` | `/api/chat` | Server-side Groq chat proxy (`system`, `messages`, optional `max_tokens`) |
| `GET` / `POST` | `/api/ai/conversations` | List or create the signed-in user's Martin AI conversations |
| `GET` / `POST` | `/api/ai/conversations/:conversationId/messages` | Read or save text messages and one attached image per user message in an owned AI conversation |
| `PATCH` / `DELETE` | `/api/ai/conversations/:conversationId` | Rename or delete an owned AI conversation |
| `GET` / `POST` | `/api/groups` | List groups for the signed-in user or create a group |
| `GET` / `POST` | `/api/groups/:groupId/messages` | Read or send messages in a group the user belongs to |
| `GET` | `/api/groups/:groupId/members` | List members of a group the user belongs to |
| `POST` | `/api/groups/:groupId/members` | Add a member (group administrators only) |
| `DELETE` | `/api/groups/:groupId/members/:userId` | Leave a group or remove a member (administrator only) |
| `DELETE` | `/api/groups/:groupId` | Delete a group (creator only) |

Authenticated social writes are rate limited per account: a shared 60-requests/minute bucket covers follows, post creation, likes, bookmarks, and reposts; comments are limited to 30/minute; direct messages to 60/minute; and media-bearing posts to 10/minute.

To share rate-limit counters between instances, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` on every API instance. All API and creator limits use namespaced atomic counters in the shared Upstash database. If neither setting is present, the app uses the built-in in-memory store and is **not suitable for multi-instance deployment**; configuring only one of the two settings fails startup.

| `POST` | `/api/media/generate` | Generate an image with OpenAI or start video generation with Replicate (`kind`, `prompt`); video returns a job while processing |
| `GET` | `/api/media/generate/jobs/:jobId` | Check the signed-in user's Replicate video job status |
| `GET` | `/api/creator/status` / `/api/creator/analytics` | Read eligibility, provider configuration, validated video analytics, and funded reward totals |
| `POST` | `/api/creator/applications` | Submit a creator monetization application |
| `POST` | `/api/creator/videos/:postId/view/start` and `/view/:sessionId/complete` | Start/complete a server-timed qualified-view session |
| `POST` | `/api/creator/videos/:postId/share` | Record a signed-in user's video share |
| `GET` / `POST` | `/api/creator/live` | Discover broadcasts / request a LiveKit broadcast token |
| `POST` | `/api/creator/live/:id/join`, `/heartbeat`, `/leave`, `/end`, `/comments`, `/like`, `/gifts`, `/report` | Join and interact with a LiveKit broadcast; viewer and comment records are server-side |
| `GET` | `/api/creator/wallet` | Read virtual coin balance, gift catalog, withdrawal threshold, and payout history |
| `POST` | `/api/creator/wallet/gift-orders` | Start Paystack gift-coin checkout; coins are credited only by a signed, matching payment webhook |
| `POST` | `/api/creator/wallet/withdrawals` | Reserve confirmed earnings and request a Paystack bank transfer |
| `POST` | `/api/creator/paystack/webhook` | Verify signed Paystack payment, transfer, and refund events |
| `GET` | `/api/verification` | Read backend-derived badge status, paid-pass status, and private applications |
| `POST` | `/api/verification/applications`, `/api/verification/checkout`, `/api/verification/subscription/cancel` | Submit a private review application, begin a paid pass, or cancel an active pass |
| `GET` / `POST` | `/api/admin/verifications`, `/api/admin/verifications/:applicationId/review`, `/api/admin/verifications/users/:userId/revoke` | Review applications and revoke verification (administrator only) |
| `GET` | `/api/promotions/config`, `/api/promotions/campaigns` | Read promotion terms and creator campaign analytics |
| `POST` | `/api/promotions/campaigns` | Create a paid promotion campaign and start checkout |
| `GET` | `/api/promotions/feed` | Read eligible sponsored delivery |
| `POST` | `/api/promotions/campaigns/:campaignId/views/:deliveryId/start` and `/complete` | Record a server-timed paid view separately from organic views |
| `PUT` | `/api/admin/promotions/config` | Configure budgets, pricing, taxes, durations, and audiences |
| `GET` / `POST` | `/api/admin/promotions/campaigns`, `/api/admin/promotions/campaigns/:campaignId/review` | Review paid campaigns and request a provider refund when rejecting |
| `GET` | `/api/admin/creator/overview`, `/reports`, `/withdrawals` | Authorized administrator summary and reconciliation reports |
| `GET` | `/api/admin/creator/applications` | List creator applications for authorized review |
| `PUT` / `POST` | `/api/admin/creator/settings`, `/applications/:id/review`, `/revenue`, `/revenue/:fundId/allocate` | Authorized creator program review and revenue-backed reward administration |
| `POST` | `/api/admin/users/:userId/age-verification` | Record/revoke adult-age verification with an audit reference |

Posts and comments support text and bounded image/video attachment payloads; messages persist supported attachment payloads. Martin AI conversations can store one attached image per user message, but the configured text model cannot inspect image contents. Posts may reference user-uploaded audio as reusable sound when the uploader confirms they have the rights to use it; this attestation is not a licensing check and does not provide a music catalogue or independently verify rights. Groups currently allow up to 100 members and are rate-limited; this is a prototype resource/abuse limit, not an unlimited-scale group service. Message and comment deletion can be scoped to the current user with `?scope=me`; otherwise delete is author-only. Media is stored in SQLite for this prototype, so production uploads should use object storage instead. Date of birth, gender, and location are optional signup fields; they are returned only to the signed-in account, not public profile endpoints. A self-reported date of birth is not age verification. An authorized administrator must record independent verification through `/api/admin/users/:userId/age-verification`; the API stores a non-sensitive review reference, not identity documents. Once set, a user's DOB cannot be edited through the ordinary profile endpoint.

Withdrawal submissions require a JSON request and an exact `Origin` match to the configured `PUBLIC_ORIGIN`. Production withdrawals require an HTTPS public origin. Browser form submissions and cross-origin requests are rejected before any payout reservation or provider call.

Direct-message blocks are server-enforced. Once either participant blocks the other, new conversations and message sends/poll votes are denied; the blocked account cannot read the thread, while the blocker can still open it to unblock the other account. The chat's block/unblock action persists through the API.

OAuth and media generation remain disabled until provider credentials are configured on the server. Set `PUBLIC_ORIGIN` to the exact public origin (scheme and host only, no trailing path). Register these callback URLs with the providers:

- Google: `${PUBLIC_ORIGIN}/api/auth/google/callback`; set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
- Apple: `${PUBLIC_ORIGIN}/api/auth/apple/callback`; set `APPLE_CLIENT_ID` (the Apple Services ID), `APPLE_TEAM_ID`, `APPLE_KEY_ID`, and `APPLE_PRIVATE_KEY` (PEM; newlines may be written as `\n`).
- Passkeys use `PUBLIC_ORIGIN` for relying-party verification when configured. In development, the browser origin is used so Vite's API proxy does not substitute its backend host. HTTPS is required in production; local development on localhost is supported. Users must sign in once with a password and register a passkey in Profile before biometric/passkey sign-in can work.
- Image generation prefers Cloudflare Workers AI (`CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`) when both are configured; otherwise it uses OpenAI (`OPENAI_API_KEY`). Cloudflare Workers AI currently includes a free allowance of 10,000 Neurons per account per day; requests stop when the allowance or rate limits are reached. Creating a Cloudflare account and server-side API token is required, and the allowance is not unlimited. See [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) and the [FLUX.1 schnell model](https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/). Keep the token private and only configure it on the server.
- Replicate video generation uses `REPLICATE_API_TOKEN` and `REPLICATE_VIDEO_MODEL` (an available `owner/model` that accepts a `prompt` input and returns a video URL).

When Cloudflare Workers AI is configured, it is used for in-app image generation before OpenAI, helping avoid OpenAI image quota and billing; its free daily allocation and provider limits still apply. If it is not configured, image generation uses OpenAI and may incur charges. Video generation through Replicate may also incur charges. For external free-tier alternatives, use Microsoft [Bing Image Creator](https://www.bing.com/images/create/ai-image-generator) for images and the [Bing mobile app](https://bingapp.microsoft.com/bing) for Video Creator. Sign-in, availability, and creation limits apply and may change. These external tools are not connected to the app API: download the generated media and upload it to Converse yourself.

To enable the in-app Cloudflare option, open the Cloudflare dashboard's Workers AI page, choose **Use REST API**, create a Workers AI API token, and copy the account ID. Set those values as `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in the server's `.env` (or deployment environment), then restart/redeploy the API. Do not put the token in frontend variables or send it in chat. On Cloudflare's Free plan, requests stop after the daily free allocation; on a Paid plan, excess usage may be billed. When Cloudflare is configured, the app does not silently fall back to OpenAI if Workers AI is unavailable.

The app persists accounts, posts, likes, comments, follows, direct messages, and creator/LIVE records through the API. LiveKit camera/microphone publishing and viewing are enabled only when the service is configured. Stories, notifications, calls, password recovery, and some settings remain local/demo behavior. Video media is still stored in SQLite as bounded data URLs; no object-storage upload progress workflow is implemented.

## Branding, downloads, verification, and promotions

- The app and splash use the symbol-only `public/brand-mark.png` on a pure black background. The supplied logo reference was not modified.
- Download actions for supported images and videos export a copy with a black footer containing the original post author's mark and username. Video exports use browser canvas capture and `MediaRecorder`, preserve the available audio track, and prefer MP4 when supported (otherwise WebM); browser support, media CORS headers, and mobile Safari limitations can prevent export. This has not been verified on every device or with every uploaded codec. The in-player end card and its subtle sound only trigger on the video's native `ended` event and provide replay.
- Verification status is derived by the API, not a client badge toggle. The configured creator (`APP_CREATOR_USER_ID`) receives the orange creator badge. Paid verification is a monthly Paystack subscription that remains active only through a provider-confirmed paid period; cancellation disables future renewal but retains the badge until the current paid period ends. Identity/business applications are private moderation records with names, statements, and optional business URLs; there is no identity-document storage or third-party identity-check provider, so approval must follow an actual off-platform review.
- Paid promotions use a server-configured SQLite pricing record, signed Paystack payment confirmation, review before delivery, and separate paid impressions/views from organic metrics. Promoted delivery honors privacy and block filters and is labeled sponsored. Rejection requests a full Paystack refund; the signed refund webhook records the outcome. Refund API/network ambiguity still requires merchant reconciliation.
- To enable paid verification, create a monthly Paystack plan and configure its matching minor-unit amount/currency using `VERIFICATION_PAYSTACK_PLAN_CODE`, `VERIFICATION_MONTHLY_PRICE_MINOR`, `PAYSTACK_CURRENCY`, `PAYSTACK_SECRET_KEY`, and `PAYSTACK_CALLBACK_URL` on the server. Configure Paystack's webhook URL as `${PUBLIC_ORIGIN}/api/creator/paystack/webhook` and enable signed `charge.success`, `charge.failed`, `subscription.create`, `subscription.not_renew`, `subscription.disable`, `invoice.update`, `invoice.payment_failed`, and `refund.processed` events. Keep the secret server-side; provider cancellation tokens are encrypted at rest using a key derived from that secret. No payment or badge is simulated when the provider or plan is unavailable. Before offering external checkout in mobile app stores, implement the required store-compliant in-app purchase flow.

## Creator rewards, LIVE, gifts, and payouts

Creator Studio is available from Settings. Basic social use remains free. These paid/provider-dependent features are **not ready for production until each external service is configured, approved, funded, and tested in its sandbox**:

- **LIVE streaming:** Configure `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` from a LiveKit project. A LiveKit account/project, network egress capacity, and production cost monitoring are required. Browser camera/microphone permissions are requested when a creator starts; the client connects directly to LiveKit, not through the Converse API server. LIVE discovery is backed by active server broadcast records. Comments and gifts are persisted and polled from the API; no push notification or sub-second comment delivery is provided.
- **Paystack gift purchases:** Configure an approved Paystack merchant account, `PAYSTACK_SECRET_KEY`, `GIFT_COIN_PRICE_KOBO` (minor currency units **per coin**), `PAYSTACK_CURRENCY=NGN`, and `PAYSTACK_CALLBACK_URL`. Configure the Paystack webhook URL as `${PUBLIC_ORIGIN}/api/creator/paystack/webhook`, enable the appropriate webhook events, and keep the secret server-side. The backend checks the webhook HMAC, reference, amount, and currency before crediting virtual coins. Purchases and gift sends require an adult DOB plus an administrator-recorded independent age verification; external age-assurance is not integrated. Coins are virtual, are not cash, and **sending a gift currently does not create creator cash earnings**. Refund/reversal handling and app-store in-app purchase compliance are not implemented; do not sell gift coins to mobile-store users until the required billing flow is added.
- **Creator withdrawals:** Paystack transfers are restricted to NGN/Nigerian bank details and require `PAYSTACK_TRANSFER_ENABLED=true`, verified creator approval, an eligible adult account, sufficient confirmed ledger funds, and a funded/approved Paystack transfer balance. Accounts with any pre-existing confirmed `video_reward` ledger entries are also blocked from withdrawals until you have reconciled those balances and explicitly set `CREATOR_REWARD_BALANCES_RECONCILED=true`; leave it false otherwise. Set `MIN_WITHDRAWAL_MINOR` in kobo (default `100000`, ₦1,000). Creator transfer requests are reserved before provider calls. An ambiguous provider response remains `under_review` with funds reserved until it is reconciled; only a verified Paystack webhook can mark it completed. Configure webhook signing and reconcile failures/reversals before enabling transfers. Bank account numbers are not persisted, but are sent to Paystack during a payout request. The UI states that Converse does not deduct a platform fee; bank/provider charges may apply.
- **Creator video rewards:** View sessions are recorded, but elapsed time alone cannot verify playback. Completions are therefore marked `playback_unverified`, never qualify for view-based rewards, and the creator-revenue allocation endpoint returns `503` until a fraud-resistant playback signal is implemented. Do not promise or allocate earnings from video views while this hold is active. Existing confirmed `video_reward` ledger entries are not automatically reclassified; reconcile them before enabling transfers. Once trusted qualification is implemented, default eligibility is 30 days' account age, 1,000 followers, 10,000 qualified views, age 18+, approved identity review, and compliant community status. These thresholds are configurable in the creator settings API. Revenue recording still requires an administrator, a unique external reference, and an evidence note; only record real, collected revenue and eligible costs. There is no automated ad-network revenue reconciliation and no fixed pay-per-view promise.
- **Administrator access:** Set `ADMIN_USER_IDS` to a comma-separated list of user IDs, not usernames. A signed-in user can obtain their own ID from `/api/auth/me`. Protect this configuration and administrator sessions carefully; administrator settings and finance operations are audited. The approval form requires a verification method and audit reference, but identity verification still requires a genuine off-platform check; an admin flag alone is not a KYC provider.
- **Paid content promotion** is a separate advertising workflow and does not promise views or inflate organic engagement. Configure the payment and moderation workflow in the preceding section before enabling it for users. It is not creator-reward revenue and campaign spend does not create creator earnings.
- **Ads outside user-funded promotions, affiliate revenue, gift-to-cash conversion, operating-cost/profit accounting, comprehensive automatic fraud detection, appeal handling, and a complete admin moderation console are not integrated.** The app must not display or book earnings from these sources until real providers, reconciliation evidence, and compliant funding/workflows are added. Ad-network analytics remain disabled.

Run `npm test` for backend API tests and `npm run build` for the frontend production build. Before any real payout/gift use, test signatures, duplicate webhooks, provider timeouts, reversals, authorization, and balance reconciliation in Paystack's sandbox and review applicable local laws, tax, privacy, age, and app-store billing requirements.
