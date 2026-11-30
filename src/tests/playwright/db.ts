import "utils/loadEnv";

import { Client } from "pg";

/**
 * DB class to handle direct database operations and bypass mikro orm
 * Used for playwright testing
 */
export default class DB {
  private DBConfig = {
    user: "postgres",
    host: process.env.DB_HOST,
    database: process.env.DB_NAME,
    password: process.env.DB_PASS,
    port: parseInt(process.env.DB_PORT),
  };

  async executeQuery(query: string, values: unknown[] = []): Promise<void> {
    await this.queryRows(query, values);
  }

  async queryRows<T extends Record<string, unknown>>(
    query: string,
    values: unknown[] = []
  ): Promise<T[]> {
    const client = new Client(this.DBConfig);
    try {
      await client.connect();
      return (await client.query<T>(query, values)).rows;
    } finally {
      await client.end();
    }
  }
}
