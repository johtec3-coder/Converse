import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { SignJWT } from "jose";

const fail = (status, message) => {
  const error = new Error(message);
  error.status = status;
  throw error;
};

const now = () => Date.now();

async function persistMedia(db, value, ownerId) {
  return db.mediaStorage ? db.mediaStorage.persist(value, ownerId) : value;
}

async function resolveMedia(db, value) {
  return db.mediaStorage ? db.mediaStorage.resolve(value) : value;
}

function ageInYears(dateOfBirth, timestamp = now()) {
  if (!dateOfBirth) return null;
  const birth = new Date(`${dateOfBirth}T00:00:00.000Z`);
  if (Number.isNaN(birth.getTime())) return null;
  const current = new Date(timestamp);
  let age = current.getUTCFullYear() - birth.getUTCFullYear();
  if (current.getUTCMonth() < birth.getUTCMonth() ||
    (current.getUTCMonth() === birth.getUTCMonth() && current.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age;
}

function requireAdult(user, action) {
  const age = ageInYears(user.date_of_birth);
  if (age === null || age < 18 || !user.age_verified_at) {
    fail(403, `Verified adult age is required to ${action}. Self-reported date of birth is not sufficient.`);
  }
}

function requireWithdrawalOrigin(req) {
  if (req.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    fail(415, "Withdrawal requests must use application/json.");
  }
  const origin = req.get("origin");
  const configuredOrigin = process.env.PUBLIC_ORIGIN?.trim();
  if (!configuredOrigin) fail(503, "Withdrawal requests require PUBLIC_ORIGIN to be configured.");
  if (!origin) fail(403, "Withdrawal request origin could not be verified.");
  let requestUrl;
  let trustedUrl;
  try {
    requestUrl = new URL(origin);
    trustedUrl = new URL(configuredOrigin);
  } catch {
    fail(403, "Withdrawal request origin could not be verified.");
  }
  if (requestUrl.origin !== origin || requestUrl.origin !== trustedUrl.origin) {
    fail(403, "Withdrawal requests must come from the configured Converse origin.");
  }
  if (process.env.NODE_ENV === "production" && trustedUrl.protocol !== "https:") {
    fail(503, "Production withdrawals require an HTTPS public origin.");
  }
}

async function requireLiveInteraction(db, broadcast, userId) {
  if (await db.prepare("SELECT 1 FROM account_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)")
    .get(userId, broadcast.user_id, broadcast.user_id, userId)) {
    fail(403, "This LIVE interaction is not available to your account.");
  }
  if (userId !== broadcast.user_id) {
    const joined = await db.prepare(`
      SELECT 1 FROM live_viewer_sessions
      WHERE broadcast_id = ? AND user_id = ? AND left_at IS NULL AND last_seen_at >= ?
    `).get(broadcast.id, userId, now() - 90_000);
    if (!joined) fail(403, "Join the LIVE broadcast before interacting.");
  }
}

function isAdmin(userId) {
  const ids = (process.env.ADMIN_USER_IDS || "").split(",").map((id) => id.trim()).filter(Boolean);
  return ids.includes(userId);
}

async function audit(db, adminId, action, entityType, entityId, details = {}) {
  await db.prepare(`
    INSERT INTO monetization_audit_log (id, admin_id, action, entity_type, entity_id, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(),
    adminId,
    action,
    entityType,
    entityId,
    JSON.stringify(details),
    now()
  );
}

async function eligibility(db, user) {
  const settings = await db.prepare("SELECT * FROM creator_settings WHERE id = 1").get();
  const followers = (await db.prepare("SELECT COUNT(*) AS count FROM follows WHERE followed_id = ?").get(user.id)).count;
  const qualifiedViews = (await db.prepare(`
    SELECT COUNT(*) AS count FROM video_view_sessions v
    JOIN posts p ON p.id = v.post_id
    WHERE p.user_id = ? AND v.qualified = 1
  `).get(user.id)).count;
  const application = await db.prepare("SELECT * FROM creator_applications WHERE user_id = ?").get(user.id);
  const reasons = [];
  const accountAgeDays = Math.floor((now() - user.created_at) / 86_400_000);
  const age = ageInYears(user.date_of_birth);
  if (accountAgeDays < settings.min_account_age_days) reasons.push(`Account must be at least ${settings.min_account_age_days} days old.`);
  if (followers < settings.min_followers) reasons.push(`At least ${settings.min_followers} followers are required.`);
  if (qualifiedViews < settings.min_qualified_views) reasons.push(`At least ${settings.min_qualified_views} qualified video views are required.`);
  if (age === null || age < 18) reasons.push("A verified date of birth showing age 18 or older is required.");
  if (!application || application.identity_status !== "verified") reasons.push("Identity verification must be completed and approved.");
  if (!application || application.community_status !== "compliant") reasons.push("Community-guidelines review must be approved.");
  if (application?.status === "rejected") reasons.push(application.review_reason || "The application was rejected.");
  if (application?.status === "suspended") reasons.push(application.review_reason || "Creator monetization is suspended.");
  return {
    eligible: reasons.length === 0 && application?.status === "approved",
    status: application?.status || "not_applied",
    identityStatus: application?.identity_status || "unverified",
    communityStatus: application?.community_status || "review",
    reasons: application?.status === "approved" && reasons.length === 0 ? [] : reasons,
    accountAgeDays,
    followers,
    qualifiedViews,
    settings,
  };
}

function liveProviderReady() {
  const liveUrl = process.env.LIVEKIT_URL?.trim();
  if (!liveUrl || !process.env.LIVEKIT_API_KEY?.trim() || !process.env.LIVEKIT_API_SECRET?.trim()) return false;
  try {
    return new URL(liveUrl).protocol === "wss:";
  } catch {
    return false;
  }
}

function paystackReady() {
  return Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
}

function verificationTokenKey() {
  if (!paystackReady()) fail(503, "Payment provider credentials are not configured.");
  return createHash("sha256").update(`${process.env.PAYSTACK_SECRET_KEY.trim()}:verification-subscription-token`).digest();
}

function protectVerificationToken(token) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", verificationTokenKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".");
}

function revealVerificationToken(value) {
  if (!value) return null;
  const [ivValue, tagValue, encryptedValue] = value.split(".");
  if (!ivValue || !tagValue || !encryptedValue) return null;
  const decipher = createDecipheriv("aes-256-gcm", verificationTokenKey(), Buffer.from(ivValue, "base64url"));
  decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(encryptedValue, "base64url")), decipher.final()]).toString("utf8");
}

async function verificationAudit(db, userId, action, details = {}, providerReference = null) {
  await db.prepare(`
    INSERT INTO verification_audit_log (id, user_id, action, provider_reference, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(),
    userId,
    action,
    providerReference,
    JSON.stringify(details),
    now()
  );
}

function providerSubscriptionCode(data) {
  return data?.subscription?.subscription_code || data?.subscription_code || null;
}

function providerTimestamp(value, fallback) {
  if (typeof value === "number" && Number.isFinite(value)) return value < 1_000_000_000_000 ? value * 1000 : value;
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const numeric = Number(value);
    return numeric < 1_000_000_000_000 ? numeric * 1000 : numeric;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

async function recordVerificationRenewal(db, data) {
  const reference = data?.reference || data?.transaction_reference || data?.transaction?.reference;
  const code = providerSubscriptionCode(data);
  const amount = Number(data?.amount ?? data?.transaction?.amount);
  const currency = data?.currency || data?.transaction?.currency;
  const configuredAmount = Number(process.env.VERIFICATION_MONTHLY_PRICE_MINOR);
  const configuredCurrency = process.env.PAYSTACK_CURRENCY?.trim() || "NGN";
  if (typeof reference !== "string" || !code || amount !== configuredAmount || currency !== configuredCurrency) return false;
  const subscription = await db.prepare(`
    SELECT * FROM verification_subscriptions WHERE provider_code = ? AND status = 'active'
  `).get(code);
  if (!subscription || (await db.prepare("SELECT 1 FROM verification_renewals WHERE reference = ?").get(reference))) return false;
  const paidAt = now();
  const periodStart = providerTimestamp(data?.period_start, Math.max(paidAt, subscription.expires_at));
  const periodEnd = providerTimestamp(data?.period_end, periodStart + 30 * 86_400_000);
  if (periodEnd <= subscription.expires_at) return false;
  const applyRenewal = db.transaction(async () => {
    const inserted = await db.prepare(`
      INSERT OR IGNORE INTO verification_renewals (reference, subscription_id, amount_minor, currency, paid_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(reference, subscription.id, amount, currency, paidAt);
    if (!inserted.changes) return false;
    await db.prepare("UPDATE verification_subscriptions SET expires_at = ?, renewal_failed_at = NULL WHERE id = ? AND status = 'active'")
      .run(periodEnd, subscription.id);
    await verificationAudit(
      db,
      subscription.user_id,
      "subscription_renewed",
      { expiresAt: periodEnd },
      reference
    );
    return true;
  });
  return await applyRenewal();
}

async function expireStaleLiveBroadcasts(db, timestamp = now()) {
  const staleBefore = timestamp - 90_000;
  const endStale = db.transaction(async () => {
    await db.prepare(`
      UPDATE live_broadcasts SET status = 'ended', ended_at = ?
      WHERE status = 'live' AND NOT EXISTS (
        SELECT 1 FROM live_viewer_sessions host
        WHERE host.broadcast_id = live_broadcasts.id
          AND host.user_id = live_broadcasts.user_id
          AND host.left_at IS NULL AND host.last_seen_at >= ?
      )
    `).run(timestamp, staleBefore);
    await db.prepare(`
      UPDATE live_viewer_sessions SET left_at = ?
      WHERE left_at IS NULL AND last_seen_at < ?
    `).run(timestamp, staleBefore);
  });
  await endStale();
}

async function paystack(path, body) {
  const response = await fetch(`https://api.paystack.co${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY.trim()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.status !== true) {
    const error = new Error("Payment provider could not complete the request.");
    error.providerStatus = response.status;
    throw error;
  }
  return result.data;
}

async function moneyFromLedger(db, userId, status) {
  return (await db.prepare(`
    SELECT COALESCE(SUM(amount_minor), 0) AS amount
    FROM creator_cash_ledger WHERE user_id = ? AND currency = 'NGN' AND status IN (${status})
  `).get(userId)).amount;
}

async function legacyRewardBalancesReconciled(db, userId) {
  const legacyRewards = await db.prepare(`
    SELECT 1 FROM creator_cash_ledger
    WHERE user_id = ? AND kind = 'video_reward' AND status = 'confirmed'
    LIMIT 1
  `).get(userId);
  return !legacyRewards || process.env.CREATOR_REWARD_BALANCES_RECONCILED === "true";
}

function createLiveToken(user, roomName, canPublish) {
  const apiKey = process.env.LIVEKIT_API_KEY.trim();
  const secret = new TextEncoder().encode(process.env.LIVEKIT_API_SECRET.trim());
  const issuedAt = Math.floor(now() / 1000);
  return new SignJWT({
    video: {
      roomJoin: true,
      room: roomName,
      canPublish,
      canSubscribe: true,
      canPublishData: true,
    },
    name: user.display_name,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: apiKey })
    .setIssuer(apiKey)
    .setSubject(user.id)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + 60 * 60)
    .sign(secret);
}

export function registerCreatorRoutes(app, db, {
  broadcastLiveEvent = () => {},
  canViewUser,
  createRateLimiter = (_name, options) => rateLimit(options),
} = {}) {
  const requireAdmin = (req, _res, next) => {
    if (!isAdmin(req.user.id)) return next(Object.assign(new Error("Administrator access is required."), { status: 403 }));
    next();
  };
  const adminRateLimit = createRateLimiter("creator-admin", { windowMs: 15 * 60_000, limit: 60, standardHeaders: true, legacyHeaders: false });
  const checkoutRateLimit = createRateLimiter("creator-checkout", { windowMs: 60 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false });
  const withdrawalRateLimit = createRateLimiter("creator-withdrawal", { windowMs: 60 * 60_000, limit: 3, standardHeaders: true, legacyHeaders: false });
  const liveInteractionRateLimit = createRateLimiter("creator-live", { windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false });
  const promotionRateLimit = createRateLimiter("creator-promotion", { windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false });

  app.get("/api/verification", async (req, res) => {
    const payment = await db.prepare(`
      SELECT status, amount_minor AS amountMinor, currency, created_at AS createdAt, paid_at AS paidAt,
        authorization_url AS authorizationUrl
      FROM verification_payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 1
    `).get(req.user.id);
    const subscription = await db.prepare(`
      SELECT CASE WHEN status = 'active' AND expires_at <= ? THEN 'expired' ELSE status END AS status,
        starts_at AS startsAt, expires_at AS expiresAt, cancelled_at AS cancelledAt,
        cancel_at_period_end AS cancelAtPeriodEnd, renewal_failed_at AS renewalFailedAt
      FROM verification_subscriptions WHERE user_id = ? ORDER BY starts_at DESC LIMIT 1
    `).get(now(), req.user.id);
    res.json({
      isAdmin: isAdmin(req.user.id),
      badge: process.env.APP_CREATOR_USER_ID?.trim() === req.user.id ? "creator" : (
        (await db.prepare("SELECT kind FROM verification_applications WHERE user_id = ? AND status = 'approved' ORDER BY CASE kind WHEN 'identity' THEN 0 ELSE 1 END LIMIT 1").get(req.user.id))?.kind ||
        (subscription?.status === "active" && subscription.expiresAt > now() ? "paid" : null)
      ),
      applications: await db.prepare(`
        SELECT id, kind, status, applicant_name AS applicantName, organization_name AS organizationName,
          website, statement, review_notes AS reviewNotes, created_at AS createdAt, reviewed_at AS reviewedAt
        FROM verification_applications WHERE user_id = ? ORDER BY created_at DESC LIMIT 20
      `).all(req.user.id),
      subscription: subscription || null,
      payment: payment || null,
      paidVerification: {
        configured: paystackReady() && Number.isSafeInteger(Number(process.env.VERIFICATION_MONTHLY_PRICE_MINOR)) &&
          Number(process.env.VERIFICATION_MONTHLY_PRICE_MINOR) > 0 && Boolean(process.env.PAYSTACK_CALLBACK_URL?.trim()) &&
          Boolean(process.env.VERIFICATION_PAYSTACK_PLAN_CODE?.trim()),
        amountMinor: Number(process.env.VERIFICATION_MONTHLY_PRICE_MINOR) || null,
        currency: process.env.PAYSTACK_CURRENCY?.trim() || "NGN",
        billingPeriod: "monthly",
        renewalTerms: "Billed monthly through Paystack until cancelled. Cancellation stops future renewals; the badge stays active through the paid period.",
      },
    });
  });

  app.post("/api/verification/applications", async (req, res) => {
    const kind = req.body?.kind;
    if (!["identity", "business"].includes(kind)) fail(400, "Choose identity or business verification.");
    const applicantName = typeof req.body?.applicantName === "string" ? req.body.applicantName.trim() : "";
    const organizationName = typeof req.body?.organizationName === "string" ? req.body.organizationName.trim() : "";
    const website = typeof req.body?.website === "string" ? req.body.website.trim() : "";
    const statement = typeof req.body?.statement === "string" ? req.body.statement.trim() : "";
    if (!applicantName || applicantName.length > 120) fail(400, "Applicant name must be between 1 and 120 characters.");
    if (kind === "business" && (!organizationName || organizationName.length > 160)) fail(400, "Business name must be between 1 and 160 characters.");
    if (website) {
      let parsed;
      try { parsed = new URL(website); } catch { fail(400, "Enter a valid public HTTPS website."); }
      if (parsed.protocol !== "https:") fail(400, "Business websites must use HTTPS.");
    }
    if (statement.length > 2000) fail(400, "The application statement cannot exceed 2,000 characters.");
    const existing = await db.prepare("SELECT id FROM verification_applications WHERE user_id = ? AND kind = ? AND status IN ('pending','approved','suspended') LIMIT 1")
      .get(req.user.id, kind);
    if (existing) fail(409, "An application for this verification type is already active.");
    const id = randomUUID();
    await db.prepare(`
      INSERT INTO verification_applications
        (id, user_id, kind, applicant_name, organization_name, website, statement, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      req.user.id,
      kind,
      applicantName,
      organizationName,
      website,
      statement,
      now()
    );
      await verificationAudit(db, req.user.id, "application_submitted", { kind, applicationId: id });
    res.status(201).json({ application: { id, kind, status: "pending" }, message: "Application submitted for moderator review." });
  });

  app.post("/api/verification/checkout", checkoutRateLimit, async (req, res) => {
    const amount = Number(process.env.VERIFICATION_MONTHLY_PRICE_MINOR);
    const currency = process.env.PAYSTACK_CURRENCY?.trim() || "NGN";
    const callbackUrl = process.env.PAYSTACK_CALLBACK_URL?.trim();
    const planCode = process.env.VERIFICATION_PAYSTACK_PLAN_CODE?.trim();
    if (!paystackReady() || !Number.isSafeInteger(amount) || amount < 1 || !callbackUrl || !planCode) {
      fail(503, "Paid verification is unavailable until Paystack, its callback URL, a monthly verification plan, and matching pricing are configured.");
    }
    const email = typeof req.user.identifier === "string" && req.user.identifier.includes("@") ? req.user.identifier : null;
    if (!email) fail(400, "An email address is required for payment.");
    const timestamp = now();
    if (await db.prepare("SELECT 1 FROM verification_subscriptions WHERE user_id = ? AND status = 'active' AND expires_at > ? LIMIT 1").get(req.user.id, timestamp)) {
      fail(409, "An active verification subscription already exists.");
    }
    const pendingPayment = await db.prepare(`
      SELECT id, reference, amount_minor AS amountMinor, currency, authorization_url AS authorizationUrl
      FROM verification_payments WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1
    `).get(req.user.id);
    if (pendingPayment?.authorizationUrl) {
      return res.status(200).json({ ...pendingPayment, status: "pending", billingPeriod: "monthly" });
    }
    if (pendingPayment) {
      fail(409, "A verification checkout is already being initialized. Please retry shortly or contact support.");
    }
    const id = randomUUID();
    const reference = `conv_verify_${id.replaceAll("-", "")}`;
    await db.prepare(`
      INSERT INTO verification_payments (id, user_id, reference, amount_minor, currency, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, req.user.id, reference, amount, currency, now());
    try {
      const checkout = await paystack("/transaction/initialize", {
        email, currency, reference, plan: planCode, callback_url: callbackUrl,
        metadata: { paymentId: id, userId: req.user.id, type: "verification_monthly_subscription" },
      });
      if (typeof checkout.authorization_url !== "string" || !checkout.authorization_url) {
        await db.prepare("UPDATE verification_payments SET status = 'failed' WHERE id = ? AND status = 'pending'").run(id);
        fail(502, "Paystack did not return a secure checkout URL. No badge was granted.");
      }
      await db.prepare("UPDATE verification_payments SET authorization_url = ? WHERE id = ? AND status = 'pending'")
        .run(checkout.authorization_url, id);
      res.status(201).json({
        paymentId: id, reference, authorizationUrl: checkout.authorization_url, status: "pending",
        amountMinor: amount, currency, billingPeriod: "monthly",
      });
    } catch {
      await db.prepare("UPDATE verification_payments SET status = 'failed' WHERE id = ? AND status = 'pending'").run(id);
      fail(502, "Could not start verification payment. No badge was granted.");
    }
  });

  app.post("/api/verification/subscription/cancel", async (req, res) => {
    const subscription = await db.prepare(`
      SELECT * FROM verification_subscriptions
      WHERE user_id = ? AND status = 'active' AND expires_at > ? ORDER BY starts_at DESC LIMIT 1
    `).get(req.user.id, now());
    if (!subscription) fail(404, "No active paid verification period was found.");
    if (subscription.cancel_at_period_end) {
      return res.json({ status: "active", cancelAtPeriodEnd: true, effectiveAt: subscription.expires_at });
    }
    if (subscription.provider_code && !subscription.provider_email_token) {
      fail(409, "The provider has not supplied the secure cancellation credential yet. Please try again later.");
    }
    if (subscription.provider_code) {
      try {
        const emailToken = revealVerificationToken(subscription.provider_email_token);
        if (!emailToken) fail(409, "The provider cancellation credential is unavailable. Contact support.");
        await paystack("/subscription/disable", { code: subscription.provider_code, token: emailToken });
      } catch (error) {
        if (error.status) throw error;
        fail(502, "Paystack could not confirm cancellation. Your subscription was not changed.");
      }
    }
    const cancelledAt = now();
    await db.prepare("UPDATE verification_subscriptions SET cancel_at_period_end = 1, cancelled_at = ? WHERE id = ? AND status = 'active'")
      .run(cancelledAt, subscription.id);
    await verificationAudit(
      db,
      req.user.id,
      "subscription_cancellation_scheduled",
      { effectiveAt: subscription.expires_at },
      subscription.provider_code
    );
    res.json({
      status: "active",
      cancelAtPeriodEnd: true,
      effectiveAt: subscription.expires_at,
      renewalTerms: "Renewal is disabled. Your paid verification badge remains active until the current period ends.",
    });
  });

  app.get("/api/admin/verifications", requireAdmin, adminRateLimit, async (req, res) => {
    const status = typeof req.query.status === "string" && ["pending", "approved", "rejected", "suspended", "revoked"].includes(req.query.status)
      ? req.query.status
      : null;
    const applications = status
      ? await db.prepare(`
        SELECT v.id, v.user_id AS userId, u.username, u.display_name AS displayName, v.kind, v.status,
          v.applicant_name AS applicantName, v.organization_name AS organizationName, v.website, v.statement,
          v.review_notes AS reviewNotes, v.created_at AS createdAt, v.reviewed_at AS reviewedAt
        FROM verification_applications v JOIN users u ON u.id = v.user_id
        WHERE v.status = ? ORDER BY v.created_at ASC LIMIT 200
      `).all(status)
      : await db.prepare(`
        SELECT v.id, v.user_id AS userId, u.username, u.display_name AS displayName, v.kind, v.status,
          v.applicant_name AS applicantName, v.organization_name AS organizationName, v.website, v.statement,
          v.review_notes AS reviewNotes, v.created_at AS createdAt, v.reviewed_at AS reviewedAt
        FROM verification_applications v JOIN users u ON u.id = v.user_id
        ORDER BY v.created_at DESC LIMIT 200
      `).all();
    res.json({ applications });
  });

  app.get("/api/admin/verifications/subscriptions", requireAdmin, adminRateLimit, async (_req, res) => {
    const subscriptions = (await db.prepare(`
      SELECT s.id, s.user_id AS userId, u.username, s.status, s.starts_at AS startsAt,
        s.expires_at AS expiresAt, s.cancelled_at AS cancelledAt,
        s.cancel_at_period_end AS cancelAtPeriodEnd
      FROM verification_subscriptions s JOIN users u ON u.id = s.user_id
      ORDER BY s.starts_at DESC LIMIT 200
    `).all()).map((subscription) => ({ ...subscription, active: subscription.status === "active" && subscription.expiresAt > now() }));
    res.json({ subscriptions });
  });

  app.post("/api/admin/verifications/users/:userId/revoke", requireAdmin, adminRateLimit, async (req, res) => {
    const kind = req.body?.kind;
    const notes = typeof req.body?.notes === "string" ? req.body.notes.trim() : "";
    if (!["paid", "identity", "business"].includes(kind)) fail(400, "Choose a verification type to revoke.");
    if (notes.length > 2000) fail(400, "Review notes cannot exceed 2,000 characters.");
    if (req.params.userId === req.user.id) fail(403, "Moderators cannot revoke their own verification.");
    const timestamp = now();
    let changed = 0;
    if (kind === "paid") {
      const paidSubscription = await db.prepare(`
        SELECT * FROM verification_subscriptions
        WHERE user_id = ? AND status = 'active' AND expires_at > ? ORDER BY starts_at DESC LIMIT 1
      `).get(req.params.userId, timestamp);
      if (paidSubscription?.provider_code) {
        const emailToken = revealVerificationToken(paidSubscription.provider_email_token);
        if (!emailToken) fail(409, "The provider cancellation credential is unavailable; paid verification was not revoked.");
        try {
          await paystack("/subscription/disable", { code: paidSubscription.provider_code, token: emailToken });
        } catch {
          fail(502, "Paystack could not confirm cancellation; paid verification was not revoked.");
        }
      }
    }
    await db.transaction(async () => {
      if (kind === "paid") {
        changed = (await db.prepare(`
          UPDATE verification_subscriptions SET status = 'revoked', cancelled_at = ?
          WHERE user_id = ? AND status = 'active' AND expires_at > ?
        `).run(timestamp, req.params.userId, timestamp)).changes;
      } else {
        changed = (await db.prepare(`
          UPDATE verification_applications SET status = 'revoked', review_notes = ?, reviewed_at = ?, reviewed_by = ?
          WHERE user_id = ? AND kind = ? AND status = 'approved'
        `).run(notes, timestamp, req.user.id, req.params.userId, kind)).changes;
      }
      if (!changed) fail(404, "No active verification of that type was found.");
      await audit(
        db,
        req.user.id,
        `verification_${kind}_revoked`,
        "user",
        req.params.userId,
        { kind, notes }
      );
      await verificationAudit(
        db,
        req.params.userId,
        `verification_${kind}_revoked`,
        { actorId: req.user.id, notes }
      );
    })();
    res.json({ revoked: true, kind, reviewedAt: timestamp });
  });

  app.post("/api/admin/verifications/:applicationId/review", requireAdmin, adminRateLimit, async (req, res) => {
    const status = req.body?.status;
    const notes = typeof req.body?.notes === "string" ? req.body.notes.trim() : "";
    if (!["approved", "rejected", "suspended", "revoked"].includes(status)) fail(400, "Choose an allowed verification review action.");
    if (notes.length > 2000) fail(400, "Review notes cannot exceed 2,000 characters.");
    const application = await db.prepare("SELECT * FROM verification_applications WHERE id = ?").get(req.params.applicationId);
    if (!application) fail(404, "Verification application not found.");
    if (application.user_id === req.user.id) fail(403, "Moderators cannot review their own verification applications.");
    if (application.status !== "pending" && !["suspended", "revoked"].includes(status)) fail(409, "Only pending applications can be approved or rejected.");
    const reviewedAt = now();
    await db.transaction(async () => {
      await db.prepare(`
        UPDATE verification_applications SET status = ?, review_notes = ?, reviewed_at = ?, reviewed_by = ?
        WHERE id = ?
      `).run(status, notes, reviewedAt, req.user.id, application.id);
      await audit(
        db,
        req.user.id,
        `verification_${status}`,
        "verification_application",
        application.id,
        {
          userId: application.user_id, kind: application.kind, notes,
        }
      );
      await verificationAudit(
        db,
        application.user_id,
        `application_${status}`,
        { actorId: req.user.id, kind: application.kind, applicationId: application.id, notes }
      );
    })();
    res.json({ application: { id: application.id, status, reviewedAt, reviewNotes: notes } });
  });

  app.get("/api/promotions/config", async (_req, res) => {
    const settings = await db.prepare("SELECT * FROM promotion_settings WHERE id = 1").get();
    res.json({
      minBudgetMinor: settings.min_budget_minor,
      maxBudgetMinor: settings.max_budget_minor,
      costPerThousandImpressionsMinor: settings.cpm_minor,
      taxBasisPoints: settings.tax_basis_points,
      currency: settings.currency,
      durationsDays: JSON.parse(settings.durations_json),
      targetingOptions: JSON.parse(settings.targeting_json),
      paymentConfigured: paystackReady() && Boolean(process.env.PAYSTACK_CALLBACK_URL?.trim()),
    });
  });

  app.put("/api/admin/promotions/config", requireAdmin, adminRateLimit, async (req, res) => {
    const minBudget = Number(req.body?.minBudgetMinor);
    const maxBudget = Number(req.body?.maxBudgetMinor);
    const cpm = Number(req.body?.costPerThousandImpressionsMinor);
    const tax = Number(req.body?.taxBasisPoints);
    const currency = typeof req.body?.currency === "string" ? req.body.currency.trim().toUpperCase() : "";
    const durations = req.body?.durationsDays;
    const targeting = req.body?.targetingOptions;
    if (!Number.isSafeInteger(minBudget) || minBudget < 1 || !Number.isSafeInteger(maxBudget) || maxBudget < minBudget || maxBudget > 1_000_000_000) {
      fail(400, "Promotion budget range is invalid.");
    }
    if (!Number.isSafeInteger(cpm) || cpm < 1 || !Number.isSafeInteger(tax) || tax < 0 || tax > 3000) fail(400, "Promotion pricing or tax settings are invalid.");
    if (!/^[A-Z]{3}$/.test(currency)) fail(400, "Currency must be a three-letter ISO currency code.");
    if (!Array.isArray(durations) || durations.length < 1 || durations.length > 10 ||
      durations.some((value) => !Number.isSafeInteger(value) || value < 1 || value > 30)) fail(400, "Choose one or more campaign durations from 1 to 30 days.");
    if (!Array.isArray(targeting) || targeting.length < 1 || targeting.length > 2 ||
      targeting.some((value) => !["everyone", "followers"].includes(value)) || new Set(targeting).size !== targeting.length) {
      fail(400, "Supported promotion audiences are everyone and followers.");
    }
    await db.prepare(`
      UPDATE promotion_settings SET min_budget_minor = ?, max_budget_minor = ?, cpm_minor = ?,
        tax_basis_points = ?, currency = ?, durations_json = ?, targeting_json = ? WHERE id = 1
    `).run(
      minBudget,
      maxBudget,
      cpm,
      tax,
      currency,
      JSON.stringify([...new Set(durations)]),
      JSON.stringify(targeting)
    );
    await audit(
      db,
      req.user.id,
      "promotion_pricing_updated",
      "promotion_settings",
      "1",
      { minBudget, maxBudget, cpm, tax, currency, durations, targeting }
    );
    res.json({ saved: true });
  });

  app.post("/api/promotions/campaigns", checkoutRateLimit, async (req, res) => {
    if (!paystackReady() || !process.env.PAYSTACK_CALLBACK_URL?.trim()) fail(503, "Promotions are unavailable until Paystack and its callback URL are configured.");
    const postId = typeof req.body?.postId === "string" ? req.body.postId : "";
    const budget = Number(req.body?.budgetMinor);
    const durationDays = Number(req.body?.durationDays);
    const audience = typeof req.body?.audience === "string" ? req.body.audience : "everyone";
    const idempotencyKey = typeof req.body?.idempotencyKey === "string" ? req.body.idempotencyKey.trim() : "";
    if (!/^[a-zA-Z0-9_-]{12,100}$/.test(idempotencyKey)) fail(400, "A valid promotion request identifier is required.");
    const duplicate = await db.prepare("SELECT id, status, authorization_url FROM sponsor_campaigns WHERE advertiser_id = ? AND idempotency_key = ?")
      .get(req.user.id, idempotencyKey);
    if (duplicate) return res.json({ campaignId: duplicate.id, status: duplicate.status, authorizationUrl: duplicate.authorization_url, duplicate: true });
    const settings = await db.prepare("SELECT * FROM promotion_settings WHERE id = 1").get();
    const durations = JSON.parse(settings.durations_json);
    const targeting = JSON.parse(settings.targeting_json);
    if (!Number.isSafeInteger(budget) || budget < settings.min_budget_minor || budget > settings.max_budget_minor) {
      fail(400, `Promotion budget must be between ${settings.min_budget_minor} and ${settings.max_budget_minor} minor currency units.`);
    }
    if (!durations.includes(durationDays) || !targeting.includes(audience)) fail(400, "Choose an available campaign duration and audience.");
    const post = await db.prepare("SELECT * FROM posts WHERE id = ? AND user_id = ?").get(postId, req.user.id);
    if (!post) fail(404, "Only your own existing posts can be promoted.");
    const media = JSON.parse(post.media_json || "[]");
    if (!media.length || !["photo", "carousel", "video"].includes(post.type)) fail(400, "Only photo, carousel, and video posts with media can be promoted.");
    if (audience === "everyone" && (await db.prepare("SELECT 1 FROM user_preferences WHERE user_id = ? AND json_extract(preferences_json, '$.private_account') = 1").get(req.user.id))) {
      fail(403, "Private accounts can only promote to their followers.");
    }
    const email = typeof req.user.identifier === "string" && req.user.identifier.includes("@") ? req.user.identifier : null;
    if (!email) fail(400, "A verified email address is required for payment.");
    const taxMinor = Math.ceil(budget * settings.tax_basis_points / 10_000);
    const totalMinor = budget + taxMinor;
    if (!Number.isSafeInteger(totalMinor)) fail(400, "Promotion payment amount is invalid.");
    const campaignId = randomUUID();
    const reference = `conv_promo_${campaignId.replaceAll("-", "")}`;
    const createdAt = now();
    await db.prepare(`
      INSERT INTO sponsor_campaigns
        (id, advertiser_id, title, placement, status, agreed_minor, currency, payment_reference,
          created_at, post_id, idempotency_key, duration_days, targeting_json, budget_minor)
      VALUES (?, ?, ?, ?, 'pending_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      campaignId,
      req.user.id,
      post.caption.slice(0, 120) || "Promoted post",
      post.type === "video" ? "video" : "post",
      totalMinor,
      settings.currency,
      reference,
      createdAt,
      post.id,
      idempotencyKey,
      durationDays,
      JSON.stringify({ audience, budgetMinor: budget, taxMinor }),
      budget
    );
    try {
      const checkout = await paystack("/transaction/initialize", {
        email, amount: totalMinor, currency: settings.currency, reference,
        callback_url: process.env.PAYSTACK_CALLBACK_URL,
        metadata: { campaignId, userId: req.user.id, type: "promotion_campaign" },
      });
      await db.prepare("UPDATE sponsor_campaigns SET authorization_url = ? WHERE id = ?").run(checkout.authorization_url, campaignId);
      res.status(201).json({
        campaignId, reference, authorizationUrl: checkout.authorization_url, status: "pending_payment",
        budgetMinor: budget, taxMinor, totalMinor, currency: settings.currency,
        estimatedImpressions: Math.floor(budget * 1000 / settings.cpm_minor), estimateType: "approximate",
        requiresReview: true,
      });
    } catch {
      await db.prepare("DELETE FROM sponsor_campaigns WHERE id = ? AND status = 'pending_payment'").run(campaignId);
      fail(502, "Could not start the promotion payment. No campaign was activated.");
    }
  });

  app.get("/api/promotions/campaigns", async (req, res) => {
    await db.prepare("UPDATE sponsor_campaigns SET status = 'completed' WHERE advertiser_id = ? AND status = 'active' AND end_at <= ?")
      .run(req.user.id, now());
    const campaigns = (await db.prepare(`
      SELECT id, post_id AS postId, title, status, agreed_minor AS totalPaidMinor, currency,
        budget_minor AS budgetMinor, duration_days AS durationDays, targeting_json AS targeting, start_at AS startAt,
        end_at AS endAt, impressions,         paid_views AS paidViews, spent_minor AS spentMinor, end_at AS endAt,
        (SELECT COUNT(*) FROM video_view_sessions v WHERE v.post_id = sponsor_campaigns.post_id AND v.qualified = 1) AS organicViews,
        (SELECT COUNT(*) FROM likes l WHERE l.post_id = sponsor_campaigns.post_id) AS organicLikes,
        (SELECT COUNT(*) FROM comments c WHERE c.post_id = sponsor_campaigns.post_id) AS organicComments,
        refund_status AS refundStatus, review_reason AS reviewReason, created_at AS createdAt
      FROM sponsor_campaigns WHERE advertiser_id = ? ORDER BY created_at DESC LIMIT 100
    `).all(req.user.id)).map((campaign) => ({
      ...campaign,
      targeting: JSON.parse(campaign.targeting || "{}"),
      remainingBudgetMinor: Math.max(0, campaign.budgetMinor - campaign.spentMinor),
      totalViews: campaign.organicViews + campaign.paidViews,
    }));
    res.json({ campaigns });
  });

  app.post("/api/promotions/campaigns/:campaignId/cancel", async (req, res) => {
    const campaign = await db.prepare("SELECT * FROM sponsor_campaigns WHERE id = ? AND advertiser_id = ?")
      .get(req.params.campaignId, req.user.id);
    if (!campaign) fail(404, "Promotion campaign not found.");
    if (!["active", "pending_review", "approved"].includes(campaign.status)) fail(409, "This campaign cannot be stopped in its current state.");
    await db.prepare("UPDATE sponsor_campaigns SET status = 'completed', end_at = ? WHERE id = ?").run(now(), campaign.id);
    res.json({ status: "completed", message: "Promotion delivery has stopped. Spent amounts are not refunded automatically." });
  });

  app.post("/api/promotions/campaigns/:campaignId/views/:deliveryId/start", promotionRateLimit, async (req, res) => {
    const delivery = await db.prepare(`
      SELECT d.id, d.started_at, c.advertiser_id, c.status, c.end_at,
        EXISTS (SELECT 1 FROM json_each(p.media_json) m WHERE json_extract(m.value, '$.isVideo') = 1) AS has_video,
        COALESCE(json_extract(pref.preferences_json, '$.private_account'), 0) AS is_private
      FROM promotion_deliveries d
      JOIN sponsor_campaigns c ON c.id = d.campaign_id
      JOIN posts p ON p.id = c.post_id
      LEFT JOIN user_preferences pref ON pref.user_id = c.advertiser_id
      WHERE d.id = ? AND d.campaign_id = ? AND d.viewer_id = ?
    `).get(req.params.deliveryId, req.params.campaignId, req.user.id);
    if (!delivery) fail(404, "Promoted playback session not found.");
    if (!delivery.has_video) fail(400, "This sponsored post does not contain a video.");
    if (!["active", "completed"].includes(delivery.status) || delivery.end_at <= now()) fail(410, "This promotion is no longer active.");
    if (await db.prepare("SELECT 1 FROM account_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)")
      .get(req.user.id, delivery.advertiser_id, delivery.advertiser_id, req.user.id)) fail(403, "This promoted post is not available to your account.");
    if (delivery.is_private && !(await db.prepare("SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?").get(req.user.id, delivery.advertiser_id))) {
      fail(403, "This private creator's promoted post is not available to your account.");
    }
    if (delivery.started_at) return res.json({ started: true, duplicate: true, minimumWatchSeconds: 3 });
    await db.prepare("UPDATE promotion_deliveries SET started_at = ? WHERE id = ? AND started_at IS NULL")
      .run(now(), delivery.id);
    res.json({ started: true, duplicate: false, minimumWatchSeconds: 3 });
  });

  app.get("/api/promotions/feed", promotionRateLimit, async (req, res) => {
    const timestamp = now();
    const day = new Date(timestamp).toISOString().slice(0, 10);
    const eligible = await db.prepare(`
      SELECT c.id AS campaign_id, c.advertiser_id, c.agreed_minor, c.duration_days, c.targeting_json,
        p.id AS post_id, p.caption, p.type, p.media_json, p.sound_json, p.tags_json, p.location, p.created_at,
        u.id AS user_id, u.username, u.display_name, u.avatar_url, u.avatar_gradient_json
      FROM sponsor_campaigns c JOIN posts p ON p.id = c.post_id JOIN users u ON u.id = c.advertiser_id
      LEFT JOIN user_preferences pref ON pref.user_id = c.advertiser_id
      WHERE c.status = 'active' AND c.start_at <= ? AND c.end_at > ? AND c.spent_minor < c.budget_minor
        AND (COALESCE(json_extract(pref.preferences_json, '$.private_account'), 0) != 1
          OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = c.advertiser_id))
        AND NOT EXISTS (SELECT 1 FROM account_blocks b
          WHERE (b.blocker_id = c.advertiser_id AND b.blocked_id = ?)
             OR (b.blocker_id = ? AND b.blocked_id = c.advertiser_id))
        AND (json_extract(c.targeting_json, '$.audience') != 'followers'
          OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = c.advertiser_id))
      ORDER BY c.start_at ASC LIMIT 5
    `).all(timestamp, timestamp, req.user.id, req.user.id, req.user.id, req.user.id);
    const campaigns = await Promise.all(eligible.map(async entry => {
      const deliveryId = randomUUID();
      const inserted = await db.prepare(`
        INSERT OR IGNORE INTO promotion_events (id, campaign_id, viewer_id, event_type, event_date, created_at)
        VALUES (?, ?, ?, 'impression', ?, ?)
      `).run(randomUUID(), entry.campaign_id, req.user.id, day, timestamp);
      if (inserted.changes) {
        const settings = await db.prepare("SELECT cpm_minor FROM promotion_settings WHERE id = 1").get();
        await db.prepare(`
          UPDATE sponsor_campaigns SET impressions = impressions + 1,
            spent_minor = MIN(budget_minor, spent_minor + ?),
            status = CASE WHEN spent_minor + ? >= budget_minor THEN 'completed' ELSE status END
          WHERE id = ? AND status = 'active'
        `).run(
          Math.max(1, Math.ceil(settings.cpm_minor / 1000)),
          Math.max(1, Math.ceil(settings.cpm_minor / 1000)),
          entry.campaign_id
        );
      }
      await db.prepare("INSERT INTO promotion_deliveries (id, campaign_id, viewer_id, delivered_at, started_at) VALUES (?, ?, ?, ?, NULL)")
        .run(deliveryId, entry.campaign_id, req.user.id, timestamp);
      return {
        id: entry.post_id,
        user: {
          id: entry.user_id,
          username: entry.username,
          name: entry.display_name,
          avatarUrl: await resolveMedia(db, entry.avatar_url),
          avatarGrad: JSON.parse(entry.avatar_gradient_json || '["#FF6A3D","#FF3D6A"]'),
          verified: process.env.APP_CREATOR_USER_ID?.trim() === entry.user_id ? "creator" : (
            (await db.prepare("SELECT kind FROM verification_applications WHERE user_id = ? AND status = 'approved' ORDER BY CASE kind WHEN 'identity' THEN 0 ELSE 1 END LIMIT 1").get(entry.user_id))?.kind ||
            ((await db.prepare("SELECT 1 FROM verification_subscriptions WHERE user_id = ? AND status = 'active' AND expires_at > ? ORDER BY expires_at DESC LIMIT 1").get(entry.user_id, timestamp)) ? "paid" : null)
          ),
        },
        caption: entry.caption,
        type: entry.type,
        media: (await resolveMedia(db, JSON.parse(entry.media_json || "[]"))).map((item) => ({ ...item, dataUrl: item.url })),
        music: await resolveMedia(db, JSON.parse(entry.sound_json || "null")),
        tags: JSON.parse(entry.tags_json || "[]"),
        location: entry.location,
        createdAt: entry.created_at,
        likes: (await db.prepare("SELECT COUNT(*) AS count FROM likes WHERE post_id = ?").get(entry.post_id)).count,
        comments: (await db.prepare("SELECT COUNT(*) AS count FROM comments WHERE post_id = ?").get(entry.post_id)).count,
        sponsored: true,
        sponsorCampaignId: entry.campaign_id,
        deliveryId,
      };
    }));
    res.json({ campaigns });
  });

  app.post("/api/promotions/campaigns/:campaignId/views/:deliveryId/complete", promotionRateLimit, async (req, res) => {
    const delivery = await db.prepare(`
      SELECT d.*, c.status, c.end_at, c.advertiser_id AS creator_id,
        EXISTS (SELECT 1 FROM json_each(p.media_json) m WHERE json_extract(m.value, '$.isVideo') = 1) AS has_video
      FROM promotion_deliveries d JOIN sponsor_campaigns c ON c.id = d.campaign_id
      JOIN posts p ON p.id = c.post_id
      WHERE d.id = ? AND d.campaign_id = ? AND d.viewer_id = ?
    `).get(req.params.deliveryId, req.params.campaignId, req.user.id);
    if (!delivery) fail(404, "Promoted view session not found.");
    if (delivery.completed_at) return res.json({ counted: false, duplicate: true });
    if (!delivery.has_video || !delivery.started_at) fail(400, "Start sponsored video playback before completing a view.");
    if (!["active", "completed"].includes(delivery.status) || delivery.end_at <= now()) fail(410, "This promotion is no longer active.");
    if (now() - delivery.started_at < 3_000) fail(400, "A promoted view requires at least three seconds of playback.");
    if (now() - delivery.started_at > 30 * 60_000) fail(400, "Promoted view session expired.");
    const block = await db.prepare(`
      SELECT 1 FROM account_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
    `).get(req.user.id, delivery.creator_id, delivery.creator_id, req.user.id);
    if (block) fail(403, "This promoted post is not available to your account.");
    const day = new Date().toISOString().slice(0, 10);
    const changed = await db.transaction(async () => {
      await db.prepare("UPDATE promotion_deliveries SET completed_at = ? WHERE id = ? AND completed_at IS NULL").run(now(), delivery.id);
      const inserted = await db.prepare(`
        INSERT OR IGNORE INTO promotion_events (id, campaign_id, viewer_id, event_type, event_date, created_at)
        VALUES (?, ?, ?, 'view', ?, ?)
      `).run(randomUUID(), delivery.campaign_id, req.user.id, day, now());
      if (inserted.changes) await db.prepare("UPDATE sponsor_campaigns SET paid_views = paid_views + 1 WHERE id = ?").run(delivery.campaign_id);
      return inserted.changes > 0;
    })();
    res.json({ counted: changed, duplicate: !changed });
  });

  app.get("/api/admin/promotions/campaigns", requireAdmin, adminRateLimit, async (_req, res) => {
    await db.prepare("UPDATE sponsor_campaigns SET status = 'completed' WHERE status = 'active' AND end_at <= ?").run(now());
    const campaigns = (await db.prepare(`
      SELECT c.id, c.advertiser_id AS advertiserId, u.username, c.post_id AS postId, c.title,
        c.status, c.agreed_minor AS totalPaidMinor, c.currency, c.duration_days AS durationDays,
        c.targeting_json AS targeting, c.created_at AS createdAt, c.review_reason AS reviewReason,
        c.refund_status AS refundStatus
      FROM sponsor_campaigns c JOIN users u ON u.id = c.advertiser_id
      WHERE c.status IN ('pending_review','active','rejected') ORDER BY c.created_at DESC LIMIT 200
    `).all()).map((campaign) => ({ ...campaign, targeting: JSON.parse(campaign.targeting || "{}") }));
    res.json({ campaigns });
  });

  app.post("/api/admin/promotions/campaigns/:campaignId/review", requireAdmin, adminRateLimit, async (req, res) => {
    const status = req.body?.status;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!["approved", "rejected"].includes(status)) fail(400, "Choose approve or reject.");
    if (reason.length > 1000) fail(400, "Review notes cannot exceed 1,000 characters.");
    const campaign = await db.prepare("SELECT * FROM sponsor_campaigns WHERE id = ? AND status = 'pending_review'").get(req.params.campaignId);
    if (!campaign) fail(404, "A paid campaign awaiting review was not found.");
    if (status === "rejected") {
      if (!paystackReady()) fail(503, "The campaign cannot be rejected until Paystack refunds are configured.");
      try {
        await paystack("/refund", { transaction: campaign.payment_reference });
      } catch {
        fail(502, "The provider could not confirm a full campaign refund. The campaign remains in review.");
      }
    }
    const timestamp = now();
    await db.transaction(async () => {
      if (status === "approved") {
        await db.prepare("UPDATE sponsor_campaigns SET status = 'active', start_at = ?, end_at = ? WHERE id = ?")
          .run(timestamp, timestamp + campaign.duration_days * 86_400_000, campaign.id);
      } else {
        await db.prepare("UPDATE sponsor_campaigns SET status = 'rejected', refund_status = 'requested', review_reason = ? WHERE id = ?")
          .run(reason || "Campaign did not pass review.", campaign.id);
      }
      await audit(
        db,
        req.user.id,
        `promotion_${status}`,
        "sponsor_campaign",
        campaign.id,
        { reason, advertiserId: campaign.advertiser_id }
      );
    })();
    res.json({ campaignId: campaign.id, status, reviewReason: reason });
  });

  app.get("/api/creator/status", async (req, res) => {
    const eligibilityStatus = await eligibility(db, req.user);
    res.json({
      eligibility: {
        eligible: eligibilityStatus.eligible,
        status: eligibilityStatus.status,
        identityStatus: eligibilityStatus.identityStatus,
        communityStatus: eligibilityStatus.communityStatus,
        reasons: eligibilityStatus.reasons,
        requirements: {
          minimumAccountAgeDays: eligibilityStatus.settings.min_account_age_days,
          accountAgeDays: eligibilityStatus.accountAgeDays,
          minimumFollowers: eligibilityStatus.settings.min_followers,
          followers: eligibilityStatus.followers,
          minimumQualifiedViews: eligibilityStatus.settings.min_qualified_views,
          qualifiedViews: eligibilityStatus.qualifiedViews,
        },
        application: (await db.prepare("SELECT statement, review_reason, created_at, reviewed_at FROM creator_applications WHERE user_id = ?")
          .get(req.user.id)) || null,
      },
      providers: {
        live: liveProviderReady(),
        gifts: paystackReady() && Boolean(process.env.GIFT_COIN_PRICE_KOBO),
        withdrawals: paystackReady() && process.env.PAYSTACK_TRANSFER_ENABLED === "true" &&
          (await legacyRewardBalancesReconciled(db, req.user.id)),
        ads: false,
      },
    });
  });

  app.post("/api/creator/applications", async (req, res) => {
    const current = await db.prepare("SELECT * FROM creator_applications WHERE user_id = ?").get(req.user.id);
    if (current && current.status !== "rejected") fail(409, "An active or suspended creator application cannot be resubmitted.");
    const statement = typeof req.body?.statement === "string" ? req.body.statement.trim() : "";
    if (statement.length > 2000) fail(400, "Application statement cannot exceed 2,000 characters.");
    const createdAt = now();
    const id = current?.id || randomUUID();
    await db.prepare(`
      INSERT INTO creator_applications (id, user_id, status, identity_status, community_status, statement, review_reason, created_at, reviewed_at, reviewed_by)
      VALUES (?, ?, 'pending', 'unverified', 'review', ?, '', ?, NULL, NULL)
      ON CONFLICT(user_id) DO UPDATE SET status = 'pending', statement = excluded.statement,
        review_reason = '', created_at = excluded.created_at, reviewed_at = NULL, reviewed_by = NULL
    `).run(id, req.user.id, statement, createdAt);
    res.status(201).json({ status: "pending", message: "Application submitted for review." });
  });

  app.get("/api/creator/analytics", async (req, res) => {
    const eligibilityStatus = await eligibility(db, req.user);
    const stats = await db.prepare(`
      SELECT COUNT(*) AS videos,
        COALESCE(SUM((SELECT COUNT(*) FROM video_view_sessions v WHERE v.post_id = p.id AND v.completed_at IS NOT NULL)),0) AS views,
        COALESCE(SUM((SELECT COUNT(*) FROM video_view_sessions v WHERE v.post_id = p.id AND v.qualified = 1)),0) AS qualified_views,
        COALESCE(SUM((SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id)),0) AS likes,
        COALESCE(SUM((SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id)),0) AS comments,
        COALESCE(SUM((SELECT COUNT(*) FROM video_share_events s WHERE s.post_id = p.id)),0) AS shares
      FROM posts p
      WHERE p.user_id = ? AND p.type = 'video'
    `).get(req.user.id);
    const followerGrowth = (await db.prepare(`
      SELECT COUNT(*) AS count FROM follows WHERE followed_id = ? AND created_at >= ?
    `).get(req.user.id, now() - 30 * 86_400_000)).count;
    const rewards = await db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'pending' THEN amount_minor ELSE 0 END),0) AS pending,
        COALESCE(SUM(CASE WHEN status = 'confirmed' THEN amount_minor ELSE 0 END),0) AS confirmed
      FROM creator_cash_ledger WHERE user_id = ? AND kind IN ('video_reward','live_gift')
    `).get(req.user.id);
    const fundedRevenueMinor = (await db.prepare(`
      SELECT COALESCE(SUM(creator_pool_minor), 0) AS amount
      FROM creator_revenue_funds WHERE status = 'confirmed'
    `).get()).amount;
    res.json({
      ...stats,
      followerGrowth30d: followerGrowth,
      estimatedRewardsMinor: rewards.pending,
      confirmedRewardsMinor: rewards.confirmed,
      fundedRevenueMinor,
      currency: process.env.PAYSTACK_CURRENCY?.trim() || "NGN",
      eligibility: {
        eligible: eligibilityStatus.eligible,
        status: eligibilityStatus.status,
        reasons: eligibilityStatus.reasons,
      },
      rewardsAreFunded: fundedRevenueMinor > 0,
    });
  });

  app.post("/api/creator/videos/:postId/view/start", async (req, res) => {
    const post = await db.prepare("SELECT id, user_id, type, media_json FROM posts WHERE id = ?").get(req.params.postId);
    if (!post) fail(404, "Video not found.");
    if (!(await canViewUser(db, post.user_id, req.user.id))) fail(404, "Video not found.");
    if (post.user_id === req.user.id) fail(400, "Creators cannot earn views on their own videos.");
    if (await db.prepare("SELECT 1 FROM account_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)")
      .get(req.user.id, post.user_id, post.user_id, req.user.id)) fail(403, "This video is not available to your account.");
    const media = JSON.parse(post.media_json || "[]");
    if (post.type !== "video" && !media.some((item) => item.isVideo)) fail(400, "This post does not contain a video.");
    const startCount = (await db.prepare("SELECT COUNT(*) AS count FROM video_view_sessions WHERE viewer_id = ? AND started_at >= ?")
      .get(req.user.id, now() - 86_400_000)).count;
    if (startCount >= 200) fail(429, "Daily video view verification limit reached.");
    const id = randomUUID();
    const timestamp = now();
    await db.prepare(`
      INSERT INTO video_view_sessions (id, post_id, viewer_id, started_at, day_key)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      id,
      post.id,
      req.user.id,
      timestamp,
      new Date(timestamp).toISOString().slice(0, 10)
    );
    const minimumWatchSeconds = (await db.prepare("SELECT min_video_seconds FROM creator_settings WHERE id = 1").get()).min_video_seconds;
    res.status(201).json({ viewSessionId: id, minimumWatchSeconds });
  });

  app.post("/api/creator/videos/:postId/view/:sessionId/complete", async (req, res) => {
    const session = await db.prepare(`
      SELECT v.*, p.user_id AS creator_id FROM video_view_sessions v
      JOIN posts p ON p.id = v.post_id
      WHERE v.id = ? AND v.post_id = ? AND v.viewer_id = ?
    `).get(req.params.sessionId, req.params.postId, req.user.id);
    if (!session) fail(404, "Video view session not found.");
    if (session.completed_at) return res.json({ qualified: Boolean(session.qualified), duplicate: true });
    const completedAt = now();
    const watchedSeconds = Math.floor((completedAt - session.started_at) / 1000);
    const minimumWatchSeconds = (await db.prepare("SELECT min_video_seconds FROM creator_settings WHERE id = 1").get()).min_video_seconds;
    if (watchedSeconds < minimumWatchSeconds) fail(400, `Keep the video playing for at least ${minimumWatchSeconds} seconds to count a qualified view.`);
    const dayKey = new Date(completedAt).toISOString().slice(0, 10);
    const duplicate = await db.prepare(`
      SELECT 1 FROM video_view_sessions
      WHERE post_id = ? AND viewer_id = ? AND day_key = ? AND qualified = 1
    `).get(session.post_id, req.user.id, dayKey);
    const riskCode = duplicate ? "duplicate_daily_view" : "playback_unverified";
    const qualified = false;
    await db.prepare("UPDATE video_view_sessions SET completed_at = ?, qualified = ?, risk_code = ? WHERE id = ?")
      .run(completedAt, qualified ? 1 : 0, riskCode, session.id);
    res.json({ qualified, duplicate: Boolean(duplicate), watchedSeconds });
  });

  app.post("/api/creator/videos/:postId/share", async (req, res) => {
    const post = await db.prepare("SELECT user_id FROM posts WHERE id = ?").get(req.params.postId);
    if (!post) fail(404, "Video not found.");
    if (!(await canViewUser(db, post.user_id, req.user.id))) fail(404, "Video not found.");
    const id = randomUUID();
    await db.prepare("INSERT INTO video_share_events (id, post_id, user_id, created_at) VALUES (?, ?, ?, ?)")
      .run(id, req.params.postId, req.user.id, now());
    res.status(201).json({ recorded: true, id });
  });

  app.get("/api/creator/live", async (_req, res) => {
    const timestamp = now();
    await expireStaleLiveBroadcasts(db, timestamp);
    const broadcasts = await db.prepare(`
      SELECT b.*, u.username, u.display_name, u.avatar_url,
        (SELECT COUNT(*) FROM live_viewer_sessions v WHERE v.broadcast_id = b.id AND v.user_id != b.user_id AND v.left_at IS NULL AND v.last_seen_at >= ?) AS viewers,
        (SELECT COUNT(*) FROM live_comments c WHERE c.broadcast_id = b.id AND c.status = 'visible') AS comments
      FROM live_broadcasts b JOIN users u ON u.id = b.user_id
      WHERE b.status = 'live' ORDER BY b.started_at DESC LIMIT 50
    `).all(timestamp - 90_000);
    res.json({ liveConfigured: liveProviderReady(), broadcasts: await Promise.all(broadcasts.map(async (broadcast) => ({
      id: broadcast.id,
      title: broadcast.title,
      coverUrl: await resolveMedia(db, broadcast.cover_url),
      creator: { id: broadcast.user_id, username: broadcast.username, name: broadcast.display_name, avatarUrl: await resolveMedia(db, broadcast.avatar_url) },
      viewers: broadcast.viewers,
      comments: broadcast.comments,
      startedAt: broadcast.started_at,
    }))) });
  });

  app.post("/api/creator/live", async (req, res) => {
    if (!liveProviderReady()) fail(503, "LIVE is not configured. Set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET on the server.");
    const eligibilityStatus = await eligibility(db, req.user);
    if (!eligibilityStatus.eligible) fail(403, `LIVE access is restricted: ${eligibilityStatus.reasons.join(" ")}`);
    const active = await db.prepare("SELECT id FROM live_broadcasts WHERE user_id = ? AND status = 'live'").get(req.user.id);
    if (active) fail(409, "End your existing LIVE broadcast before starting another.");
    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const coverUrl = req.body?.coverUrl ?? null;
    if (!title || title.length > 120) fail(400, "LIVE title must be between 1 and 120 characters.");
    if (coverUrl !== null && (typeof coverUrl !== "string" || coverUrl.length > 8 * 1024 * 1024 ||
      !/^https:\/\/\S+$/i.test(coverUrl) && !/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(coverUrl))) {
      fail(400, "LIVE cover must be an HTTPS image URL or supported image upload.");
    }
    const storedCoverUrl = coverUrl ? await persistMedia(db, coverUrl, req.user.id) : null;
    const id = randomUUID();
    const roomName = `converse-live-${id}`;
    const startedAt = now();
    await db.prepare(`
      INSERT INTO live_broadcasts (id, user_id, room_name, title, cover_url, provider, started_at)
      VALUES (?, ?, ?, ?, ?, 'livekit', ?)
    `).run(id, req.user.id, roomName, title, storedCoverUrl, startedAt);
    await db.prepare(`
      INSERT INTO live_viewer_sessions (id, broadcast_id, user_id, joined_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(randomUUID(), id, req.user.id, startedAt, startedAt);
    try {
      res.status(201).json({
        broadcast: { id, title, roomName, startedAt, provider: "livekit" },
        serverUrl: process.env.LIVEKIT_URL.trim(),
        token: await createLiveToken(req.user, roomName, true),
      });
    } catch (error) {
      await db.prepare("UPDATE live_broadcasts SET status = 'failed', error_code = 'token_issue' WHERE id = ?").run(id);
      throw error;
    }
  });

  app.post("/api/creator/live/:id/join", async (req, res) => {
    if (!liveProviderReady()) fail(503, "LIVE is not configured on this server.");
    await expireStaleLiveBroadcasts(db);
    const broadcast = await db.prepare("SELECT * FROM live_broadcasts WHERE id = ? AND status = 'live'").get(req.params.id);
    if (!broadcast) fail(404, "LIVE broadcast is not available.");
    if ((await db.prepare("SELECT 1 FROM account_blocks WHERE blocker_id = ? AND blocked_id = ?").get(broadcast.user_id, req.user.id)) ||
      (await db.prepare("SELECT 1 FROM account_blocks WHERE blocker_id = ? AND blocked_id = ?").get(req.user.id, broadcast.user_id))) {
      fail(403, "This LIVE broadcast is not available to your account.");
    }
    const timestamp = now();
    const id = randomUUID();
    await db.prepare(`
      INSERT INTO live_viewer_sessions (id, broadcast_id, user_id, joined_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(broadcast_id, user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at, left_at = NULL
    `).run(id, broadcast.id, req.user.id, timestamp, timestamp);
    res.json({
      serverUrl: process.env.LIVEKIT_URL.trim(),
      token: await createLiveToken(req.user, broadcast.room_name, broadcast.user_id === req.user.id),
      broadcastId: broadcast.id,
      roomName: broadcast.room_name,
    });
  });

  app.post("/api/creator/live/:id/heartbeat", async (req, res) => {
    const active = await db.prepare("SELECT id, user_id, status FROM live_broadcasts WHERE id = ?").get(req.params.id);
    if (!active || active.status !== "live") fail(404, "LIVE broadcast has ended.");
    const timestamp = now();
    const presence = await db.prepare("UPDATE live_viewer_sessions SET last_seen_at = ? WHERE broadcast_id = ? AND user_id = ? AND left_at IS NULL")
      .run(timestamp, active.id, req.user.id);
    if (!presence.changes && active.user_id === req.user.id) {
      await db.prepare(`
        INSERT INTO live_viewer_sessions (id, broadcast_id, user_id, joined_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(broadcast_id, user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at, left_at = NULL
      `).run(randomUUID(), active.id, req.user.id, timestamp, timestamp);
    } else if (!presence.changes) fail(403, "Join the LIVE broadcast before sending a heartbeat.");
    res.json({ active: true });
  });

  app.post("/api/creator/live/:id/leave", async (req, res) => {
    await db.prepare("UPDATE live_viewer_sessions SET left_at = ?, last_seen_at = ? WHERE broadcast_id = ? AND user_id = ? AND left_at IS NULL")
      .run(now(), now(), req.params.id, req.user.id);
    res.status(204).end();
  });

  app.post("/api/creator/live/:id/end", async (req, res) => {
    const endedAt = now();
    const update = await db.prepare("UPDATE live_broadcasts SET status = 'ended', ended_at = ? WHERE id = ? AND user_id = ? AND status = 'live'")
      .run(endedAt, req.params.id, req.user.id);
    if (!update.changes) fail(404, "Your active LIVE broadcast was not found.");
    await db.prepare("UPDATE live_viewer_sessions SET left_at = ? WHERE broadcast_id = ? AND left_at IS NULL")
      .run(endedAt, req.params.id);
    res.json({ ended: true, durationSeconds: Math.floor((endedAt - (await db.prepare("SELECT started_at FROM live_broadcasts WHERE id = ?").get(req.params.id)).started_at) / 1000) });
  });

  app.get("/api/creator/live/:id/comments", async (req, res) => {
    const broadcast = await db.prepare("SELECT id, user_id FROM live_broadcasts WHERE id = ?").get(req.params.id);
    if (!broadcast) fail(404, "LIVE broadcast not found.");
    const after = Number(req.query.after || 0);
    const afterTimestamp = Number.isFinite(after) ? after : 0;
    const comments = await db.prepare(`
      SELECT c.id, c.text, c.created_at, u.id AS user_id, u.username, u.display_name
      FROM live_comments c JOIN users u ON u.id = c.user_id
      WHERE c.broadcast_id = ? AND c.status = 'visible' AND c.created_at > ?
        AND NOT EXISTS (SELECT 1 FROM account_blocks b
          WHERE (b.blocker_id = ? AND b.blocked_id = c.user_id)
            OR (b.blocker_id = c.user_id AND b.blocked_id = ?))
      ORDER BY c.created_at ASC LIMIT 100
    `).all(broadcast.id, afterTimestamp, req.user.id, req.user.id);
    const gifts = await db.prepare(`
      SELECT g.id, g.coin_value, g.created_at, c.id AS catalog_id, c.name, c.emoji,
        u.username, u.display_name
      FROM live_gifts g
      JOIN gift_catalog c ON c.id = g.gift_id
      JOIN users u ON u.id = g.sender_id
      WHERE g.broadcast_id = ? AND g.status = 'confirmed' AND g.created_at > ?
      ORDER BY g.created_at ASC LIMIT 100
    `).all(broadcast.id, afterTimestamp);
    const viewers = (await db.prepare(`
      SELECT COUNT(*) AS count FROM live_viewer_sessions
      WHERE broadcast_id = ? AND user_id != ? AND left_at IS NULL AND last_seen_at >= ?
    `).get(broadcast.id, broadcast.user_id, now() - 90_000)).count;
    res.json({ comments: comments.map((comment) => ({
      id: comment.id,
      text: comment.text,
      createdAt: comment.created_at,
      user: { id: comment.user_id, username: comment.username, name: comment.display_name },
    })), gifts: gifts.map((gift) => ({
      id: gift.id,
      name: gift.name,
      emoji: gift.emoji,
      coinValue: gift.coin_value,
      createdAt: gift.created_at,
      sender: { username: gift.username, name: gift.display_name },
    })), viewers });
  });

  app.post("/api/creator/live/:id/comments", liveInteractionRateLimit, async (req, res) => {
    const broadcast = await db.prepare("SELECT id, user_id, status FROM live_broadcasts WHERE id = ?").get(req.params.id);
    if (!broadcast || broadcast.status !== "live") fail(404, "LIVE broadcast is not active.");
    await requireLiveInteraction(db, broadcast, req.user.id);
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text || text.length > 300) fail(400, "LIVE comments must be between 1 and 300 characters.");
    const recent = (await db.prepare("SELECT COUNT(*) AS count FROM live_comments WHERE user_id = ? AND created_at > ?")
      .get(req.user.id, now() - 10_000)).count;
    if (recent >= 5) fail(429, "Slow down before sending another LIVE comment.");
    const id = randomUUID();
    const createdAt = now();
    await db.prepare("INSERT INTO live_comments (id, broadcast_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, broadcast.id, req.user.id, text, createdAt);
    const comment = { id, text, createdAt, user: { id: req.user.id, username: req.user.username, name: req.user.display_name } };
    broadcastLiveEvent(broadcast.id, { type: "comment", comment });
    res.status(201).json({ comment });
  });

  app.post("/api/creator/live/:id/like", liveInteractionRateLimit, async (req, res) => {
    const broadcast = await db.prepare("SELECT id, user_id, status FROM live_broadcasts WHERE id = ?").get(req.params.id);
    if (!broadcast || broadcast.status !== "live") fail(404, "LIVE broadcast is not active.");
    await requireLiveInteraction(db, broadcast, req.user.id);
    await db.prepare("INSERT OR IGNORE INTO live_reactions (broadcast_id, user_id, created_at) VALUES (?, ?, ?)")
      .run(broadcast.id, req.user.id, now());
    res.json({ liked: true, likes: (await db.prepare("SELECT COUNT(*) AS count FROM live_reactions WHERE broadcast_id = ?").get(broadcast.id)).count });
  });

  app.post("/api/creator/live/:id/share", liveInteractionRateLimit, async (req, res) => {
    const broadcast = await db.prepare("SELECT id FROM live_broadcasts WHERE id = ? AND status = 'live'").get(req.params.id);
    if (!broadcast) fail(404, "LIVE broadcast is not active.");
    const id = randomUUID();
    await db.prepare("INSERT INTO live_share_events (id, broadcast_id, user_id, created_at) VALUES (?, ?, ?, ?)")
      .run(id, broadcast.id, req.user.id, now());
    res.status(201).json({ recorded: true });
  });

  app.post("/api/creator/live/:id/report", async (req, res) => {
    const broadcast = await db.prepare("SELECT user_id FROM live_broadcasts WHERE id = ?").get(req.params.id);
    if (!broadcast) fail(404, "LIVE broadcast not found.");
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 200) : "";
    if (!reason) fail(400, "A report reason is required.");
    const id = randomUUID();
    await db.prepare(`
      INSERT INTO safety_reports (id, reporter_id, reported_user_id, content_type, content_id, reason, created_at)
      VALUES (?, ?, ?, 'live', ?, ?, ?)
    `).run(
      id,
      req.user.id,
      broadcast.user_id,
      broadcast.user_id === req.user.id ? req.params.id : req.params.id,
      reason,
      now()
    );
    res.status(201).json({ reportId: id, status: "open" });
  });

  app.post("/api/users/:userId/block", async (req, res) => {
    if (req.params.userId === req.user.id) fail(400, "You cannot block yourself.");
    if (!(await db.prepare("SELECT 1 FROM users WHERE id = ?").get(req.params.userId))) fail(404, "User not found.");
    const block = db.transaction(async () => {
      await db.prepare("INSERT OR IGNORE INTO account_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)")
        .run(req.user.id, req.params.userId, now());
      await db.prepare(`
        DELETE FROM follows
        WHERE (follower_id = ? AND followed_id = ?) OR (follower_id = ? AND followed_id = ?)
      `).run(req.user.id, req.params.userId, req.params.userId, req.user.id);
      await db.prepare(`
        DELETE FROM follow_requests
        WHERE (follower_id = ? AND followed_id = ?) OR (follower_id = ? AND followed_id = ?)
      `).run(req.user.id, req.params.userId, req.params.userId, req.user.id);
    });
    await block();
    res.json({ blocked: true });
  });

  app.delete("/api/users/:userId/block", async (req, res) => {
    if (req.params.userId === req.user.id) fail(400, "You cannot unblock yourself.");
    const removed = await db.prepare("DELETE FROM account_blocks WHERE blocker_id = ? AND blocked_id = ?")
      .run(req.user.id, req.params.userId);
    res.json({ blocked: false, changed: removed.changes > 0 });
  });

  app.post("/api/creator/wallet/gift-orders", checkoutRateLimit, async (req, res) => {
    requireAdult(req.user, "purchase virtual gifts");
    if (!paystackReady()) fail(503, "Gift purchases are unavailable until the Paystack account is configured and approved.");
    const pricePerCoin = Number(process.env.GIFT_COIN_PRICE_KOBO);
    const currency = process.env.PAYSTACK_CURRENCY?.trim() || "NGN";
    if (currency !== "NGN") fail(503, "Gift purchases are currently available only in NGN.");
    const coins = Number(req.body?.coins);
    const email = typeof req.user.identifier === "string" && req.user.identifier.includes("@") ? req.user.identifier : null;
    if (!Number.isSafeInteger(pricePerCoin) || pricePerCoin < 1) fail(503, "Gift coin pricing is not configured.");
    if (![100, 500, 1000].includes(coins)) fail(400, "Choose a supported gift coin package.");
    if (!email) fail(400, "A verified email address is required for payment.");
    const id = randomUUID();
    const reference = `conv_gift_${id.replaceAll("-", "")}`;
    const amount = coins * pricePerCoin;
    await db.prepare(`
      INSERT INTO gift_orders (id, user_id, reference, amount_minor, coins, currency, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.user.id, reference, amount, coins, currency, now());
    try {
      const checkout = await paystack("/transaction/initialize", {
        email,
        amount,
        currency,
        reference,
        callback_url: process.env.PAYSTACK_CALLBACK_URL,
        metadata: { orderId: id, userId: req.user.id, type: "gift_wallet_topup" },
      });
      res.status(201).json({ orderId: id, reference, authorizationUrl: checkout.authorization_url, status: "pending" });
    } catch {
      await db.prepare("UPDATE gift_orders SET status = 'failed' WHERE id = ?").run(id);
      fail(502, "Could not start payment. No wallet funds were added.");
    }
  });

  app.get("/api/creator/wallet", async (req, res) => {
    const coinBalance = (await db.prepare("SELECT COALESCE(SUM(amount_coins),0) AS value FROM gift_wallet_ledger WHERE user_id = ?")
      .get(req.user.id)).value;
    const available = await moneyFromLedger(db, req.user.id, "'confirmed','reserved'");
    const pending = await moneyFromLedger(db, req.user.id, "'pending'");
    const withdrawals = await db.prepare(`
      SELECT id, amount_minor, currency, fee_minor, status, destination_masked, failure_reason, created_at, updated_at
      FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 50
    `).all(req.user.id);
    res.json({
      virtualGiftCoins: coinBalance,
      availableMinor: Math.max(0, available),
      pendingMinor: pending,
      currency: process.env.PAYSTACK_CURRENCY?.trim() || "NGN",
      minimumWithdrawalMinor: Number(process.env.MIN_WITHDRAWAL_MINOR || 100000),
      giftCoinPriceMinor: Number(process.env.GIFT_COIN_PRICE_KOBO || 0),
      withdrawalConfigured: paystackReady() && process.env.PAYSTACK_TRANSFER_ENABLED === "true" &&
        (await legacyRewardBalancesReconciled(db, req.user.id)),
      requiredIdentityVerification: true,
      estimatedProcessing: "1–3 business days after provider and compliance review.",
      gifts: await db.prepare("SELECT id, name, emoji, coin_value AS coinValue, animation FROM gift_catalog WHERE enabled = 1 ORDER BY coin_value").all(),
      history: withdrawals,
    });
  });

  app.post("/api/creator/live/:id/gifts", liveInteractionRateLimit, async (req, res) => {
    requireAdult(req.user, "send virtual gifts");
    const broadcast = await db.prepare("SELECT * FROM live_broadcasts WHERE id = ? AND status = 'live'").get(req.params.id);
    if (!broadcast) fail(404, "LIVE broadcast is not active.");
    if (broadcast.user_id === req.user.id) fail(400, "You cannot send gifts to your own LIVE.");
    await requireLiveInteraction(db, broadcast, req.user.id);
    const recipientApplication = await db.prepare(`
      SELECT status, identity_status, community_status FROM creator_applications WHERE user_id = ?
    `).get(broadcast.user_id);
    if (!recipientApplication || recipientApplication.status !== "approved" ||
      recipientApplication.identity_status !== "verified" || recipientApplication.community_status !== "compliant") {
      fail(403, "Gifts are unavailable for this creator's account.");
    }
    const gift = await db.prepare("SELECT * FROM gift_catalog WHERE id = ? AND enabled = 1").get(req.body?.giftId);
    if (!gift) fail(400, "This gift is unavailable.");
    const idempotencyKey = typeof req.body?.idempotencyKey === "string" ? req.body.idempotencyKey.trim() : "";
    if (!/^[a-zA-Z0-9_-]{12,100}$/.test(idempotencyKey)) fail(400, "A valid idempotency key is required.");
    const existing = await db.prepare("SELECT * FROM live_gifts WHERE sender_id = ? AND idempotency_key = ?")
      .get(req.user.id, idempotencyKey);
    if (existing) return res.json({ gift: existing, duplicate: true });
    const tx = db.transaction(async () => {
      const balance = (await db.prepare("SELECT COALESCE(SUM(amount_coins),0) AS value FROM gift_wallet_ledger WHERE user_id = ?")
        .get(req.user.id)).value;
      if (balance < gift.coin_value) fail(402, "Insufficient gift coin balance. Purchase coins through the configured payment provider.");
      const giftId = randomUUID();
      const createdAt = now();
      await db.prepare("INSERT INTO gift_wallet_ledger (id, user_id, amount_coins, source_type, source_id, created_at) VALUES (?, ?, ?, 'gift', ?, ?)")
        .run(randomUUID(), req.user.id, -gift.coin_value, giftId, createdAt);
      await db.prepare(`
        INSERT INTO live_gifts (id, broadcast_id, sender_id, recipient_id, gift_id, idempotency_key, coin_value, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        giftId,
        broadcast.id,
        req.user.id,
        broadcast.user_id,
        gift.id,
        idempotencyKey,
        gift.coin_value,
        createdAt
      );
      return { id: giftId, broadcastId: broadcast.id, gift: { id: gift.id, name: gift.name, emoji: gift.emoji, coinValue: gift.coin_value }, createdAt };
    });
    const giftResult = await tx();
    broadcastLiveEvent(broadcast.id, { type: "gift", gift: giftResult });
    res.status(201).json({ gift: giftResult, duplicate: false });
  });

  app.post("/api/creator/wallet/withdrawals", (req, _res, next) => {
    requireWithdrawalOrigin(req);
    next();
  }, withdrawalRateLimit, async (req, res) => {
    if (!paystackReady() || process.env.PAYSTACK_TRANSFER_ENABLED !== "true") fail(503, "Payouts are not enabled. The platform must configure and fund Paystack transfers first.");
    if (process.env.PAYSTACK_CURRENCY && process.env.PAYSTACK_CURRENCY !== "NGN") fail(503, "Paystack bank transfers are currently enabled only for NGN payout configuration.");
    if (!(await legacyRewardBalancesReconciled(db, req.user.id))) {
      fail(503, "Pre-existing video reward balances must be reconciled before withdrawals are enabled for this account.");
    }
    const appRecord = await db.prepare("SELECT identity_status, community_status, status FROM creator_applications WHERE user_id = ?").get(req.user.id);
    if (!appRecord || appRecord.identity_status !== "verified" || appRecord.community_status !== "compliant" || appRecord.status !== "approved") {
      fail(403, "Approved creator status and verified identity are required before withdrawal.");
    }
    requireAdult(req.user, "request withdrawals");
    const amount = Number(req.body?.amountMinor);
    const minimum = Number(process.env.MIN_WITHDRAWAL_MINOR || 100000);
    if (!Number.isSafeInteger(amount) || amount < minimum) fail(400, `Minimum withdrawal is ${minimum} minor currency units.`);
    const idempotencyKey = typeof req.body?.idempotencyKey === "string" ? req.body.idempotencyKey.trim() : "";
    if (!/^[a-zA-Z0-9_-]{12,100}$/.test(idempotencyKey)) fail(400, "A valid idempotency key is required.");
    const existing = await db.prepare("SELECT id, status, amount_minor, destination_masked FROM withdrawals WHERE user_id = ? AND idempotency_key = ?")
      .get(req.user.id, idempotencyKey);
    const accountNumber = typeof req.body?.accountNumber === "string" ? req.body.accountNumber.replace(/\s/g, "") : "";
    const bankCode = typeof req.body?.bankCode === "string" ? req.body.bankCode.trim() : "";
    const accountName = typeof req.body?.accountName === "string" ? req.body.accountName.trim().slice(0, 100) : "";
    if (!/^\d{10}$/.test(accountNumber) || !/^[a-zA-Z0-9_-]{2,20}$/.test(bankCode) || !accountName) {
      fail(400, "Provide a valid Nigerian bank account number, bank code, and account holder name.");
    }
    const withdrawalId = randomUUID();
    const providerReference = `conv_payout_${withdrawalId.replaceAll("-", "")}`;
    const createdAt = now();
    const masked = `••••${accountNumber.slice(-4)}`;
    if (existing) {
      if (existing.amount_minor !== amount || existing.destination_masked !== masked) {
        fail(409, "This idempotency key was already used for a different withdrawal request.");
      }
      return res.json({ withdrawalId: existing.id, status: existing.status, duplicate: true });
    }
    const reserveWithdrawal = db.transaction(async () => {
      if ((await moneyFromLedger(db, req.user.id, "'confirmed','reserved'")) < amount) {
        fail(400, "Insufficient confirmed withdrawable earnings.");
      }
      await db.prepare(`
        INSERT INTO withdrawals (id, user_id, idempotency_key, provider_reference, amount_minor, currency, fee_minor, status, destination_masked, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'NGN', 0, 'under_review', ?, ?, ?)
      `).run(
        withdrawalId,
        req.user.id,
        idempotencyKey,
        providerReference,
        amount,
        masked,
        createdAt,
        createdAt
      );
      await db.prepare(`
        INSERT INTO creator_cash_ledger (id, user_id, kind, amount_minor, currency, status, source_type, source_id, created_at)
        VALUES (?, ?, 'withdrawal_reserve', ?, 'NGN', 'reserved', 'withdrawal', ?, ?)
      `).run(randomUUID(), req.user.id, -amount, withdrawalId, createdAt);
    });
    await reserveWithdrawal();
    try {
      const recipient = await paystack("/transferrecipient", {
        type: "nuban",
        name: accountName,
        account_number: accountNumber,
        bank_code: bankCode,
        currency: "NGN",
      });
      await db.prepare("UPDATE withdrawals SET recipient_code = ?, status = 'processing', updated_at = ? WHERE id = ?")
        .run(recipient.recipient_code, now(), withdrawalId);
      const transfer = await paystack("/transfer", {
        source: "balance",
        amount,
        recipient: recipient.recipient_code,
        reference: providerReference,
        reason: "Converse creator earnings withdrawal",
      });
      await db.prepare("UPDATE withdrawals SET status = 'processing', updated_at = ? WHERE id = ?")
        .run(now(), withdrawalId);
      res.status(202).json({ withdrawalId, status: "processing", providerStatus: transfer.status || "pending", destination: masked });
    } catch {
      await db.prepare("UPDATE withdrawals SET status = 'under_review', failure_reason = ?, updated_at = ? WHERE id = ?")
        .run(
        "The provider response could not be confirmed. Funds remain reserved until the transfer is reconciled.",
        now(),
        withdrawalId
      );
      res.status(202).json({
        withdrawalId,
        status: "under_review",
        message: "The payout status is being reconciled with the provider. Funds remain reserved; do not submit another request.",
      });
    }
  });

  app.post("/api/creator/paystack/webhook", async (req, res) => {
    if (!paystackReady()) return res.status(503).json({ error: "Payment webhooks are not configured." });
    const signature = req.get("x-paystack-signature") || "";
    const rawBody = req.rawBody;
    if (!Buffer.isBuffer(rawBody)) return res.status(400).json({ error: "Webhook body is unavailable for signature verification." });
    const expected = createHmac("sha512", process.env.PAYSTACK_SECRET_KEY.trim()).update(rawBody).digest();
    let supplied;
    try { supplied = Buffer.from(signature, "hex"); } catch { supplied = Buffer.alloc(0); }
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return res.status(401).json({ error: "Invalid payment webhook signature." });
    }
    const event = req.body;
    const reference = event?.event?.startsWith("refund.")
      ? event?.data?.transaction_reference || event?.data?.transaction?.reference || event?.data?.reference
      : event?.data?.reference || event?.data?.transaction_reference || event?.data?.transaction?.reference;
    if (event?.event === "charge.success" && typeof reference === "string") {
      const order = await db.prepare("SELECT * FROM gift_orders WHERE reference = ?").get(reference);
      if (order && order.status === "pending" &&
        event.data.status === "success" && Number(event.data.amount) === order.amount_minor && event.data.currency === order.currency) {
        const applyPayment = db.transaction(async () => {
          const changed = await db.prepare("UPDATE gift_orders SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'pending'")
            .run(now(), order.id);
          if (!changed.changes) return;
          await db.prepare(`
            INSERT OR IGNORE INTO gift_wallet_ledger (id, user_id, amount_coins, source_type, source_id, created_at)
            VALUES (?, ?, ?, 'purchase', ?, ?)
          `).run(randomUUID(), order.user_id, order.coins, order.id, now());
        });
        await applyPayment();
      } else {
        const verificationPayment = await db.prepare("SELECT * FROM verification_payments WHERE reference = ?").get(reference);
        if (verificationPayment && verificationPayment.status === "pending" &&
          event.data.status === "success" && Number(event.data.amount) === verificationPayment.amount_minor &&
          event.data.currency === verificationPayment.currency) {
          const paidAt = now();
          const providerCode = providerSubscriptionCode(event.data);
          const emailToken = event.data?.subscription?.email_token || event.data?.email_token;
          await db.transaction(async () => {
            const changed = await db.prepare("UPDATE verification_payments SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'pending'")
              .run(paidAt, verificationPayment.id);
            if (!changed.changes) return;
            await db.prepare(`
              INSERT INTO verification_subscriptions
                (id, user_id, payment_id, status, starts_at, expires_at, provider_code, provider_customer_code, provider_email_token)
              VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?)
            `).run(
              randomUUID(),
              verificationPayment.user_id,
              verificationPayment.id,
              paidAt,
              paidAt + 30 * 86_400_000,
              providerCode,
              event.data?.customer?.customer_code || null,
              typeof emailToken === "string" && emailToken ? protectVerificationToken(emailToken) : null
            );
            await verificationAudit(
              db,
              verificationPayment.user_id,
              "subscription_started",
              { expiresAt: paidAt + 30 * 86_400_000 },
              reference
            );
          })();
        } else {
          if (!verificationPayment) await recordVerificationRenewal(db, event.data);
          const campaign = await db.prepare("SELECT * FROM sponsor_campaigns WHERE payment_reference = ?").get(reference);
          if (campaign && campaign.status === "pending_payment" &&
            event.data.status === "success" && Number(event.data.amount) === campaign.agreed_minor &&
            event.data.currency === campaign.currency) {
            await db.prepare("UPDATE sponsor_campaigns SET status = 'pending_review' WHERE id = ? AND status = 'pending_payment'")
              .run(campaign.id);
          }
        }
      }
    } else if (event?.event === "subscription.create") {
      const planCode = event.data?.plan?.plan_code || event.data?.plan_code;
      const email = event.data?.customer?.email || event.data?.email;
      const providerCode = providerSubscriptionCode(event.data);
      const emailToken = event.data?.email_token;
      const configuredPlanCode = process.env.VERIFICATION_PAYSTACK_PLAN_CODE?.trim();
      if (planCode === configuredPlanCode && typeof email === "string" && providerCode) {
        const user = await db.prepare("SELECT id FROM users WHERE lower(identifier) = lower(?)").get(email);
        if (user) {
          const subscription = await db.prepare(`
            SELECT id FROM verification_subscriptions
            WHERE user_id = ? AND status = 'active' AND provider_code IS NULL
            ORDER BY starts_at DESC LIMIT 1
          `).get(user.id);
          if (subscription) {
            await db.prepare(`
              UPDATE verification_subscriptions SET provider_code = ?, provider_customer_code = ?, provider_email_token = ?
              WHERE id = ? AND provider_code IS NULL
            `).run(
              providerCode,
              event.data?.customer?.customer_code || null,
              typeof emailToken === "string" && emailToken ? protectVerificationToken(emailToken) : null,
              subscription.id
            );
            await verificationAudit(db, user.id, "provider_subscription_linked", {}, providerCode);
          }
        }
      }
    } else if (event?.event === "invoice.update" && ["success", "paid"].includes(event.data?.status)) {
      await recordVerificationRenewal(db, event.data);
    } else if (["subscription.not_renew", "subscription.disable"].includes(event?.event)) {
      const providerCode = providerSubscriptionCode(event.data);
      if (providerCode) {
        const subscription = await db.prepare("SELECT user_id, expires_at FROM verification_subscriptions WHERE provider_code = ? AND status = 'active'").get(providerCode);
        if (subscription) {
          await db.prepare("UPDATE verification_subscriptions SET cancel_at_period_end = 1, cancelled_at = COALESCE(cancelled_at, ?) WHERE provider_code = ? AND status = 'active'")
            .run(now(), providerCode);
          await verificationAudit(
            db,
            subscription.user_id,
            "provider_cancellation_confirmed",
            { effectiveAt: subscription.expires_at },
            providerCode
          );
        }
      }
    } else if (event?.event === "invoice.payment_failed") {
      const providerCode = providerSubscriptionCode(event.data);
      const subscription = providerCode
        ? await db.prepare("SELECT id, user_id FROM verification_subscriptions WHERE provider_code = ? AND status = 'active'").get(providerCode)
        : null;
      if (subscription) {
        await db.prepare("UPDATE verification_subscriptions SET renewal_failed_at = ? WHERE id = ? AND status = 'active'").run(now(), subscription.id);
        await verificationAudit(
          db,
          subscription.user_id,
          "renewal_payment_failed",
          {},
          reference || providerCode
        );
      }
    } else if (event?.event === "charge.failed" && typeof reference === "string") {
      await db.prepare("UPDATE verification_payments SET status = 'failed' WHERE reference = ? AND status = 'pending'").run(reference);
      await verificationAudit(
        db,
        (await db.prepare("SELECT user_id FROM verification_payments WHERE reference = ?").get(reference))?.user_id || null,
        "payment_failed",
        {},
        reference
      );
    } else if (["transfer.success", "transfer.failed", "transfer.reversed"].includes(event?.event) && typeof reference === "string") {
      const status = event.event === "transfer.success" ? "completed" : event.event === "transfer.failed" ? "failed" : "reversed";
      const withdrawal = await db.prepare("SELECT id, user_id, amount_minor, currency, status FROM withdrawals WHERE provider_reference = ?")
        .get(reference);
      const eventAmount = Number(event.data.amount);
      const eventCurrency = event.data.currency;
      if (!withdrawal || eventAmount !== withdrawal.amount_minor || eventCurrency !== withdrawal.currency) {
        return res.status(200).json({ received: true });
      }
      if (status !== "reversed" && !["processing", "under_review"].includes(withdrawal.status)) {
        return res.status(200).json({ received: true });
      }
      if (status === "reversed" && !["processing", "under_review", "completed"].includes(withdrawal.status)) {
        return res.status(200).json({ received: true });
      }
      if (withdrawal) {
        const updateStatus = db.transaction(async () => {
          const changed = await db.prepare(`
            UPDATE withdrawals SET status = ?, failure_reason = ?, updated_at = ?
            WHERE provider_reference = ? AND status = ?
          `).run(
            status,
            status === "completed" ? "" : "Provider reported a payout failure or reversal.",
            now(),
            reference,
            withdrawal.status
          );
          if (!changed.changes) return;
          await db.prepare(`
            UPDATE creator_cash_ledger SET status = ?
            WHERE user_id = ? AND source_type = 'withdrawal' AND source_id = ? AND kind = 'withdrawal_reserve' AND status IN ('reserved','confirmed')
          `).run(
            status === "completed" ? "confirmed" : "reversed",
            withdrawal.user_id,
            withdrawal.id
          );
        });
        await updateStatus();
      }
    } else if (["refund.processed", "refund.failed"].includes(event?.event) && typeof reference === "string") {
      const payment = await db.prepare("SELECT id, amount_minor FROM verification_payments WHERE reference = ? AND status = 'paid'").get(reference);
      if (payment && event.event === "refund.processed" && Number(event.data.amount) === payment.amount_minor) {
        await db.transaction(async () => {
          await db.prepare("UPDATE verification_payments SET status = 'refunded' WHERE id = ?").run(payment.id);
          const subscription = await db.prepare("SELECT user_id FROM verification_subscriptions WHERE payment_id = ?").get(payment.id);
          await db.prepare("UPDATE verification_subscriptions SET status = 'refunded' WHERE payment_id = ? AND status IN ('active','cancelled')")
            .run(payment.id);
          await verificationAudit(db, subscription?.user_id || null, "subscription_refunded", {}, reference);
        })();
      }
      const renewal = await db.prepare(`
        SELECT r.subscription_id, r.amount_minor, r.currency, s.user_id
        FROM verification_renewals r JOIN verification_subscriptions s ON s.id = r.subscription_id
        WHERE r.reference = ?
      `).get(reference);
      if (renewal && event.event === "refund.processed" &&
        Number(event.data.amount) === renewal.amount_minor && (!event.data.currency || event.data.currency === renewal.currency)) {
        await db.transaction(async () => {
          await db.prepare("UPDATE verification_subscriptions SET status = 'refunded' WHERE id = ? AND status = 'active'").run(renewal.subscription_id);
          await verificationAudit(db, renewal.user_id, "subscription_renewal_refunded", {}, reference);
        })();
      }
      const campaign = await db.prepare("SELECT id, status, agreed_minor FROM sponsor_campaigns WHERE payment_reference = ?").get(reference);
      if (campaign && event.event === "refund.processed" && Number(event.data.amount) === campaign.agreed_minor) {
        await db.prepare(`
          UPDATE sponsor_campaigns SET refund_status = 'processed',
            status = CASE WHEN status IN ('pending_review','active') THEN 'completed' ELSE status END,
            end_at = CASE WHEN status IN ('pending_review','active') THEN ? ELSE end_at END,
            review_reason = CASE WHEN status = 'rejected' THEN review_reason ELSE 'Payment refunded by the provider.' END
          WHERE id = ?
        `).run(now(), campaign.id);
      } else if (campaign && event.event === "refund.failed") {
        await db.prepare("UPDATE sponsor_campaigns SET refund_status = 'failed' WHERE id = ?").run(campaign.id);
      }
    }
    res.status(200).json({ received: true });
  });

  app.get("/api/admin/creator/overview", requireAdmin, adminRateLimit, async (req, res) => {
    const users = (await db.prepare("SELECT COUNT(*) AS count FROM users").get()).count;
    const videos = (await db.prepare("SELECT COUNT(*) AS count FROM posts WHERE type = 'video'").get()).count;
    const live = (await db.prepare("SELECT COUNT(*) AS count FROM live_broadcasts WHERE status = 'live'").get()).count;
    const views = (await db.prepare("SELECT COUNT(*) AS count FROM video_view_sessions WHERE qualified = 1").get()).count;
    const applications = await db.prepare("SELECT status, COUNT(*) AS count FROM creator_applications GROUP BY status").all();
    const withdrawals = await db.prepare("SELECT status, COUNT(*) AS count, COALESCE(SUM(amount_minor),0) AS amount_minor FROM withdrawals GROUP BY status").all();
    const funds = await db.prepare(`
      SELECT source, currency, SUM(gross_amount_minor) AS gross_minor,
        SUM(expenses_minor) AS expense_minor, SUM(creator_pool_minor) AS creator_pool_minor
      FROM creator_revenue_funds WHERE status = 'confirmed' GROUP BY source, currency
    `).all();
    res.json({ users, videos, live, qualifiedViews: views, applications, withdrawals, confirmedRevenue: funds });
  });

  app.post("/api/admin/users/:userId/age-verification", requireAdmin, adminRateLimit, async (req, res) => {
    const user = await db.prepare("SELECT id, date_of_birth FROM users WHERE id = ?").get(req.params.userId);
    if (!user) fail(404, "User not found.");
    const verified = req.body?.verified;
    if (typeof verified !== "boolean") fail(400, "verified must be true or false.");
    if (verified && req.user.id === user.id) fail(403, "Administrators cannot verify their own adult age.");
    const verificationReference = typeof req.body?.verificationReference === "string"
      ? req.body.verificationReference.trim().slice(0, 120)
      : "";
    const age = ageInYears(user.date_of_birth);
    if (verified && (age === null || age < 18)) {
      fail(400, "The account must have a date of birth showing age 18 or older before age verification.");
    }
    if (verified && verificationReference.length < 12) {
      fail(400, "Record a non-sensitive verification method and audit reference before verifying adult age.");
    }
    const verifiedAt = verified ? now() : null;
    await db.prepare("UPDATE users SET age_verified_at = ?, age_verified_by = ? WHERE id = ?")
      .run(verifiedAt, verified ? req.user.id : null, user.id);
    await audit(
      db,
      req.user.id,
      verified ? "verify_adult_age" : "revoke_adult_age_verification",
      "user",
      user.id,
      {
        verificationReference: verified ? verificationReference : "",
      }
    );
    res.json({ verified, verifiedAt });
  });

  app.get("/api/admin/creator/applications", requireAdmin, adminRateLimit, async (_req, res) => {
    const applications = await db.prepare(`
      SELECT a.id, a.status, a.identity_status, a.community_status, a.statement,
        a.review_reason, a.created_at, a.reviewed_at, u.id AS user_id,
        u.username, u.display_name, u.created_at AS account_created_at,
        (SELECT COUNT(*) FROM follows f WHERE f.followed_id = u.id) AS followers,
        (SELECT COUNT(*) FROM video_view_sessions v JOIN posts p ON p.id = v.post_id
          WHERE p.user_id = u.id AND v.qualified = 1) AS qualified_views
      FROM creator_applications a JOIN users u ON u.id = a.user_id
      ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.created_at DESC
      LIMIT 100
    `).all();
    res.json({ applications });
  });

  app.put("/api/admin/creator/settings", requireAdmin, adminRateLimit, async (req, res) => {
    const numericRules = [
      ["minAccountAgeDays", "min_account_age_days", 0, 3650],
      ["minFollowers", "min_followers", 0, 100_000_000],
      ["minQualifiedViews", "min_qualified_views", 0, 1_000_000_000],
      ["minVideoSeconds", "min_video_seconds", 1, 60],
      ["rewardShareBps", "reward_share_bps", 0, 10_000],
    ];
    const updates = [];
    const values = [];
    for (const [input, column, min, max] of numericRules) {
      if (req.body?.[input] === undefined) continue;
      const value = Number(req.body[input]);
      if (!Number.isSafeInteger(value) || value < min || value > max) fail(400, `${input} is outside the supported range.`);
      updates.push(`${column} = ?`);
      values.push(value);
    }
    if (updates.length) {
      updates.push("updated_at = ?");
      values.push(now());
      await db.prepare(`UPDATE creator_settings SET ${updates.join(", ")} WHERE id = 1`).run(...values);
    }
    await audit(
      db,
      req.user.id,
      "update_creator_settings",
      "creator_settings",
      "1",
      req.body
    );
    res.json({ settings: await db.prepare("SELECT * FROM creator_settings WHERE id = 1").get() });
  });

  app.post("/api/admin/creator/applications/:id/review", requireAdmin, adminRateLimit, async (req, res) => {
    const application = await db.prepare("SELECT * FROM creator_applications WHERE id = ?").get(req.params.id);
    if (!application) fail(404, "Creator application not found.");
    const status = req.body?.status;
    const identityStatus = req.body?.identityStatus;
    const communityStatus = req.body?.communityStatus;
    const allowedStatus = ["approved", "rejected", "suspended"].includes(status);
    if (!allowedStatus || !["unverified", "pending", "verified", "rejected"].includes(identityStatus) ||
      !["review", "compliant", "restricted"].includes(communityStatus)) fail(400, "Review decision is invalid.");
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
    const verificationNote = typeof req.body?.verificationNote === "string" ? req.body.verificationNote.trim().slice(0, 1000) : "";
    if ((status !== "approved" || identityStatus !== "verified" || communityStatus !== "compliant") && !reason) {
      fail(400, "A reason is required for rejection, restriction, or incomplete verification.");
    }
    if (identityStatus === "verified" && verificationNote.length < 12) {
      fail(400, "Record a verification method and audit reference before marking identity as verified.");
    }
    await db.prepare(`
      UPDATE creator_applications SET status = ?, identity_status = ?, community_status = ?,
        review_reason = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?
    `).run(
      status,
      identityStatus,
      communityStatus,
      reason,
      now(),
      req.user.id,
      application.id
    );
    await audit(
      db,
      req.user.id,
      "review_creator_application",
      "creator_application",
      application.id,
      { status, identityStatus, communityStatus, reason, verificationNote }
    );
    res.json({ reviewed: true });
  });

  app.post("/api/admin/creator/revenue", requireAdmin, adminRateLimit, async (req, res) => {
    const source = req.body?.source;
    const externalReference = typeof req.body?.externalReference === "string" ? req.body.externalReference.trim() : "";
    const periodStart = req.body?.periodStart;
    const periodEnd = req.body?.periodEnd;
    const currency = typeof req.body?.currency === "string" ? req.body.currency.trim().toUpperCase() : "";
    if (currency && currency !== "NGN") fail(400, "Creator revenue must be reconciled in NGN before it can be allocated to this payout ledger.");
    const gross = Number(req.body?.grossAmountMinor);
    const expenses = Number(req.body?.expensesMinor || 0);
    const evidenceNote = typeof req.body?.evidenceNote === "string" ? req.body.evidenceNote.trim() : "";
    if (!["advertising", "sponsorship", "affiliate", "other"].includes(source) ||
      !externalReference || externalReference.length > 120 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(periodStart || "") || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd || "") || periodEnd < periodStart ||
      !/^[A-Z]{3}$/.test(currency) || !Number.isSafeInteger(gross) || gross <= 0 ||
      !Number.isSafeInteger(expenses) || expenses < 0 || expenses > gross || evidenceNote.length < 12 || evidenceNote.length > 1000) {
      fail(400, "Revenue report must include a valid period, currency, positive verified amount, costs, unique external reference, and reconciliation evidence.");
    }
    const settings = await db.prepare("SELECT reward_share_bps FROM creator_settings WHERE id = 1").get();
    const pool = Math.floor((gross - expenses) * settings.reward_share_bps / 10_000);
    const id = randomUUID();
    try {
      await db.prepare(`
        INSERT INTO creator_revenue_funds (id, source, external_reference, period_start, period_end, currency, gross_amount_minor, expenses_minor, creator_pool_minor, evidence_note, recorded_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        source,
        externalReference,
        periodStart,
        periodEnd,
        currency,
        gross,
        expenses,
        pool,
        evidenceNote,
        req.user.id,
        now()
      );
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") fail(409, "This external revenue reference has already been recorded.");
      throw error;
    }
    await audit(
      db,
      req.user.id,
      "record_verified_revenue",
      "revenue_fund",
      id,
      { source, externalReference, currency, gross, expenses, pool }
    );
    res.status(201).json({ fundId: id, grossAmountMinor: gross, expensesMinor: expenses, creatorPoolMinor: pool, currency });
  });

  app.post("/api/admin/creator/revenue/:fundId/allocate", requireAdmin, adminRateLimit, () => {
    fail(503, "Creator rewards based on video views are paused until playback can be verified with fraud-resistant signals.");
  });

  app.get("/api/admin/creator/reports", requireAdmin, adminRateLimit, async (_req, res) => {
    const auditLog = (await db.prepare(`
      SELECT a.*, u.username FROM monetization_audit_log a JOIN users u ON u.id = a.admin_id
      ORDER BY a.created_at DESC LIMIT 100
    `).all()).map((entry) => ({ ...entry, details: JSON.parse(entry.details_json || "{}") }));
    const reports = await db.prepare("SELECT * FROM safety_reports WHERE status IN ('open','reviewing') ORDER BY created_at ASC LIMIT 100").all();
    const suspiciousViews = await db.prepare(`
      SELECT v.id, v.post_id, v.viewer_id, v.risk_code, v.started_at, p.user_id AS creator_id
      FROM video_view_sessions v JOIN posts p ON p.id = v.post_id
      WHERE v.risk_code != '' ORDER BY v.started_at DESC LIMIT 100
    `).all();
    res.json({ auditLog, reports, suspiciousViews });
  });

  app.get("/api/admin/creator/withdrawals", requireAdmin, adminRateLimit, async (_req, res) => {
    const withdrawals = await db.prepare(`
      SELECT w.id, w.user_id, u.username, w.amount_minor, w.currency, w.fee_minor, w.status,
        w.destination_masked, w.failure_reason, w.created_at, w.updated_at
      FROM withdrawals w JOIN users u ON u.id = w.user_id
      WHERE w.status IN ('under_review','failed','reversed') ORDER BY w.created_at ASC LIMIT 100
    `).all();
    res.json({ withdrawals });
  });

}
