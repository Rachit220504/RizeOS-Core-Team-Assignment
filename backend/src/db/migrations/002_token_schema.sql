-- ============================================================
--  RizeOS Token Monetization Schema  — Migration 002
--  PostgreSQL 15+
--
--  On-chain / Off-chain separation strategy
--  ─────────────────────────────────────────────────────────
--  OFF-CHAIN (Postgres ledger — fast, cheap, atomic):
--    • AI feature spend  (resume score, job match, roadmap)
--    • Job boost / search-rank credits
--    • Recruiter profile-view credits
--    • Referral rewards, free-tier grants
--
--  ON-CHAIN (EVM / Solana — verified, portable, trustless):
--    • Token purchase via ETH/MATIC/SOL
--    • Withdrawal: user cashes out to their wallet
--    • NFT minting that requires token payment
--    • Cross-chain bridging
--
--  Bridge flow:
--    Deposit:   on-chain Transfer event → webhook → credit off-chain ledger
--    Withdrawal: off-chain debit → queue on-chain Transfer + commit
-- ============================================================

-- ── ENUM TYPES ───────────────────────────────────────────────────────────────

CREATE TYPE token_tx_type AS ENUM (
  -- Debits (spends)
  'spend_ai_resume_score',
  'spend_ai_job_match',
  'spend_ai_skill_gap',
  'spend_ai_roadmap',
  'spend_ai_interview_prep',
  'spend_job_boost',
  'spend_recruiter_visibility',
  'spend_nft_mint',
  -- Credits (inflows)
  'purchase_fiat',        -- bought with USD/card via Stripe
  'purchase_onchain',     -- bought with crypto on-chain
  'referral_reward',
  'signup_bonus',
  'admin_grant',
  'refund',
  -- Bridge
  'deposit_onchain',      -- on-chain deposit credited off-chain
  'withdrawal_onchain'    -- off-chain debit for on-chain withdrawal
);

CREATE TYPE token_tx_status AS ENUM (
  'pending',    -- initiated, not yet finalized
  'completed',  -- fully settled
  'failed',     -- error / chain revert
  'refunded'    -- reversed after completion
);

CREATE TYPE chain_event_type AS ENUM (
  'deposit',
  'withdrawal',
  'bridge_lock',
  'bridge_unlock'
);

-- ── TOKEN BALANCES (off-chain ledger, one row per user) ──────────────────────
--
--  available_balance    = balance - reserved
--  Invariant:           balance >= 0  AND  reserved <= balance
--  All mutations go through token.service.js with advisory locks.

CREATE TABLE token_balances (
  user_id           UUID     PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance           BIGINT   NOT NULL DEFAULT 0 CHECK (balance >= 0),
  reserved          BIGINT   NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  lifetime_earned   BIGINT   NOT NULL DEFAULT 0,
  lifetime_spent    BIGINT   NOT NULL DEFAULT 0,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_reserved_leq_balance CHECK (reserved <= balance)
);

CREATE INDEX idx_token_balances_balance ON token_balances (balance);

-- ── TOKEN TRANSACTIONS (immutable audit ledger) ───────────────────────────────
--
--  Never deleted. Each row is one atomic token movement.
--  balance_after is a snapshot for auditing without replay.

CREATE TABLE token_transactions (
  id              UUID              PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id         UUID              NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type            token_tx_type     NOT NULL,
  direction       CHAR(6)           NOT NULL CHECK (direction IN ('debit', 'credit')),
  amount          BIGINT            NOT NULL CHECK (amount > 0),
  balance_after   BIGINT            NOT NULL CHECK (balance_after >= 0),
  product_id      VARCHAR(50),                      -- FK to token_products.id
  idempotency_key VARCHAR(128)      UNIQUE,          -- prevent duplicate charges
  reference_id    UUID,                             -- job_id, application_id, etc.
  reference_type  VARCHAR(60),                      -- 'job'|'application'|'nft_credential'|...
  meta            JSONB             NOT NULL DEFAULT '{}',
  status          token_tx_status   NOT NULL DEFAULT 'completed',
  -- On-chain fields (null for purely off-chain transactions)
  chain           blockchain_chain,
  tx_hash         VARCHAR(200),
  block_number    BIGINT,
  wallet_address  VARCHAR(100),
  created_at      TIMESTAMPTZ       NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_token_tx_user_id       ON token_transactions (user_id);
CREATE INDEX idx_token_tx_type          ON token_transactions (type);
CREATE INDEX idx_token_tx_status        ON token_transactions (status);
CREATE INDEX idx_token_tx_reference     ON token_transactions (reference_id);
CREATE INDEX idx_token_tx_created       ON token_transactions (created_at DESC);
CREATE INDEX idx_token_tx_idempotency   ON token_transactions (idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_token_tx_tx_hash       ON token_transactions (tx_hash)
  WHERE tx_hash IS NOT NULL;
-- Composite: user history ordered by time
CREATE INDEX idx_token_tx_user_time     ON token_transactions (user_id, created_at DESC);

-- ── TOKEN RESERVATIONS (optimistic locks for async operations) ────────────────
--
--  Reserves tokens for ops that span multiple steps (e.g., await LLM, then debit).
--  The service layer sets reserved += amount on the balance row, then either
--  commits (reserved -= amount, balance -= amount) or releases (reserved -= amount).

CREATE TABLE token_reservations (
  id            UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id       UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount        BIGINT      NOT NULL CHECK (amount > 0),
  product_id    VARCHAR(50),
  meta          JSONB       NOT NULL DEFAULT '{}',
  status        VARCHAR(20) NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending','committed','released','expired')),
  expires_at    TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '15 minutes'),
  committed_tx  UUID        REFERENCES token_transactions(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_token_reservations_user_id  ON token_reservations (user_id);
CREATE INDEX idx_token_reservations_status   ON token_reservations (status);
CREATE INDEX idx_token_reservations_expires  ON token_reservations (expires_at)
  WHERE status = 'pending';

-- ── TOKEN PRODUCTS (spend catalog) ────────────────────────────────────────────
--
--  Single source of truth for how many tokens each feature costs.
--  category: 'ai' | 'boost' | 'visibility' | 'mint'
--  tier: 'free'|'basic'|'premium' — allows tiered pricing per subscription level

CREATE TABLE token_products (
  id              VARCHAR(50)     PRIMARY KEY,
  name            VARCHAR(200)    NOT NULL,
  description     TEXT,
  category        VARCHAR(50)     NOT NULL,
  base_cost       INT             NOT NULL CHECK (base_cost >= 0),
  -- Tier discounts: JSON map { "free": 10, "basic": 8, "premium": 5 }
  tier_costs      JSONB           NOT NULL DEFAULT '{}',
  -- Daily free allowance per user (0 = none; deducted before token spend)
  daily_free_uses INT             NOT NULL DEFAULT 0,
  is_active       BOOLEAN         NOT NULL DEFAULT TRUE,
  config          JSONB           NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

-- Seed default product catalog
INSERT INTO token_products (id, name, description, category, base_cost, tier_costs, daily_free_uses) VALUES
  ('ai_resume_score',    'AI Resume Score',          'Full AI-powered resume scoring + analysis',      'ai',         5,  '{"free":5,"basic":4,"premium":3}', 1),
  ('ai_job_match',       'AI Job Match',             'Detailed job-candidate match analysis',          'ai',         3,  '{"free":3,"basic":2,"premium":1}', 2),
  ('ai_skill_gap',       'Skill Gap Analysis',       'Gap analysis vs target role with roadmap hints', 'ai',         4,  '{"free":4,"basic":3,"premium":2}', 1),
  ('ai_roadmap',         'Career Roadmap',           'Personalized AI career roadmap (30/60/90 day)',  'ai',         6,  '{"free":6,"basic":5,"premium":3}', 0),
  ('ai_interview_prep',  'Interview Prep Pack',      'Role-specific interview questions + coaching',   'ai',         8,  '{"free":8,"basic":6,"premium":4}', 0),
  ('job_boost_7d',       'Job Boost — 7 Days',       'Featured placement in search results for 7d',   'boost',      15, '{"free":15,"basic":12,"premium":8}', 0),
  ('job_boost_30d',      'Job Boost — 30 Days',      'Featured placement in search results for 30d',  'boost',      50, '{"free":50,"basic":40,"premium":28}', 0),
  ('recruiter_view',     'Recruiter Profile View',   'Unlock full candidate profile (per-view)',       'visibility', 2,  '{"free":2,"basic":1,"premium":0}', 0),
  ('recruiter_contact',  'Contact Candidate',        'Send direct message to candidate',               'visibility', 5,  '{"free":5,"basic":3,"premium":2}', 0),
  ('nft_mint',           'NFT Credential Mint',      'Mint verified credential as on-chain NFT',       'mint',       10, '{"free":10,"basic":8,"premium":5}', 0);

-- ── TOKEN PACKAGES (fiat / crypto purchase bundles) ──────────────────────────
--
--  price_usd      = Stripe charge amount
--  price_wei      = ETH amount in wei (VARCHAR to handle uint256 scale)
--  price_lamports = SOL amount in lamports
--  bonus_tokens   = extra tokens granted (promotional tier)

CREATE TABLE token_packages (
  id              VARCHAR(50)     PRIMARY KEY,
  name            VARCHAR(200)    NOT NULL,
  tokens          INT             NOT NULL CHECK (tokens > 0),
  bonus_tokens    INT             NOT NULL DEFAULT 0,
  price_usd       NUMERIC(10,2)   NOT NULL,
  price_wei       VARCHAR(78),    -- uint256 as string — ETH on Ethereum/Polygon
  price_lamports  BIGINT,         -- SOL on Solana
  is_active       BOOLEAN         NOT NULL DEFAULT TRUE,
  is_popular      BOOLEAN         NOT NULL DEFAULT FALSE,
  sort_order      SMALLINT        NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

INSERT INTO token_packages (id, name, tokens, bonus_tokens, price_usd, price_wei, price_lamports, is_popular, sort_order) VALUES
  ('starter',    'Starter',     50,   0,  4.99, '1600000000000000',    7500000,  FALSE, 1),
  ('basic',      'Basic',       120,  10, 9.99, '3200000000000000',   15000000,  FALSE, 2),
  ('popular',    'Popular',     300,  30, 19.99,'6400000000000000',   30000000,  TRUE,  3),
  ('pro',        'Pro',         700,  80, 39.99,'12800000000000000',  60000000,  FALSE, 4),
  ('enterprise', 'Enterprise', 2000, 300, 99.99,'32000000000000000', 150000000,  FALSE, 5);

-- ── ON-CHAIN EVENTS (bridge queue) ────────────────────────────────────────────
--
--  Tracks EVM/Solana events that need to update the off-chain balance.
--  Status lifecycle:  detected → confirming → confirmed → credited (or failed)
--
--  confirmed_blocks stores how many blocks deep the tx is at confirmed time.
--  Required confirmations: Ethereum=12, Polygon=64, Solana=32 (slots).

CREATE TABLE token_chain_events (
  id                  UUID              PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id             UUID              REFERENCES users(id),   -- resolved after deposit matching
  wallet_address      VARCHAR(100)      NOT NULL,
  event_type          chain_event_type  NOT NULL,
  chain               blockchain_chain  NOT NULL,
  amount              BIGINT            NOT NULL CHECK (amount > 0),
  tx_hash             VARCHAR(200)      NOT NULL UNIQUE,
  block_number        BIGINT,
  confirmed_blocks    INT               DEFAULT 0,
  required_confirms   INT               NOT NULL DEFAULT 12,
  status              VARCHAR(20)       NOT NULL DEFAULT 'detected'
                                        CHECK (status IN ('detected','confirming','confirmed','credited','failed')),
  credited_tx_id      UUID              REFERENCES token_transactions(id),
  error_message       TEXT,
  raw_event           JSONB             NOT NULL DEFAULT '{}',
  detected_at         TIMESTAMPTZ       NOT NULL DEFAULT NOW(),
  confirmed_at        TIMESTAMPTZ,
  credited_at         TIMESTAMPTZ
);

CREATE INDEX idx_chain_events_wallet   ON token_chain_events (wallet_address);
CREATE INDEX idx_chain_events_status   ON token_chain_events (status);
CREATE INDEX idx_chain_events_tx_hash  ON token_chain_events (tx_hash);
CREATE INDEX idx_chain_events_user_id  ON token_chain_events (user_id)
  WHERE user_id IS NOT NULL;

-- ── FIAT PAYMENT INTENTS (Stripe integration) ─────────────────────────────────
--
--  Maps a Stripe PaymentIntent → token package → credit.
--  stripe_event_id is stored to ensure idempotent webhook processing.

CREATE TABLE fiat_payment_intents (
  id                  UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id             UUID          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stripe_intent_id    VARCHAR(200)  NOT NULL UNIQUE,
  stripe_event_id     VARCHAR(200)  UNIQUE,   -- from Stripe webhook, prevents re-processing
  package_id          VARCHAR(50)   NOT NULL REFERENCES token_packages(id),
  tokens_to_grant     INT           NOT NULL,
  amount_usd          NUMERIC(10,2) NOT NULL,
  status              VARCHAR(30)   NOT NULL DEFAULT 'pending'
                                    CHECK (status IN ('pending','succeeded','failed','refunded')),
  credited_tx_id      UUID          REFERENCES token_transactions(id),
  created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_fiat_intents_user_id        ON fiat_payment_intents (user_id);
CREATE INDEX idx_fiat_intents_stripe_intent  ON fiat_payment_intents (stripe_intent_id);

-- ── TRIGGERS ─────────────────────────────────────────────────────────────────

CREATE TRIGGER trg_token_products_updated_at
  BEFORE UPDATE ON token_products
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_fiat_intents_updated_at
  BEFORE UPDATE ON fiat_payment_intents
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Automatically initialize a zero-balance row when a user is created
CREATE OR REPLACE FUNCTION init_token_balance()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO token_balances (user_id, balance)
  VALUES (NEW.id, 0)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_init_token_balance
  AFTER INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION init_token_balance();

-- Expire stale reservations automatically (run periodically via pg_cron or app)
CREATE OR REPLACE FUNCTION expire_token_reservations()
RETURNS void AS $$
BEGIN
  -- Release expired reservations and dec reserved on balance
  WITH expired AS (
    UPDATE token_reservations
    SET status = 'expired'
    WHERE status = 'pending' AND expires_at < NOW()
    RETURNING user_id, amount
  )
  UPDATE token_balances tb
  SET reserved   = GREATEST(0, tb.reserved - e.total),
      updated_at = NOW()
  FROM (SELECT user_id, SUM(amount) AS total FROM expired GROUP BY user_id) e
  WHERE tb.user_id = e.user_id;
END;
$$ LANGUAGE plpgsql;
