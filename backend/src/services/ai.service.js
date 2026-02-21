'use strict';

const openai   = require('../config/openai');
const logger   = require('../config/logger');
const { AppError } = require('../utils/AppError');

const prompts     = require('../ai/prompts');
const scoring     = require('../ai/scoring');
const sim         = require('../ai/skillSimilarity');
const aiCache     = require('../ai/aiCache');
const jobMatcher  = require('../ai/jobMatcher');

// ── LLM Helpers ───────────────────────────────────────────────────────────────

const DEFAULT_MODEL = 'gpt-4o';

/**
 * Execute a single LLM call with JSON response format.
 *
 * @param {string} system - system prompt
 * @param {string} user   - user prompt
 * @param {Object} [opts] - override model/temperature/max_tokens
 * @returns {Promise<Object>} parsed JSON from LLM
 */
async function callLLM(system, user, opts = {}) {
  const {
    model       = DEFAULT_MODEL,
    temperature = 0.3,
    max_tokens  = 2500,
  } = opts;

  let response;
  try {
    response = await openai.chat.completions.create({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user',   content: user },
      ],
      response_format: { type: 'json_object' },
      temperature,
      max_tokens,
    });
  } catch (err) {
    logger.error('OpenAI API error', { error: err.message, code: err.code });
    if (err.code === 'context_length_exceeded') {
      throw new AppError('Input too long for AI analysis. Please shorten the text.', 413, 'INPUT_TOO_LONG');
    }
    throw new AppError('AI service temporarily unavailable', 503, 'AI_UNAVAILABLE');
  }

  const content = response.choices[0]?.message?.content;
  if (!content) throw new AppError('AI returned empty response', 502, 'AI_EMPTY_RESPONSE');

  try {
    return JSON.parse(content);
  } catch {
    throw new AppError('AI returned invalid JSON', 502, 'AI_PARSE_ERROR');
  }
}

/**
 * Validate that an LLM result has required top-level keys.
 * Logs a warning if any are missing (non-blocking).
 *
 * @param {Object} result
 * @param {string[]} requiredKeys
 * @param {string} operation
 */
function assertShape(result, requiredKeys, operation) {
  const missing = requiredKeys.filter((k) => !(k in result));
  if (missing.length) {
    logger.warn(`${operation}: LLM response missing fields`, { missing });
  }
}

// ── Module 1: Resume Parsing ───────────────────────────────────────────────────

class AIService {
  /**
   * Parses raw resume text into structured JSON.
   * Extracts skills, experience, education, projects, certifications.
   *
   * @param {string} resumeText - raw resume text (max ~15k chars)
   * @param {Object} [opts]
   * @param {string} [opts.userId] - for cache scoping
   * @returns {Promise<Object>} structured resume
   */
  async parseResume(resumeText, opts = {}) {
    if (!resumeText?.trim()) throw new AppError('Resume text is required', 400, 'MISSING_INPUT');

    const hash = aiCache.hashContent(resumeText);
    const { result, cached } = await aiCache.cacheAI(
      'parse', hash, aiCache.TTL.PARSE,
      async () => {
        const { system, user } = prompts.resumeParsePrompt(resumeText);
        const raw = await callLLM(system, user, { temperature: 0.1, max_tokens: 3000 });

        // Normalize all skill names
        if (Array.isArray(raw.skills)) {
          raw.skills = raw.skills.map((s) => ({
            ...s,
            name: sim.normalizeSkill(s.name),
          }));
        }

        assertShape(raw, ['skills', 'experience', 'education', 'meta'], 'parseResume');
        return raw;
      },
      opts.userId,
    );

    return { ...result, _cached: cached };
  }

  // ── Module 2: Resume Scoring ───────────────────────────────────────────────

  /**
   * Scores a resume on multiple dimensions with LLM qualitative analysis.
   * Blends deterministic algorithm with GPT-4o evaluation.
   *
   * Accepts either raw text (will parse first) or a pre-parsed resume object.
   *
   * @param {string|Object} resumeInput - raw text OR pre-parsed resume JSON
   * @param {Object} [opts]
   * @param {string} [opts.userId]
   * @returns {Promise<Object>} comprehensive score report
   */
  async scoreResume(resumeInput, opts = {}) {
    // Step 1: Ensure we have a parsed resume
    let parsed;
    if (typeof resumeInput === 'string') {
      parsed = await this.parseResume(resumeInput, opts);
    } else {
      parsed = resumeInput;
    }

    const hash = aiCache.hashContent(parsed);
    const { result, cached } = await aiCache.cacheAI(
      'score_resume', hash, aiCache.TTL.SCORE_RESUME,
      async () => {
        // Step 2: Deterministic pre-score
        const deterministicResult = scoring.scoreResumeDeterministic(parsed);

        // Step 3: LLM qualitative analysis
        const { system, user } = prompts.resumeScorePrompt(parsed);
        const llmResult = await callLLM(system, user, { temperature: 0.2, max_tokens: 2500 });

        assertShape(llmResult, ['overall_score', 'strengths', 'weaknesses', 'improvements'], 'scoreResume');

        // Step 4: Blend scores (LLM 60% + deterministic 40%)
        const llmScore = scoring.clampScore(llmResult.overall_score);
        const blended  = scoring.blendScores(deterministicResult.overall_score, llmScore, 0.6);

        return {
          // Blended final score
          overall_score: blended,
          grade:         scoring.computeGrade(blended),

          // LLM qualitative fields
          percentile:       scoring.clampScore(llmResult.percentile),
          strengths:        llmResult.strengths        || [],
          weaknesses:       llmResult.weaknesses       || [],
          improvements:     llmResult.improvements     || [],
          ats_analysis:     llmResult.ats_analysis     || null,
          market_fit:       llmResult.market_fit       || null,
          summary:          llmResult.summary          || '',

          // Dimension breakdown (deterministic — LLM values in notes)
          dimension_scores: {
            ...(llmResult.dimension_scores || {}),
            ...Object.fromEntries(
              Object.entries(deterministicResult.dimension_scores).map(([k, v]) => [
                k, { ...v, ...(llmResult.dimension_scores?.[k] || {}), algorithm_score: v.score },
              ])
            ),
          },

          // Debug metadata
          _scores: {
            deterministic: deterministicResult.overall_score,
            llm:           llmScore,
            blended,
          },
          _parsed_meta: parsed.meta || null,
        };
      },
      opts.userId,
    );

    return { ...result, _cached: cached };
  }

  // ── Module 2b: Analyze Resume (parse + score in one call) ─────────────────

  /**
   * Convenience method: parse + score in a single call.
   * Returns both the structured data and the score report.
   *
   * @param {string} resumeText
   * @param {Object} [opts]
   * @returns {Promise<{parsed: Object, score: Object}>}
   */
  async analyzeResume(resumeText, opts = {}) {
    const parsed = await this.parseResume(resumeText, opts);
    const score  = await this.scoreResume(parsed, opts);
    return { parsed, score };
  }

  // ── Module 3: Job Match Scoring ────────────────────────────────────────────

  /**
   * Computes how well a resume matches a job description.
   * Returns match score, skill analysis, and application strategy.
   *
   * @param {Object} params
   * @param {string} params.job_description
   * @param {string} params.resume_text
   * @param {string[]} [params.required_skills]   - extracted job skills (optional)
   * @param {string[]} [params.nice_to_have_skills]
   * @param {Object}   [params.job_meta]           - { title, years_min, years_max, seniority }
   * @param {Object}   [opts]
   * @param {string}   [opts.userId]
   * @returns {Promise<Object>}
   */
  async matchJobToResume(params, opts = {}) {
    const {
      job_description,
      resume_text,
      required_skills    = [],
      nice_to_have_skills = [],
      job_meta           = {},
      match_config,         // Optional — MatchConfig override from caller
    } = params;

    if (!job_description?.trim()) throw new AppError('Job description is required', 400, 'MISSING_INPUT');
    if (!resume_text?.trim())     throw new AppError('Resume text is required',      400, 'MISSING_INPUT');

    // Include match_config fingerprint in cache key so different configs get separate entries
    const hash = aiCache.hashContent(job_description, resume_text, match_config);
    const { result, cached } = await aiCache.cacheAI(
      'match', hash, aiCache.TTL.JOB_MATCH,
      async () => {
        // Step 1: Parse resume (cached independently)
        const parsed = await this.parseResume(resume_text, opts);

        // Step 2: Full deterministic multi-dimension pre-scoring
        //  scoreJobMatchDeterministic now delegates to jobMatcher.computeJobMatch internally.
        const preScore = scoring.scoreJobMatchDeterministic({
          parsedResume:      parsed,
          requiredSkills:    required_skills,
          niceToHaveSkills:  nice_to_have_skills,
          jobMeta:           job_meta,
          matchConfig:       match_config,   // forwarded to engine
        });

        // Step 2b: Optionally run semantic similarity if enabled in match_config
        let asyncEngineResult = null;
        if (match_config?.semantic?.enabled && openai) {
          try {
            const r = parsed;
            const candidate = {
              skills:         r?.skills       || [],
              education:      r?.education    || [],
              certifications: r?.certifications || [],
              meta:           r?.meta         || {},
              location:       r?.meta?.location || null,
            };
            asyncEngineResult = await jobMatcher.computeJobMatchAsync(
              candidate,
              {
                required_skills,
                nice_to_have_skills,
                meta:     job_meta,
                location: job_meta?.location       || null,
                is_remote: job_meta?.is_remote      ?? null,
                required_degree: job_meta?.required_degree || null,
              },
              match_config,
              openai,
              { resumeText: resume_text, jobDescription: job_description },
            );
          } catch (e) {
            logger.warn({ err: e }, 'Semantic similarity scoring failed — using sync result');
          }
        }

        // If async engine ran, merge semantic dimension back into preScore
        const finalPreScore = asyncEngineResult
          ? { ...preScore, ...asyncEngineResult, pre_score: asyncEngineResult.match_percentage }
          : preScore;

        // Step 3: LLM deep analysis with rich dimension context
        const { system, user } = prompts.jobMatchPrompt({
          resumeText:     resume_text,
          jobDescription: job_description,
          preScore:       finalPreScore,
        });
        const llmResult = await callLLM(system, user, { temperature: 0.25, max_tokens: 2500 });

        assertShape(llmResult, ['match_score', 'skill_analysis', 'recommendation'], 'matchJobToResume');

        // Step 4: Blend deterministic + LLM scores
        const llmScore = scoring.clampScore(llmResult.match_score);
        const blended  = scoring.blendScores(finalPreScore.pre_score, llmScore, 0.65);

        return {
          match_score:          blended,
          pre_score:            finalPreScore.pre_score,
          grade:                scoring.computeGrade(blended),
          skill_analysis:       llmResult.skill_analysis       || {},
          experience_analysis:  llmResult.experience_analysis  || {},
          recommendation:       llmResult.recommendation       || {},
          application_strategy: llmResult.application_strategy || {},
          red_flags:            llmResult.red_flags             || [],
          green_flags:          llmResult.green_flags           || [],
          confidence:           llmResult.confidence            || 'medium',

          // Deterministic engine output
          dimension_scores: finalPreScore.dimension_scores,
          config_used:      finalPreScore.config_used,

          // Structured analysis from engine (strengths, improvements, etc.)
          analysis: {
            ...(finalPreScore.analysis || {}),
            // LLM may enrich with transferable skills and application strategy
            transferable_skills: llmResult.skill_analysis?.transferable_skills || [],
          },

          // Legacy fields for v1 API compat
          _pre_analysis: {
            matched_skills:  finalPreScore.matchedSkills,
            missing_skills:  finalPreScore.missingSkills,
            bonus_skills:    finalPreScore.bonusSkills,
            overlap_ratio:   finalPreScore.overlapRatio,
          },
        };
      },
      opts.userId,
    );

    return { ...result, _cached: cached };
  }

  // ── Module 4: Skill Gap Analysis ────────────────────────────────────────────

  /**
   * Identifies skills gaps between a candidate and a target role.
   * Returns prioritized gap list with learning paths.
   *
   * @param {Object} params
   * @param {string} params.target_role
   * @param {Array}  params.current_skills   - array of skill names or { name, level }
   * @param {string} [params.seniority]      - target seniority (mid, senior, etc.)
   * @param {Object} [opts]
   * @param {string} [opts.userId]
   * @returns {Promise<Object>}
   */
  async skillsGap(params, opts = {}) {
    const { target_role, current_skills, seniority = 'mid' } = params;
    if (!target_role?.trim())    throw new AppError('Target role is required', 400, 'MISSING_INPUT');
    if (!current_skills?.length) throw new AppError('Current skills are required', 400, 'MISSING_INPUT');

    const hash = aiCache.hashContent(target_role, seniority, current_skills);
    const { result, cached } = await aiCache.cacheAI(
      'gap', hash, aiCache.TTL.SKILL_GAP,
      async () => {
        // Step 1: Normalize incoming skills
        const normalizedSkills = (Array.isArray(current_skills) ? current_skills : [])
          .map((s) => ({
            name:  sim.normalizeSkill(typeof s === 'string' ? s : s?.name || ''),
            level: s?.level || 'intermediate',
          }))
          .filter((s) => s.name);

        // Step 2: Categorize current skills for context
        const categorized = sim.categorizeSkills(normalizedSkills.map((s) => s.name));

        // Step 3: LLM gap analysis (with normalized skill context)
        const { system, user } = prompts.skillGapPrompt({
          targetRole:    target_role,
          currentSkills:  normalizedSkills,
          seniority,
          preGaps:       [], // LLM will compute full gaps
        });
        const llmResult = await callLLM(system, user, { temperature: 0.3, max_tokens: 3000 });

        assertShape(llmResult, ['gaps', 'readiness_score', 'learning_plan'], 'skillsGap');

        // Step 4: Compute deterministic readiness score and blend
        const gaps = llmResult.gaps || [];
        const algReadiness  = scoring.computeReadinessScore(gaps);
        const llmReadiness  = scoring.clampScore(llmResult.readiness_score);
        const blendedReadiness = scoring.blendScores(algReadiness, llmReadiness, 0.7);

        return {
          target_role,
          seniority_target:  seniority,
          readiness_score:   blendedReadiness,
          readiness_label:   llmResult.readiness_label || _readinessLabel(blendedReadiness),
          skill_inventory:   llmResult.skill_inventory || {},
          gaps:              gaps.map((g) => ({
            ...g,
            skill:    sim.normalizeSkill(g.skill),
            category: g.category || sim.getSkillCategory(sim.normalizeSkill(g.skill)),
          })),
          learning_plan:   llmResult.learning_plan   || {},
          quick_wins:      llmResult.quick_wins      || [],
          market_context:  llmResult.market_context  || '',
          current_skill_categories: categorized,
          _readiness: { deterministic: algReadiness, llm: llmReadiness, blended: blendedReadiness },
        };
      },
      opts.userId,
    );

    return { ...result, _cached: cached };
  }

  // ── Module 5: Career Roadmap Generator ─────────────────────────────────────

  /**
   * Generates a phased career roadmap with resources and milestones.
   *
   * @param {Object} params
   * @param {string} params.goal
   * @param {Array}  params.current_skills
   * @param {string} [params.current_role]
   * @param {number} [params.experience_years]
   * @param {Object} [opts]
   * @param {string} [opts.userId]
   * @returns {Promise<Object>}
   */
  async generateRoadmap(params, opts = {}) {
    const { goal, current_skills, current_role, experience_years } = params;
    if (!goal?.trim()) throw new AppError('Career goal is required', 400, 'MISSING_INPUT');

    const hash = aiCache.hashContent(goal, current_skills, current_role, experience_years);
    const { result, cached } = await aiCache.cacheAI(
      'roadmap', hash, aiCache.TTL.ROADMAP,
      async () => {
        // Optionally use gap analysis as context to make roadmap more targeted
        let gapAnalysis = null;
        if (current_skills?.length) {
          try {
            gapAnalysis = await this.skillsGap({ target_role: goal, current_skills }, opts);
          } catch {
            // Non-fatal: proceed without gap context
          }
        }

        const { system, user } = prompts.roadmapPrompt({
          goal,
          currentSkills:  current_skills || [],
          currentRole:    current_role,
          experienceYears: experience_years,
          gapAnalysis,
        });

        const llmResult = await callLLM(system, user, { temperature: 0.4, max_tokens: 3500 });

        assertShape(llmResult, ['phases', 'total_duration', 'difficulty'], 'generateRoadmap');

        return {
          goal,
          total_duration:       llmResult.total_duration       || 'unknown',
          difficulty:           llmResult.difficulty            || 'moderate',
          starting_salary_boost: llmResult.starting_salary_boost || null,
          phases:               llmResult.phases                || [],
          career_checkpoints:   llmResult.career_checkpoints    || [],
          networking_strategy:  llmResult.networking_strategy   || null,
          portfolio_targets:    llmResult.portfolio_targets     || [],
          alternative_paths:    llmResult.alternative_paths     || [],
          success_metrics:      llmResult.success_metrics       || [],
          gap_context:          gapAnalysis
            ? { readiness_score: gapAnalysis.readiness_score, readiness_label: gapAnalysis.readiness_label }
            : null,
        };
      },
      opts.userId,
    );

    return { ...result, _cached: cached };
  }

  // ── Interview Preparation ──────────────────────────────────────────────────

  /**
   * Generates targeted interview prep material.
   *
   * @param {Object} params
   * @param {string} params.role
   * @param {string} params.level
   * @param {Array}  [params.skills]
   * @param {string} [params.target_company]
   * @param {Object} [opts]
   * @returns {Promise<Object>}
   */
  async interviewPrep(params, opts = {}) {
    const { role, level, skills, target_company } = params;
    if (!role?.trim())  throw new AppError('Role is required', 400, 'MISSING_INPUT');
    if (!level?.trim()) throw new AppError('Level is required', 400, 'MISSING_INPUT');

    const hash = aiCache.hashContent(role, level, skills, target_company);
    const { result, cached } = await aiCache.cacheAI(
      'interview', hash, aiCache.TTL.INTERVIEW_PREP,
      async () => {
        const { system, user } = prompts.interviewPrepPrompt({ role, level, skills, targetCompany: target_company });
        const llmResult = await callLLM(system, user, { temperature: 0.5, max_tokens: 3000 });
        assertShape(llmResult, ['technical_questions', 'behavioral_questions'], 'interviewPrep');
        return { role, level, ...llmResult };
      },
      opts.userId,
    );

    return { ...result, _cached: cached };
  }

  // ── Skill Similarity Utilities (exposed for controllers) ──────────────────

  /**
   * Compares two skill sets and returns overlap metrics.
   * Pure deterministic — no LLM call.
   *
   * @param {Array} candidateSkills
   * @param {Array} targetSkills
   * @returns {Object}
   */
  compareSkills(candidateSkills, targetSkills) {
    const result = sim.compareSkillSets(candidateSkills, targetSkills);
    return {
      matched:       result.matched,
      missing:       result.missingFromA,
      extra:         result.onlyInA,
      match_score:   Math.round(result.overlapRatio * 100),
      jaccard_score: Math.round(result.jaccardScore * 100),
    };
  }

  /**
   * Categorizes a list of skill names by taxonomy.
   *
   * @param {Array<string|{name:string}>} skills
   * @returns {Object.<string, string[]>}
   */
  categorizeSkills(skills) {
    const normalized = [...sim.normalizeSkillSet(skills)];
    return sim.categorizeSkills(normalized);
  }

  // ── Streaming Chat ─────────────────────────────────────────────────────────

  /**
   * Career coaching chat with streaming response.
   * Not cached — conversational context must be fresh.
   *
   * @param {Array<{role: string, content: string}>} messages
   * @param {Function} onChunk - callback(chunk: string)
   * @param {Object}   [userContext] - passed to system prompt
   * @returns {Promise<string>} complete response
   */
  async chat(messages, onChunk, userContext) {
    const systemContent = prompts.chatSystemPrompt(userContext);

    let stream;
    try {
      stream = await openai.chat.completions.create({
        model:       DEFAULT_MODEL,
        messages:    [{ role: 'system', content: systemContent }, ...messages],
        stream:      true,
        temperature: 0.7,
        max_tokens:  1200,
      });
    } catch (err) {
      logger.error('OpenAI streaming error', { error: err.message });
      throw new AppError('AI chat service temporarily unavailable', 503, 'AI_UNAVAILABLE');
    }

    let full = '';
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content || '';
      if (delta) {
        full += delta;
        if (onChunk) onChunk(delta);
      }
    }
    return full;
  }

  // ── Cache Management ───────────────────────────────────────────────────────

  /**
   * Invalidates all AI cache entries for a user.
   * Call when user updates profile or skills.
   *
   * @param {string} userId
   */
  async invalidateUserCache(userId) {
    await aiCache.invalidateUserAICache(userId);
  }

  /**
   * Returns cache statistics for monitoring dashboards.
   */
  async getCacheStats() {
    return aiCache.getCacheStats();
  }
}

// ── Internal Helpers ──────────────────────────────────────────────────────────

function _readinessLabel(score) {
  if (score >= 85) return 'ready';
  if (score >= 70) return 'nearly_ready';
  if (score >= 50) return '6_months_out';
  if (score >= 30) return '1_year_out';
  return '2_years_out';
}

module.exports = new AIService();
