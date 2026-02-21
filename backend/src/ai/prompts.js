/**
 * prompts.js — Centralized AI prompt engineering templates
 *
 * All prompts are pure functions: (params) → string
 * System prompts are exported separately for reuse across methods.
 */

'use strict';

// ── System Personas ────────────────────────────────────────────────────────────

const SYSTEM_PROMPTS = {
  career: `You are RizeOS — an elite AI career intelligence engine specialized in tech, 
Web3, blockchain, and engineering careers. You evaluate candidates with the precision 
of a senior technical recruiter combined with the insight of a career coach.

Rules:
- Always return valid, parseable JSON matching the exact schema given.
- Never add prose, commentary, markdown code fences, or explanations outside the JSON.
- Be objective, accurate, and production-grade in all scores and recommendations.
- Prioritize actionable, specific feedback over generic advice.
- Use industry-standard terminology and current market knowledge (2024–2026).`,

  parser: `You are an expert structured data extractor for resumes and job documents. 
Your job is to extract every piece of information accurately into a strict JSON schema.
Return only valid JSON. Preserve original wording for titles and company names.
When information is ambiguous, use the most reasonable inference. 
Leave fields null if truly absent — do not hallucinate missing data.`,
};

// ── Module 1: Resume Parsing ───────────────────────────────────────────────────

/**
 * Extracts structured data from raw resume text.
 * Returns a normalized, scored-ready resume object.
 */
function resumeParsePrompt(resumeText) {
  return {
    system: SYSTEM_PROMPTS.parser,
    user: `Extract ALL information from this resume into this exact JSON schema:

{
  "name": "string | null",
  "email": "string | null",
  "phone": "string | null",
  "location": "string | null",
  "linkedin": "string | null",
  "github": "string | null",
  "portfolio": "string | null",
  "summary": "string | null",
  "headline": "string describing their professional identity, inferred if not explicit",
  
  "skills": [
    {
      "name": "canonical skill name",
      "category": "frontend|backend|devops|cloud|blockchain|data|mobile|design|soft|other",
      "years": "number | null — estimated years of experience with this skill",
      "level": "beginner|intermediate|advanced|expert — inferred from context",
      "source": "explicit|inferred — was this stated directly or inferred from project usage"
    }
  ],
  
  "experience": [
    {
      "company": "string",
      "title": "string",
      "start_date": "YYYY-MM | null",
      "end_date": "YYYY-MM | null — null if current",
      "is_current": "boolean",
      "duration_months": "number | null — computed",
      "location": "string | null",
      "is_remote": "boolean | null",
      "description": "string | null",
      "technologies": ["array of tech/skills used in this role"],
      "achievements": ["quantified achievements extracted from bullets"],
      "impact_score": "1-5 — quality/impact of this experience for career advancement"
    }
  ],
  
  "education": [
    {
      "institution": "string",
      "degree": "string | null",
      "field": "string | null",
      "start_year": "number | null",
      "end_year": "number | null",
      "is_current": "boolean",
      "gpa": "number | null",
      "honors": "string | null",
      "relevant_courses": ["array | null"]
    }
  ],
  
  "certifications": [
    {
      "name": "string",
      "issuer": "string | null",
      "year": "number | null",
      "expires_year": "number | null",
      "credential_id": "string | null",
      "is_blockchain_related": "boolean",
      "relevance_score": "1-5"
    }
  ],
  
  "projects": [
    {
      "name": "string",
      "description": "string | null",
      "technologies": ["array"],
      "url": "string | null",
      "github_url": "string | null",
      "is_open_source": "boolean | null",
      "impact": "string | null — quantified outcome if available",
      "complexity_score": "1-5"
    }
  ],
  
  "publications": ["array of publication titles | null"],
  "languages": ["array of spoken languages | null"],
  "awards": ["array of award names | null"],
  
  "meta": {
    "total_experience_months": "sum of all experience durations",
    "career_level": "student|junior|mid|senior|lead|principal|executive",
    "primary_domain": "frontend|backend|fullstack|devops|data|blockchain|mobile|design|management|other",
    "tech_stack": ["top 10 most prominent technologies across all sections"],
    "has_web3_experience": "boolean",
    "has_open_source": "boolean",
    "has_leadership": "boolean",
    "resume_completeness": "0-100 — how complete the resume is"
  }
}

Resume text:
---
${resumeText}
---`,
  };
}

// ── Module 2: Resume Scoring ───────────────────────────────────────────────────

/**
 * Scores a parsed resume against industry standards.
 * Takes the parsed resume JSON as input.
 */
function resumeScorePrompt(parsedResume) {
  const ctx = JSON.stringify(parsedResume, null, 2);
  return {
    system: SYSTEM_PROMPTS.career,
    user: `Score this parsed resume against 2024–2026 tech industry standards.
Evaluate each dimension critically — do not be generous, score like a senior recruiter at a top tech company.

Return this exact JSON schema:

{
  "overall_score": "0-100",
  "grade": "A+|A|A-|B+|B|B-|C+|C|C-|D|F",
  "percentile": "0-100 — estimated percentile vs. tech professionals at same career level",
  
  "dimension_scores": {
    "skills_breadth":    { "score": "0-100", "weight": 20, "notes": "string" },
    "skills_depth":      { "score": "0-100", "weight": 15, "notes": "string" },
    "experience_quality":{ "score": "0-100", "weight": 25, "notes": "string" },
    "impact_evidence":   { "score": "0-100", "weight": 15, "notes": "string" },
    "education":         { "score": "0-100", "weight": 10, "notes": "string" },
    "projects":          { "score": "0-100", "weight": 10, "notes": "string" },
    "certifications":    { "score": "0-100", "weight": 5,  "notes": "string" }
  },
  
  "strengths": [
    { "point": "specific strength", "evidence": "what in the resume supports this" }
  ],
  
  "weaknesses": [
    { "point": "specific weakness", "severity": "high|medium|low", "impact": "how this hurts their applications" }
  ],
  
  "improvements": [
    {
      "category": "format|content|skills|keywords|quantification|projects|certifications",
      "action": "specific actionable improvement",
      "priority": "critical|high|medium|low",
      "estimated_score_boost": "0-15 — points this improvement could add"
    }
  ],
  
  "ats_analysis": {
    "ats_score": "0-100",
    "missing_keywords": ["high-value keywords missing from resume"],
    "formatting_issues": ["any format problems that would hurt ATS parsing"],
    "keyword_density": "low|adequate|good|excessive"
  },
  
  "market_fit": {
    "best_fit_roles": ["top 3 roles this resume is best suited for"],
    "best_fit_companies": ["type or examples: FAANG, startup, enterprise, web3 protocol, etc"],
    "salary_range_estimate": { "min": "USD/year", "max": "USD/year", "currency": "USD" },
    "ready_to_hire": "immediately|with_minor_improvements|needs_work|not_ready"
  },
  
  "summary": "2-3 sentence executive summary of this resume's overall quality and positioning"
}

Parsed resume:
${ctx}`,
  };
}

// ── Module 3: Job Match Scoring ─────────────────────────────────────────────────

/**
 * Deep qualitative analysis after deterministic pre-scoring.
 * Receives pre-computed overlap data to augment LLM analysis.
 */
function jobMatchPrompt({ resumeText, jobDescription, preScore }) {
  // Build a rich dimension context string for the LLM —
  // preScore now comes from the full jobMatcher engine.
  const ds = preScore.dimension_scores || {};

  const dimContext = [
    `• Skill required  : ${ds.skill_required?.score ?? preScore.pre_score ?? '?'}% (matched: ${(ds.skill_required?.matched || preScore.matchedSkills || []).join(', ') || 'none'}; missing: ${(ds.skill_required?.missing || preScore.missingSkills || []).join(', ') || 'none'})`,
    `• Skill bonus     : ${ds.skill_bonus?.score ?? '?'}% (matched: ${(ds.skill_bonus?.matched || preScore.bonusSkills || []).join(', ') || 'none'})`,
    `• Experience      : ${ds.experience?.score ?? '?'}% — ${ds.experience?.notes?.join('; ') || (ds.experience?.candidate_years ? `${ds.experience.candidate_years} yrs` : 'unknown')}`,
    `• Education       : ${ds.education?.score ?? '?'}% — ${ds.education?.notes?.join('; ') || 'N/A'}`,
    `• Location        : ${ds.location?.score ?? '?'}% — ${ds.location?.match_type?.replace(/_/g, ' ') || 'unknown'} (compatible: ${ds.location?.compatible ?? 'unknown'})`,
    preScore.match_percentage != null ? `• Overall pre-score: ${preScore.match_percentage}% (grade: ${preScore.grade || '?'})` : null,
  ].filter(Boolean).join('\n');

  const strengthsCtx    = (preScore.analysis?.strengths    || []).map((s) => `  + ${s}`).join('\n') || '  (none identified yet)';
  const missingCtx      = (preScore.analysis?.missing_skills || preScore.missingSkills || []).join(', ') || 'none';
  const improvementsCtx = (preScore.analysis?.improvements  || []).map((i) => `  → [${i.priority}] ${i.action}`).join('\n') || '  (none identified yet)';

  return {
    system: SYSTEM_PROMPTS.career,
    user: `Analyze how well this candidate matches this job.

A deterministic pre-analysis computed the following dimension scores:
${dimContext}

Pre-identified strengths:
${strengthsCtx}

Missing required skills: ${missingCtx}

Suggested improvements:
${improvementsCtx}

Use all of the above context — plus your semantic understanding of the full texts below — to produce a comprehensive match report. Anchor your score to the numeric pre-scores unless you see strong evidence to adjust.

Return JSON:

{
  "match_score": "0-100 — overall fit, weighted by skill match + experience + culture",
  "confidence": "high|medium|low — confidence in this score given available info",
  
  "skill_analysis": {
    "matched_required": ["skills present that are required"],
    "matched_nice_to_have": ["bonus skills present"],
    "missing_required": ["required skills absent — CRITICAL gaps"],
    "missing_nice_to_have": ["bonus skills absent — non-blocking"],
    "transferable_skills": ["candidate skills that aren't listed but apply to this role"],
    "skill_match_percentage": "0-100"
  },
  
  "experience_analysis": {
    "years_required": "number | null",
    "years_candidate_has": "number | null",
    "experience_match": "overqualified|perfect|close|underqualified",
    "relevant_experience": ["specific experiences that directly apply to this role"],
    "experience_gaps": ["experience areas the JD requires that candidate lacks"]
  },
  
  "recommendation": {
    "decision": "strong_apply|apply|borderline|skip",
    "reasoning": "2-3 sentence explanation",
    "apply_anyway_note": "string | null — if borderline, what could tip the decision"
  },
  
  "application_strategy": {
    "resume_customizations": ["specific bullets/sections to add/change for this job"],
    "cover_letter_hooks": ["3 specific compelling points to lead with"],
    "keywords_to_add": ["exact keywords from JD to weave into resume"],
    "talking_points": ["3-5 key points to emphasize in interviews for this specific role"]
  },
  
  "red_flags": ["any concerns a recruiter might have reviewing this application"],
  "green_flags": ["standout positives specific to this job-candidate pairing"]
}

Job Description:
---
${jobDescription}
---

Resume:
---
${resumeText}
---`,
  };
}

// ── Module 4: Skill Gap Analysis ───────────────────────────────────────────────

/**
 * Identifies skill gaps for a target role with learning paths.
 */
function skillGapPrompt({ targetRole, currentSkills, seniority, preGaps }) {
  const skillList = currentSkills.map((s) => `${s.name} (${s.level || 'unknown'})`).join(', ') || 'none listed';
  const preGapList = preGaps?.join(', ') || 'pending LLM analysis';
  return {
    system: SYSTEM_PROMPTS.career,
    user: `Perform a comprehensive skill gap analysis for this candidate targeting: "${targetRole}" at ${seniority || 'mid'} level.
Pre-analysis identified these likely gaps: ${preGapList}.
Current skills: ${skillList}

Return:

{
  "target_role": "${targetRole}",
  "seniority_target": "${seniority || 'mid'}",
  "readiness_score": "0-100 — how ready they are RIGHT NOW for this role",
  "readiness_label": "ready|nearly_ready|6_months_out|1_year_out|2_years_out",
  
  "skill_inventory": {
    "relevant_skills": [{ "name": "...", "current_level": "...", "required_level": "...", "gap": "none|minor|moderate|major" }],
    "irrelevant_skills": ["skills they have that don't apply to this role"],
    "missing_critical": ["must-have skills they don't have"],
    "missing_important": ["important but learnable skills they lack"]
  },
  
  "gaps": [
    {
      "skill": "exact skill name",
      "category": "frontend|backend|devops|cloud|blockchain|data|soft|other",
      "priority": "critical|high|medium|low",
      "reason": "why this skill matters for the target role",
      "current_state": "absent|basic|needs_deepening",
      "target_level": "intermediate|advanced|expert",
      "learning_path": {
        "estimated_weeks": "number",
        "approach": "course|project|certification|practice|mentorship",
        "resources": [
          { "name": "resource name", "url": "URL if known, else null", "type": "course|book|docs|youtube|practice", "cost": "free|paid" }
        ],
        "milestone": "what completing this learning looks like"
      }
    }
  ],
  
  "learning_plan": {
    "total_weeks_estimate": "sum of critical + high priority gaps in parallel",
    "phases": [
      {
        "phase": 1,
        "name": "phase name",
        "weeks": "number",
        "focus_skills": ["skills to learn in this phase"],
        "goal": "what you'll be able to do after this phase",
        "project_idea": "a concrete project to build that proves these skills"
      }
    ]
  },
  
  "quick_wins": ["skills they can add/certify quickly (< 2 weeks) to boost profile"],
  "market_context": "brief note on how in-demand this role is and how competitive the candidate landscape is"
}`,
  };
}

// ── Module 5: Career Roadmap Generator ────────────────────────────────────────

/**
 * Generates a multi-phase career roadmap from current state to goal.
 */
function roadmapPrompt({ goal, currentSkills, currentRole, experienceYears, gapAnalysis }) {
  const skillList = Array.isArray(currentSkills)
    ? currentSkills.map((s) => (typeof s === 'string' ? s : `${s.name} (${s.level || ''})`)).join(', ')
    : String(currentSkills);
  const gapContext = gapAnalysis
    ? `Gap analysis context: readiness ${gapAnalysis.readiness_score}/100, critical gaps: ${(gapAnalysis.gaps || []).filter(g => g.priority === 'critical').map(g => g.skill).join(', ') || 'none'}.`
    : '';
  return {
    system: SYSTEM_PROMPTS.career,
    user: `Generate a comprehensive, realistic career roadmap for someone who wants to become: "${goal}".

Current state: Role: ${currentRole || 'not specified'} | Experience: ${experienceYears || 0} years | Skills: ${skillList}
${gapContext}

Return:

{
  "goal": "${goal}",
  "total_duration": "realistic total time estimate",
  "difficulty": "easy|moderate|challenging|very_challenging",
  "starting_salary_boost": "estimated salary increase % upon reaching goal",
  
  "phases": [
    {
      "phase": 1,
      "title": "phase name (e.g. 'Foundation', 'Specialization', 'Mastery')",
      "duration": "e.g. '2–3 months'",
      "duration_weeks": "number — midpoint estimate",
      "objective": "what you'll achieve in this phase",
      "skills_to_learn": [
        { "name": "skill", "depth": "beginner|intermediate|advanced", "weeks": "number" }
      ],
      "skills_to_practice": ["skills to reinforce from previous phases"],
      "resources": [
        { "name": "resource", "url": "URL or null", "type": "course|book|project|certification", "cost": "free|paid", "hours": "number | null" }
      ],
      "projects": [
        { "name": "project title", "description": "what to build", "skills_used": ["..."], "portfolio_worthy": "boolean" }
      ],
      "milestones": [
        { "milestone": "what success looks like", "validation": "how to verify you hit it" }
      ],
      "weekly_commitment_hours": "number — realistic weekly hours needed"
    }
  ],
  
  "career_checkpoints": [
    { "at_months": "number", "target_title": "job title to apply for", "expected_salary": "USD range", "readiness_criteria": ["what you need to be ready"] }
  ],
  
  "networking_strategy": {
    "communities": ["specific communities, Discords, subreddits, meetups"],
    "actions": ["concrete networking actions to take during the roadmap"]
  },
  
  "portfolio_targets": ["specific portfolio projects that will prove readiness for goal role"],
  
  "alternative_paths": [
    { "path": "alternative title", "why": "when this might be better", "time_difference": "faster/slower by X months" }
  ],
  
  "success_metrics": ["how to know you've successfully reached the goal"]
}`,
  };
}

// ── Module 6: Interview Preparation ──────────────────────────────────────────

function interviewPrepPrompt({ role, level, skills, targetCompany }) {
  const skillList = Array.isArray(skills) ? skills.join(', ') : String(skills || '');
  return {
    system: SYSTEM_PROMPTS.career,
    user: `Generate comprehensive interview preparation for a ${level} ${role} position${targetCompany ? ` at ${targetCompany}` : ''}.
Candidate skills: ${skillList || 'general tech background'}.

Return:

{
  "role": "${role}",
  "level": "${level}",
  
  "technical_questions": [
    {
      "question": "exact interview question",
      "category": "algorithms|system_design|language_specific|domain|behavioral",
      "difficulty": "easy|medium|hard",
      "why_asked": "what the interviewer is testing",
      "answer_framework": "STAR|explanation|code|diagram",
      "key_points": ["3-5 key points a good answer must cover"],
      "common_mistakes": ["mistakes candidates often make on this question"],
      "follow_up": "likely follow-up to a good answer"
    }
  ],
  
  "system_design_topics": [
    {
      "topic": "design topic",
      "why_relevant": "why this comes up for this role",
      "key_concepts": ["concepts to master"],
      "approach": "how to structure the answer"
    }
  ],
  
  "behavioral_questions": [
    {
      "question": "behavioral question",
      "competency": "what competency this tests",
      "ideal_story_elements": ["what elements a great STAR answer includes"],
      "trap": "common mistake or trap in answering this"
    }
  ],
  
  "coding_patterns": ["specific algorithm/data structure patterns likely to appear"],
  
  "domain_deep_dives": [
    { "topic": "topic", "must_know": ["..."], "nice_to_know": ["..."], "resources": ["..."] }
  ],
  
  "company_research": {
    "what_to_study": ["things to research before the interview"],
    "questions_to_ask": ["smart questions to ask the interviewer"],
    "culture_signals": ["what this type of company values"]
  },
  
  "preparation_timeline": [
    { "days_before": "number", "focus": "what to do this many days before the interview" }
  ],
  
  "red_flags_to_avoid": ["specific behaviors/statements that immediately disqualify candidates"],
  "power_moves": ["specific things that impress interviewers at this level"]
}`,
  };
}

// ── Chat System Prompt ─────────────────────────────────────────────────────────

function chatSystemPrompt(userContext) {
  const ctx = userContext
    ? `\nCandidate context: ${userContext.name ? `Name: ${userContext.name}.` : ''} ${userContext.career_level ? `Level: ${userContext.career_level}.` : ''} ${userContext.primary_domain ? `Domain: ${userContext.primary_domain}.` : ''}`
    : '';
  return `You are RizeOS, an elite AI career coach for tech and Web3 professionals.${ctx}
Be direct, specific, and actionable. Reference the candidate's context when relevant. 
Avoid fluff — every sentence should give value. 
For technical questions, be precise. For career advice, be honest even if uncomfortable.`;
}

module.exports = {
  SYSTEM_PROMPTS,
  resumeParsePrompt,
  resumeScorePrompt,
  jobMatchPrompt,
  skillGapPrompt,
  roadmapPrompt,
  interviewPrepPrompt,
  chatSystemPrompt,
};
