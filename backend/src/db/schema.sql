-- ============================================================
--  RizeOS Database Schema
--  PostgreSQL 15+
-- ============================================================

-- Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";   -- Full-text search on names/descriptions

-- ── ENUM TYPES ───────────────────────────────────────────────────────────────
CREATE TYPE user_role        AS ENUM ('student', 'recruiter', 'mentor', 'admin');
CREATE TYPE skill_level      AS ENUM ('beginner', 'intermediate', 'advanced', 'expert');
CREATE TYPE employment_type  AS ENUM ('full-time', 'part-time', 'contract', 'freelance');
CREATE TYPE app_status       AS ENUM ('pending', 'reviewing', 'interview', 'offer', 'rejected', 'withdrawn');
CREATE TYPE nft_status       AS ENUM ('pending', 'minting', 'minted', 'failed');
CREATE TYPE blockchain_chain AS ENUM ('ethereum', 'polygon', 'solana');
CREATE TYPE credential_type  AS ENUM ('skill', 'certification', 'employment', 'achievement');

-- ── USERS ────────────────────────────────────────────────────────────────────
CREATE TABLE users (
  id                UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
  name              VARCHAR(100) NOT NULL,
  email             VARCHAR(255) UNIQUE,
  password_hash     TEXT,
  role              user_role    NOT NULL DEFAULT 'student',
  avatar_url        TEXT,
  wallet_address    VARCHAR(100) UNIQUE,
  is_active         BOOLEAN      NOT NULL DEFAULT TRUE,
  email_verified    BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_email_or_wallet CHECK (email IS NOT NULL OR wallet_address IS NOT NULL)
);

CREATE INDEX idx_users_email          ON users (email);
CREATE INDEX idx_users_wallet_address ON users (wallet_address);
CREATE INDEX idx_users_role           ON users (role);

-- ── WALLET NONCES (sign-in challenge) ────────────────────────────────────────
CREATE TABLE wallet_nonces (
  wallet_address VARCHAR(100) PRIMARY KEY,
  nonce          TEXT         NOT NULL,
  expires_at     TIMESTAMPTZ  NOT NULL
);

-- ── WALLETS ──────────────────────────────────────────────────────────────────
CREATE TABLE wallets (
  id         UUID            PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id    UUID            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  address    VARCHAR(100)    NOT NULL UNIQUE,
  chain      blockchain_chain NOT NULL,
  label      VARCHAR(100),
  is_primary BOOLEAN         NOT NULL DEFAULT FALSE,
  linked_at  TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_wallets_user_id ON wallets (user_id);
CREATE INDEX idx_wallets_address ON wallets (address);

-- ── PROFILES ─────────────────────────────────────────────────────────────────
CREATE TABLE profiles (
  id               UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id          UUID         NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  headline         VARCHAR(200),
  bio              TEXT,
  location         VARCHAR(100),
  github_url       TEXT,
  linkedin_url     TEXT,
  portfolio_url    TEXT,
  resume_url       TEXT,
  years_experience SMALLINT     DEFAULT 0,
  availability     VARCHAR(50)  DEFAULT 'open',   -- 'open', 'employed', 'not-looking'
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ── SKILLS ───────────────────────────────────────────────────────────────────
CREATE TABLE skills (
  id             UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id        UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           VARCHAR(100) NOT NULL,
  level          skill_level  NOT NULL DEFAULT 'intermediate',
  category       VARCHAR(80)  NOT NULL DEFAULT 'general',
  endorsed_count INT          NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

  UNIQUE (user_id, name)
);

CREATE INDEX idx_skills_user_id ON skills (user_id);
CREATE INDEX idx_skills_name    ON skills USING gin(name gin_trgm_ops);

-- ── SKILL ENDORSEMENTS ───────────────────────────────────────────────────────
CREATE TABLE skill_endorsements (
  skill_id    UUID REFERENCES skills(id) ON DELETE CASCADE,
  endorser_id UUID REFERENCES users(id) ON DELETE CASCADE,
  endorsed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (skill_id, endorser_id)
);

-- ── EXPERIENCES ──────────────────────────────────────────────────────────────
CREATE TABLE experiences (
  id          UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company     VARCHAR(200) NOT NULL,
  title       VARCHAR(200) NOT NULL,
  start_date  DATE         NOT NULL,
  end_date    DATE,
  is_current  BOOLEAN      NOT NULL DEFAULT FALSE,
  description TEXT,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_experiences_user_id ON experiences (user_id);

-- ── CERTIFICATIONS ────────────────────────────────────────────────────────────
CREATE TABLE certifications (
  id             UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id        UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           VARCHAR(200) NOT NULL,
  issuer         VARCHAR(200) NOT NULL,
  issue_date     DATE         NOT NULL,
  expiry_date    DATE,
  credential_id  VARCHAR(200),
  credential_url TEXT,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_certifications_user_id ON certifications (user_id);

-- ── PROJECTS ─────────────────────────────────────────────────────────────────
CREATE TABLE projects (
  id          UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       VARCHAR(200) NOT NULL,
  description TEXT,
  tech_stack  TEXT[]       DEFAULT '{}',
  url         TEXT,
  github_url  TEXT,
  start_date  DATE,
  end_date    DATE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_projects_user_id ON projects (user_id);

-- ── JOBS ─────────────────────────────────────────────────────────────────────
CREATE TABLE jobs (
  id              UUID            PRIMARY KEY DEFAULT uuid_generate_v4(),
  posted_by       UUID            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title           VARCHAR(200)    NOT NULL,
  description     TEXT            NOT NULL,
  company_name    VARCHAR(200)    NOT NULL,
  location        VARCHAR(200),
  is_remote       BOOLEAN         NOT NULL DEFAULT FALSE,
  employment_type employment_type NOT NULL DEFAULT 'full-time',
  salary_min      INT,
  salary_max      INT,
  currency        CHAR(3)         NOT NULL DEFAULT 'USD',
  is_active       BOOLEAN         NOT NULL DEFAULT TRUE,
  expires_at      DATE,
  created_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_jobs_posted_by  ON jobs (posted_by);
CREATE INDEX idx_jobs_is_active  ON jobs (is_active);
CREATE INDEX idx_jobs_is_remote  ON jobs (is_remote);
CREATE INDEX idx_jobs_title      ON jobs USING gin(title gin_trgm_ops);
CREATE INDEX idx_jobs_company    ON jobs USING gin(company_name gin_trgm_ops);

-- ── JOB SKILLS ────────────────────────────────────────────────────────────────
CREATE TABLE job_skills (
  job_id     UUID         NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  skill_name VARCHAR(100) NOT NULL,
  PRIMARY KEY (job_id, skill_name)
);

CREATE INDEX idx_job_skills_skill_name ON job_skills (skill_name);

-- ── APPLICATIONS ─────────────────────────────────────────────────────────────
CREATE TABLE applications (
  id         UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id     UUID        NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  status     app_status  NOT NULL DEFAULT 'pending',
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (user_id, job_id)
);

CREATE INDEX idx_applications_user_id ON applications (user_id);
CREATE INDEX idx_applications_job_id  ON applications (job_id);
CREATE INDEX idx_applications_status  ON applications (status);

-- ── NFT CREDENTIALS ───────────────────────────────────────────────────────────
CREATE TABLE nft_credentials (
  id              UUID            PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id         UUID            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_type credential_type NOT NULL,
  chain           blockchain_chain NOT NULL,
  token_id        VARCHAR(100),
  contract_addr   VARCHAR(100),
  ipfs_cid        TEXT            NOT NULL,
  metadata        JSONB           NOT NULL DEFAULT '{}',
  status          nft_status      NOT NULL DEFAULT 'pending',
  tx_hash         VARCHAR(200),
  created_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_nft_credentials_user_id ON nft_credentials (user_id);
CREATE INDEX idx_nft_credentials_status  ON nft_credentials (status);
CREATE INDEX idx_nft_credentials_metadata ON nft_credentials USING gin(metadata);

-- ── REFRESH TOKENS (optional DB fallback without Redis) ──────────────────────
CREATE TABLE refresh_tokens (
  id         UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT        NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_refresh_tokens_user_id    ON refresh_tokens (user_id);
CREATE INDEX idx_refresh_tokens_token_hash ON refresh_tokens (token_hash);

-- ── AUTO-UPDATE updated_at TRIGGER ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_users_updated_at        BEFORE UPDATE ON users        FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_profiles_updated_at     BEFORE UPDATE ON profiles     FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_jobs_updated_at         BEFORE UPDATE ON jobs         FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_applications_updated_at BEFORE UPDATE ON applications FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_nft_updated_at          BEFORE UPDATE ON nft_credentials FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_projects_updated_at     BEFORE UPDATE ON projects     FOR EACH ROW EXECUTE FUNCTION update_updated_at();
