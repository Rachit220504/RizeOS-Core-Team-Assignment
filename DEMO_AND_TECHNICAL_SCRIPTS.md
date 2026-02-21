# RizeOS — Demo & Technical Scripts
**Founder-Level. Investor-Ready. Engineering-Honest.**
*February 2026*

---

## SCRIPT 1 — DEMO WALKTHROUGH
*Use for: live product demos, investor meetings, accelerator pitches*
*Tone: confident, product-led, not salesy*
*Time: 6–8 minutes*

---

### OPENING (30 seconds)
> "I want to show you something specific — not a slide, not a mock. The actual product. I'm going to walk you as a job seeker coming in for the first time, and I'll show you what's different at every step."

---

### STEP 1 — SIGNUP & WALLET ONBOARDING (60 seconds)

**Say:**
> "First thing — user signs up. Standard email/password, or they connect a wallet. The wallet is optional at signup — we don't gatekeep with Web3. But as they start earning credentials, they'll want one."

> "If they connect a wallet, we support both Ethereum and Solana. Under the hood we're verifying a signed message — their private key never touches our servers. This is a `x-wallet-signature` header we validate server-side."

**Show:** Signup flow → wallet connect modal → JWT issued

**Say:**
> "They're now authenticated. They have a session JWT, and if they connected a wallet, their address is stored and verified. From this point, every career action they take is tied to an identity they own."

---

### STEP 2 — BUILDING THE SKILL PROFILE (90 seconds)

**Say:**
> "Now they build their profile. Not a resume upload — a skill graph. They add skills, we normalize them instantly. Type 'JS' — we resolve it to JavaScript. Type 'k8s' — we resolve it to Kubernetes. There's an alias dictionary built into the matching engine covering hundreds of common variants."

> "Each skill gets a proficiency level and optional years of experience. As they add skills, the AI is already computing their taxonomy — which category each skill belongs to, and how their skill set overlaps with the job market in real time."

**Show:** Skill input → alias resolution → taxonomy grouping

**Say:**
> "This normalization is what makes matching work at scale. Without it, 'ReactJS', 'React.js', and 'React' would score as three different things. We collapse them to a canonical form before any computation happens."

---

### STEP 3 — AI JOB MATCHING (90 seconds)

**Say:**
> "Now — the matching engine. This is the core of the product. It's not keyword search. It's a weighted multi-dimensional scoring system I'll explain in more detail in the technical section. But for the demo — watch what happens."

**Show:** AI matches page → list of matched jobs with scores and grade letters

**Say:**
> "Every match has a score and a letter grade — A through F. The score is computed across six dimensions: required skill overlap, bonus skills, experience alignment, education, location, and semantic similarity via OpenAI embeddings."

> "More importantly — we show the gap. If they matched 78% on this job, we tell them exactly which required skills they're missing, which bonus skills they lack, and why they fell short on experience. That's actionable. LinkedIn shows you nothing. Indeed shows you nothing."

**Show:** Match detail → skill gap breakdown → 'What you're missing'

**Say:**
> "The gap analysis is the retention mechanism. Users come back because the platform tells them what to learn next, not just whether they match."

---

### STEP 4 — SKILL CREDENTIAL MINTING (90 seconds)

**Say:**
> "Now let's say they've done a few things — passed an assessment, completed a project, got endorsed by a peer. They can mint a skill credential as an NFT. This is where Web3 stops being abstract and starts being functional."

**Show:** Credential mint flow → wallet prompt → transaction confirmation

**Say:**
> "Two things happen here. One — the metadata is stored on-chain. The credential is now portable. They can share it, display it on any Web3 platform, or carry it to their next job. It's theirs."

> "Two — it costs $RIZE tokens. Token burn. Every credential minted is a consumption event. That's the demand mechanism for the token."

> "The backend doesn't touch the private key. We build the unsigned transaction, the frontend presents it to the wallet, the user signs it. On-chain / off-chain separation is absolute."

---

### STEP 5 — EMPLOYER VIEW (60 seconds)

**Say:**
> "Let me flip to the employer side quickly. An employer posts a job — salary range, required skills, nice-to-haves, remote or on-site. Our AI immediately starts matching against the candidate pool."

**Show:** Employer dashboard → job posting → AI-matched candidate list with scores

**Say:**
> "Every candidate has a verified skill graph. The employer can filter by credential type — 'only show me candidates with a verified Solidity credential' — not a self-reported claim. A cryptographic attestation."

> "For employers, this reduces time-to-interview from the industry average of 21 days to under 3 days in our beta. That's the ROI they pay for."

---

### CLOSING (30 seconds)
> "What you've seen is a production API — Express.js backend, PostgreSQL, Redis for caching, real OpenAI embeddings, and Ethereum/Solana blockchain integration. Zero mocks. This is what we're inviting users into right now."

---

---

## SCRIPT 2 — ARCHITECTURE EXPLANATION
*Use for: technical investors, CTO conversations, engineering-focused Q&A*
*Time: 4–5 minutes*

---

### THE THREE-LAYER STACK

> "The architecture has three clearly separated concerns."

**Layer 1 — Application API (off-chain, fast)**
> "Express.js monolith for now — intentionally. We'll decompose into services when we have the team to support it. PostgreSQL is the primary store. Redis sits in front for AI result caching and rate-limit state. All authentication is JWT with optional wallet signature verification as a second factor."

> "Every endpoint is protected by a middleware chain: rate limiter → JWT auth → role check → request validation → handler. Errors propagate through a centralized error handler — no uncaught exceptions reach the user."

**Layer 2 — AI Engine (deterministic + probabilistic)**
> "The AI layer has two distinct components. The skill matching engine is 100% deterministic — it's a configurable weighted scoring function. No black box. Six dimensions, normalized weights, grade output. I can tell you exactly why a candidate scored 73% on a job."

> "The semantic layer is probabilistic — we use OpenAI's text-embedding-3 model to compute cosine similarity between job descriptions and candidate profiles. This is opt-in per match request, and results are cached in Redis with a TTL to control API costs."

> "The design principle: deterministic logic first, AI as augmentation — not replacement."

**Layer 3 — Blockchain (on-chain, authoritative)**
> "On-chain is the source of truth for anything with monetary value. Token purchases, NFT minting, wallet verification. The application layer never writes private keys or signs transactions — it builds unsigned call data, returns it to the frontend, and the user's wallet signs it."

> "We support Ethereum/EVM and Solana via separate adapters. Both are lazy-loaded — if you don't have Web3 features enabled, the `ethers` and `@solana/web3.js` packages never touch memory."

---

### THE ON-CHAIN / OFF-CHAIN CONTRACT

> "This is the architectural decision we're most deliberate about. I can summarize it in four rules:"

```
Rule 1: AI feature tokens deducted OFF-CHAIN. Speed is non-negotiable.
Rule 2: On-chain events are sole source of truth for fiat-equivalent value.
Rule 3: Deposit flow is on-chain → off-chain (event → credit).
         Withdrawal flow is off-chain → on-chain (debit → queue → transfer).
Rule 4: Off-chain token balance can never exceed on-chain deposits + fiat purchases.
```

> "This means a user buying tokens on-chain and then spending them inside the app is a fast, seamless experience — their on-chain deposit triggers a credit event, and all subsequent spending is off-chain at database speed. They never wait 15 seconds for a transaction confirmation to use an AI feature."

---

### DATABASE DESIGN (30 seconds)

> "Postgres with a normalized schema. Users, profiles, skills, jobs, applications, wallets, and tokens all in separate tables with foreign keys. We use a migration system — versioned SQL files. No ORM — raw queries with parameterized inputs. Faster, no abstraction foot-gun."

---

---

## SCRIPT 3 — TECHNICAL TRADEOFF EXPLANATIONS
*Use for: deep technical diligence, skeptical engineering questions*

---

### TRADEOFF 1 — Monolith vs. Microservices

**The question:** "Why not microservices from day one?"

**The answer:**
> "Because we have a seven-person team and two senior engineers. Microservices solve organizational scaling problems — Conway's Law. We don't have the org for it yet. A monolith with clean module boundaries — AI, blockchain, API, services, models all separated — lets us move fast and draw the service split lines when we know where the actual boundaries are, not where we think they'll be."

> "The code is structured so the AI module, the blockchain module, and the API layer have zero circular imports and could be extracted into services with a day of refactoring each."

---

### TRADEOFF 2 — OpenAI Dependence vs. Self-Hosted Models

**The question:** "What's your exposure to OpenAI pricing / availability?"

**The answer:**
> "High right now, de-risked by design. The semantic similarity layer is the only OpenAI dependency in the matching pipeline — and it's opt-in. The deterministic scoring engine runs with zero AI calls."

> "Redis caches all embedding results. A job description embedded once is reused for every candidate match against that job. The actual API call volume is much lower than it looks."

> "Migration path: the embedding interface is a single function. Swapping OpenAI for a self-hosted `text-embedding-3` equivalent on Replicate or a fine-tuned Llama 3 embedding model is a one-file change. We'll make that call at $10K/month in OpenAI spend — we're nowhere near that yet."

---

### TRADEOFF 3 — PostgreSQL vs. Vector DB for Semantic Search

**The question:** "Why not Pinecone or Weaviate for the skills graph?"

**The answer:**
> "We evaluated it. The decision came down to operational overhead vs. benefit. At our current scale — tens of thousands of job-candidate pairs — pgvector in Postgres gives us vector similarity search without running a second stateful service. We get the semantics we need, and our ops complexity stays manageable."

> "When we hit the ceiling — probably north of 1M embeddings — the migration path is clean. The AI layer is abstracted behind a service interface. Swapping the vector store doesn't touch the matching engine or the API."

---

### TRADEOFF 4 — EVM + Solana (Two Chains) vs. Single Chain

**The question:** "Why support both Ethereum and Solana?"

**The answer:**
> "User distribution. The audience we're targeting — Web3-native developers and crypto-aware job seekers — is split roughly 60/40 between EVM wallets (MetaMask) and Solana wallets (Phantom). Building Ethereum-only loses half our Web3 user base on day one."

> "The implementation is isolated. `tokenContract.js` has two separate adapter functions — `getEVMContract()` and `getSolanaProgram()`. They don't share state. Adding a third chain would be adding a third adapter, not refactoring the core."

---

### TRADEOFF 5 — JWT vs. Session Cookies

**The question:** "Why JWTs for auth instead of server-side sessions?"

**The answer:**
> "Stateless auth for horizontal scaling. We expect to run multiple API instances behind a load balancer. Server-side sessions require sticky sessions or a shared session store. JWTs work on any instance without Redis coupling."

> "We're not unaware of the token revocation problem. Short-lived access tokens (15 min) with refresh tokens stored in Redis. If we need to invalidate a specific token, we can blocklist the `jti`. It's in the implementation."

---

---

## SCRIPT 4 — SCALING STRATEGY EXPLANATION
*Use for: due diligence on infrastructure, Series A technical questions*

---

### THE CURRENT STATE (HONEST)

> "Right now, we're on a single Node.js process. Postgres on one instance, Redis on one instance, deployed via Docker Compose. It works for the current load and it's the right call — premature scaling is the most expensive form of engineering debt."

---

### THE SCALING LADDER

**Stage 1 — 0 to 50K users (current architecture)**
- Single Node.js API, Docker Compose
- PostgreSQL with read replica when query load exceeds 70% CPU
- Redis for cache + session
- OpenAI API for embeddings
- Cost: ~$300–800/month infra

**Stage 2 — 50K to 500K users**
> "Horizontal scale first, not vertical. We containerize behind an Application Load Balancer. The API is stateless — it scales out immediately. We move to AWS RDS Postgres with auto-scaling read replicas. Redis becomes an ElastiCache cluster."

> "The AI matching engine is the CPU bottleneck. At this stage, we extract it as a separate worker service — job match requests go into a queue (SQS or Redis queue), workers process async, results are pushed back via WebSocket or polled. User-facing latency stays low."

**Stage 3 — 500K+ users / token economy live**
> "This is where we consider service decomposition. The credentials/NFT service, the matching service, and the user/auth service get split. Not because of coupling — because the teams working on them will be separate."

> "The blockchain event listener becomes a dedicated service with its own retry and dead-letter queue. On-chain events are the authoritative source of truth and we cannot lose them."

---

### THE DATABASE SCALING PLAN

> "Postgres is not a scaling bottleneck at the numbers we're targeting — it's a people problem everyone overcorrects for. The actual plan: connection pooling via PgBouncer at Stage 2, read replicas for AI queries (read-heavy), write path stays on primary. Partitioning on the `applications` and `job_matches` tables if we hit 100M rows."

---

### THE COST MODEL

> "The biggest variable cost is OpenAI. We mitigate with aggressive Redis caching — every embedding is stored with a 48h TTL. A job description embedded once is reused for every candidate match against it. We estimate 80%+ cache hit rate at steady state."

---

---

## SCRIPT 5 — WHY WEB3 IS INTEGRATED
*Use for: skeptical investors, non-crypto audiences, 'why do you need blockchain' pushback*

---

### THE ONE-LINE ANSWER

> "Web3 solves the credential trust problem that no Web2 platform has incentive to solve."

---

### THE FULL EXPLANATION (2 minutes)

> "There are three things on a resume that employers genuinely cannot verify today: skill claims, employment history, and education. Employers either take it on faith or pay background check companies $50–200 per hire to verify after the fact."

> "What we've built is a system where skill verification is a cryptographic event, not a self-report. When a user mints a skill credential, the metadata — who attested to it, what evidence it's based on, when it was issued — is written to the blockchain. It's timestamped, immutable, and independently verifiable by any employer, forever."

> "The second reason is portability. LinkedIn's entire business model depends on professional identity being locked on their platform. If your reputation could leave, you'd never pay for premium. On RizeOS, your credentials, your match history, and your endorsements are in a wallet you control. Platform risk is zero — if we shut down tomorrow, your on-chain credentials still exist."

> "The third reason is token design. We need a native mechanism for the platform to incentivize the right behaviors — completing assessments, endorsing peers honestly, submitting quality applications. Fiat point systems can be arbitrarily inflated or revoked. Token-based incentive systems are rule-bound and auditable."

> "We're not doing Web3 because it's a trend. We're doing it because the specific problems we're solving — verifiable credentials, portable identity, behavior incentives — have no honest Web2 solution."

---

### HANDLING THE 'BLOCKCHAIN IS OVERKILL' OBJECTION

> "You could argue a trusted central database achieves the same verification. You'd be right — if trust in the central operator is guaranteed forever. But LinkedIn was trusted. Glassdoor was trusted. Twitter verified accounts were trusted. Platforms centralize trust until the incentives change. On-chain credentials don't require trust in us. That's the point."

---

---

## SCRIPT 6 — WHY AI ADDS DEFENSIBILITY
*Use for: investors asking about moat, competition from LinkedIn or big AI labs*

---

### THE SURFACE ARGUMENT (WRONG)

> "The weak version of this pitch is: 'We use AI for matching, so we're better.' That's a feature, not a moat. OpenAI can build a job board. LinkedIn can add GPT-4. That argument loses."

---

### THE ACTUAL ARGUMENT

> "Our AI defensibility has three layers, and only the third one matters long-term."

**Layer 1 — Implementation Quality (Table Stakes)**
> "Our matching engine is a deterministic weighted scorer with semantic augmentation. It works better than keyword search today. But this isn't the moat — it's table stakes."

**Layer 2 — The Proprietary Dataset (Medium-Term)**
> "Every match we compute, every application outcome we record, every skill gap we surface — that's a labeled training dataset no one else has. 'Candidate X with skills A, B, C applied to job Y with requirements D, E, F, got an interview, got the offer.' That feedback loop trains a matching model that gets better as the platform scales."

> "LinkedIn has this data but doesn't use it openly — they monetize by withholding it (recruiter seat pricing). We use it to improve the free matching experience, which drives more users, which generates more data."

**Layer 3 — The Credential Graph (Long-Term Moat)**
> "This is the actual defensibility. As users mint credentials, endorse peers, and build their on-chain skill history, we accumulate a graph of professional relationships and verified competencies that is impossible to replicate."

> "It's not the data itself — it's the structured, verified, graph-linked nature of it. 'This person was endorsed for Solidity by three wallet addresses that have themselves been endorsed by ten others' is a trust signal that no web-scraped profile can fake. It's Sybil-resistant by construction."

> "The matching model trained on verified credentials is fundamentally different from one trained on self-reported profile data. The signal quality is higher. The predictions will be more accurate. And we'll have a 12-to-18-month head start building that graph before any competitor can replicate it."

---

### WHEN ASKED 'WHY CAN'T LINKEDIN JUST BUILD THIS?'

> "LinkedIn's data is the product they sell to recruiters. The moment they verify skills, they reduce recruiter dependency — their highest-margin revenue line. They won't do it. And even if they tried, the Web3 layer requires them to make credentials portable, which means users could export their reputation off the platform. That destroys their network effect. It's a structurally impossible move for them."

---

### THE FLYWHEEL IN ONE SENTENCE

> "More verified users → richer credential graph → better AI matching → more employer trust → more job postings → more users. Each link reinforces the one before it, and the whole system gets harder to displace with every cycle."

---

---

## QUICK-REFERENCE CARD
*Print this and keep it in front of you during any demo or investor call.*

| Question | One-Line Answer |
|---|---|
| "What is RizeOS?" | Career OS where skills are verifiable assets and identity is owned by the user |
| "Why Web3?" | Credential trust and portable identity — no Web2 platform has incentive to solve these |
| "Why AI?" | Deterministic scoring + semantic matching + proprietary credential graph flywheel |
| "Why not LinkedIn?" | Their business model requires unverified skills and locked identity |
| "What's the moat?" | The on-chain credential graph — 18-month head start, Sybil-resistant |
| "What's the token for?" | Utility burns on credential minting, job boosts, AI features — demand tied to usage |
| "How does matching work?" | 6-dimension weighted score: required skills, bonus skills, experience, education, location, semantic |
| "How do you scale?" | Stateless API → horizontal scaling; AI worker queue at 50K users; service split at 500K |
| "OpenAI dependency?" | Deterministic engine works without AI; embeddings are cached; swap interface is one file |
| "Why two chains?" | 60/40 EVM/Solana split in target user base; implemented as isolated adapters |

---

*RizeOS — Own Your Career.*
