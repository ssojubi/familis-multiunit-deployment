import { readFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import mysql from "mysql2/promise";
import bcrypt from "bcryptjs";
import "dotenv/config";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function addColumnIfMissing(pool, tableName, columnName, definition) {
  const [[row]] = await pool.query(
    `
    SELECT COUNT(*) AS column_count
    FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = ?
      AND column_name = ?
    `,
    [tableName, columnName],
  );

  if (Number(row?.column_count ?? 0) === 0) {
    await pool.query(`ALTER TABLE \`${tableName}\` ADD COLUMN \`${columnName}\` ${definition}`);
  }
}

async function addIndexIfMissing(pool, tableName, indexName, columns) {
  const [[row]] = await pool.query(
    `
    SELECT COUNT(*) AS index_count
    FROM information_schema.statistics
    WHERE table_schema = DATABASE()
      AND table_name = ?
      AND index_name = ?
    `,
    [tableName, indexName],
  );

  if (Number(row?.index_count ?? 0) === 0) {
    await pool.query(
      `ALTER TABLE \`${tableName}\` ADD INDEX \`${indexName}\` (${columns})`,
    );
  }
}

async function addForeignKeyIfMissing(
  pool,
  tableName,
  constraintName,
  definition,
) {
  const [[row]] = await pool.query(
    `
    SELECT COUNT(*) AS constraint_count
    FROM information_schema.table_constraints
    WHERE constraint_schema = DATABASE()
      AND table_name = ?
      AND constraint_name = ?
      AND constraint_type = 'FOREIGN KEY'
    `,
    [tableName, constraintName],
  );

  if (Number(row?.constraint_count ?? 0) === 0) {
    await pool.query(
      `ALTER TABLE \`${tableName}\` ADD CONSTRAINT \`${constraintName}\` ${definition}`,
    );
  }
}

function createPool() {
  if (!process.env.DATABASE_URL) {
    return mysql.createPool({
      host: process.env.DB_HOST || "localhost",
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || "root",
      password: process.env.DB_PASSWORD || "",
      database: process.env.DB_NAME || "familis_central",
      waitForConnections: true,
      connectionLimit: 10,
      multipleStatements: true,
    });
  }

  const url = new URL(process.env.DATABASE_URL);
  return mysql.createPool({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace("/", ""),
    waitForConnections: true,
    connectionLimit: 10,
    multipleStatements: true,
  });
}

export async function initDb() {
  const pool = createPool();

  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      await pool.query("SELECT 1");
      break;
    } catch (err) {
      if (attempt === 30) throw err;
      console.log(`MySQL not ready for Node API (${attempt}/30): ${err?.message || err}`);
      await sleep(2000);
    }
  }

  // Run schema.sql (now MySQL dialect) to ensure tables/enums exist
  const schemaPath = path.resolve(__dirname, "../server_database/schema.sql");
  const schemaSql = await readFile(schemaPath, "utf8");
  await pool.query(schemaSql);
  // Remove storage belonging to the retired messaging feature on existing installations.
  await pool.query("DROP TABLE IF EXISTS tester_announcements");
  await pool.query(`CREATE TABLE IF NOT EXISTS app_settings (setting_key VARCHAR(100) PRIMARY KEY, setting_value JSON NOT NULL, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`);

  const participantColumns = [
    ["name", "VARCHAR(255) NULL"],
    ["email", "VARCHAR(255) NULL"],
    ["password_hash", "TEXT NULL"],
    ["tester_label", "VARCHAR(50) NULL"],
    ["kiosk_id", "INT NULL"],
    ["contact_number", "VARCHAR(50) NULL"],
    ["gcash_number", "VARCHAR(50) NULL"],
    ["age", "INT NULL"],
    ["gender", "ENUM('male', 'female', 'other') NULL"],
    ["photo_url", "TEXT NULL"],
    ["dietary_restrictions", "TEXT NULL"],
    ["created_at", "TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP"],
  ];

  for (const [columnName, definition] of participantColumns) {
    await addColumnIfMissing(pool, "participants", columnName, definition);
  }

  // CREATE TABLE IF NOT EXISTS does not upgrade existing frame_logs tables.
  // Deletion and restore both preserve this optional retention timestamp.
  await addColumnIfMissing(pool, "frame_logs", "image_expires_at", "TIMESTAMP NULL");

  await addColumnIfMissing(pool, "sessions", "testing_room_id", "INT NULL");
  // Historical snapshot: never backfill from the account's current assignment.
  await addColumnIfMissing(pool, "sessions", "kiosk_number_snapshot", "INT UNSIGNED NULL");
  await addColumnIfMissing(pool, "sessions", "invalidated_at", "TIMESTAMP NULL");
  // Why an administrator ended this session (kiosk-disabled, camera-disabled, ended-by-admin).
  // Such sessions stay incomplete even after the tester submits the survey.
  await addColumnIfMissing(pool, "sessions", "admin_end_reason", "VARCHAR(32) NULL");
  await addColumnIfMissing(pool, "users", "contact_number", "VARCHAR(50) NULL");
  await addColumnIfMissing(pool, "users", "gcash_number", "VARCHAR(50) NULL");
  await addColumnIfMissing(pool, "session_consents", "consent_copy", "JSON NULL");
  await addColumnIfMissing(pool, "users", "is_active", "TINYINT(1) NOT NULL DEFAULT 1");
  // Admin access controls: forced sign-out marker and per-tester kiosk/camera switches.
  await addColumnIfMissing(pool, "users", "access_revoked_at", "TIMESTAMP NULL");
  await addColumnIfMissing(pool, "users", "last_login", "TIMESTAMP NULL");
  await addColumnIfMissing(pool, "users", "kiosk_enabled", "TINYINT(1) NOT NULL DEFAULT 1");
  await addColumnIfMissing(pool, "users", "camera_enabled", "TINYINT(1) NOT NULL DEFAULT 1");
  await addColumnIfMissing(pool, "users", "kiosk_number", "INT UNSIGNED NULL UNIQUE");
  // Retire IDs outside the supported range without changing historical session snapshots.
  await pool.query("UPDATE users SET kiosk_number = NULL WHERE kiosk_number NOT BETWEEN 1 AND 30");
  await pool.query("DELETE FROM kiosk_assignments WHERE kiosk_number NOT BETWEEN 1 AND 30");
  await pool.query("INSERT IGNORE INTO kiosk_assignments (kiosk_number, enabled) SELECT kiosk_number, kiosk_enabled FROM users WHERE kiosk_number IS NOT NULL");
  await addIndexIfMissing(
    pool,
    "sessions",
    "idx_session_testing_room",
    "`testing_room_id`",
  );
  await addForeignKeyIfMissing(
    pool,
    "sessions",
    "fk_sessions_testing_room",
    "FOREIGN KEY (`testing_room_id`) REFERENCES `testing_rooms` (`testing_room_id`) ON DELETE SET NULL",
  );

  await pool.query(`ALTER TABLE users MODIFY role VARCHAR(50) NOT NULL DEFAULT 'tester'`);

  // Seed defaults only when they are genuinely missing. Existing accounts are never
  // modified here, so an administrator's deletes, role changes, and password resets
  // survive restarts.
  const initialAdminPassword = "admin123";
  const [[adminCount]] = await pool.query(
    "SELECT COUNT(*) AS admin_count FROM users WHERE role = 'admin' AND is_active = 1",
  );
  const forceDefaultAdmin = process.env.RESET_DEFAULT_ADMIN === "true";
  if (Number(adminCount?.admin_count ?? 0) === 0 || forceDefaultAdmin) {
    // Recovery path: no active administrator exists (fresh database, or explicit reset).
    const adminPasswordHash = await bcrypt.hash(initialAdminPassword, 10);
    const [[admin]] = await pool.query(
      "SELECT user_id FROM users WHERE email = ? LIMIT 1",
      ["admin@familis.com"],
    );
    if (!admin) {
      await pool.query(
        "INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, 'admin')",
        ["admin", "admin@familis.com", adminPasswordHash],
      );
    } else {
      await pool.query(
        "UPDATE users SET password_hash = ?, role = 'admin', is_active = 1, access_revoked_at = NOW() WHERE user_id = ?",
        [adminPasswordHash, admin.user_id],
      );
      console.log("Restored the default administrator account.");
    }
  }

  // Default tester accounts are created once. A settings flag records that seeding ran,
  // so deleted testers are not re-created on the next start.
  const [[seededFlag]] = await pool.query(
    "SELECT setting_key FROM app_settings WHERE setting_key = 'default_testers_seeded' LIMIT 1",
  );
  if (!seededFlag) {
    const [[existingDefaults]] = await pool.query(
      "SELECT COUNT(*) AS default_count FROM users WHERE email REGEXP '^tester[0-9]{2}@familis[.]com$'",
    );
    if (Number(existingDefaults?.default_count ?? 0) === 0) {
      const initialTesterPassword = "Tester123!";
      const testerPasswordHash = await bcrypt.hash(initialTesterPassword, 10);
      for (let number = 1; number <= 30; number += 1) {
        const suffix = String(number).padStart(2, "0");
        const username = `Tester ${suffix}`;
        const email = `tester${suffix}@familis.com`;
        await pool.query(
          "INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, 'tester')",
          [username, email, testerPasswordHash],
        );
        await pool.query(
          `INSERT INTO participants (name, email, tester_label)
           SELECT ?, ?, ?
           WHERE NOT EXISTS (
             SELECT 1 FROM participants WHERE LOWER(email) = LOWER(?)
           )`,
          [username, email, `T-${suffix}`, email],
        );
      }
    }
    await pool.query(
      "INSERT INTO app_settings (setting_key, setting_value) VALUES ('default_testers_seeded', JSON_QUOTE('true'))",
    );
  }

  await pool.query(
    `
    INSERT INTO food_products (food_id, name, category, image_url)
    VALUES (?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE food_id = food_id;
  `,
    [1, "Flavored Dip", "condiment", null]
  );

  return pool;
}
