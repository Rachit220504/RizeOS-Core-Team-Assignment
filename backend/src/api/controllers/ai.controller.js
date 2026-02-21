'use strict';

const { asyncHandler } = require('../../utils/asyncHandler');
const aiService = require('../../services/ai.service');

/** Convenience: pull userId from authenticated request */
const uid = (req) => ({ userId: req.user?.id });

// ── Module 1: Resume Parsing ──────────────────────────────────────────────────

exports.parseResume = asyncHandler(async (req, res) => {
  const result = await aiService.parseResume(req.body.resume_text, uid(req));
  res.json({ status: 'success', data: result });
});

// ── Module 2: Resume Scoring ──────────────────────────────────────────────────

exports.scoreResume = asyncHandler(async (req, res) => {
  const { resume_text, parsed_resume } = req.body;
  // Accept either raw text or a pre-parsed resume object
  const input  = parsed_resume || resume_text;
  const result = await aiService.scoreResume(input, uid(req));
  res.json({ status: 'success', data: result });
});

// ── Module 2 (combined): Parse + Score ───────────────────────────────────────

exports.analyzeResume = asyncHandler(async (req, res) => {
  const result = await aiService.analyzeResume(req.body.resume_text, uid(req));
  res.json({ status: 'success', data: result });
});

// ── Module 3: Job Match Scoring ───────────────────────────────────────────────

exports.matchJobToResume = asyncHandler(async (req, res) => {
  const {
    job_description,
    resume_text,
    required_skills,
    nice_to_have_skills,
    job_meta,
    match_config,   // Optional configurable scoring weights
  } = req.body;
  const result = await aiService.matchJobToResume(
    { job_description, resume_text, required_skills, nice_to_have_skills, job_meta, match_config },
    uid(req),
  );
  res.json({ status: 'success', data: result });
});

// ── Module 4: Skill Gap Analysis ──────────────────────────────────────────────

exports.skillsGap = asyncHandler(async (req, res) => {
  const { target_role, current_skills, seniority } = req.body;
  const result = await aiService.skillsGap({ target_role, current_skills, seniority }, uid(req));
  res.json({ status: 'success', data: result });
});

// ── Module 5: Career Roadmap ──────────────────────────────────────────────────

exports.generateRoadmap = asyncHandler(async (req, res) => {
  const { goal, current_skills, current_role, experience_years } = req.body;
  const result = await aiService.generateRoadmap(
    { goal, current_skills, current_role, experience_years },
    uid(req),
  );
  res.json({ status: 'success', data: result });
});

// ── Bonus: Interview Prep ─────────────────────────────────────────────────────

exports.interviewPrep = asyncHandler(async (req, res) => {
  const { role, level, skills, target_company } = req.body;
  const result = await aiService.interviewPrep({ role, level, skills, target_company }, uid(req));
  res.json({ status: 'success', data: result });
});

// ── Bonus: Skill Comparison (deterministic, no LLM) ──────────────────────────

exports.compareSkills = asyncHandler(async (req, res) => {
  const { candidate_skills, target_skills } = req.body;
  const result = aiService.compareSkills(candidate_skills, target_skills);
  res.json({ status: 'success', data: result });
});

exports.categorizeSkills = asyncHandler(async (req, res) => {
  const { skills } = req.body;
  const result = aiService.categorizeSkills(skills);
  res.json({ status: 'success', data: result });
});

// ── Streaming Chat ────────────────────────────────────────────────────────────

exports.chat = asyncHandler(async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const userContext = req.user
    ? { name: req.user.name, career_level: req.user.career_level, primary_domain: req.user.primary_domain }
    : null;

  try {
    await aiService.chat(req.body.messages, (chunk) => {
      res.write(`data: ${JSON.stringify({ content: chunk })}\n\n`);
    }, userContext);
  } catch (err) {
    res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
  }

  res.write('data: [DONE]\n\n');
  res.end();
});

// ── Cache Stats (admin only) ──────────────────────────────────────────────────

exports.cacheStats = asyncHandler(async (req, res) => {
  const stats = await aiService.getCacheStats();
  res.json({ status: 'success', data: stats });
});

exports.invalidateCache = asyncHandler(async (req, res) => {
  await aiService.invalidateUserCache(req.user.id);
  res.json({ status: 'success', message: 'AI cache cleared' });
});
