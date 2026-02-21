/**
 * skillSimilarity.js — Deterministic skill comparison and matching engine
 *
 * Responsibilities:
 *  1. Normalize skill names to canonical forms (JS → JavaScript)
 *  2. Alias resolution (React.js → React, k8s → Kubernetes)
 *  3. Taxonomy grouping for category-level matching
 *  4. Similarity scoring using Jaccard with alias expansion
 *  5. Missing skill detection for job matching and gap analysis
 */

'use strict';

// ── Alias Dictionary ────────────────────────────────────────────────────────────
// Maps non-canonical forms → canonical name (all lowercase keys)

const ALIASES = {
  // JavaScript ecosystem
  'js':                  'JavaScript',
  'javascript':          'JavaScript',
  'es6':                 'JavaScript',
  'es2015':              'JavaScript',
  'vanilla js':          'JavaScript',
  'node':                'Node.js',
  'nodejs':              'Node.js',
  'node.js':             'Node.js',
  'ts':                  'TypeScript',
  'typescript':          'TypeScript',
  'react':               'React',
  'reactjs':             'React',
  'react.js':            'React',
  'react native':        'React Native',
  'next':                'Next.js',
  'nextjs':              'Next.js',
  'next.js':             'Next.js',
  'vue':                 'Vue.js',
  'vuejs':               'Vue.js',
  'vue.js':              'Vue.js',
  'nuxt':                'Nuxt.js',
  'angular':             'Angular',
  'angularjs':           'Angular',
  'svelte':              'Svelte',
  'sveltekit':           'SvelteKit',

  // Backend
  'express':             'Express.js',
  'expressjs':           'Express.js',
  'express.js':          'Express.js',
  'fastapi':             'FastAPI',
  'django':              'Django',
  'flask':               'Flask',
  'rails':               'Ruby on Rails',
  'ror':                 'Ruby on Rails',
  'spring':              'Spring Boot',
  'spring boot':         'Spring Boot',
  'dotnet':              '.NET',
  '.net core':           '.NET',
  'asp.net':             '.NET',
  'nestjs':              'NestJS',
  'nest.js':             'NestJS',
  'fastify':             'Fastify',
  'koa':                 'Koa.js',
  'graphql':             'GraphQL',
  'rest':                'REST APIs',
  'restful':             'REST APIs',
  'grpc':                'gRPC',

  // Languages
  'py':                  'Python',
  'python':              'Python',
  'golang':              'Go',
  'go lang':             'Go',
  'rust lang':           'Rust',
  'ruby':                'Ruby',
  'java':                'Java',
  'kotlin':              'Kotlin',
  'swift':               'Swift',
  'c#':                  'C#',
  'csharp':              'C#',
  'c++':                 'C++',
  'cpp':                 'C++',
  'php':                 'PHP',
  'scala':               'Scala',
  'haskell':             'Haskell',
  'elixir':              'Elixir',
  'clojure':             'Clojure',

  // Databases
  'postgres':            'PostgreSQL',
  'postgresql':          'PostgreSQL',
  'mysql':               'MySQL',
  'mssql':               'SQL Server',
  'sql server':          'SQL Server',
  'mongo':               'MongoDB',
  'mongodb':             'MongoDB',
  'redis':               'Redis',
  'elastic':             'Elasticsearch',
  'elasticsearch':       'Elasticsearch',
  'dynamo':              'DynamoDB',
  'dynamodb':            'DynamoDB',
  'cassandra':           'Cassandra',
  'firebase':            'Firebase',
  'supabase':            'Supabase',
  'cockroachdb':         'CockroachDB',
  'sqlite':              'SQLite',
  'neo4j':               'Neo4j',
  'clickhouse':          'ClickHouse',

  // Cloud & DevOps
  'aws':                 'AWS',
  'amazon web services': 'AWS',
  'gcp':                 'Google Cloud',
  'google cloud':        'Google Cloud',
  'google cloud platform':'Google Cloud',
  'azure':               'Azure',
  'microsoft azure':     'Azure',
  'docker':              'Docker',
  'k8s':                 'Kubernetes',
  'kubernetes':          'Kubernetes',
  'terraform':           'Terraform',
  'ansible':             'Ansible',
  'jenkins':             'Jenkins',
  'github actions':      'GitHub Actions',
  'ci/cd':               'CI/CD',
  'cicd':                'CI/CD',
  'nginx':               'Nginx',
  'linux':               'Linux',
  'unix':                'Linux',
  'bash':                'Bash/Shell',
  'shell':               'Bash/Shell',
  'shell scripting':     'Bash/Shell',
  'prometheus':          'Prometheus',
  'grafana':             'Grafana',
  'datadog':             'Datadog',

  // Blockchain / Web3
  'solidity':            'Solidity',
  'ethereum':            'Ethereum',
  'eth':                 'Ethereum',
  'evm':                 'EVM',
  'solana':              'Solana',
  'sol':                 'Solana',
  'web3':                'Web3.js',
  'web3.js':             'Web3.js',
  'ethers':              'ethers.js',
  'ethers.js':           'ethers.js',
  'hardhat':             'Hardhat',
  'truffle':             'Truffle',
  'foundry':             'Foundry',
  'ipfs':                'IPFS',
  'chainlink':           'Chainlink',
  'defi':                'DeFi',
  'nft':                 'NFTs',
  'dao':                 'DAOs',
  'smart contracts':     'Smart Contracts',
  'smart contract':      'Smart Contracts',
  'erc20':               'ERC-20',
  'erc721':              'ERC-721',
  'erc1155':             'ERC-1155',
  'layer 2':             'Layer 2',
  'l2':                  'Layer 2',
  'polygon':             'Polygon',
  'matic':               'Polygon',
  'arbitrum':            'Arbitrum',
  'optimism':            'Optimism',
  'rust (solana)':       'Rust',
  'anchor':              'Anchor Framework',
  'wagmi':               'wagmi',

  // Data / ML / AI
  'ml':                  'Machine Learning',
  'machine learning':    'Machine Learning',
  'ai':                  'Artificial Intelligence',
  'deep learning':       'Deep Learning',
  'dl':                  'Deep Learning',
  'tensorflow':          'TensorFlow',
  'pytorch':             'PyTorch',
  'pandas':              'Pandas',
  'numpy':               'NumPy',
  'sklearn':             'scikit-learn',
  'scikit':              'scikit-learn',
  'openai api':          'OpenAI API',
  'langchain':           'LangChain',
  'llm':                 'LLMs',
  'rag':                 'RAG',

  // Mobile
  'ios':                 'iOS',
  'android':             'Android',
  'flutter':             'Flutter',
  'dart':                'Dart',
  'expo':                'Expo',
  'rn':                  'React Native',

  // Design & UX
  'figma':               'Figma',
  'css':                 'CSS',
  'tailwind':            'Tailwind CSS',
  'tailwindcss':         'Tailwind CSS',
  'sass':                'Sass/SCSS',
  'scss':                'Sass/SCSS',
  'styled components':   'styled-components',
  'material ui':         'Material UI',
  'mui':                 'Material UI',
  'shadcn':              'shadcn/ui',

  // Tools & Practices
  'git':                 'Git',
  'github':              'GitHub',
  'gitlab':              'GitLab',
  'jira':                'Jira',
  'agile':               'Agile',
  'scrum':               'Scrum',
  'tdd':                 'TDD',
  'test driven':         'TDD',
  'bdd':                 'BDD',
  'oop':                 'OOP',
  'fp':                  'Functional Programming',
  'system design':       'System Design',
  'microservices':       'Microservices',
  'monorepo':            'Monorepo',
  'websocket':           'WebSockets',
  'websockets':          'WebSockets',
  'kafka':               'Kafka',
  'rabbitmq':            'RabbitMQ',
  'celery':              'Celery',
};

// ── Skill Taxonomy ─────────────────────────────────────────────────────────────
// Groups canonical skill names into categories for group-level scoring

const TAXONOMY = {
  frontend:    ['JavaScript', 'TypeScript', 'React', 'Vue.js', 'Angular', 'Next.js', 'Svelte', 'SvelteKit', 'HTML', 'CSS', 'Tailwind CSS', 'Sass/SCSS', 'styled-components', 'Material UI', 'shadcn/ui', 'Figma', 'Remix'],
  backend:     ['Node.js', 'Express.js', 'NestJS', 'Fastify', 'Django', 'FastAPI', 'Flask', 'Spring Boot', 'Ruby on Rails', '.NET', 'Go', 'Rust', 'Java', 'Python', 'PHP', 'Elixir', 'Scala', 'REST APIs', 'GraphQL', 'gRPC'],
  database:    ['PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Elasticsearch', 'DynamoDB', 'Cassandra', 'Firebase', 'Supabase', 'SQLite', 'SQL Server', 'Neo4j', 'ClickHouse', 'CockroachDB'],
  devops:      ['Docker', 'Kubernetes', 'Terraform', 'Ansible', 'Jenkins', 'GitHub Actions', 'CI/CD', 'Nginx', 'Bash/Shell', 'Linux', 'Prometheus', 'Grafana', 'Datadog'],
  cloud:       ['AWS', 'Google Cloud', 'Azure', 'Firebase', 'Supabase', 'Cloudflare', 'Vercel', 'Netlify'],
  blockchain:  ['Solidity', 'Ethereum', 'EVM', 'Solana', 'Web3.js', 'ethers.js', 'Hardhat', 'Truffle', 'Foundry', 'IPFS', 'Smart Contracts', 'DeFi', 'NFTs', 'DAOs', 'Chainlink', 'Polygon', 'Arbitrum', 'Optimism', 'Layer 2', 'wagmi', 'Anchor Framework', 'ERC-20', 'ERC-721'],
  data_ml:     ['Python', 'Machine Learning', 'Deep Learning', 'TensorFlow', 'PyTorch', 'Pandas', 'NumPy', 'scikit-learn', 'Artificial Intelligence', 'LLMs', 'RAG', 'LangChain', 'OpenAI API'],
  mobile:      ['React Native', 'iOS', 'Android', 'Flutter', 'Dart', 'Expo', 'Swift', 'Kotlin'],
  soft:        ['Leadership', 'Communication', 'Problem Solving', 'Teamwork', 'Agile', 'Scrum', 'Project Management', 'Mentorship', 'TDD', 'BDD', 'System Design', 'Architecture'],
};

// Reverse lookup: canonical skill → category
const SKILL_TO_CATEGORY = {};
for (const [cat, skills] of Object.entries(TAXONOMY)) {
  for (const skill of skills) {
    SKILL_TO_CATEGORY[skill.toLowerCase()] = cat;
  }
}

// ── Normalization ──────────────────────────────────────────────────────────────

/**
 * Normalizes a raw skill string to its canonical form.
 * Returns the canonical name if found in aliases, or title-cases the input.
 *
 * @param {string} raw
 * @returns {string} canonical skill name
 */
function normalizeSkill(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const lower = raw.trim().toLowerCase();
  return ALIASES[lower] || toTitleCase(raw.trim());
}

function toTitleCase(str) {
  if (!str) return '';
  // Preserve all-caps acronyms like AWS, SQL, CSS
  const words = str.split(/\s+/);
  return words.map((w) => {
    if (w.toUpperCase() === w && w.length <= 5) return w.toUpperCase();
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  }).join(' ');
}

/**
 * Normalize an array of skill names/objects to a canonical Set.
 *
 * @param {Array<string|{name:string}>} skills
 * @returns {Set<string>}
 */
function normalizeSkillSet(skills) {
  if (!Array.isArray(skills)) return new Set();
  return new Set(
    skills
      .map((s) => normalizeSkill(typeof s === 'string' ? s : s?.name || ''))
      .filter(Boolean)
  );
}

// ── Category ───────────────────────────────────────────────────────────────────

/**
 * Returns the taxonomy category for a canonical skill name.
 *
 * @param {string} skill - canonical skill name
 * @returns {string} category key
 */
function getSkillCategory(skill) {
  return SKILL_TO_CATEGORY[skill.toLowerCase()] || 'other';
}

/**
 * Groups an array of canonical skills by taxonomy category.
 *
 * @param {string[]|Set<string>} skills
 * @returns {Object.<string, string[]>}
 */
function categorizeSkills(skills) {
  const arr = skills instanceof Set ? [...skills] : skills;
  const result = {};
  for (const skill of arr) {
    const cat = getSkillCategory(skill);
    (result[cat] = result[cat] || []).push(skill);
  }
  return result;
}

// ── Matching ────────────────────────────────────────────────────────────────────

/**
 * Computes the overlap and similarity between two skill sets.
 * Uses normalized Jaccard similarity with alias-aware matching.
 *
 * @param {Array|Set} skillsA - candidate skills
 * @param {Array|Set} skillsB - required/target skills
 * @returns {{
 *   matched:       string[],    // skills in both sets (canonical)
 *   missingFromA:  string[],    // in B but not A (A is missing these)
 *   onlyInA:       string[],    // in A but not B (bonus skills)
 *   jaccardScore:  number,      // 0-1 Jaccard similarity
 *   overlapRatio:  number,      // matched / |B| — how much of B is covered
 *   coverageRatio: number,      // matched / |A| — how much of A is relevant
 * }}
 */
function compareSkillSets(skillsA, skillsB) {
  const setA = skillsA instanceof Set ? skillsA : normalizeSkillSet(skillsA);
  const setB = skillsB instanceof Set ? skillsB : normalizeSkillSet(skillsB);

  const matched     = [];
  const missingFromA = [];

  for (const skill of setB) {
    if (setA.has(skill)) {
      matched.push(skill);
    } else {
      missingFromA.push(skill);
    }
  }

  const onlyInA = [...setA].filter((s) => !setB.has(s));
  const union = new Set([...setA, ...setB]);

  const jaccardScore  = union.size > 0 ? matched.length / union.size : 0;
  const overlapRatio  = setB.size  > 0 ? matched.length / setB.size  : 0;
  const coverageRatio = setA.size  > 0 ? matched.length / setA.size  : 0;

  return { matched, missingFromA, onlyInA, jaccardScore, overlapRatio, coverageRatio };
}

/**
 * Quick skill overlap ratio for job pre-scoring.
 * Returns a 0–100 integer.
 *
 * @param {Array} candidateSkills
 * @param {Array} requiredSkills
 * @param {Array} [niceToHaveSkills=[]]
 * @returns {number} 0–100 score
 */
function computeSkillMatchScore(candidateSkills, requiredSkills, niceToHaveSkills = []) {
  if (!requiredSkills?.length) return 50; // No data to compare

  const { overlapRatio: requiredOverlap, matched: matchedRequired } = compareSkillSets(
    candidateSkills, requiredSkills
  );

  const { overlapRatio: niceOverlap } = niceToHaveSkills.length
    ? compareSkillSets(candidateSkills, niceToHaveSkills)
    : { overlapRatio: 0 };

  // Required skills = 75% weight, nice-to-have = 25%
  const raw = requiredOverlap * 75 + niceOverlap * 25;
  return Math.round(Math.min(100, raw));
}

/**
 * Identifies gaps: skills B has that A does not, enriched with category info.
 *
 * @param {Array|Set} currentSkills
 * @param {Array|Set} targetSkills
 * @returns {Array<{skill: string, category: string}>}
 */
function identifyGaps(currentSkills, targetSkills) {
  const { missingFromA } = compareSkillSets(currentSkills, targetSkills);
  return missingFromA.map((skill) => ({
    skill,
    category: getSkillCategory(skill),
  }));
}

/**
 * Compute string similarity between two skill names
 * using trigram overlap (handles typos and close variants).
 *
 * @param {string} a
 * @param {string} b
 * @returns {number} 0–1 similarity
 */
function trigramSimilarity(a, b) {
  const trigramsOf = (str) => {
    const padded = `  ${str.toLowerCase()}  `;
    const tg = new Set();
    for (let i = 0; i < padded.length - 2; i++) tg.add(padded.slice(i, i + 3));
    return tg;
  };
  const tgA = trigramsOf(a);
  const tgB = trigramsOf(b);
  let intersection = 0;
  for (const t of tgA) { if (tgB.has(t)) intersection++; }
  const union = tgA.size + tgB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Find the best canonical match for a raw skill in a target set.
 * Uses exact alias lookup first, then trigram similarity fallback.
 *
 * @param {string} rawSkill
 * @param {string[]} targetCanonicals
 * @param {number} [threshold=0.45]
 * @returns {{ match: string|null, score: number }}
 */
function fuzzyMatchSkill(rawSkill, targetCanonicals, threshold = 0.45) {
  const normalized = normalizeSkill(rawSkill);

  // Exact match after normalization
  if (targetCanonicals.includes(normalized)) {
    return { match: normalized, score: 1.0 };
  }

  // Fuzzy trigram match
  let best = null;
  let bestScore = 0;
  for (const target of targetCanonicals) {
    const score = trigramSimilarity(normalized, target);
    if (score > bestScore) { bestScore = score; best = target; }
  }

  return bestScore >= threshold ? { match: best, score: bestScore } : { match: null, score: bestScore };
}

module.exports = {
  normalizeSkill,
  normalizeSkillSet,
  getSkillCategory,
  categorizeSkills,
  compareSkillSets,
  computeSkillMatchScore,
  identifyGaps,
  trigramSimilarity,
  fuzzyMatchSkill,
  ALIASES,
  TAXONOMY,
};
