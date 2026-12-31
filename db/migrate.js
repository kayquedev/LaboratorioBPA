#!/usr/bin/env node
"use strict";
// Aplica db/migrations/*.sql em ordem, registrando em schema_migrations.
// Uso: npm run migrate  (com SGP_DATABASE_URL no ambiente)
require("dotenv").config({ path: process.env.ENV_FILE || ".env" });
const fs = require("fs");
const path = require("path");
const pool = require("./pool");

async function main() {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    nome TEXT PRIMARY KEY, aplicado_em TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const dir = path.join(__dirname, "migrations");
  const arquivos = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort() : [];
  for (const arq of arquivos) {
    const ja = (await pool.query("SELECT 1 FROM schema_migrations WHERE nome = $1", [arq])).rows.length;
    if (ja) { console.log(`= ${arq} (já aplicada)`); continue; }
    const sql = fs.readFileSync(path.join(dir, arq), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (nome) VALUES ($1)", [arq]);
      await client.query("COMMIT");
      console.log(`+ ${arq}`);
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally { client.release(); }
  }
  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
