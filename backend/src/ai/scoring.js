/**
 * scoring.js — Deterministic scoring algorithms for resume and job matching
 *
 * All scores are deterministic (no LLM calls). LLM calls augment these scores
 * with qualitative analysis in ai.service.js.
 *
 * Scoring philosophy:
 *  - Scores are calibrated to be strict (mean ~60 for average candidates)
 *  - Each dimension has an explicit weight and sub-factors
 *  - Normalization caps prevent outliers from dominating
 */

'use strict';

const { compareSkillSets, normalizeSkillSet, getSkillCategory } = require('./skillSimilarity');

// ── Grade Thresholds ───────────────────────────────────────────────────────────

const GRADE_THRESHOLDS = [
  { min: 95, grade: 'A+' },
  { min: 90, grade: 'A'  },
  { min: 85, grade: 'A-' },
  { min: 80, grade: 'B+' },
  { min: 75, grade: 'B'  },
  { min: 70, grade: 'B-' },
  { min: 65, grade: 'C+' },
  { min: 60, grade: 'C'  },
  { min: 55, grade: 'C-' },
  { min: 50, grade: 'D'  },
  { min: 0,  grade: 'F'  },
];

/**
 * @param {number} score - 0–100
 * @returns {string} letter grade
 */
function computeGrade(score) {
  for (const { min, grade } of GRADE_THRESHOLDS) {
    if (score >= min) return grade;
  }
  return 'F';
}

// ── Resume Scoring ─────────────────────────────────────────────────────────────

/**
 * Dimension weights — must sum to 100.
 */
const RESUME_WEIGHTS = {
  skills_breadth:     20,
  skills_depth:       15,
  experience_quality: 25,
  impact_evidence:    15,
  education:          10,
  projects:           10,
  certifications:       5,
};

/**
 * Score skills breadth (0–100): variety and category coverage.
 *
 * @param {Array} skills - parsed skill objects
 */
function scoreSkillsBreadth(skills) {
  if (!skills?.length) return 0;

  const count = skills.length;
  const categories = new Set(skills.map((s) => getSkillCategory(s.name || s)));
  const catCount = categories.size;

  // Points for sheer count (capped at 20 skills = 50 pts)
  const countScore = Math.min(50, (count / 20) * 50);
  // Points for category diversity (max 7 categories = 50 pts)
  const catScore = Math.min(50, (catCount / 7) * 50);

  return Math.round(countScore + catScore);
}

/**
 * Score skills depth (0–100): quality/seniority of skill levels.
 *
 * @param {Array} skills - skill objects with `level` field
 */
function scoreSkillsDepth(skills) {
  if (!skills?.length) return 0;

  const levelMap = { expert: 4, advanced: 3, intermediate: 2, beginner: 1 };
  const totalLevelPts = skills.reduce((sum, s) => {
    return sum + (levelMap[s.level?.toLowerCase()] || 1.5); // default: between beginner and intermediate
  }, 0);

  const maxPossible = skills.length * 4;
  return Math.round((totalLevelPts / maxPossible) * 100);
}

/**
 * Score experience quality (0–100).
 *
 * Factors:
 *  - Total experience months (plateaus at 60+)
 *  - Impact scores on individual roles
 *  - Progression (title seniority growth)
 *  - Company diversity vs. tenure
 *
 * @param {Array} experience
 * @param {Object} meta
 */
function scoreExperienceQuality(experience, meta) {
  if (!experience?.length) return 0;

  const totalMonths = meta?.total_experience_months || 0;

  // Time score: 0–40 pts. Plateaus at 60 months (5 years) for progression
  const timeScore = Math.min(40, (totalMonths / 60) * 40);

  // Impact score: average impact_score * 12 pts (max 5 * 12 = 60 → 40 pts space)
  const avgImpact = experience.reduce((s, e) => s + (e.impact_score || 2.5), 0) / experience.length;
  const impactScore = Math.min(40, (avgImpact / 5) * 40);

  // Breadth: unique companies visited
  const uniqueCompanies = new Set(experience.map((e) => e.company?.toLowerCase())).size;
  const breadthScore = Math.min(20, uniqueCompanies * 5);

  return Math.round(timeScore + impactScore + breadthScore);
}

/**
 * Score quantified impact evidence (0–100).
 * Checks for metrics, numbers, %, $, revenue, scale keywords in achievements.
 *
 * @param {Array} experience
 */
function scoreImpactEvidence(experience) {
  if (!experience?.length) return 0;

  const metricPattern = /(\d+%|\$[\d,]+|\d+x|\d+k\+?|million|billion|revenue|users|latency|performance|reduced|improved|increased|scaled|saved)/i;

  let achievementCount = 0;
  let metricCount = 0;

  for (const exp of experience) {
    const achievements = exp.achievements || [];
    achievementCount += achievements.length;
    for (const a of achievements) {
      if (metricPattern.test(a)) metricCount++;
    }
  }

  if (achievementCount === 0) return 0;

  const metricRatio = metricCount / achievementCount;
  const volumeScore  = Math.min(50, (achievementCount / 15) * 50);
  const qualityScore = metricRatio * 50;

  return Math.round(volumeScore + qualityScore);
}

/**
 * Score education section (0–100).
 *
 * @param {Array} education
 */
function scoreEducation(education) {
  if (!education?.length) return 20; // Partial credit — self-taught devs score 20 by default

  let score = 0;

  for (const edu of education) {
    const degree = (edu.degree || '').toLowerCase();

    // Base degree credits
    if (/phd|doctorate/.test(degree))          score += 35;
    else if (/master|msc|meng|mba/.test(degree)) score += 30;
    else if (/bachelor|bsc|beng|bs|ba|be/.test(degree)) score += 25;
    else if (/associate|diploma/.test(degree))   score += 15;
    else                                          score += 10; // bootcamp, online, unspecified

    // CS/Engineering field bonus
    if (/computer|software|engineer|data|math|physics|information/i.test(edu.field || '')) {
      score += 15;
    }

    // GPA bonus (if provided and >= 3.5)
    if (edu.gpa && parseFloat(edu.gpa) >= 3.5) score += 10;

    // Relevant courses
    if (edu.relevant_courses?.length >= 3) score += 5;
  }

  return Math.min(100, score);
}

/**
 * Score projects section (0–100).
 *
 * @param {Array} projects
 */
function scoreProjects(projects) {
  if (!projects?.length) return 0;

  let score = 0;
  for (const p of projects) {
    // Base for having a project
    score += 10;

    // Complexity bonus
    score += (p.complexity_score || 1) * 3;

    // Open source / portfolio bonus
    if (p.is_open_source) score += 5;
    if (p.github_url || p.url) score += 5;
    if (p.impact) score += 5;

    // Tech variety
    if (p.technologies?.length >= 3) score += 3;
  }

  return Math.min(100, score);
}

/**
 * Score certifications section (0–100).
 *
 * @param {Array} certifications
 */
function scoreCertifications(certifications) {
  if (!certifications?.length) return 0;

  let score = 0;
  for (const cert of certifications) {
    const rel = cert.relevance_score || 1;
    score += rel * 5;                               // 1–5 relevance × 5 pts
    if (cert.is_blockchain_related) score += 5;    // extra for web3 focus
    if (cert.credential_id) score += 2;            // verifiable bonus
  }

  return Math.min(100, score);
}

/**
 * Computes a comprehensive resume score from the parsed resume object.
 *
 * @param {Object} parsedResume - output of resumeParsePrompt
 * @returns {{
 *   overall_score: number,
 *   grade: string,
 *   dimension_scores: Object,
 *   completeness: number,
 * }}
 */
function scoreResumeDeterministic(parsedResume) {
  const r = parsedResume;
  const meta = r.meta || {};

  const dimensions = {
    skills_breadth:     scoreSkillsBreadth(r.skills),
    skills_depth:       scoreSkillsDepth(r.skills),
    experience_quality: scoreExperienceQuality(r.experience, meta),
    impact_evidence:    scoreImpactEvidence(r.experience),
    education:          scoreEducation(r.education),
    projects:           scoreProjects(r.projects),
    certifications:     scoreCertifications(r.certifications),
  };

  // Weighted average
  const overall = Object.entries(RESUME_WEIGHTS).reduce((sum, [key, weight]) => {
    return sum + (dimensions[key] / 100) * weight;
  }, 0);

  // Completeness modifier (penalize very incomplete resumes)
  const completeness = meta.resume_completeness ?? 70;
  const completenessModifier = completeness < 50 ? 0.85 : completeness < 70 ? 0.95 : 1.0;

  const final = Math.min(100, Math.round(overall * completenessModifier));

  return {
    overall_score: final,
    grade:         computeGrade(final),
    dimension_scores: Object.fromEntries(
      Object.entries(dimensions).map(([k, v]) => [k, {
        score:  v,
        weight: RESUME_WEIGHTS[k],
      }])
    ),
    completeness,
  };
}

// ── Job Match Scoring ─────────────────────────────────────────────────────────

/**
 * Dimension weights for job matching — must sum to 100.
 */
const MATCH_WEIGHTS = {
  skill_overlap:      50, // Required skill coverage
  nice_to_have:       15, // Bonus skills
  experience_level:   20, // Years / seniority alignment
  title_relevance:    15, // Job title vs resume headline
};

/**
 * Estimates career level from years of experience.
 *
 * @param {number} years
 * @returns {'student'|'junior'|'mid'|'senior'|'lead'|'principal'}
 */
function yearsToCareerLevel(years) {
  if (years < 1)  return 'student';
  if (years < 2)  return 'junior';
  if (years < 5)  return 'mid';
  if (years < 8)  return 'senior';
  if (years < 12) return 'lead';
  return 'principal';
}

const CAREER_LEVEL_RANK = { student: 0, junior: 1, mid: 2, senior: 3, lead: 4, principal: 5, executive: 6 };

/**
 * Scores experience level alignment between candidate and job.
 * Penalizes both under- and over-qualification.
 *
 * @param {{total_experience_months: number, career_level: string}} candidateMeta
 * @param {{years_min: number, years_max: number, seniority: string}} jobMeta
 */
function scoreExperienceAlignment(candidateMeta, jobMeta) {
  const candidateYears = (candidateMeta?.total_experience_months || 0) / 12;
  const { years_min = 0, years_max = 99, seniority = 'mid' } = jobMeta || {};

  let score = 100;

  // Years range check
  if (candidateYears < years_min) {
    const deficit = years_min - candidateYears;
    score -= Math.min(60, deficit * 15); // -15 per missing year, max -60
  } else if (candidateYears > years_max + 3) {
    score -= 10; // Slightly over-qualified: minor penalty
  }

  // Career level alignment
  const candidateLevel = candidateMeta?.career_level || yearsToCareerLevel(candidateYears);
  const candidateRank  = CAREER_LEVEL_RANK[candidateLevel] ?? 2;
  const requiredRank   = CAREER_LEVEL_RANK[seniority] ?? 2;
  const levelDiff      = Math.abs(candidateRank - requiredRank);

  if (levelDiff > 0) score -= levelDiff * 10; // -10 per level of mismatch

  return Math.max(0, Math.min(100, score));
}

/**
 * Title/keyword relevance between job title/description and resume headline.
 * Simple term overlap.
 *
 * @param {string} jobTitle
 * @param {string} resumeHeadline
 * @param {string} [primaryDomain]
 */
function scoreTitleRelevance(jobTitle, resumeHeadline, primaryDomain) {
  if (!jobTitle) return 60; // No title to compare — neutral score

  const normalize = (str) => (str || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  const jobWords  = new Set(normalize(jobTitle));
  const resumeWords = new Set([...normalize(resumeHeadline), ...normalize(primaryDomain)]);

  const overlap = [...jobWords].filter((w) => resumeWords.has(w) && w.length > 2).length;
  const ratio   = jobWords.size > 0 ? overlap / jobWords.size : 0;

  // Minimum 30 score (even if title doesn't match, skills matter more)
  return Math.round(30 + ratio * 70);
}

/**
 * Computes a deterministic pre-score for job-resume matching.
 * Used as input context for the LLM qualitative analysis.
 *
 * @param {Object} params
 * @param {Object} params.parsedResume - parsed resume JSON
 * @param {string[]} params.requiredSkills - normalized job required skills
 * @param {string[]} params.niceToHaveSkills - normalized bonus skills
 * @param {Object} params.jobMeta - { title, years_min, years_max, seniority }
 * @returns {{
 *   pre_score: number,
 *   matchedSkills: string[],
 *   missingSkills: string[],
 *   bonusSkills: string[],
 *   overlapRatio: number,
 *   jaccardScore: number,
 *   dimension_scores: Object,
 * }}
 */
function scoreJobMatchDeterministic(params) {
  const {
    parsedResume,
    requiredSkills    = [],
    niceToHaveSkills  = [],
    jobMeta           = {},
    matchConfig,        // optional — passed through from service layer
  } = params;

  const r    = parsedResume;
  const meta = r?.meta || {};

  // ── Delegate to the full modular matching engine ──────────────────────────
  const jobMatcher = require('./jobMatcher');

  const candidate = {
    skills:        r?.skills       || [],
    education:     r?.education    || [],
    certifications: r?.certifications || [],
    meta:          meta,
    location:      meta?.location  || null,
    prefers_remote: meta?.prefers_remote ?? null,
  };

  const job = {
    required_skills:    requiredSkills,
    nice_to_have_skills: niceToHaveSkills,
    meta:               jobMeta,
    location:           jobMeta?.location       || null,
    is_remote:          jobMeta?.is_remote       ?? null,
    allows_relocation:  jobMeta?.allows_relocation ?? false,
    required_degree:    jobMeta?.required_degree || null,
  };

  const engineResult = jobMatcher.computeJobMatch(candidate, job, matchConfig || {});

  // ── Return shape compatible with existing callers + enriched fields ───────
  return {
    pre_score:      engineResult.match_percentage,
    // Legacy aliases kept for backwards compatibility with prompt + blendScores
    matchedSkills:  engineResult.dimension_scores.skill_required.matched || [],
    missingSkills:  engineResult.dimension_scores.skill_required.missing || [],
    bonusSkills:    engineResult.dimension_scores.skill_bonus.matched    || [],
    overlapRatio:   engineResult.dimension_scores.skill_required.coverage_ratio || 0,
    jaccardScore:   engineResult.dimension_scores.skill_required.coverage_ratio || 0,
    // Engine-native fields
    match_percentage:  engineResult.match_percentage,
    grade:             engineResult.grade,
    recommendation:    engineResult.recommendation,
    analysis:          engineResult.analysis,
    dimension_scores:  engineResult.dimension_scores,
    config_used:       engineResult.config_used,
  };
}

// ── Gap Analysis Scoring ───────────────────────────────────────────────────────

/**
 * Computes readiness score from a list of gaps.
 * Penalizes critical/high gaps more than medium/low.
 *
 * @param {Array<{priority: string}>} gaps
 * @param {number} totalRequiredSkills
 * @returns {number} 0–100
 */
function computeReadinessScore(gaps, totalRequiredSkills = 10) {
  if (!gaps?.length) return 100;

  const PENALTY = { critical: 20, high: 12, medium: 6, low: 2 };
  const totalPenalty = gaps.reduce((sum, g) => sum + (PENALTY[g.priority] || 4), 0);
  return Math.max(0, Math.min(100, 100 - totalPenalty));
}

// ── Score Normalization Utilities ───────────────────────────────────────────────

/**
 * Blends a deterministic score with an LLM-generated score.
 * Uses weighted average — LLM score trusted more for qualitative aspects.
 *
 * @param {number} deterministicScore
 * @param {number} llmScore
 * @param {number} [llmWeight=0.6]
 * @returns {number}
 */
function blendScores(deterministicScore, llmScore, llmWeight = 0.6) {
  const d = Math.max(0, Math.min(100, deterministicScore));
  const l = Math.max(0, Math.min(100, llmScore));
  return Math.round(d * (1 - llmWeight) + l * llmWeight);
}

/**
 * Validates and clamps a score value.
 *
 * @param {*} val - raw score from LLM or algorithm
 * @param {number} [min=0]
 * @param {number} [max=100]
 * @returns {number}
 */
function clampScore(val, min = 0, max = 100) {
  const n = Number(val);
  if (isNaN(n)) return Math.round((min + max) / 2);
  return Math.max(min, Math.min(max, Math.round(n)));
}

module.exports = {
  computeGrade,
  scoreResumeDeterministic,
  scoreJobMatchDeterministic,
  computeReadinessScore,
  blendScores,
  clampScore,
  yearsToCareerLevel,
  scoreExperienceAlignment,
  RESUME_WEIGHTS,
  MATCH_WEIGHTS,
};
