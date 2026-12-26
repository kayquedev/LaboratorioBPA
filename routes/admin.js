const express = require("express");
const bcrypt = require("bcryptjs");
const pool = require("../db/pool");
const { requireAdmin } = require("../middleware/auth");
const { normalizarSetor, normalizarUnidades } = require("../lib/qualidade");

const router = express.Router();
router.use(requireAdmin);

const PLANOS = ["gratuito", "mensal", "anual"];
const STATUS = ["ativo", "pendente", "inativo"];

function validarPlanoStatus(plano, status) {
  if (plano !== undefined && !PLANOS.includes(plano)) return "Plano deve ser gratuito, mensal ou anual.";
  if (status !== undefined && !STATUS.includes(status)) return "Status deve ser ativo, pendente ou inativo.";
  return null;
}

async function fetchUsers() {
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.email, u.cpf, u.is_admin, u.is_super, u.created_at,
            u.municipio, u.plano, u.status, u.last_seen_at, u.qb_configurado,
            COALESCE(json_agg(m.slug) FILTER (WHERE m.id IS NOT NULL), '[]') AS modules
     FROM users u
     LEFT JOIN user_modules um ON um.user_id = u.id
     LEFT JOIN modules m ON m.id = um.module_id
     GROUP BY u.id
     ORDER BY u.name`
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    cpf: r.cpf,
    isAdmin: r.is_admin,
    isSuper: r.is_super,
    createdAt: r.created_at,
    municipio: r.municipio,
    plano: r.plano,
    status: r.status,
    lastSeenAt: r.last_seen_at,
    qbConfigurado: r.qb_configurado,
    modules: r.modules,
  }));
}

async function setUserModules(client, userId, slugs) {
  await client.query("DELETE FROM user_modules WHERE user_id = $1", [userId]);
  if (!slugs || !slugs.length) return;
  const { rows } = await client.query(
    "SELECT id, slug FROM modules WHERE slug = ANY($1::text[])",
    [slugs]
  );
  for (const row of rows) {
    await client.query(
      "INSERT INTO user_modules (user_id, module_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [userId, row.id]
    );
  }
}

router.get("/modules", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT slug, name, status FROM modules ORDER BY sort_order"
  );
  res.json(rows);
});

router.get("/users", async (req, res) => {
  res.json(await fetchUsers());
});

router.post("/users", async (req, res) => {
  const { name, email, cpf: rawCpf, senha, modules, isAdmin, municipio, plano, status } = req.body || {};
  const cpf = String(rawCpf || "").replace(/\D/g, "");

  if (!name || !cpf || cpf.length !== 11 || !senha) {
    return res.status(400).json({ error: "Informe nome, CPF (11 dígitos) e senha." });
  }
  const erro = validarPlanoStatus(plano, status);
  if (erro) return res.status(400).json({ error: erro });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const hash = await bcrypt.hash(senha, 10);
    const inserted = await client.query(
      `INSERT INTO users (name, email, cpf, password_hash, is_admin, municipio, plano, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [name, email || null, cpf, hash, !!isAdmin, municipio || null, plano || "gratuito", status || "ativo"]
    );
    await setUserModules(client, inserted.rows[0].id, modules);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") return res.status(409).json({ error: "Já existe um usuário com esse CPF." });
    throw err;
  } finally {
    client.release();
  }

  res.status(201).json({ ok: true, users: await fetchUsers() });
});

router.put("/users/:id", async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { name, email, cpf: rawCpf, senha, modules, isAdmin, municipio, plano, status } = req.body || {};
  const cpf = String(rawCpf || "").replace(/\D/g, "");

  if (!name || !cpf || cpf.length !== 11) {
    return res.status(400).json({ error: "Informe nome e CPF (11 dígitos)." });
  }
  const erro = validarPlanoStatus(plano, status);
  if (erro) return res.status(400).json({ error: erro });

  const atual = await pool.query(
    "SELECT municipio, plano, status FROM users WHERE id = $1",
    [id]
  );
  if (!atual.rows.length) return res.status(404).json({ error: "Usuário não encontrado." });
  const municipioFinal = municipio !== undefined ? (municipio || null) : atual.rows[0].municipio;
  const planoFinal = plano !== undefined ? plano : atual.rows[0].plano;
  const statusFinal = status !== undefined ? status : atual.rows[0].status;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (senha) {
      const hash = await bcrypt.hash(senha, 10);
      await client.query(
        "UPDATE users SET name=$1, email=$2, cpf=$3, is_admin=$4, password_hash=$5, municipio=$6, plano=$7, status=$8 WHERE id=$9",
        [name, email || null, cpf, !!isAdmin, hash, municipioFinal, planoFinal, statusFinal, id]
      );
    } else {
      await client.query(
        "UPDATE users SET name=$1, email=$2, cpf=$3, is_admin=$4, municipio=$5, plano=$6, status=$7 WHERE id=$8",
        [name, email || null, cpf, !!isAdmin, municipioFinal, planoFinal, statusFinal, id]
      );
    }
    await setUserModules(client, id, modules);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") return res.status(409).json({ error: "Já existe um usuário com esse CPF." });
    throw err;
  } finally {
    client.release();
  }

  res.json({ ok: true, users: await fetchUsers() });
});

router.patch("/users/:id/status", async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { status } = req.body || {};
  if (!STATUS.includes(status)) {
    return res.status(400).json({ error: "Status deve ser ativo, pendente ou inativo." });
  }
  const { rowCount } = await pool.query(
    "UPDATE users SET status = $1 WHERE id = $2",
    [status, id]
  );
  if (!rowCount) return res.status(404).json({ error: "Usuário não encontrado." });
  res.json({ ok: true, users: await fetchUsers() });
});

router.patch("/users/:id/plano", async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { plano } = req.body || {};
  if (!PLANOS.includes(plano)) {
    return res.status(400).json({ error: "Plano deve ser gratuito, mensal ou anual." });
  }
  const { rowCount } = await pool.query(
    "UPDATE users SET plano = $1 WHERE id = $2",
    [plano, id]
  );
  if (!rowCount) return res.status(404).json({ error: "Usuário não encontrado." });
  res.json({ ok: true, users: await fetchUsers() });
});

router.delete("/users/:id", async (req, res) => {
  const id = parseInt(req.params.id, 10);

  const target = await pool.query("SELECT is_admin, is_super FROM users WHERE id = $1", [id]);
  if (!target.rows.length) return res.status(404).json({ error: "Usuário não encontrado." });

  if (target.rows[0].is_super) {
    return res.status(400).json({ error: "Não é possível remover o usuário super-administrador." });
  }

  if (target.rows[0].is_admin) {
    const admins = await pool.query("SELECT COUNT(*)::int AS n FROM users WHERE is_admin = true");
    if (admins.rows[0].n <= 1) {
      return res.status(400).json({ error: "Não é possível remover o último administrador." });
    }
  }

  await pool.query("DELETE FROM users WHERE id = $1", [id]);
  res.json({ ok: true, users: await fetchUsers() });
});

// ───────────────────────── QUALIDADE BPA · PADRÃO GLOBAL ─────────────────────────

async function buscarPadrao() {
  const [unidades, setores] = await Promise.all([
    pool.query("SELECT id, cnes, nome, ativo FROM qb_padrao_unidades ORDER BY sort_order, id"),
    pool.query(
      `SELECT s.id, s.nome, s.min_quantidade, s.ativo,
              COALESCE(json_agg(json_build_object(
                'id', p.id, 'sigtap', p.sigtap, 'cbo', p.cbo,
                'min_quantidade', p.min_quantidade
              ) ORDER BY p.sigtap) FILTER (WHERE p.id IS NOT NULL), '[]') AS procedimentos
       FROM qb_padrao_setores s
       LEFT JOIN qb_padrao_setor_procedimentos p ON p.setor_id = s.id
       GROUP BY s.id
       ORDER BY s.sort_order, s.id`
    ),
  ]);
  return {
    unidades: unidades.rows,
    setores: setores.rows.map((s) => ({
      id: s.id, nome: s.nome, min_quantidade: s.min_quantidade, ativo: s.ativo,
      procedimentos: s.procedimentos,
    })),
  };
}

async function salvarPadrao(client, unidades, setores) {
  await client.query("DELETE FROM qb_padrao_setores");
  await client.query("DELETE FROM qb_padrao_unidades");
  for (const [i, u] of unidades.entries()) {
    await client.query(
      "INSERT INTO qb_padrao_unidades (cnes, nome, ativo, sort_order) VALUES ($1, $2, true, $3)",
      [u.cnes, u.nome, i]
    );
  }
  for (const [i, s] of setores.entries()) {
    const { rows } = await client.query(
      "INSERT INTO qb_padrao_setores (nome, min_quantidade, ativo, sort_order) VALUES ($1, $2, true, $3) RETURNING id",
      [s.nome, s.min_quantidade, i]
    );
    for (const p of s.procedimentos) {
      await client.query(
        "INSERT INTO qb_padrao_setor_procedimentos (setor_id, sigtap, cbo, min_quantidade) VALUES ($1, $2, $3, $4)",
        [rows[0].id, p.sigtap, p.cbo, p.min_quantidade]
      );
    }
  }
}

router.get("/qualidade-bpa/padrao", async (req, res) => {
  res.json(await buscarPadrao());
});

router.put("/qualidade-bpa/padrao", async (req, res) => {
  const corpo = req.body || {};
  let unidades = [];
  let setores = [];
  try {
    if (corpo.unidades !== undefined) unidades = normalizarUnidades(corpo.unidades);
    if (corpo.setores !== undefined) {
      if (!Array.isArray(corpo.setores)) throw new Error("setores deve ser uma lista.");
      setores = corpo.setores.map((s) => normalizarSetor(s));
    }
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await salvarPadrao(client, unidades, setores);
    await client.query("COMMIT");
    res.json({ ok: true, padrao: await buscarPadrao() });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
});

// ───────────────────────── QUALIDADE BPA · POR USUÁRIO ─────────────────────────

async function buscarConfigUsuario(userId) {
  const [user, unidades, setores] = await Promise.all([
    pool.query("SELECT municipio, plano, status, qb_configurado FROM users WHERE id = $1", [userId]),
    pool.query("SELECT id, cnes, nome, ativo FROM qb_unidades WHERE user_id = $1 ORDER BY nome", [userId]),
    pool.query(
      `SELECT s.id, s.nome, s.min_quantidade, s.ativo,
              COALESCE(json_agg(json_build_object(
                'id', p.id, 'sigtap', p.sigtap, 'cbo', p.cbo,
                'min_quantidade', p.min_quantidade
              ) ORDER BY p.sigtap) FILTER (WHERE p.id IS NOT NULL), '[]') AS procedimentos
       FROM qb_setores s
       LEFT JOIN qb_setor_procedimentos p ON p.setor_id = s.id
       WHERE s.user_id = $1
       GROUP BY s.id
       ORDER BY s.sort_order, s.id`,
      [userId]
    ),
  ]);
  if (!user.rows.length) return null;
  const u = user.rows[0];
  return {
    municipio: u.municipio, plano: u.plano, status: u.status, qb_configurado: u.qb_configurado,
    unidades: unidades.rows,
    setores: setores.rows.map((s) => ({
      id: s.id, nome: s.nome, min_quantidade: s.min_quantidade, ativo: s.ativo,
      procedimentos: s.procedimentos,
    })),
  };
}

async function salvarConfigUsuario(client, userId, unidades, setores) {
  await client.query("DELETE FROM qb_setores WHERE user_id = $1", [userId]);
  await client.query("DELETE FROM qb_unidades WHERE user_id = $1", [userId]);
  for (const [i, u] of unidades.entries()) {
    await client.query(
      "INSERT INTO qb_unidades (user_id, cnes, nome, ativo) VALUES ($1, $2, $3, true)",
      [userId, u.cnes, u.nome]
    );
  }
  for (const [i, s] of setores.entries()) {
    const { rows } = await client.query(
      "INSERT INTO qb_setores (user_id, nome, min_quantidade, ativo, sort_order) VALUES ($1, $2, $3, true, $4) RETURNING id",
      [userId, s.nome, s.min_quantidade, i]
    );
    for (const p of s.procedimentos) {
      await client.query(
        "INSERT INTO qb_setor_procedimentos (setor_id, sigtap, cbo, min_quantidade) VALUES ($1, $2, $3, $4)",
        [rows[0].id, p.sigtap, p.cbo, p.min_quantidade]
      );
    }
  }
  await client.query("UPDATE users SET qb_configurado = true WHERE id = $1", [userId]);
}

router.get("/qualidade-bpa/usuarios/:id", async (req, res) => {
  const config = await buscarConfigUsuario(parseInt(req.params.id, 10));
  if (!config) return res.status(404).json({ error: "Usuário não encontrado." });
  res.json(config);
});

router.put("/qualidade-bpa/usuarios/:id", async (req, res) => {
  const userId = parseInt(req.params.id, 10);
  const corpo = req.body || {};
  let unidades = [];
  let setores = [];
  try {
    if (corpo.unidades !== undefined) unidades = normalizarUnidades(corpo.unidades);
    if (corpo.setores !== undefined) {
      if (!Array.isArray(corpo.setores)) throw new Error("setores deve ser uma lista.");
      setores = corpo.setores.map((s) => normalizarSetor(s));
    }
    if (corpo.municipio !== undefined && typeof corpo.municipio !== "string") {
      throw new Error("municipio deve ser um texto.");
    }
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await salvarConfigUsuario(client, userId, unidades, setores);
    if (typeof corpo.municipio === "string" && corpo.municipio.trim()) {
      await client.query("UPDATE users SET municipio = $1 WHERE id = $2", [corpo.municipio.trim(), userId]);
    }
    await client.query("COMMIT");
    res.json({ ok: true, config: await buscarConfigUsuario(userId) });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23503") return res.status(404).json({ error: "Usuário não encontrado." });
    throw err;
  } finally {
    client.release();
  }
});

router.post("/qualidade-bpa/usuarios/:id/aplicar-padrao", async (req, res) => {
  const userId = parseInt(req.params.id, 10);
  const padrao = await buscarPadrao();
  if (!padrao.unidades.length && !padrao.setores.length) {
    return res.status(400).json({ error: "Nenhum padrão cadastrado. Salve o padrão global primeiro." });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await salvarConfigUsuario(client, userId, padrao.unidades, padrao.setores);
    await client.query("COMMIT");
    res.json({ ok: true, config: await buscarConfigUsuario(userId) });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23503") return res.status(404).json({ error: "Usuário não encontrado." });
    throw err;
  } finally {
    client.release();
  }
});

module.exports = router;
