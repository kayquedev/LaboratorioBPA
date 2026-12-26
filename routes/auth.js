const express = require("express");
const bcrypt = require("bcryptjs");
const pool = require("../db/pool");
const { setSessionCookie, clearSessionCookie, requireAuth } = require("../middleware/auth");

const router = express.Router();

router.post("/register", async (req, res) => {
  const { name, email, cpf: rawCpf, senha, municipio } = req.body || {};
  const cpf = String(rawCpf || "").replace(/\D/g, "");

  if (!name || !String(name).trim()) return res.status(400).json({ error: "Informe o nome." });
  if (!cpf || cpf.length !== 11) return res.status(400).json({ error: "Informe o CPF com 11 dígitos." });
  if (!senha || String(senha).length < 6) return res.status(400).json({ error: "A senha deve ter pelo menos 6 caracteres." });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) {
    return res.status(400).json({ error: "Informe um e-mail válido." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const hash = await bcrypt.hash(senha, 10);
    const inserted = await client.query(
      `INSERT INTO users (name, email, cpf, password_hash, municipio)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [String(name).trim(), email || null, cpf, hash, municipio ? String(municipio).trim() : null]
    );
    const mod = await client.query("SELECT id FROM modules WHERE slug = $1", ["qualidade_bpa"]);
    if (mod.rows.length) {
      await client.query(
        "INSERT INTO user_modules (user_id, module_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [inserted.rows[0].id, mod.rows[0].id]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") return res.status(409).json({ error: "Já existe um usuário com esse CPF." });
    throw err;
  } finally {
    client.release();
  }
  res.json({ ok: true });
});

router.post("/login", async (req, res) => {
  const cpf = String((req.body && req.body.cpf) || "").replace(/\D/g, "");
  const password = (req.body && req.body.senha) || "";

  if (!cpf || !password) {
    return res.status(400).json({ error: "Informe CPF e senha." });
  }

  const { rows } = await pool.query("SELECT * FROM users WHERE cpf = $1", [cpf]);
  const user = rows[0];
  if (!user) return res.status(401).json({ error: "CPF ou senha inválidos." });

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: "CPF ou senha inválidos." });

  if (user.status === "pendente") {
    return res.status(403).json({ error: "Conta aguardando ativação do administrador." });
  }
  if (user.status === "inativo") {
    return res.status(403).json({ error: "Conta inativa. Fale com o administrador." });
  }

  await pool.query("UPDATE users SET last_seen_at = now() WHERE id = $1", [user.id]);
  setSessionCookie(res, user);
  res.json({ ok: true });
});

router.post("/logout", (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

router.get("/me", requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    "SELECT slug, name, description, status, sort_order FROM modules ORDER BY sort_order"
  );
  const modules = rows.map((m) => ({
    slug: m.slug,
    name: m.name,
    description: m.description,
    status: m.status,
    granted: req.user.isAdmin || req.user.grantedSlugs.includes(m.slug),
  }));

  res.json({
    name: req.user.name,
    email: req.user.email,
    isAdmin: req.user.isAdmin,
    isSuper: req.user.isSuper,
    status: req.user.status,
    plano: req.user.plano,
    municipio: req.user.municipio,
    qb_configurado: req.user.qb_configurado,
    modules,
  });
});

module.exports = router;
