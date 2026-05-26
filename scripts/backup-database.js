const fs = require("fs");
const path = require("path");

const BACKUP_DIR = path.join(__dirname, "..", "backups");
const LOCAL_DB = path.join(__dirname, "..", "data", "moov-db.json");

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

async function main() {
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(BACKUP_DIR, `moov-backup-${stamp}.json`);
  const payload = process.env.DATABASE_URL ? await exportPostgres() : exportLocalJson();

  fs.writeFileSync(file, JSON.stringify(payload, null, 2));
  console.log(`Backup creado: ${file}`);
}

async function exportPostgres() {
  let Pool;
  try {
    Pool = require("pg").Pool;
  } catch {
    throw new Error("Falta instalar 'pg' para exportar PostgreSQL.");
  }

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSLMODE === "require" ? { rejectUnauthorized: false } : undefined
  });

  try {
    const users = await pool.query("select id, nombre, email, role, settings, created_at from users order by id");
    const data = await pool.query("select user_id, data, updated_at from user_data order by user_id");
    return {
      exported_at: new Date().toISOString(),
      source: "postgres",
      users: users.rows,
      user_data: data.rows
    };
  } finally {
    await pool.end();
  }
}

function exportLocalJson() {
  return {
    exported_at: new Date().toISOString(),
    source: "json",
    database: JSON.parse(fs.readFileSync(LOCAL_DB, "utf8"))
  };
}
