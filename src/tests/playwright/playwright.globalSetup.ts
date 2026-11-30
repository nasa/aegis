import DB from "./db";
import * as bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";

async function globalSetup(): Promise<void> {
  const database = new DB();

  const username = `Playwright ${randomUUID()}`;
  process.env.PLAYWRIGHT_USERNAME = username;
  const salt = await bcrypt.genSalt();
  const saltedPwd = bcrypt.hashSync("playwrightpassword", salt);
  const sql = `
    INSERT INTO "app_user_db" (username, password, is_super_admin, created_at, updated_at)
    VALUES ($1, $2, true, $3, $3)
  `;
  await database.executeQuery(sql, [username, saltedPwd, new Date().toISOString()]);

  // Banners from the loaded database are hidden in test browsers; see behavioralTest.ts.
  const [{ maxId }] = await database.queryRows<{ maxId: number }>(
    `SELECT coalesce(max(id), 0)::int AS "maxId" FROM notification_banner_db`
  );
  process.env.PLAYWRIGHT_PREEXISTING_BANNER_MAX_ID = String(maxId);
}

export default globalSetup;
