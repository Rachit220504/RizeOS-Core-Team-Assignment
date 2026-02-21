require('dotenv').config();
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
});

async function seed() {
  const client = await pool.connect();
  try {
    console.log('🌱 Seeding database...');

    const adminHash = await bcrypt.hash('AdminPass123!', 12);
    const mentorHash = await bcrypt.hash('MentorPass123!', 12);
    const studentHash = await bcrypt.hash('StudentPass123!', 12);

    // Seed users
    const { rows: users } = await client.query(`
      INSERT INTO users (name, email, password_hash, role) VALUES
        ('Admin User',    'admin@rizeos.io',   $1, 'admin'),
        ('Alice Mentor',  'alice@rizeos.io',   $2, 'mentor'),
        ('Bob Student',   'bob@rizeos.io',     $3, 'student'),
        ('Acme Recruiter','recruiter@acme.com',$3, 'recruiter')
      ON CONFLICT (email) DO NOTHING
      RETURNING id, name, email, role
    `, [adminHash, mentorHash, studentHash]);

    console.log(`✅ Seeded ${users.length} users`);

    // Seed profiles for student
    const student = users.find((u) => u.role === 'student');
    if (student) {
      await client.query(`
        INSERT INTO profiles (user_id, headline, bio, location, years_experience, availability)
        VALUES ($1, 'Full-Stack Developer | Web3 Enthusiast', 'Building the decentralized web.', 'Remote', 2, 'open')
        ON CONFLICT (user_id) DO NOTHING
      `, [student.id]);

      await client.query(`
        INSERT INTO skills (user_id, name, level, category) VALUES
          ($1, 'javascript', 'advanced',      'programming'),
          ($1, 'solidity',   'intermediate',  'blockchain'),
          ($1, 'react',      'advanced',      'frontend'),
          ($1, 'node.js',    'intermediate',  'backend'),
          ($1, 'postgresql', 'intermediate',  'database')
        ON CONFLICT DO NOTHING
      `, [student.id]);
    }

    // Seed sample job
    const recruiter = users.find((u) => u.role === 'recruiter');
    if (recruiter) {
      const { rows: jobs } = await client.query(`
        INSERT INTO jobs (posted_by, title, description, company_name, location, is_remote, employment_type, salary_min, salary_max)
        VALUES ($1, 'Senior Solidity Engineer', 'Build and audit smart contracts for our DeFi protocol.', 'Acme Web3', 'Remote', TRUE, 'full-time', 120000, 160000)
        RETURNING id
      `, [recruiter.id]);

      if (jobs[0]) {
        await client.query(`
          INSERT INTO job_skills (job_id, skill_name) VALUES ($1,'solidity'),($1,'ethereum'),($1,'hardhat'),($1,'typescript')
          ON CONFLICT DO NOTHING
        `, [jobs[0].id]);
      }
    }

    console.log('✅ Seed complete');
  } catch (err) {
    console.error('❌ Seed failed:', err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

seed();
