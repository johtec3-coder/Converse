# Production configuration and scale limits

## Bounded Render deployment

`render.production.yaml` is a separate, paid Render blueprint for an initial
single-region deployment. It uses one paid 2-CPU/4-GB web-service instance
(Render plan ID `2c-4g`) in Oregon and the existing PostgreSQL, Supabase
Storage, and Upstash Redis integrations.
The existing `render.yaml` remains the free beta blueprint.

Select `render.production.yaml` as the Blueprint file when creating the
production service. Confirm that Oregon is appropriate for the database and
users before creating resources. The blueprint does not provision PostgreSQL,
Supabase Storage, or Redis; enter their credentials in Render's protected
environment settings. It intentionally contains no secret values.

This is not a high-availability or billion-user configuration. One web
instance in one region has no app-layer failover. The blueprint is only a
bounded first deployment, and its monthly cost must be confirmed in Render
before deployment. `npm run preflight` validates required settings, but it does
not prove that the database, storage, Redis, or provider credentials work.

Before serving public users, apply the required migrations to the intended
database, verify PostgreSQL and storage access, test account deletion, exercise
backup restoration, configure legal/support information, and run live
end-to-end tests. Do not migrate an initialized database by rerunning the
initial schema.

## Billion-MAU target

The current application is not designed or load-tested for one billion monthly
active users or multi-region high availability. It runs a single Express
application, uses one configured PostgreSQL connection target, and depends on
external Redis and object-storage services. Raising the Render instance size
or adding replicas alone would not establish capacity: database contention,
media bandwidth, cache behavior, provider quotas, and failure recovery would
remain limiting factors.

A credible design for that target requires workload and service-level
requirements before provider sizing. At minimum, establish regional user
distribution, peak concurrent sessions and requests, read/write mix, media
uploads and playback bandwidth, retention, availability target, recovery time
and point objectives, and an approved infrastructure budget.

The architecture work should then proceed in gated stages:

1. **Measure and bound the current product.** Define launch SLOs and a
   representative traffic model. Add metrics, tracing, structured logs,
   resource limits, and repeatable load tests before estimating capacity.
2. **Separate delivery from application compute.** Serve the frontend and
   cacheable media through a global CDN. Keep APIs stateless and deploy them
   behind regional traffic management with health-based failover.
3. **Move expensive work off request paths.** Add durable queues and worker
   pools for media processing, notifications, and provider calls. Define
   retries, idempotency, dead-letter handling, and per-account quotas.
4. **Redesign data access for scale and failure.** The current single-target
   PostgreSQL adapter is not a sharded or multi-region data layer. Design
   account-keyed partitioning, connection pooling, read paths, backup/restore,
   and regional failover; preserve explicit consistency rules for writes.
5. **Make cache and rate-limit behavior regional.** Define which limits can be
   enforced locally and which require global coordination. Test behavior
   during Redis, network, and region failures rather than assuming a shared
   counter has global availability.
6. **Validate each stage with realistic load and failure tests.** Increase
   traffic only after measured latency, error rate, database saturation,
   storage egress, provider quotas, and recovery meet the agreed SLOs.

These are design requirements, not a claim that a particular provider
configuration can serve one billion users. The high-scale architecture,
regional data strategy, provider selection, costs, and capacity remain
unvalidated until the missing workload, budget, and regional requirements are
defined and tested.
