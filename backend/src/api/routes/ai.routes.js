'use strict';

const router = require('express').Router();
const { body } = require('express-validator');
const { authenticate, authorize } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const { aiRateLimiter } = require('../../middleware/rateLimiter');
const {
  resumeParseSchema,
  resumeAnalysisSchema,
  resumeScoreSchema,
  roadmapSchema,
  matchSchema,
  chatSchema,
  skillsGapSchema,
  interviewPrepSchema,
  compareSkillsSchema,
} = require('../../utils/validators');
const ctrl = require('../controllers/ai.controller');

// All AI routes require authentication
router.use(authenticate);
router.use(aiRateLimiter);

// ── Module 1: Resume Parsing ──────────────────────────────────────────────────
// POST /api/ai/resume/parse
// Extracts structured data (skills, experience, education, projects) from raw text
router.post('/resume/parse',
  [...resumeParseSchema, validate],
  ctrl.parseResume,
);

// ── Module 2: Resume Scoring ──────────────────────────────────────────────────
// POST /api/ai/resume/score
// Scores a resume on multiple dimensions (accepts raw text OR pre-parsed JSON)
router.post('/resume/score',
  [...resumeScoreSchema, validate],
  ctrl.scoreResume,
);

// POST /api/ai/resume/analyze  (parse + score in one request)
router.post('/resume/analyze',
  [...resumeAnalysisSchema, validate],
  ctrl.analyzeResume,
);

// ── Module 3: Job Match Scoring ───────────────────────────────────────────────
// POST /api/ai/match
// Computes fit score between a resume and a job description
router.post('/match',
  [...matchSchema, validate],
  ctrl.matchJobToResume,
);

// ── Module 4: Skill Gap Analysis ──────────────────────────────────────────────
// POST /api/ai/skills-gap
// Identifies gaps between current skills and a target role with learning paths
router.post('/skills-gap',
  [...skillsGapSchema, validate],
  ctrl.skillsGap,
);

// ── Module 5: Career Roadmap Generator ───────────────────────────────────────
// POST /api/ai/roadmap
// Generates phased career roadmap with resources, projects, and milestones
router.post('/roadmap',
  [...roadmapSchema, validate],
  ctrl.generateRoadmap,
);

// ── Bonus: Interview Preparation ─────────────────────────────────────────────
// POST /api/ai/interview-prep
router.post('/interview-prep',
  [...interviewPrepSchema, validate],
  ctrl.interviewPrep,
);

// ── Skill Utilities (deterministic — no LLM, no rate limit consumed) ─────────
// POST /api/ai/skills/compare — Jaccard + alias match between two skill sets
router.post('/skills/compare',
  [...compareSkillsSchema, validate],
  ctrl.compareSkills,
);

// POST /api/ai/skills/categorize — Group skills by domain taxonomy
router.post('/skills/categorize',
  [body('skills').isArray({ min: 1 }), validate],
  ctrl.categorizeSkills,
);

// ── Streaming Chat ────────────────────────────────────────────────────────────
// POST /api/ai/chat
router.post('/chat',
  [...chatSchema, validate],
  ctrl.chat,
);

// ── Cache Management ─────────────────────────────────────────────────────────
// DELETE /api/ai/cache — Clear the requesting user's AI cache
router.delete('/cache', ctrl.invalidateCache);

// GET /api/ai/cache/stats — Admin only
router.get('/cache/stats',
  authorize('admin'),
  ctrl.cacheStats,
);

module.exports = router;
