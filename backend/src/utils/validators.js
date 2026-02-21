const { body, param, query } = require('express-validator');

// ── Auth ──────────────────────────────────────────────────────────────────────
const registerSchema = [
  body('name')
    .trim()
    .isLength({ min: 2, max: 60 })
    .withMessage('Name must be 2–60 characters'),
  body('email')
    .isEmail().withMessage('Valid email required')
    .normalizeEmail(),
  body('password')
    .isLength({ min: 8 }).withMessage('Password must be at least 8 characters')
    .matches(/[A-Z]/).withMessage('Password must contain an uppercase letter')
    .matches(/\d/).withMessage('Password must contain a number'),
  body('role')
    .optional()
    .isIn(['student', 'recruiter', 'mentor'])
    .withMessage('Role must be student, recruiter, or mentor'),
];

const loginSchema = [
  body('email').isEmail().normalizeEmail(),
  body('password').notEmpty().withMessage('Password required'),
];

const walletLoginSchema = [
  body('wallet_address').notEmpty().withMessage('Wallet address required'),
  body('signature').notEmpty().withMessage('Signature required'),
  body('chain').isIn(['ethereum', 'solana']).withMessage('Chain must be ethereum or solana'),
];

// ── Profile ────────────────────────────────────────────────────────────────────
const profileSchema = [
  body('headline').optional().trim().isLength({ max: 200 }),
  body('bio').optional().trim().isLength({ max: 2000 }),
  body('location').optional().trim().isLength({ max: 100 }),
  body('github_url').optional().isURL(),
  body('linkedin_url').optional().isURL(),
  body('portfolio_url').optional().isURL(),
  body('years_experience').optional().isInt({ min: 0, max: 50 }),
  body('availability').optional().isIn(['open', 'employed', 'not-looking']),
  body('skills').optional().isArray(),
  body('skills.*.name').optional().notEmpty().isLength({ max: 100 }),
  body('skills.*.level').optional().isIn(['beginner', 'intermediate', 'advanced', 'expert']),
  body('experience').optional().isArray(),
  body('experience.*.company').optional().notEmpty(),
  body('experience.*.title').optional().notEmpty(),
  body('experience.*.start_date').optional().isISO8601(),
];

// ── Job ────────────────────────────────────────────────────────────────────────
const createJobSchema = [
  body('title').trim().isLength({ min: 3, max: 200 }).withMessage('Title required (3–200 chars)'),
  body('description').notEmpty().withMessage('Description required'),
  body('company_name').trim().notEmpty().withMessage('Company name required'),
  body('required_skills').isArray({ min: 1 }).withMessage('At least one skill required'),
  body('required_skills.*').isString().isLength({ max: 100 }),
  body('employment_type')
    .isIn(['full-time', 'part-time', 'contract', 'freelance'])
    .withMessage('Invalid employment type'),
  body('is_remote').isBoolean(),
  body('salary_min').optional().isInt({ min: 0 }),
  body('salary_max').optional().isInt({ min: 0 }),
  body('expires_at').optional().isISO8601(),
];

const jobQuerySchema = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('remote').optional().isBoolean().toBoolean(),
  query('employment_type').optional().isIn(['full-time', 'part-time', 'contract', 'freelance']),
  query('skills').optional().isString(),
  query('search').optional().trim().isLength({ max: 200 }),
];

// ── AI ─────────────────────────────────────────────────────────────────────────

const resumeParseSchema = [
  body('resume_text')
    .notEmpty().withMessage('resume_text is required')
    .isLength({ min: 50, max: 20000 }).withMessage('Resume text must be 50–20,000 characters'),
];

const resumeAnalysisSchema = resumeParseSchema; // alias kept for backwards compat

const resumeScoreSchema = [
  body('resume_text')
    .optional()
    .isLength({ min: 50, max: 20000 }),
  body('parsed_resume')
    .optional()
    .isObject().withMessage('parsed_resume must be an object'),
];

const roadmapSchema = [
  body('goal')
    .notEmpty().withMessage('goal is required')
    .isLength({ min: 3, max: 500 }),
  body('current_skills')
    .isArray({ min: 0 }).withMessage('current_skills must be an array'),
  body('current_role').optional().isString().isLength({ max: 200 }),
  body('experience_years').optional().isFloat({ min: 0, max: 50 }).toFloat(),
];

const matchSchema = [
  body('job_description')
    .notEmpty().withMessage('job_description is required')
    .isLength({ min: 20, max: 20000 }),
  body('resume_text')
    .notEmpty().withMessage('resume_text is required')
    .isLength({ min: 50, max: 20000 }),
  body('required_skills').optional().isArray(),
  body('nice_to_have_skills').optional().isArray(),
  body('job_meta').optional().isObject(),
  body('job_meta.title').optional().isString().isLength({ max: 200 }),
  body('job_meta.years_min').optional().isFloat({ min: 0 }).toFloat(),
  body('job_meta.years_max').optional().isFloat({ min: 0 }).toFloat(),
  body('job_meta.seniority').optional().isIn(['student', 'junior', 'mid', 'senior', 'lead', 'principal', 'executive']),
  body('job_meta.is_remote').optional().isBoolean().toBoolean(),
  body('job_meta.allows_relocation').optional().isBoolean().toBoolean(),
  body('job_meta.required_degree').optional().isIn(['none', 'highschool', 'associate', 'bachelor', 'master', 'phd']),
  body('job_meta.location').optional().isString().isLength({ max: 200 }),
  // ── match_config: optional scoring configuration ──
  body('match_config').optional().isObject(),
  body('match_config.preset').optional().isIn(['balanced', 'skills_first', 'senior_roles', 'research', 'remote_only', 'skills_only']),
  body('match_config.weights').optional().isObject(),
  body('match_config.weights.skill_required').optional().isFloat({ min: 0 }).toFloat(),
  body('match_config.weights.skill_bonus').optional().isFloat({ min: 0 }).toFloat(),
  body('match_config.weights.experience').optional().isFloat({ min: 0 }).toFloat(),
  body('match_config.weights.education').optional().isFloat({ min: 0 }).toFloat(),
  body('match_config.weights.location').optional().isFloat({ min: 0 }).toFloat(),
  body('match_config.weights.semantic').optional().isFloat({ min: 0 }).toFloat(),
  body('match_config.semantic').optional().isObject(),
  body('match_config.semantic.enabled').optional().isBoolean().toBoolean(),
  body('match_config.semantic.model').optional().isIn(['text-embedding-3-small', 'text-embedding-3-large', 'text-embedding-ada-002']),
  body('match_config.education').optional().isObject(),
  body('match_config.education.required_level').optional().isIn(['none', 'highschool', 'associate', 'bachelor', 'master', 'phd']),
  body('match_config.education.preferred_field').optional().isString().isLength({ max: 100 }),
  body('match_config.education.strict').optional().isBoolean().toBoolean(),
  body('match_config.experience').optional().isObject(),
  body('match_config.experience.years_min').optional().isFloat({ min: 0 }).toFloat(),
  body('match_config.experience.years_max').optional().isFloat({ min: 0 }).toFloat(),
  body('match_config.experience.seniority').optional().isIn(['student', 'junior', 'mid', 'senior', 'lead', 'principal', 'executive']),
  body('match_config.location').optional().isObject(),
  body('match_config.location.candidate_location').optional().isString().isLength({ max: 200 }),
  body('match_config.location.job_location').optional().isString().isLength({ max: 200 }),
  body('match_config.location.job_is_remote').optional().isBoolean().toBoolean(),
  body('match_config.location.candidate_prefers_remote').optional().isBoolean().toBoolean(),
];

const chatSchema = [
  body('messages')
    .isArray({ min: 1, max: 50 }).withMessage('messages must be a non-empty array (max 50)'),
  body('messages.*.role').isIn(['user', 'assistant']),
  body('messages.*.content').notEmpty().isLength({ max: 8000 }),
];

const skillsGapSchema = [
  body('target_role')
    .notEmpty().withMessage('target_role is required')
    .isLength({ min: 2, max: 200 }),
  body('current_skills')
    .isArray({ min: 1 }).withMessage('current_skills must be a non-empty array'),
  body('seniority')
    .optional()
    .isIn(['student', 'junior', 'mid', 'senior', 'lead', 'principal']),
];

const interviewPrepSchema = [
  body('role')
    .notEmpty().withMessage('role is required')
    .isLength({ min: 2, max: 200 }),
  body('level')
    .isIn(['junior', 'mid', 'senior', 'staff', 'principal', 'lead'])
    .withMessage('level must be junior|mid|senior|staff|principal|lead'),
  body('skills').optional().isArray(),
  body('target_company').optional().isString().isLength({ max: 200 }),
];

const compareSkillsSchema = [
  body('candidate_skills')
    .isArray({ min: 1 }).withMessage('candidate_skills array required'),
  body('target_skills')
    .isArray({ min: 1 }).withMessage('target_skills array required'),
];

module.exports = {
  registerSchema,
  loginSchema,
  walletLoginSchema,
  profileSchema,
  createJobSchema,
  jobQuerySchema,
  resumeParseSchema,
  resumeAnalysisSchema,
  resumeScoreSchema,
  roadmapSchema,
  matchSchema,
  chatSchema,
  skillsGapSchema,
  interviewPrepSchema,
  compareSkillsSchema,
};
