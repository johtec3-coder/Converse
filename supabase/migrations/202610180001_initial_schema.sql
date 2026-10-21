-- Initial PostgreSQL schema for Converse. Contains schema only, no user records.
-- Apply only to a new, empty Supabase project after verifying the target.
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA extensions;
SET search_path = public, extensions;

CREATE TABLE creator_settings (
      id BIGINT PRIMARY KEY CHECK (id = 1),
      min_account_age_days BIGINT NOT NULL DEFAULT 30 CHECK (min_account_age_days >= 0),
      min_followers BIGINT NOT NULL DEFAULT 1000 CHECK (min_followers >= 0),
      min_qualified_views BIGINT NOT NULL DEFAULT 10000 CHECK (min_qualified_views >= 0),
      min_video_seconds BIGINT NOT NULL DEFAULT 5 CHECK (min_video_seconds BETWEEN 1 AND 60),
      reward_share_bps BIGINT NOT NULL DEFAULT 5000 CHECK (reward_share_bps BETWEEN 0 AND 10000),
      updated_at BIGINT NOT NULL
    );

CREATE TABLE gift_catalog (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      emoji TEXT NOT NULL,
      coin_value BIGINT NOT NULL CHECK (coin_value > 0),
      animation TEXT NOT NULL DEFAULT 'pop',
      enabled BIGINT NOT NULL DEFAULT 1 CHECK (enabled IN (0,1))
    );

CREATE TABLE oauth_transactions (
      state TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      nonce TEXT NOT NULL,
      code_verifier TEXT NOT NULL,
      expires_at BIGINT NOT NULL
    );

CREATE TABLE promotion_settings (
      id BIGINT PRIMARY KEY CHECK (id = 1),
      min_budget_minor BIGINT NOT NULL DEFAULT 10000 CHECK (min_budget_minor > 0),
      cpm_minor BIGINT NOT NULL DEFAULT 100000 CHECK (cpm_minor > 0),
      tax_basis_points BIGINT NOT NULL DEFAULT 0 CHECK (tax_basis_points >= 0),
      currency TEXT NOT NULL DEFAULT 'NGN',
      durations_json TEXT NOT NULL DEFAULT '[1,3,7,14]',
      targeting_json TEXT NOT NULL DEFAULT '["everyone","followers"]'
    , max_budget_minor BIGINT NOT NULL DEFAULT 100000000);

CREATE TABLE users (
      id TEXT PRIMARY KEY,
      identifier TEXT NOT NULL UNIQUE,
      username CITEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      cover_url TEXT,
      avatar_gradient_json TEXT NOT NULL DEFAULT '["#FF6A3D","#FF3D6A"]',
      cover_gradient_json TEXT NOT NULL DEFAULT '["#FF6A3D","#3D7EFF"]',
      created_at BIGINT NOT NULL
    , date_of_birth TEXT, gender TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', age_verified_at BIGINT, age_verified_by TEXT);

CREATE TABLE verification_applications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('identity','business')),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspended','revoked')),
      applicant_name TEXT NOT NULL,
      organization_name TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      statement TEXT NOT NULL DEFAULT '',
      review_notes TEXT NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      reviewed_at BIGINT,
      reviewed_by TEXT REFERENCES users(id)
    );

CREATE TABLE verification_audit_log (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      provider_reference TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at BIGINT NOT NULL
    );

CREATE TABLE verification_payments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reference TEXT NOT NULL UNIQUE,
      amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
      currency TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','refunded')),
      created_at BIGINT NOT NULL,
      paid_at BIGINT
    , authorization_url TEXT NOT NULL DEFAULT '');

CREATE TABLE "verification_subscriptions" (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        payment_id TEXT NOT NULL UNIQUE REFERENCES verification_payments(id),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled','expired','refunded','revoked')),
        starts_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL,
        cancelled_at BIGINT,
        provider_code TEXT UNIQUE,
        provider_customer_code TEXT,
        provider_email_token TEXT,
        cancel_at_period_end BIGINT NOT NULL DEFAULT 0 CHECK (cancel_at_period_end IN (0,1)),
        renewal_failed_at BIGINT
      );

CREATE TABLE webauthn_challenges (
      flow_id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL,
      challenge TEXT NOT NULL,
      expires_at BIGINT NOT NULL
    );

CREATE TABLE withdrawals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      idempotency_key TEXT NOT NULL,
      provider_reference TEXT UNIQUE,
      recipient_code TEXT,
      amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
      currency TEXT NOT NULL,
      fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed','reversed','under_review')),
      destination_masked TEXT NOT NULL,
      failure_reason TEXT NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      UNIQUE (user_id, idempotency_key)
    );

CREATE TABLE account_blocks (
      blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id),
      CHECK (blocker_id != blocked_id)
    );

CREATE TABLE ai_conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'New conversation',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );

CREATE TABLE ai_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user','assistant')),
      content TEXT NOT NULL,
      created_at BIGINT NOT NULL
    , attachments_json TEXT NOT NULL DEFAULT '[]');

CREATE TABLE chat_groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL
    );

CREATE TABLE conversations (
      id TEXT PRIMARY KEY,
      member_low TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      member_high TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL,
      UNIQUE (member_low, member_high),
      CHECK (member_low < member_high)
    );

CREATE TABLE creator_applications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspended')),
      identity_status TEXT NOT NULL DEFAULT 'unverified' CHECK (identity_status IN ('unverified','pending','verified','rejected')),
      community_status TEXT NOT NULL DEFAULT 'review' CHECK (community_status IN ('review','compliant','restricted')),
      statement TEXT NOT NULL DEFAULT '',
      review_reason TEXT NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      reviewed_at BIGINT,
      reviewed_by TEXT REFERENCES users(id),
      UNIQUE (user_id)
    );

CREATE TABLE creator_cash_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('video_reward','live_gift','withdrawal_reserve','withdrawal_release','adjustment')),
      amount_minor BIGINT NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','confirmed','reserved','reversed','failed')),
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      UNIQUE (source_type, source_id, user_id, kind)
    );

CREATE TABLE creator_revenue_funds (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL CHECK (source IN ('advertising','sponsorship','affiliate','other')),
      external_reference TEXT NOT NULL UNIQUE,
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      currency TEXT NOT NULL,
      gross_amount_minor BIGINT NOT NULL CHECK (gross_amount_minor > 0),
      expenses_minor BIGINT NOT NULL DEFAULT 0 CHECK (expenses_minor >= 0),
      creator_pool_minor BIGINT NOT NULL CHECK (creator_pool_minor >= 0),
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','reversed')),
      evidence_note TEXT NOT NULL,
      recorded_by TEXT NOT NULL REFERENCES users(id),
      created_at BIGINT NOT NULL
    );

CREATE TABLE creator_reward_allocations (
      id TEXT PRIMARY KEY,
      fund_id TEXT NOT NULL REFERENCES creator_revenue_funds(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      qualified_views BIGINT NOT NULL CHECK (qualified_views > 0),
      amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      UNIQUE (fund_id, user_id)
    );

CREATE TABLE follows (
      follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      followed_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (follower_id, followed_id),
      CHECK (follower_id != followed_id)
    );

CREATE TABLE follow_requests (
      follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      followed_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (follower_id, followed_id),
      CHECK (follower_id != followed_id)
    );

CREATE TABLE gift_orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      reference TEXT NOT NULL UNIQUE,
      amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
      coins BIGINT NOT NULL CHECK (coins > 0),
      currency TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','reversed')),
      created_at BIGINT NOT NULL,
      paid_at BIGINT
    );

CREATE TABLE gift_wallet_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      amount_coins BIGINT NOT NULL,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      UNIQUE (source_type, source_id, user_id)
    );

CREATE TABLE live_broadcasts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      room_name TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      cover_url TEXT,
      status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live','ended','failed','removed')),
      provider TEXT NOT NULL,
      started_at BIGINT NOT NULL,
      ended_at BIGINT,
      error_code TEXT NOT NULL DEFAULT ''
    );

CREATE TABLE live_comments (
      id TEXT PRIMARY KEY,
      broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden','removed')),
      created_at BIGINT NOT NULL
    );

CREATE TABLE live_gifts (
      id TEXT PRIMARY KEY,
      broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id),
      sender_id TEXT NOT NULL REFERENCES users(id),
      recipient_id TEXT NOT NULL REFERENCES users(id),
      gift_id TEXT NOT NULL REFERENCES gift_catalog(id),
      idempotency_key TEXT NOT NULL,
      coin_value BIGINT NOT NULL CHECK (coin_value > 0),
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','reversed')),
      created_at BIGINT NOT NULL,
      UNIQUE (sender_id, idempotency_key)
    );

CREATE TABLE live_reactions (
      broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (broadcast_id, user_id)
    );

CREATE TABLE live_share_events (
      id TEXT PRIMARY KEY,
      broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL
    );

CREATE TABLE live_viewer_sessions (
      id TEXT PRIMARY KEY,
      broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at BIGINT NOT NULL,
      last_seen_at BIGINT NOT NULL,
      left_at BIGINT,
      UNIQUE (broadcast_id, user_id)
    );

CREATE TABLE media_generation_jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      prediction_id TEXT NOT NULL UNIQUE,
      created_at BIGINT NOT NULL
    );

CREATE TABLE messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'text',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at BIGINT NOT NULL,
      edited_at BIGINT
    );

CREATE TABLE monetization_audit_log (
      id TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at BIGINT NOT NULL
    );

CREATE TABLE oauth_identities (
      provider TEXT NOT NULL,
      subject TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      PRIMARY KEY (provider, subject),
      UNIQUE (provider, user_id)
    );

CREATE TABLE passkeys (
      credential_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      public_key TEXT NOT NULL,
      counter BIGINT NOT NULL,
      transports_json TEXT NOT NULL DEFAULT '[]',
      created_at BIGINT NOT NULL
    );

CREATE TABLE posts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      caption TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'text',
      media_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      location TEXT NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    , sound_json TEXT);

CREATE TABLE reposts (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, post_id)
    );

CREATE TABLE safety_reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL REFERENCES users(id),
      reported_user_id TEXT NOT NULL REFERENCES users(id),
      content_type TEXT NOT NULL,
      content_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewing','resolved','dismissed')),
      created_at BIGINT NOT NULL
    );

CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL
    );

CREATE TABLE sponsor_campaigns (
      id TEXT PRIMARY KEY,
      advertiser_id TEXT NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      placement TEXT NOT NULL CHECK (placement IN ('post','video','live','discovery')),
      status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment','pending_review','approved','active','completed','rejected')),
      agreed_minor BIGINT NOT NULL CHECK (agreed_minor > 0),
      currency TEXT NOT NULL,
      payment_reference TEXT UNIQUE,
      start_at BIGINT,
      end_at BIGINT,
      created_at BIGINT NOT NULL
    , post_id TEXT REFERENCES posts(id), idempotency_key TEXT, duration_days BIGINT NOT NULL DEFAULT 1, targeting_json TEXT NOT NULL DEFAULT '{"audience":"everyone"}', impressions BIGINT NOT NULL DEFAULT 0, paid_views BIGINT NOT NULL DEFAULT 0, spent_minor BIGINT NOT NULL DEFAULT 0, review_reason TEXT NOT NULL DEFAULT '', authorization_url TEXT, budget_minor BIGINT NOT NULL DEFAULT 0, refund_status TEXT NOT NULL DEFAULT 'none');

CREATE TABLE user_preferences (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      preferences_json TEXT NOT NULL DEFAULT '{}',
      updated_at BIGINT NOT NULL
    );

CREATE TABLE profile_views (
      profile_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      viewer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      viewed_at BIGINT NOT NULL,
      read_at BIGINT,
      PRIMARY KEY (profile_user_id, viewer_user_id),
      CHECK (profile_user_id <> viewer_user_id)
    );
CREATE INDEX profile_views_owner_time ON profile_views(profile_user_id, viewed_at DESC);

CREATE TABLE verification_renewals (
      reference TEXT PRIMARY KEY,
      subscription_id TEXT NOT NULL REFERENCES verification_subscriptions(id),
      amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
      currency TEXT NOT NULL,
      paid_at BIGINT NOT NULL
    );

CREATE TABLE video_share_events (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL
    );

CREATE TABLE video_view_sessions (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      started_at BIGINT NOT NULL,
      completed_at BIGINT,
      qualified BIGINT NOT NULL DEFAULT 0 CHECK (qualified IN (0,1)),
      risk_code TEXT NOT NULL DEFAULT '',
      day_key TEXT NOT NULL
    );

CREATE TABLE bookmarks (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, post_id)
    );

CREATE TABLE chat_group_members (
      group_id TEXT NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
      joined_at BIGINT NOT NULL,
      PRIMARY KEY (group_id, user_id)
    );

CREATE TABLE chat_group_messages (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'text',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at BIGINT NOT NULL
    );

CREATE TABLE comments (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'text',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at BIGINT NOT NULL
    );

CREATE TABLE likes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, post_id)
    );

CREATE TABLE message_hidden (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (message_id, user_id)
    );

CREATE TABLE non_direct_message_hidden (
      message_type TEXT NOT NULL CHECK (message_type IN ('group', 'ai')),
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (message_type, message_id, user_id)
    );

CREATE TABLE saved_media (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'file', 'link')),
      label TEXT NOT NULL DEFAULT '',
      media_json TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );

CREATE INDEX saved_media_user_created ON saved_media(user_id, created_at DESC);

CREATE TABLE message_poll_votes (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      option_index BIGINT NOT NULL,
      PRIMARY KEY (message_id, user_id)
    );

CREATE TABLE promotion_deliveries (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES sponsor_campaigns(id) ON DELETE CASCADE,
      viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      delivered_at BIGINT NOT NULL,
      completed_at BIGINT
    , started_at BIGINT);

CREATE TABLE promotion_events (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES sponsor_campaigns(id) ON DELETE CASCADE,
      viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL CHECK (event_type IN ('impression','view')),
      event_date TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      UNIQUE (campaign_id, viewer_id, event_type, event_date)
    );

CREATE TABLE comment_hidden (
      comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (comment_id, user_id)
    );

CREATE INDEX ai_conversations_user_updated ON ai_conversations(user_id, updated_at DESC);

CREATE INDEX ai_messages_conversation ON ai_messages(conversation_id, created_at, id);

CREATE INDEX chat_group_members_user ON chat_group_members(user_id, joined_at DESC);

CREATE INDEX chat_group_messages_history ON chat_group_messages(group_id, created_at DESC);

CREATE INDEX comments_post ON comments(post_id, created_at);

CREATE INDEX creator_applications_status ON creator_applications(status, created_at);

CREATE INDEX creator_cash_ledger_user ON creator_cash_ledger(user_id, status, created_at);

CREATE INDEX follows_followed ON follows(followed_id);

CREATE INDEX follow_requests_followed ON follow_requests(followed_id, created_at DESC);

CREATE INDEX live_broadcasts_status ON live_broadcasts(status, started_at DESC);

CREATE INDEX live_comments_stream ON live_comments(broadcast_id, created_at);

CREATE INDEX media_generation_jobs_user ON media_generation_jobs(user_id, created_at);

CREATE INDEX messages_conversation ON messages(conversation_id, created_at DESC);

CREATE INDEX passkeys_user ON passkeys(user_id);

CREATE INDEX posts_feed ON posts(created_at DESC, id DESC);

CREATE INDEX promotion_deliveries_viewer ON promotion_deliveries(viewer_id, delivered_at DESC);

CREATE UNIQUE INDEX qualified_video_view_per_day
      ON video_view_sessions(post_id, viewer_id, day_key) WHERE qualified = 1;

CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE INDEX sponsor_campaign_delivery ON sponsor_campaigns(status, start_at, end_at, spent_minor);

CREATE UNIQUE INDEX sponsor_campaign_idempotency ON sponsor_campaigns(advertiser_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX verification_applications_status ON verification_applications(status, created_at);

CREATE INDEX verification_audit_user ON verification_audit_log(user_id, created_at DESC);

CREATE INDEX verification_payments_user ON verification_payments(user_id, created_at DESC);

CREATE UNIQUE INDEX verification_pending_application ON verification_applications(user_id, kind) WHERE status = 'pending';

CREATE INDEX verification_subscriptions_active ON verification_subscriptions(user_id, status, expires_at DESC);

CREATE INDEX video_view_sessions_post ON video_view_sessions(post_id, qualified, started_at);

CREATE INDEX video_view_sessions_viewer ON video_view_sessions(viewer_id, started_at);

CREATE INDEX withdrawals_status ON withdrawals(status, created_at);

INSERT INTO creator_settings (id, updated_at)
VALUES (1, floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint);

INSERT INTO gift_catalog (id, name, emoji, coin_value, animation) VALUES
      ('heart', 'Heart', chr(128150), 10, 'float'),
      ('rose', 'Rose', chr(127801), 50, 'rise'),
      ('star', 'Star', chr(11088), 100, 'sparkle'),
      ('crown', 'Crown', chr(128081), 500, 'burst');

INSERT INTO promotion_settings (id) VALUES (1);

-- API roles receive no table access until explicit policies are added.
ALTER TABLE public.creator_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gift_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webauthn_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creator_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creator_cash_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creator_revenue_funds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creator_reward_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follow_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gift_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gift_wallet_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_gifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_share_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_viewer_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_generation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monetization_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.passkeys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reposts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.safety_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sponsor_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_renewals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.video_share_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.video_view_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_group_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_hidden ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.non_direct_message_hidden ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_poll_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comment_hidden ENABLE ROW LEVEL SECURITY;

INSERT INTO creator_settings (id, updated_at) VALUES (1, (extract(epoch from now()) * 1000)::bigint) ON CONFLICT DO NOTHING;
INSERT INTO gift_catalog (id, name, emoji, coin_value, animation) VALUES ('heart','Heart',U&'\+01F496',10,'float'), ('rose','Rose',U&'\+01F339',50,'rise'), ('star','Star',U&'\+002B50',100,'sparkle'), ('crown','Crown',U&'\+01F451',500,'burst') ON CONFLICT DO NOTHING;
INSERT INTO promotion_settings (id) VALUES (1) ON CONFLICT DO NOTHING;
