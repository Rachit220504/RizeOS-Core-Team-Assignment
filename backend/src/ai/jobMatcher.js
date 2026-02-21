/**
 * jobMatcher.js — Configurable, modular job-candidate matching engine
 *
 * Architecture
 * ─────────────────────────────────────────────────────────────────────────────
 *  computeJobMatch(candidate, job, config?)
 *    │
 *    ├─ scoreRequiredSkills()   weight: configurable (default 40)
 *    ├─ scoreBonusSkills()      weight: configurable (default 10)
 *    ├─ scoreExperience()       weight: configurable (default 20)
 *    ├─ scoreEducation()        weight: configurable (default 10)
 *    ├─ scoreLocation()         weight: configurable (default 10)
 *    └─ scoreSemanticSimilarity() weight: configurable (default 10, requires opt-in)
 *
 *  All weights are normalized to 100 at runtime — consumers can pass partial
 *  configs and the engine renormalizes proportionally.
 *
 * Exports
 * ─────────────────────────────────────────────────────────────────────────────
 *  computeJobMatch(candidate, job, config)  → full match result (sync)
 *  computeJobMatchAsync(candidate, job, config, openai) → includes embeddings
 *  buildConfig(partial)                     → merge with defaults
 *  DEFAULT_MATCH_CONFIG                     → reference default config
 *  WEIGHT_PRESETS                           → named ready-to-use weight sets
 */

'use strict';

const {
  compareSkillSets,
  normalizeSkillSet,
  normalizeSkill,
  getSkillCategory,
  fuzzyMatchSkill,
} = require('./skillSimilarity');

const { computeGrade, clampScore } = require('./scoring');

// ─────────────────────────────────────────────────────────────────────────────
// ── Configuration ─────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Default matching configuration.
 * All weights are relative — they will be proportionally normalized to 100.
 */
const DEFAULT_MATCH_CONFIG = {
  weights: {
    skill_required: 40,   // Required skill overlap — highest priority
    skill_bonus:    10,   // Nice-to-have skill overlap
    experience:     20,   // Years + seniority alignment
    education:      10,   // Degree level match
    location:       10,   // Location compatibility
    semantic:       10,   // Embedding cosine similarity (opt-in)
  },

  skill: {
    fuzzy_match:       true,    // Use trigram fuzzy matching for near-misses
    fuzzy_threshold:   0.5,     // Minimum trigram similarity score to count as a match
    partial_credit:    0.5,     // Score fraction for a fuzzy (non-exact) match
    category_bonus:    5,       // Bonus points if all required categories are covered
  },

  experience: {
    // Pass null to infer from job meta passed at call time
    years_min:           null,
    years_max:           null,
    seniority:           null,
    // Penalty tuning
    per_year_under:      12,    // Score penalty per missing year of experience
    max_under_penalty:   60,    // Cap on under-qualification penalty
    over_qualified_penalty: 8,  // Penalty when candidate far exceeds years_max
    over_qualified_buffer:  3,  // Years above years_max before penalty kicks in
    level_mismatch_penalty: 10, // Penalty per career-level rank difference
  },

  education: {
    // Set a required degree level to enable education scoring.
    // null → neutral score (60) is returned so it doesn't hurt unspecified matches.
    required_level:   null,   // 'none'|'highschool'|'associate'|'bachelor'|'master'|'phd'
    preferred_field:  null,   // 'cs'|'engineering'|'math'|'science' — gives field bonus
    strict:           false,  // When true, score 0 if candidate is below required level
    field_bonus:      15,     // Bonus for matching preferred_field
    cs_degree_bonus:  10,     // Additional bonus for CS/Engineering degree
    certification_substitute: true, // Allow certs to partially compensate for missing degree
  },

  location: {
    // Pass candidate + job location at call time; these are fallback defaults.
    candidate_location:          null,
    job_location:                null,
    job_is_remote:               null,
    candidate_prefers_remote:    null,
    // Tuning
    same_city_score:             100,
    same_country_score:           70,
    different_country_score:      30,
    remote_compatible_score:     100,
    remote_not_listed_score:      60,  // Job has no location requirement stated
    willing_to_relocate_bonus:    15,
  },

  semantic: {
    enabled:              false,               // Must explicitly opt-in (API cost)
    model:                'text-embedding-3-small',
    // When disabled, the semantic weight is redistributed to skill_required
    redistribute_when_disabled: true,
  },
};

/**
 * Named weight presets for common scenarios.
 * Pass preset name as `config.preset` to apply.
 */
const WEIGHT_PRESETS = {
  // Default balanced scoring
  balanced: {
    skill_required: 40, skill_bonus: 10, experience: 20,
    education: 10, location: 10, semantic: 10,
  },
  // For hands-on individual contributor roles — skills dominate
  skills_first: {
    skill_required: 55, skill_bonus: 15, experience: 15,
    education: 5, location: 5, semantic: 5,
  },
  // For senior / architect roles — experience + skills equally weighted
  senior_roles: {
    skill_required: 35, skill_bonus: 10, experience: 30,
    education: 10, location: 10, semantic: 5,
  },
  // For research / PhD-track roles — education weight elevated
  research: {
    skill_required: 30, skill_bonus: 10, experience: 20,
    education: 25, location: 5, semantic: 10,
  },
  // Fully remote roles — location has zero weight
  remote_only: {
    skill_required: 45, skill_bonus: 12, experience: 22,
    education: 11, location: 0, semantic: 10,
  },
  // When only skill data is available — collapse other dims
  skills_only: {
    skill_required: 70, skill_bonus: 20, experience: 10,
    education: 0, location: 0, semantic: 0,
  },
};

/**
 * Merge a partial config with defaults.
 * Handles preset lookup and deep-merges each sub-object.
 *
 * @param {Object} [partial={}]
 * @returns {Object} fully-hydrated config
 */
function buildConfig(partial = {}) {
  const base = JSON.parse(JSON.stringify(DEFAULT_MATCH_CONFIG)); // deep clone

  // Apply named preset to weights if requested
  if (partial.preset && WEIGHT_PRESETS[partial.preset]) {
    Object.assign(base.weights, WEIGHT_PRESETS[partial.preset]);
  }

  // Merge each sub-object individually
  for (const key of Object.keys(base)) {
    if (partial[key] && typeof partial[key] === 'object') {
      Object.assign(base[key], partial[key]);
    }
  }

  return base;
}

/**
 * Normalize weights in a config object so they sum to exactly 100.
 * Handles the case where semantic is disabled and weight needs redistributing.
 *
 * @param {Object} config - fully-hydrated config
 * @returns {Object.<string, number>} normalized weight map
 */
function normalizeWeights(config) {
  const w = { ...config.weights };

  // If semantic is disabled and redistribution is on, add its weight to skill_required
  if (!config.semantic.enabled && config.semantic.redistribute_when_disabled) {
    w.skill_required += w.semantic;
    w.semantic = 0;
  }

  // Proportional normalization to 100
  const total = Object.values(w).reduce((s, v) => s + v, 0);
  if (total === 0) return w;

  const factor = 100 / total;
  return Object.fromEntries(Object.entries(w).map(([k, v]) => [k, v * factor]));
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Dimension Scorers ──────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Required Skills ────────────────────────────────────────────────────────

/**
 * Scores how well candidate's skills cover the required job skills.
 * Supports exact, alias-normalized, and fuzzy matching.
 *
 * @param {Array|Set}  candidateSkills
 * @param {Array}      requiredSkills
 * @param {Object}     config.skill
 * @returns {{
 *   score: number,
 *   matched_exact: string[],
 *   matched_fuzzy: Array<{candidate: string, required: string, similarity: number}>,
 *   missing: string[],
 *   coverage_ratio: number,
 *   category_coverage: Object,
 * }}
 */
function scoreRequiredSkills(candidateSkills, requiredSkills, skillConfig) {
  if (!requiredSkills?.length) {
    return { score: 60, matched_exact: [], matched_fuzzy: [], missing: [], coverage_ratio: 0.6, category_coverage: {}, note: 'no_required_skills_specified' };
  }

  const cfg = skillConfig || DEFAULT_MATCH_CONFIG.skill;
  const candidateSet = candidateSkills instanceof Set ? candidateSkills : normalizeSkillSet(candidateSkills);
  const requiredNorm  = requiredSkills.map(normalizeSkill).filter(Boolean);
  const candidateArr  = [...candidateSet];

  const matched_exact  = [];
  const matched_fuzzy  = [];
  const missing        = [];

  for (const req of requiredNorm) {
    if (candidateSet.has(req)) {
      matched_exact.push(req);
    } else if (cfg.fuzzy_match) {
      const { match, score: simScore } = fuzzyMatchSkill(req, candidateArr, cfg.fuzzy_threshold);
      if (match) {
        matched_fuzzy.push({ required: req, candidate: match, similarity: Math.round(simScore * 100) });
      } else {
        missing.push(req);
      }
    } else {
      missing.push(req);
    }
  }

  // Score: exact matches = 1.0, fuzzy = partial_credit fraction
  const exactPts  = matched_exact.length;
  const fuzzyPts  = matched_fuzzy.reduce((s, m) => s + cfg.partial_credit, 0);
  const totalPts  = exactPts + fuzzyPts;
  const coverage  = totalPts / requiredNorm.length;

  let score = Math.round(coverage * 100);

  // Category coverage bonus: are all domain categories covered?
  const requiredCats   = new Set(requiredNorm.map(getSkillCategory));
  const matchedCats    = new Set([
    ...matched_exact.map(getSkillCategory),
    ...matched_fuzzy.map((m) => getSkillCategory(m.required)),
  ]);
  const missingCats    = [...requiredCats].filter((c) => !matchedCats.has(c) && c !== 'other');
  const categoryCoverage = {
    required:  [...requiredCats],
    covered:   [...matchedCats],
    missing:   missingCats,
  };

  if (missingCats.length === 0 && requiredCats.size > 1) {
    score = Math.min(100, score + cfg.category_bonus);
  }

  return {
    score,
    matched_exact,
    matched_fuzzy,
    missing,
    coverage_ratio: Number(coverage.toFixed(3)),
    category_coverage: categoryCoverage,
  };
}

// ── 2. Bonus (Nice-to-have) Skills ────────────────────────────────────────────

/**
 * Scores coverage of nice-to-have skills.
 * Worth less per-match than required skills.
 *
 * @returns {{ score: number, matched: string[], missing: string[] }}
 */
function scoreBonusSkills(candidateSkills, bonusSkills, skillConfig) {
  if (!bonusSkills?.length) {
    return { score: 50, matched: [], missing: [], note: 'no_bonus_skills_specified' };
  }
  const cfg = skillConfig || DEFAULT_MATCH_CONFIG.skill;
  const candidateSet = candidateSkills instanceof Set ? candidateSkills : normalizeSkillSet(candidateSkills);
  const bonusNorm    = bonusSkills.map(normalizeSkill).filter(Boolean);
  const candidateArr = [...candidateSet];

  const matched = [];
  const missing = [];

  for (const b of bonusNorm) {
    if (candidateSet.has(b)) {
      matched.push(b);
    } else if (cfg.fuzzy_match) {
      const { match } = fuzzyMatchSkill(b, candidateArr, cfg.fuzzy_threshold);
      match ? matched.push(b) : missing.push(b);
    } else {
      missing.push(b);
    }
  }

  const score = Math.round((matched.length / bonusNorm.length) * 100);
  return { score, matched, missing };
}

// ── 3. Experience ─────────────────────────────────────────────────────────────

const CAREER_LEVEL_RANK = {
  student: 0, junior: 1, mid: 2, senior: 3, lead: 4, principal: 5, executive: 6,
};

/**
 * @param {number} months
 * @returns {'student'|'junior'|'mid'|'senior'|'lead'|'principal'}
 */
function monthsToLevel(months) {
  const y = months / 12;
  if (y < 1)  return 'student';
  if (y < 2)  return 'junior';
  if (y < 5)  return 'mid';
  if (y < 8)  return 'senior';
  if (y < 12) return 'lead';
  return 'principal';
}

/**
 * Scores experience alignment: years + seniority level.
 *
 * @param {Object} candidateMeta  - { total_experience_months, career_level }
 * @param {Object} jobMeta        - { years_min, years_max, seniority }
 * @param {Object} expConfig      - config.experience
 * @returns {{ score: number, candidate_years: number, notes: string[], level_match: string }}
 */
function scoreExperience(candidateMeta, jobMeta, expConfig) {
  const cfg    = expConfig || DEFAULT_MATCH_CONFIG.experience;
  const months = candidateMeta?.total_experience_months || 0;
  const years  = months / 12;
  const notes  = [];

  // Resolve job requirements (config overrides jobMeta)
  const yearsMin  = cfg.years_min  ?? jobMeta?.years_min  ?? 0;
  const yearsMax  = cfg.years_max  ?? jobMeta?.years_max  ?? 99;
  const seniority = cfg.seniority  ?? jobMeta?.seniority  ?? null;

  let score = 100;

  // ── Years check ──
  if (years < yearsMin) {
    const deficit = yearsMin - years;
    const penalty = Math.min(cfg.max_under_penalty, deficit * cfg.per_year_under);
    score -= penalty;
    notes.push(`Under-qualified by ${deficit.toFixed(1)} yrs (−${Math.round(penalty)} pts)`);
  } else if (years > yearsMax + cfg.over_qualified_buffer) {
    score -= cfg.over_qualified_penalty;
    notes.push(`Over-qualified by ${(years - yearsMax).toFixed(1)} yrs (−${cfg.over_qualified_penalty} pts)`);
  } else {
    notes.push(`Years experience within required range (${yearsMin}–${yearsMax === 99 ? '∞' : yearsMax})`);
  }

  // ── Level check ──
  const candidateLevel = candidateMeta?.career_level || monthsToLevel(months);
  let level_match = 'unknown';

  if (seniority) {
    const cRank = CAREER_LEVEL_RANK[candidateLevel] ?? 2;
    const jRank = CAREER_LEVEL_RANK[seniority]      ?? 2;
    const diff  = Math.abs(cRank - jRank);

    if (diff === 0) {
      level_match = 'exact';
      notes.push(`Career level matches: ${candidateLevel}`);
    } else {
      const penalty = diff * cfg.level_mismatch_penalty;
      score -= penalty;
      level_match = cRank < jRank ? 'under' : 'over';
      notes.push(`Level mismatch: ${candidateLevel} vs required ${seniority} (−${penalty} pts)`);
    }
  } else {
    notes.push('No seniority requirement specified');
    level_match = 'not_specified';
  }

  return {
    score:           clampScore(score),
    candidate_years: Number(years.toFixed(1)),
    candidate_level: candidateLevel,
    required_min:    yearsMin,
    required_max:    yearsMax === 99 ? null : yearsMax,
    required_level:  seniority,
    level_match,
    notes,
  };
}

// ── 4. Education ──────────────────────────────────────────────────────────────

const DEGREE_RANK = {
  none: 0, highschool: 1, associate: 2, bachelor: 3, master: 4, phd: 5,
};

const DEGREE_PATTERNS = {
  phd:        /phd|doctorate|doctor of/i,
  master:     /master|msc|meng|mba|m\.s\.|m\.eng/i,
  bachelor:   /bachelor|bsc|beng|bs\b|ba\b|b\.s\.|b\.e\.|b\.tech/i,
  associate:  /associate|diploma/i,
  highschool: /high school|secondary|ged|a-level/i,
};

const CS_FIELD_PATTERNS = /computer|software|information technology|data science|math|physics|electrical|systems eng/i;

/**
 * Infers the highest degree level from an education array.
 *
 * @param {Array} education
 * @returns {{ level: string, rank: number, field: string|null, is_cs_field: boolean }}
 */
function parseHighestDegree(education) {
  if (!education?.length) return { level: 'none', rank: 0, field: null, is_cs_field: false };

  let highestRank  = 0;
  let highestLevel = 'none';
  let highestField = null;
  let isCsField    = false;

  for (const edu of education) {
    const degreeStr = (edu.degree || '').toLowerCase();
    const fieldStr  = edu.field || '';

    for (const [level, pattern] of Object.entries(DEGREE_PATTERNS)) {
      if (pattern.test(degreeStr) && DEGREE_RANK[level] > highestRank) {
        highestRank  = DEGREE_RANK[level];
        highestLevel = level;
        highestField = fieldStr;
        isCsField    = CS_FIELD_PATTERNS.test(fieldStr);
        break;
      }
    }
  }

  return { level: highestLevel, rank: highestRank, field: highestField, is_cs_field: isCsField };
}

/**
 * Scores candidate education vs job education requirements.
 *
 * @param {Array}  candidateEducation
 * @param {Array}  candidateCertifications
 * @param {Object} eduConfig  - config.education merged with job-specific overrides
 * @returns {{ score: number, candidate_degree: string, required_degree: string|null, notes: string[] }}
 */
function scoreEducation(candidateEducation, candidateCertifications, eduConfig) {
  const cfg = eduConfig || DEFAULT_MATCH_CONFIG.education;
  const notes = [];

  // No requirement → neutral score
  if (!cfg.required_level || cfg.required_level === 'none') {
    return { score: 60, candidate_degree: 'unknown', required_degree: null, notes: ['No education requirement specified'] };
  }

  const required_rank = DEGREE_RANK[cfg.required_level] ?? 3; // default: bachelor
  const candidate     = parseHighestDegree(candidateEducation);
  notes.push(`Candidate degree: ${candidate.level} (rank ${candidate.rank})`);
  notes.push(`Required: ${cfg.required_level} (rank ${required_rank})`);

  let score = 0;

  if (candidate.rank >= required_rank) {
    // Meets or exceeds requirement
    score = 80;
    notes.push('Meets degree requirement (+80)');

    if (candidate.rank > required_rank) {
      score += 10;
      notes.push('Exceeds minimum degree (+10)');
    }
    if (candidate.is_cs_field || (cfg.preferred_field && CS_FIELD_PATTERNS.test(candidate.field || ''))) {
      score += cfg.cs_degree_bonus;
      notes.push(`CS/Engineering field bonus (+${cfg.cs_degree_bonus})`);
    }
    if (cfg.preferred_field && new RegExp(cfg.preferred_field, 'i').test(candidate.field || '')) {
      score += cfg.field_bonus;
      notes.push(`Preferred field match (+${cfg.field_bonus})`);
    }
  } else {
    // Below requirement
    if (cfg.strict) {
      score = 0;
      notes.push('Strict mode: below required degree (0)');
    } else {
      const deficit = required_rank - candidate.rank;
      score = Math.max(0, 60 - deficit * 20);
      notes.push(`Below required degree by ${deficit} level(s) (${score} pts)`);
    }

    // Certifications can partially compensate when not strict
    if (!cfg.strict && cfg.certification_substitute && candidateCertifications?.length) {
      const relevantCerts = candidateCertifications.filter((c) => (c.relevance_score || 0) >= 3);
      if (relevantCerts.length >= 2) {
        score = Math.min(60, score + 15);
        notes.push(`${relevantCerts.length} relevant certifications partially compensate (+15, capped at 60)`);
      }
    }
  }

  return {
    score:            clampScore(score),
    candidate_degree: candidate.level,
    candidate_field:  candidate.field,
    required_degree:  cfg.required_level,
    preferred_field:  cfg.preferred_field || null,
    is_cs_field:      candidate.is_cs_field,
    notes,
  };
}

// ── 5. Location ───────────────────────────────────────────────────────────────

/**
 * Normalizes a location string to lowercase trimmed city/country tokens.
 */
function normalizeLocation(str) {
  if (!str) return [];
  return str.toLowerCase()
    .replace(/[,().]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !['and', 'the', 'of', 'or'].includes(t));
}

/**
 * Rough country detection from location string.
 * Returns 2-letter country code or null.
 */
const COUNTRY_PATTERNS = {
  US: /\b(us|usa|united states|california|new york|florida|texas|seattle|san francisco|nyc|los angeles|chicago|boston|austin)\b/i,
  UK: /\b(uk|united kingdom|england|london|manchester|edinburgh|glasgow)\b/i,
  CA: /\b(canada|toronto|vancouver|montreal|ontario|british columbia)\b/i,
  DE: /\b(germany|deutschland|berlin|munich|hamburg|frankfurt)\b/i,
  IN: /\b(india|bangalore|mumbai|delhi|hyderabad|pune|chennai)\b/i,
  AU: /\b(australia|sydney|melbourne|brisbane|perth)\b/i,
  SG: /\b(singapore)\b/i,
  AE: /\b(uae|dubai|abu dhabi|emirates)\b/i,
  EU: /\b(europe|eu|european)\b/i,
};

function detectCountry(locationStr) {
  if (!locationStr) return null;
  for (const [code, pattern] of Object.entries(COUNTRY_PATTERNS)) {
    if (pattern.test(locationStr)) return code;
  }
  return null;
}

/**
 * City-level overlap: do any location tokens appear in both strings?
 */
function hasCityOverlap(locA, locB) {
  const a = new Set(normalizeLocation(locA));
  const b = new Set(normalizeLocation(locB));
  return [...a].some((t) => b.has(t) && t.length > 3); // skip short tokens like 'sf'
}

/**
 * Scores candidate-job location compatibility.
 *
 * @param {Object} candidateData - { location, prefers_remote }
 * @param {Object} jobData       - { location, is_remote, allows_relocation }
 * @param {Object} locConfig     - config.location
 * @returns {{ score: number, compatible: boolean, match_type: string, notes: string[] }}
 */
function scoreLocation(candidateData, jobData, locConfig) {
  const cfg = locConfig || DEFAULT_MATCH_CONFIG.location;
  const notes = [];

  // Resolve locations (call-time params override config defaults)
  const candidateLoc       = candidateData?.location      || cfg.candidate_location;
  const jobLoc             = jobData?.location            || cfg.job_location;
  const jobIsRemote        = jobData?.is_remote           ?? cfg.job_is_remote;
  const candidatePrefersRemote = candidateData?.prefers_remote ?? cfg.candidate_prefers_remote;
  const allowsRelocation   = jobData?.allows_relocation   ?? false;

  // No data to compare → neutral
  if (!candidateLoc && !jobLoc && jobIsRemote === null) {
    return { score: 60, compatible: true, match_type: 'no_data', notes: ['No location data available'] };
  }

  // Remote job — always compatible
  if (jobIsRemote === true) {
    notes.push('Job is remote — location compatible');
    return { score: cfg.remote_compatible_score, compatible: true, match_type: 'remote', notes };
  }

  // Candidate prefers remote, job isn't remote
  if (candidatePrefersRemote === true && jobIsRemote === false) {
    notes.push('Candidate prefers remote, job is on-site');
    const score = allowsRelocation ? 40 : 20;
    return { score, compatible: false, match_type: 'preference_mismatch', notes };
  }

  // No job location listed (hybrid/unlisted)
  if (!jobLoc) {
    return { score: cfg.remote_not_listed_score, compatible: true, match_type: 'location_not_required', notes: ['No specific location required for this job'] };
  }

  // No candidate location
  if (!candidateLoc) {
    return { score: 50, compatible: null, match_type: 'candidate_location_unknown', notes: ['Candidate location not provided'] };
  }

  // City-level match
  if (hasCityOverlap(candidateLoc, jobLoc)) {
    notes.push(`City match: ${candidateLoc} / ${jobLoc}`);
    let score = cfg.same_city_score;
    return { score, compatible: true, match_type: 'same_city', notes };
  }

  // Country-level match
  const candidateCountry = detectCountry(candidateLoc);
  const jobCountry       = detectCountry(jobLoc);

  if (candidateCountry && jobCountry && candidateCountry === jobCountry) {
    notes.push(`Same country: ${candidateCountry}`);
    let score = cfg.same_country_score;
    if (allowsRelocation) {
      score = Math.min(100, score + cfg.willing_to_relocate_bonus);
      notes.push(`Relocation allowed (+${cfg.willing_to_relocate_bonus})`);
    }
    return { score, compatible: true, match_type: 'same_country', notes };
  }

  // Different country
  notes.push(`Different regions: ${candidateLoc} vs ${jobLoc}`);
  let score = cfg.different_country_score;
  if (allowsRelocation) {
    score = Math.min(100, score + cfg.willing_to_relocate_bonus);
    notes.push(`Relocation allowed (+${cfg.willing_to_relocate_bonus})`);
  }
  return { score, compatible: false, match_type: 'different_region', notes };
}

// ── 6. Semantic Similarity (Embeddings) ───────────────────────────────────────

/**
 * Computes cosine similarity between two embedding vectors.
 *
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number} -1 to 1 (1 = identical)
 */
function cosineSimilarity(a, b) {
  if (!a?.length || a.length !== b?.length) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot   += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Fetches an OpenAI text embedding for a string.
 *
 * @param {Object} openai - OpenAI client instance
 * @param {string} text
 * @param {string} model
 * @returns {Promise<number[]>}
 */
async function getEmbedding(openai, text, model = 'text-embedding-3-small') {
  // Truncate to ~8k tokens (model limit). One token ≈ 4 chars.
  const truncated = text.length > 30000 ? text.slice(0, 30000) : text;
  const response  = await openai.embeddings.create({ model, input: truncated });
  return response.data[0].embedding;
}

/**
 * Computes semantic similarity between job description and resume text
 * using OpenAI embeddings.
 *
 * @param {string} resumeText
 * @param {string} jobDescription
 * @param {Object} openai - OpenAI client instance
 * @param {Object} semanticConfig - config.semantic
 * @returns {Promise<{ score: number, cosine_similarity: number, enabled: true }>}
 */
async function scoreSemanticSimilarity(resumeText, jobDescription, openai, semanticConfig) {
  const model = semanticConfig?.model || DEFAULT_MATCH_CONFIG.semantic.model;

  const [resumeEmb, jobEmb] = await Promise.all([
    getEmbedding(openai, resumeText, model),
    getEmbedding(openai, jobDescription, model),
  ]);

  const cosine = cosineSimilarity(resumeEmb, jobEmb);
  // Normalize from [-1,1] → [0,100]. Career text cosine is usually 0.6–0.95.
  // Map 0.5→0, 1.0→100 for better discrimination.
  const normalized = Math.max(0, Math.min(100, Math.round((cosine - 0.5) * 200)));

  return { score: normalized, cosine_similarity: Number(cosine.toFixed(4)), enabled: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Result Synthesis ──────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Maps a blended match score to a recommendation label.
 *
 * @param {number} score
 * @param {string} [confidenceLevel]
 * @returns {{ decision: string, reasoning_template: string }}
 */
function inferRecommendation(score, confidenceLevel = 'medium') {
  if (score >= 80)      return { decision: 'strong_apply',  reasoning_template: 'Excellent fit across most dimensions.' };
  if (score >= 65)      return { decision: 'apply',         reasoning_template: 'Good fit; a few gaps but worth applying.' };
  if (score >= 48)      return { decision: 'borderline',    reasoning_template: 'Partial fit; address key gaps before applying.' };
  return                       { decision: 'skip',           reasoning_template: 'Significant gaps; better opportunities available.' };
}

/**
 * Derives human-readable strengths from dimension scores.
 *
 * @param {Object} dimensions - map of dim name → { score, ... }
 * @returns {string[]}
 */
function deriveStrengths(dimensions) {
  const strengths = [];
  const { skill_required, skill_bonus, experience, education, location, semantic } = dimensions;

  if (skill_required?.score >= 75)
    strengths.push(`Strong required skill coverage (${skill_required.score}%): ${(skill_required.matched_exact || []).slice(0, 5).join(', ')}`);
  else if (skill_required?.score >= 50)
    strengths.push(`Partial skill match — ${(skill_required.matched_exact || []).length} required skills present`);

  if (skill_bonus?.score >= 60 && skill_bonus?.matched?.length)
    strengths.push(`Bonus skills: ${(skill_bonus.matched || []).slice(0, 4).join(', ')}`);

  if (experience?.score >= 80)
    strengths.push(`Experience level well-aligned (${experience.candidate_years} yrs, level: ${experience.candidate_level || ''})`);

  if (education?.score >= 80)
    strengths.push(`Education meets/exceeds requirement (${education.candidate_degree})`);

  if (location?.score >= 80 && location?.compatible)
    strengths.push(`Location compatible (${location.match_type.replace(/_/g, ' ')})`);

  if (semantic?.enabled && semantic?.score >= 70)
    strengths.push(`Strong semantic alignment between resume and job description (${semantic.score}%)`);

  return strengths;
}

/**
 * Derives suggested improvements from missing skills and dimension gaps.
 *
 * @param {Object} dimensions
 * @param {Object} config
 * @returns {Array<{ category: string, action: string, priority: string }>}
 */
function deriveImprovements(dimensions) {
  const improvements = [];
  const { skill_required, experience, education, location } = dimensions;

  // Missing critical skills
  const missing = skill_required?.missing || [];
  if (missing.length > 0) {
    improvements.push({
      category: 'skills',
      action:   `Learn/add ${missing.length} missing required skill(s): ${missing.slice(0, 5).join(', ')}`,
      priority: missing.length >= 3 ? 'critical' : 'high',
    });
  }

  // Fuzzy matches — might need strengthening
  const fuzzy = skill_required?.matched_fuzzy || [];
  if (fuzzy.length > 0) {
    improvements.push({
      category: 'skills',
      action:   `Strengthen and explicitly list near-match skills on resume: ${fuzzy.slice(0, 3).map(f => f.required).join(', ')}`,
      priority: 'medium',
    });
  }

  // Experience shortage
  if (experience?.score < 60 && experience?.level_match === 'under') {
    improvements.push({
      category: 'experience',
      action:   `Gain more experience — currently ${experience.candidate_years}yr, minimum is ~${experience.required_min}yr`,
      priority: 'high',
    });
  }

  // Education gap
  if (education?.score < 60 && education?.required_degree && education.required_degree !== 'none') {
    improvements.push({
      category: 'education',
      action:   `Consider relevant certifications to compensate for degree gap (required: ${education.required_degree})`,
      priority: 'medium',
    });
  }

  // Location mismatch
  if (location?.compatible === false) {
    improvements.push({
      category: 'location',
      action:   location.match_type === 'preference_mismatch'
        ? 'Consider on-site or hybrid roles matching your location, or update remote preference'
        : 'Highlight openness to relocation or apply to remote-friendly version of this role',
      priority: 'medium',
    });
  }

  return improvements;
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Main Entry Points ─────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Synchronous job match computation — all dimensions except semantic similarity.
 *
 * @param {Object} candidate
 * @param {string|string[]} candidate.skills          - raw skill names or parsed {name, level}[]
 * @param {Array}  candidate.education
 * @param {Array}  candidate.certifications
 * @param {Object} candidate.meta                     - { total_experience_months, career_level }
 * @param {string} [candidate.location]
 * @param {boolean} [candidate.prefers_remote]
 *
 * @param {Object} job
 * @param {string[]} job.required_skills
 * @param {string[]} [job.nice_to_have_skills]
 * @param {Object}   [job.meta]                       - { title, years_min, years_max, seniority }
 * @param {string}   [job.location]
 * @param {boolean}  [job.is_remote]
 * @param {boolean}  [job.allows_relocation]
 * @param {string}   [job.required_degree]            - overrides config.education.required_level
 *
 * @param {Object} [configPartial]                    - partial MatchConfig to merge with defaults
 *
 * @returns {Object} full match result
 */
function computeJobMatch(candidate, job, configPartial = {}) {
  const config  = buildConfig(configPartial);
  const weights = normalizeWeights(config);

  const candidateSkills = normalizeSkillSet(candidate.skills || []);

  // ── Run all dimensions ──
  const reqSkills = scoreRequiredSkills(candidateSkills, job.required_skills || [],  config.skill);
  const bonSkills = scoreBonusSkills(candidateSkills,    job.nice_to_have_skills || [], config.skill);
  const experience = scoreExperience(candidate.meta || {}, job.meta || {}, config.experience);

  // Education: job.required_degree overrides config
  const eduConfig = { ...config.education };
  if (job.required_degree) eduConfig.required_level = job.required_degree;
  const education = scoreEducation(candidate.education || [], candidate.certifications || [], eduConfig);

  const location = scoreLocation(
    { location: candidate.location, prefers_remote: candidate.prefers_remote },
    { location: job.location, is_remote: job.is_remote, allows_relocation: job.allows_relocation },
    config.location,
  );

  // Semantic is always disabled in sync path
  const semantic = { score: 0, enabled: false, note: 'Use computeJobMatchAsync for semantic scoring' };

  // ── Weighted score ──
  const overall = Math.round(
    (reqSkills.score  * weights.skill_required / 100) +
    (bonSkills.score  * weights.skill_bonus    / 100) +
    (experience.score * weights.experience     / 100) +
    (education.score  * weights.education      / 100) +
    (location.score   * weights.location       / 100) +
    (semantic.score   * weights.semantic       / 100),
  );

  const match_percentage = clampScore(overall);
  const grade            = computeGrade(match_percentage);
  const rec              = inferRecommendation(match_percentage);

  const dimensions = { skill_required: reqSkills, skill_bonus: bonSkills, experience, education, location, semantic };
  const strengths   = deriveStrengths(dimensions);
  const improvements = deriveImprovements(dimensions);

  return {
    match_percentage,
    grade,
    recommendation: rec.decision,
    recommendation_note: rec.reasoning_template,

    analysis: {
      strengths,
      missing_skills:       reqSkills.missing,
      missing_bonus_skills: bonSkills.missing,
      fuzzy_matches:        reqSkills.matched_fuzzy,
      improvements,
    },

    dimension_scores: {
      skill_required: { score: reqSkills.score,  weight: Number(weights.skill_required.toFixed(1)), matched: reqSkills.matched_exact, fuzzy: reqSkills.matched_fuzzy, missing: reqSkills.missing, coverage_ratio: reqSkills.coverage_ratio },
      skill_bonus:    { score: bonSkills.score,  weight: Number(weights.skill_bonus.toFixed(1)),    matched: bonSkills.matched,        missing: bonSkills.missing },
      experience:     { score: experience.score, weight: Number(weights.experience.toFixed(1)),     candidate_years: experience.candidate_years, candidate_level: experience.candidate_level, level_match: experience.level_match, notes: experience.notes },
      education:      { score: education.score,  weight: Number(weights.education.toFixed(1)),      candidate_degree: education.candidate_degree, required_degree: education.required_degree, is_cs_field: education.is_cs_field, notes: education.notes },
      location:       { score: location.score,   weight: Number(weights.location.toFixed(1)),       compatible: location.compatible, match_type: location.match_type, notes: location.notes },
      semantic:       { score: semantic.score,   weight: Number(weights.semantic.toFixed(1)),       enabled: semantic.enabled },
    },

    config_used: {
      preset:  configPartial.preset || 'custom',
      weights: Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Number(v.toFixed(1))])),
    },
  };
}

/**
 * Async job match computation — all dimensions + optional semantic similarity.
 * Requires an OpenAI client instance when semantic is enabled.
 *
 * @param {Object} candidate       - same shape as computeJobMatch
 * @param {Object} job             - same shape as computeJobMatch
 * @param {Object} [configPartial] - partial MatchConfig
 * @param {Object} [openai]        - OpenAI client (required if config.semantic.enabled = true)
 * @param {Object} [textPair]      - { resumeText, jobDescription } for semantic comparison
 * @returns {Promise<Object>}
 */
async function computeJobMatchAsync(candidate, job, configPartial = {}, openai = null, textPair = null) {
  const config  = buildConfig(configPartial);
  const weights = normalizeWeights(config);

  // Get synchronous result first
  const syncResult = computeJobMatch(candidate, job, configPartial);

  // Semantic similarity (optional)
  let semantic = { score: 0, enabled: false };
  if (config.semantic.enabled && openai && textPair?.resumeText && textPair?.jobDescription) {
    try {
      semantic = await scoreSemanticSimilarity(
        textPair.resumeText,
        textPair.jobDescription,
        openai,
        config.semantic,
      );
    } catch (err) {
      semantic = { score: 0, enabled: false, error: `Embedding failed: ${err.message}` };
    }
  }

  // Re-compute overall with semantic included
  const { skill_required, skill_bonus, experience, education, location } = syncResult.dimension_scores;
  const overall = Math.round(
    (skill_required.score * weights.skill_required / 100) +
    (skill_bonus.score    * weights.skill_bonus    / 100) +
    (experience.score     * weights.experience     / 100) +
    (education.score      * weights.education      / 100) +
    (location.score       * weights.location       / 100) +
    (semantic.score       * weights.semantic       / 100),
  );

  const match_percentage = clampScore(overall);
  const grade            = computeGrade(match_percentage);
  const rec              = inferRecommendation(match_percentage);

  return {
    ...syncResult,
    match_percentage,
    grade,
    recommendation: rec.decision,
    recommendation_note: rec.reasoning_template,
    dimension_scores: {
      ...syncResult.dimension_scores,
      semantic: { score: semantic.score, weight: Number(weights.semantic.toFixed(1)), enabled: semantic.enabled, cosine_similarity: semantic.cosine_similarity || null },
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────

module.exports = {
  // Main entry points
  computeJobMatch,
  computeJobMatchAsync,

  // Config helpers
  buildConfig,
  normalizeWeights,
  DEFAULT_MATCH_CONFIG,
  WEIGHT_PRESETS,

  // Dimension scorers (exported for unit testing + external use)
  scoreRequiredSkills,
  scoreBonusSkills,
  scoreExperience,
  scoreEducation,
  scoreLocation,
  scoreSemanticSimilarity,

  // Utilities
  cosineSimilarity,
  parseHighestDegree,
  inferRecommendation,
  deriveStrengths,
  deriveImprovements,
  monthsToLevel,
};
