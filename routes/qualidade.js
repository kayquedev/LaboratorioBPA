"use strict";

const express = require("express");
const pool = require("../db/pool");
const { requireAuth } = require("../middleware/auth");
const { validarCnes, normalizarSetor, normalizarUnidades } = require("../lib/qualidade");

const router = express.Router();
router.use(requireAuth);

// Padrão global cadastrado pelo administrador (pré-preenchimento do primeiro acesso).
router.get("/padrao", async (req, res) => {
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
  res.json({
    unidades: unidades.rows,
    setores: setores.rows.map((s) => ({
      id: s.id,
      nome: s.nome,
      min_quantidade: s.min_quantidade,
      ativo: s.ativo,
      procedimentos: s.procedimentos,
    })),
  });
});

async function inserirProcedimentos(client, setorId, procedimentos) {
  for (const p of procedimentos) {
    await client.query(
      `INSERT INTO qb_setor_procedimentos (setor_id, sigtap, cbo, min_quantidade)
       VALUES ($1, $2, $3, $4)`,
      [setorId, p.sigtap, p.cbo, p.min_quantidade]
    );
  }
}

router.get("/config", async (req, res) => {
  const userId = req.user.id;
  const [user, unidades, setores] = await Promise.all([
    pool.query(
      "SELECT municipio, plano, status, qb_configurado FROM users WHERE id = $1",
      [userId]
    ),
    pool.query(
      "SELECT id, cnes, nome, ativo FROM qb_unidades WHERE user_id = $1 ORDER BY nome",
      [userId]
    ),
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
  if (!user.rows.length) return res.status(404).json({ error: "Usuário não encontrado." });
  const u = user.rows[0];
  res.json({
    municipio: u.municipio,
    plano: u.plano,
    status: u.status,
    qb_configurado: u.qb_configurado,
    unidades: unidades.rows,
    setores: setores.rows.map((s) => ({
      id: s.id,
      nome: s.nome,
      min_quantidade: s.min_quantidade,
      ativo: s.ativo,
      procedimentos: s.procedimentos,
    })),
  });
});

router.post("/unidades", async (req, res) => {
  const cnes = validarCnes(req.body && req.body.cnes);
  const nome = typeof (req.body && req.body.nome) === "string" ? req.body.nome.trim() : "";
  if (!cnes) return res.status(400).json({ error: "CNES deve ter 7 dígitos." });
  if (!nome) return res.status(400).json({ error: "Informe o nome da unidade." });
  const { rows } = await pool.query(
    `INSERT INTO qb_unidades (user_id, cnes, nome, ativo) VALUES ($1, $2, $3, true)
     ON CONFLICT (user_id, cnes) DO UPDATE SET nome = EXCLUDED.nome, ativo = true
     RETURNING id, cnes, nome, ativo`,
    [req.user.id, cnes, nome]
  );
  res.status(201).json({ ok: true, unidade: rows[0] });
});

router.delete("/unidades/:id", async (req, res) => {
  const { rowCount } = await pool.query(
    "DELETE FROM qb_unidades WHERE id = $1 AND user_id = $2",
    [parseInt(req.params.id, 10), req.user.id]
  );
  if (!rowCount) return res.status(404).json({ error: "Unidade não encontrada." });
  res.json({ ok: true });
});

router.post("/setores", async (req, res) => {
  let setor;
  try {
    setor = normalizarSetor(req.body || {});
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO qb_setores (user_id, nome, min_quantidade, ativo)
       VALUES ($1, $2, $3, true) RETURNING id`,
      [req.user.id, setor.nome, setor.min_quantidade]
    );
    await inserirProcedimentos(client, rows[0].id, setor.procedimentos);
    await client.query("COMMIT");
    res.status(201).json({ ok: true, id: rows[0].id });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") return res.status(409).json({ error: "Já existe um setor com esse nome." });
    throw err;
  } finally {
    client.release();
  }
});

router.put("/setores/:id", async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { rows: existentes } = await pool.query(
    "SELECT id, nome, min_quantidade, ativo FROM qb_setores WHERE id = $1 AND user_id = $2",
    [id, req.user.id]
  );
  if (!existentes.length) return res.status(404).json({ error: "Setor não encontrado." });
  const atual = existentes[0];
  const corpo = req.body || {};
  const nome = corpo.nome !== undefined ? corpo.nome : atual.nome;
  const min_quantidade = corpo.min_quantidade !== undefined ? corpo.min_quantidade : atual.min_quantidade;
  const ativo = corpo.ativo !== undefined ? !!corpo.ativo : atual.ativo;
  let procedimentos = null;
  try {
    if (corpo.procedimentos !== undefined) {
      procedimentos = normalizarSetor({ nome, min_quantidade, procedimentos: corpo.procedimentos }).procedimentos;
    }
    if (typeof nome !== "string" || !nome.trim()) throw new Error("Informe o nome do setor.");
    if (!Number.isInteger(min_quantidade) || min_quantidade < 0) {
      throw new Error("min_quantidade deve ser um inteiro maior ou igual a zero.");
    }
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "UPDATE qb_setores SET nome = $1, min_quantidade = $2, ativo = $3 WHERE id = $4 AND user_id = $5",
      [nome.trim(), min_quantidade, ativo, id, req.user.id]
    );
    if (procedimentos) {
      await client.query("DELETE FROM qb_setor_procedimentos WHERE setor_id = $1", [id]);
      await inserirProcedimentos(client, id, procedimentos);
    }
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") return res.status(409).json({ error: "Já existe um setor com esse nome." });
    throw err;
  } finally {
    client.release();
  }
});

router.delete("/setores/:id", async (req, res) => {
  const { rowCount } = await pool.query(
    "DELETE FROM qb_setores WHERE id = $1 AND user_id = $2",
    [parseInt(req.params.id, 10), req.user.id]
  );
  if (!rowCount) return res.status(404).json({ error: "Setor não encontrado." });
  res.json({ ok: true });
});

router.post("/configurar", async (req, res) => {
  const corpo = req.body || {};
  let unidades = [];
  let setores = [];
  try {
    if (corpo.unidades !== undefined) {
      unidades = normalizarUnidades(corpo.unidades);
    }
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
    await client.query(
      "UPDATE users SET municipio = COALESCE($1, municipio), qb_configurado = true WHERE id = $2",
      [typeof corpo.municipio === "string" && corpo.municipio.trim() ? corpo.municipio.trim() : null, req.user.id]
    );
    for (const u of unidades) {
      await client.query(
        `INSERT INTO qb_unidades (user_id, cnes, nome, ativo) VALUES ($1, $2, $3, true)
         ON CONFLICT (user_id, cnes) DO UPDATE SET nome = EXCLUDED.nome, ativo = true`,
        [req.user.id, u.cnes, u.nome]
      );
    }
    for (const s of setores) {
      const { rows } = await client.query(
        `INSERT INTO qb_setores (user_id, nome, min_quantidade, ativo) VALUES ($1, $2, $3, true)
         ON CONFLICT (user_id, nome) DO UPDATE SET min_quantidade = EXCLUDED.min_quantidade, ativo = true
         RETURNING id`,
        [req.user.id, s.nome, s.min_quantidade]
      );
      await client.query("DELETE FROM qb_setor_procedimentos WHERE setor_id = $1", [rows[0].id]);
      await inserirProcedimentos(client, rows[0].id, s.procedimentos);
    }
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
});

module.exports = router;
