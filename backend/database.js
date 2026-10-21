import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export function openDatabase(databasePath = process.env.DATABASE_PATH || "backend/data/converse.sqlite") {
  const path = databasePath === ":memory:" ? databasePath : resolve(databasePath);
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });

  const db = new Database(path);
  db.pragma("foreign_keys = ON");
  if (path !== ":memory:") db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      identifier TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      cover_url TEXT,
      date_of_birth TEXT,
      age_verified_at INTEGER,
      age_verified_by TEXT,
      gender TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      avatar_gradient_json TEXT NOT NULL DEFAULT '["#FF6A3D","#FF3D6A"]',
      cover_gradient_json TEXT NOT NULL DEFAULT '["#FF6A3D","#3D7EFF"]',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      preferences_json TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS profile_views (
      profile_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      viewer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      viewed_at INTEGER NOT NULL,
      read_at INTEGER,
      PRIMARY KEY (profile_user_id, viewer_user_id),
      CHECK (profile_user_id != viewer_user_id)
    );
    CREATE INDEX IF NOT EXISTS profile_views_owner_time ON profile_views(profile_user_id, viewed_at DESC);
    CREATE TABLE IF NOT EXISTS ai_conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'New conversation',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ai_conversations_user_updated ON ai_conversations(user_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS ai_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user','assistant')),
      content TEXT NOT NULL,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ai_messages_conversation ON ai_messages(conversation_id, created_at, id);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS media_generation_jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      prediction_id TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS media_generation_jobs_user ON media_generation_jobs(user_id, created_at);
    CREATE TABLE IF NOT EXISTS passkeys (
      credential_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      public_key TEXT NOT NULL,
      counter INTEGER NOT NULL,
      transports_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS passkeys_user ON passkeys(user_id);
    CREATE TABLE IF NOT EXISTS webauthn_challenges (
      flow_id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL,
      challenge TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth_transactions (
      state TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      nonce TEXT NOT NULL,
      code_verifier TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth_identities (
      provider TEXT NOT NULL,
      subject TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      PRIMARY KEY (provider, subject),
      UNIQUE (provider, user_id)
    );

    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      caption TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'text',
      media_json TEXT NOT NULL DEFAULT '[]',
      sound_json TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      location TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS posts_feed ON posts(created_at DESC, id DESC);
    CREATE TABLE IF NOT EXISTS follows (
      follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      followed_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (follower_id, followed_id),
      CHECK (follower_id != followed_id)
    );
    CREATE INDEX IF NOT EXISTS follows_followed ON follows(followed_id);
    CREATE TABLE IF NOT EXISTS follow_requests (
      follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      followed_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (follower_id, followed_id),
      CHECK (follower_id != followed_id)
    );
    CREATE INDEX IF NOT EXISTS follow_requests_followed ON follow_requests(followed_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS likes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, post_id)
    );
    CREATE TABLE IF NOT EXISTS bookmarks (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, post_id)
    );
    CREATE TABLE IF NOT EXISTS reposts (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, post_id)
    );
    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'text',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS comments_post ON comments(post_id, created_at);
    CREATE TABLE IF NOT EXISTS comment_hidden (
      comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (comment_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      member_low TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      member_high TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      UNIQUE (member_low, member_high),
      CHECK (member_low < member_high)
    );
    CREATE TABLE IF NOT EXISTS chat_groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_group_members (
      group_id TEXT NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (group_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS chat_group_members_user ON chat_group_members(user_id, joined_at DESC);
    CREATE TABLE IF NOT EXISTS chat_group_messages (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'text',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_group_messages_history ON chat_group_messages(group_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'text',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      edited_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS message_hidden (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (message_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS non_direct_message_hidden (
      message_type TEXT NOT NULL CHECK (message_type IN ('group', 'ai')),
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (message_type, message_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS saved_media (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'file', 'link')),
      label TEXT NOT NULL DEFAULT '',
      media_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS saved_media_user_created ON saved_media(user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS message_poll_votes (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      option_index INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS creator_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      min_account_age_days INTEGER NOT NULL DEFAULT 30 CHECK (min_account_age_days >= 0),
      min_followers INTEGER NOT NULL DEFAULT 1000 CHECK (min_followers >= 0),
      min_qualified_views INTEGER NOT NULL DEFAULT 10000 CHECK (min_qualified_views >= 0),
      min_video_seconds INTEGER NOT NULL DEFAULT 5 CHECK (min_video_seconds BETWEEN 1 AND 60),
      reward_share_bps INTEGER NOT NULL DEFAULT 5000 CHECK (reward_share_bps BETWEEN 0 AND 10000),
      updated_at INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO creator_settings (id, updated_at) VALUES (1, unixepoch() * 1000);
    CREATE TABLE IF NOT EXISTS creator_applications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspended')),
      identity_status TEXT NOT NULL DEFAULT 'unverified' CHECK (identity_status IN ('unverified','pending','verified','rejected')),
      community_status TEXT NOT NULL DEFAULT 'review' CHECK (community_status IN ('review','compliant','restricted')),
      statement TEXT NOT NULL DEFAULT '',
      review_reason TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      reviewed_at INTEGER,
      reviewed_by TEXT REFERENCES users(id),
      UNIQUE (user_id)
    );
    CREATE INDEX IF NOT EXISTS creator_applications_status ON creator_applications(status, created_at);
    CREATE TABLE IF NOT EXISTS video_view_sessions (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      started_at INTEGER NOT NULL,
      completed_at INTEGER,
      qualified INTEGER NOT NULL DEFAULT 0 CHECK (qualified IN (0,1)),
      risk_code TEXT NOT NULL DEFAULT '',
      day_key TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS video_view_sessions_post ON video_view_sessions(post_id, qualified, started_at);
    CREATE INDEX IF NOT EXISTS video_view_sessions_viewer ON video_view_sessions(viewer_id, started_at);
    CREATE UNIQUE INDEX IF NOT EXISTS qualified_video_view_per_day
      ON video_view_sessions(post_id, viewer_id, day_key) WHERE qualified = 1;
    CREATE TABLE IF NOT EXISTS video_share_events (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS live_reactions (
      broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (broadcast_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS live_share_events (
      id TEXT PRIMARY KEY,
      broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS creator_revenue_funds (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL CHECK (source IN ('advertising','sponsorship','affiliate','other')),
      external_reference TEXT NOT NULL UNIQUE,
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      currency TEXT NOT NULL,
      gross_amount_minor INTEGER NOT NULL CHECK (gross_amount_minor > 0),
      expenses_minor INTEGER NOT NULL DEFAULT 0 CHECK (expenses_minor >= 0),
      creator_pool_minor INTEGER NOT NULL CHECK (creator_pool_minor >= 0),
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','reversed')),
      evidence_note TEXT NOT NULL,
      recorded_by TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS creator_cash_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('video_reward','live_gift','withdrawal_reserve','withdrawal_release','adjustment')),
      amount_minor INTEGER NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','confirmed','reserved','reversed','failed')),
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE (source_type, source_id, user_id, kind)
    );
    CREATE INDEX IF NOT EXISTS creator_cash_ledger_user ON creator_cash_ledger(user_id, status, created_at);
    CREATE TABLE IF NOT EXISTS creator_reward_allocations (
      id TEXT PRIMARY KEY,
      fund_id TEXT NOT NULL REFERENCES creator_revenue_funds(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      qualified_views INTEGER NOT NULL CHECK (qualified_views > 0),
      amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE (fund_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS live_broadcasts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      room_name TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      cover_url TEXT,
      status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live','ended','failed','removed')),
      provider TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      error_code TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS live_broadcasts_status ON live_broadcasts(status, started_at DESC);
    CREATE TABLE IF NOT EXISTS live_viewer_sessions (
      id TEXT PRIMARY KEY,
      broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      left_at INTEGER,
      UNIQUE (broadcast_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS live_comments (
      id TEXT PRIMARY KEY,
      broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden','removed')),
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS live_comments_stream ON live_comments(broadcast_id, created_at);
    CREATE TABLE IF NOT EXISTS account_blocks (
      blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id),
      CHECK (blocker_id != blocked_id)
    );
    CREATE TABLE IF NOT EXISTS safety_reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL REFERENCES users(id),
      reported_user_id TEXT NOT NULL REFERENCES users(id),
      content_type TEXT NOT NULL,
      content_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewing','resolved','dismissed')),
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gift_catalog (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      emoji TEXT NOT NULL,
      coin_value INTEGER NOT NULL CHECK (coin_value > 0),
      animation TEXT NOT NULL DEFAULT 'pop',
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1))
    );
    INSERT OR IGNORE INTO gift_catalog (id, name, emoji, coin_value, animation) VALUES
      ('heart','Heart','💖',10,'float'),
      ('rose','Rose','🌹',50,'rise'),
      ('star','Star','⭐',100,'sparkle'),
      ('crown','Crown','👑',500,'burst');
    CREATE TABLE IF NOT EXISTS gift_orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      reference TEXT NOT NULL UNIQUE,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      coins INTEGER NOT NULL CHECK (coins > 0),
      currency TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','reversed')),
      created_at INTEGER NOT NULL,
      paid_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS gift_wallet_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      amount_coins INTEGER NOT NULL,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE (source_type, source_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS live_gifts (
      id TEXT PRIMARY KEY,
      broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id),
      sender_id TEXT NOT NULL REFERENCES users(id),
      recipient_id TEXT NOT NULL REFERENCES users(id),
      gift_id TEXT NOT NULL REFERENCES gift_catalog(id),
      idempotency_key TEXT NOT NULL,
      coin_value INTEGER NOT NULL CHECK (coin_value > 0),
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','reversed')),
      created_at INTEGER NOT NULL,
      UNIQUE (sender_id, idempotency_key)
    );
    CREATE TABLE IF NOT EXISTS withdrawals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      idempotency_key TEXT NOT NULL,
      provider_reference TEXT UNIQUE,
      recipient_code TEXT,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      currency TEXT NOT NULL,
      fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed','reversed','under_review')),
      destination_masked TEXT NOT NULL,
      failure_reason TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (user_id, idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS withdrawals_status ON withdrawals(status, created_at);
    CREATE TABLE IF NOT EXISTS sponsor_campaigns (
      id TEXT PRIMARY KEY,
      advertiser_id TEXT NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      placement TEXT NOT NULL CHECK (placement IN ('post','video','live','discovery')),
      status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment','pending_review','approved','active','completed','rejected')),
      agreed_minor INTEGER NOT NULL CHECK (agreed_minor > 0),
      currency TEXT NOT NULL,
      payment_reference TEXT UNIQUE,
      refund_status TEXT NOT NULL DEFAULT 'none' CHECK (refund_status IN ('none','requested','processed','failed')),
      start_at INTEGER,
      end_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS verification_payments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reference TEXT NOT NULL UNIQUE,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      currency TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','refunded')),
      created_at INTEGER NOT NULL,
      paid_at INTEGER,
      authorization_url TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS verification_payments_user ON verification_payments(user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS verification_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      payment_id TEXT NOT NULL UNIQUE REFERENCES verification_payments(id),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled','expired','refunded','revoked')),
      starts_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      cancelled_at INTEGER,
      provider_code TEXT UNIQUE,
      provider_customer_code TEXT,
      provider_email_token TEXT,
      cancel_at_period_end INTEGER NOT NULL DEFAULT 0 CHECK (cancel_at_period_end IN (0,1)),
      renewal_failed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS verification_subscriptions_active ON verification_subscriptions(user_id, status, expires_at DESC);
    CREATE TABLE IF NOT EXISTS verification_renewals (
      reference TEXT PRIMARY KEY,
      subscription_id TEXT NOT NULL REFERENCES verification_subscriptions(id),
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      currency TEXT NOT NULL,
      paid_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS verification_audit_log (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      provider_reference TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS verification_audit_user ON verification_audit_log(user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS verification_applications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('identity','business')),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspended','revoked')),
      applicant_name TEXT NOT NULL,
      organization_name TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      statement TEXT NOT NULL DEFAULT '',
      review_notes TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      reviewed_at INTEGER,
      reviewed_by TEXT REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS verification_applications_status ON verification_applications(status, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS verification_pending_application ON verification_applications(user_id, kind) WHERE status = 'pending';
    CREATE TABLE IF NOT EXISTS promotion_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      min_budget_minor INTEGER NOT NULL DEFAULT 10000 CHECK (min_budget_minor > 0),
      max_budget_minor INTEGER NOT NULL DEFAULT 100000000 CHECK (max_budget_minor >= min_budget_minor),
      cpm_minor INTEGER NOT NULL DEFAULT 100000 CHECK (cpm_minor > 0),
      tax_basis_points INTEGER NOT NULL DEFAULT 0 CHECK (tax_basis_points >= 0),
      currency TEXT NOT NULL DEFAULT 'NGN',
      durations_json TEXT NOT NULL DEFAULT '[1,3,7,14]',
      targeting_json TEXT NOT NULL DEFAULT '["everyone","followers"]'
    );
    INSERT OR IGNORE INTO promotion_settings (id) VALUES (1);
    CREATE TABLE IF NOT EXISTS promotion_events (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES sponsor_campaigns(id) ON DELETE CASCADE,
      viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL CHECK (event_type IN ('impression','view')),
      event_date TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE (campaign_id, viewer_id, event_type, event_date)
    );
    CREATE TABLE IF NOT EXISTS promotion_deliveries (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES sponsor_campaigns(id) ON DELETE CASCADE,
      viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      delivered_at INTEGER NOT NULL,
      started_at INTEGER,
      completed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS promotion_deliveries_viewer ON promotion_deliveries(viewer_id, delivered_at DESC);
    CREATE TABLE IF NOT EXISTS monetization_audit_log (
      id TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
  `);

  const verificationPaymentColumns = db.prepare("PRAGMA table_info(verification_payments)").all().map((column) => column.name);
  if (!verificationPaymentColumns.includes("authorization_url")) {
    db.exec("ALTER TABLE verification_payments ADD COLUMN authorization_url TEXT NOT NULL DEFAULT ''");
  }

  const verificationSubscriptionColumns = db.prepare("PRAGMA table_info(verification_subscriptions)").all().map((column) => column.name);
  const verificationSubscriptionSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'verification_subscriptions'").get()?.sql || "";
  if (!verificationSubscriptionColumns.includes("provider_code") ||
    !verificationSubscriptionColumns.includes("renewal_failed_at") ||
    !verificationSubscriptionSchema.includes("'revoked'")) {
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec(`
      BEGIN;
      CREATE TABLE verification_subscriptions_migrated (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        payment_id TEXT NOT NULL UNIQUE REFERENCES verification_payments(id),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled','expired','refunded','revoked')),
        starts_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        cancelled_at INTEGER,
        provider_code TEXT UNIQUE,
        provider_customer_code TEXT,
        provider_email_token TEXT,
        cancel_at_period_end INTEGER NOT NULL DEFAULT 0 CHECK (cancel_at_period_end IN (0,1)),
        renewal_failed_at INTEGER
      );
      INSERT INTO verification_subscriptions_migrated (id, user_id, payment_id, status, starts_at, expires_at, cancelled_at)
        SELECT id, user_id, payment_id, status, starts_at, expires_at, cancelled_at FROM verification_subscriptions;
      DROP TABLE verification_subscriptions;
      ALTER TABLE verification_subscriptions_migrated RENAME TO verification_subscriptions;
      CREATE INDEX verification_subscriptions_active ON verification_subscriptions(user_id, status, expires_at DESC);
      COMMIT;
    `);
    db.exec("PRAGMA foreign_keys = ON");
  }

  const aiMessageColumns = db.prepare("PRAGMA table_info(ai_messages)").all();
  if (!aiMessageColumns.some((column) => column.name === "attachments_json")) {
    db.exec("ALTER TABLE ai_messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'");
  }

  const campaignColumns = db.prepare("PRAGMA table_info(sponsor_campaigns)").all().map((column) => column.name);
  if (!campaignColumns.includes("post_id")) db.exec("ALTER TABLE sponsor_campaigns ADD COLUMN post_id TEXT REFERENCES posts(id)");
  if (!campaignColumns.includes("idempotency_key")) db.exec("ALTER TABLE sponsor_campaigns ADD COLUMN idempotency_key TEXT");
  if (!campaignColumns.includes("authorization_url")) db.exec("ALTER TABLE sponsor_campaigns ADD COLUMN authorization_url TEXT");
  if (!campaignColumns.includes("refund_status")) db.exec("ALTER TABLE sponsor_campaigns ADD COLUMN refund_status TEXT NOT NULL DEFAULT 'none'");
  if (!campaignColumns.includes("budget_minor")) {
    db.exec("ALTER TABLE sponsor_campaigns ADD COLUMN budget_minor INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE sponsor_campaigns SET budget_minor = agreed_minor");
  }
  if (!campaignColumns.includes("duration_days")) db.exec("ALTER TABLE sponsor_campaigns ADD COLUMN duration_days INTEGER NOT NULL DEFAULT 1");
  if (!campaignColumns.includes("targeting_json")) db.exec("ALTER TABLE sponsor_campaigns ADD COLUMN targeting_json TEXT NOT NULL DEFAULT '{\"audience\":\"everyone\"}'");
  if (!campaignColumns.includes("impressions")) db.exec("ALTER TABLE sponsor_campaigns ADD COLUMN impressions INTEGER NOT NULL DEFAULT 0");
  if (!campaignColumns.includes("paid_views")) db.exec("ALTER TABLE sponsor_campaigns ADD COLUMN paid_views INTEGER NOT NULL DEFAULT 0");
  if (!campaignColumns.includes("spent_minor")) db.exec("ALTER TABLE sponsor_campaigns ADD COLUMN spent_minor INTEGER NOT NULL DEFAULT 0");
  if (!campaignColumns.includes("review_reason")) db.exec("ALTER TABLE sponsor_campaigns ADD COLUMN review_reason TEXT NOT NULL DEFAULT ''");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS sponsor_campaign_idempotency ON sponsor_campaigns(advertiser_id, idempotency_key) WHERE idempotency_key IS NOT NULL");
  db.exec("CREATE INDEX IF NOT EXISTS sponsor_campaign_delivery ON sponsor_campaigns(status, start_at, end_at, spent_minor)");
  const promotionSettingsColumns = db.prepare("PRAGMA table_info(promotion_settings)").all().map((column) => column.name);
  if (!promotionSettingsColumns.includes("max_budget_minor")) {
    db.exec("ALTER TABLE promotion_settings ADD COLUMN max_budget_minor INTEGER NOT NULL DEFAULT 100000000");
  }
  const promotionDeliveryColumns = db.prepare("PRAGMA table_info(promotion_deliveries)").all().map((column) => column.name);
  if (!promotionDeliveryColumns.includes("started_at")) db.exec("ALTER TABLE promotion_deliveries ADD COLUMN started_at INTEGER");

  const commentColumns = db.prepare("PRAGMA table_info(comments)").all().map((column) => column.name);
  if (!commentColumns.includes("kind")) db.exec("ALTER TABLE comments ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'");
  if (!commentColumns.includes("payload_json")) db.exec("ALTER TABLE comments ADD COLUMN payload_json TEXT NOT NULL DEFAULT '{}'");
  const userColumns = db.prepare("PRAGMA table_info(users)").all().map((column) => column.name);
  if (!userColumns.includes("date_of_birth")) db.exec("ALTER TABLE users ADD COLUMN date_of_birth TEXT");
  if (!userColumns.includes("age_verified_at")) db.exec("ALTER TABLE users ADD COLUMN age_verified_at INTEGER");
  if (!userColumns.includes("age_verified_by")) db.exec("ALTER TABLE users ADD COLUMN age_verified_by TEXT");
  if (!userColumns.includes("gender")) db.exec("ALTER TABLE users ADD COLUMN gender TEXT NOT NULL DEFAULT ''");
  if (!userColumns.includes("location")) db.exec("ALTER TABLE users ADD COLUMN location TEXT NOT NULL DEFAULT ''");
  if (!userColumns.includes("avatar_gradient_json")) {
    db.exec(`ALTER TABLE users ADD COLUMN avatar_gradient_json TEXT NOT NULL DEFAULT '["#FF6A3D","#FF3D6A"]'`);
  }
  if (!userColumns.includes("cover_gradient_json")) {
    db.exec(`ALTER TABLE users ADD COLUMN cover_gradient_json TEXT NOT NULL DEFAULT '["#FF6A3D","#3D7EFF"]'`);
  }
  const messageColumns = db.prepare("PRAGMA table_info(messages)").all().map((column) => column.name);
  if (!messageColumns.includes("payload_json")) {
    db.exec("ALTER TABLE messages ADD COLUMN payload_json TEXT NOT NULL DEFAULT '{}'");
  }
  const postColumns = db.prepare("PRAGMA table_info(posts)").all().map((column) => column.name);
  if (!postColumns.includes("sound_json")) db.exec("ALTER TABLE posts ADD COLUMN sound_json TEXT");

  return db;
}
