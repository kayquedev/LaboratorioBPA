"use strict";

const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cookieParser = require("cookie-parser");

const pool = require("../db/pool");
const { loadUserFromRequest, loadUserById } = require("../middleware/auth");
const { importaTerritorio, importaVinculados } = require("../lib/kodemaps/importador");
const repo = require("../lib/kodemaps/repo");
const { CAMADAS, LIMITES_MUNICIPIO, estilo } = require("../lib/kodemaps/estilo");

const SLUG = "kode-maps";
const AUD_APP = "kode-maps-app";
const TOKEN_APP_TTL = "180d";

// Monta o router recebendo o "db" (pool.query) — facilita testar com outro banco.
function criarRouter(db = pool) {
  const router = express.Router();
  // Importação manda milhares de linhas; este parser precisa vir antes do global.
  router.use(express.json({ limit: "25mb" }));
  router.use(cookieParser());

  const temAcesso = (u) => u && (u.isAdmin || u.grantedSlugs.includes(SLUG));

  async function usuarioDaRequisicao(req) {
    const auth = req.headers.authorization || "";
    if (auth.startsWith("Bearer ")) {
      try {
        const p = jwt.verify(auth.slice(7), process.env.JWT_SECRET, { audience: AUD_APP });
        const u = await loadUserById(p.sub);
        return temAcesso(u) ? u : null;
      } catch (e) {
        return null;
      }
    }
    const u = await loadUserFromRequest(req);
    return temAcesso(u) ? u : null;
  }

  const exigeAcesso = (req, res, next) => {
    usuarioDaRequisicao(req).then((u) => {
      if (!u) return res.status(401).json({ error: "Não autenticado." });
      req.user = u;
      next();
    }).catch(next);
  };

  const rota = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch((e) => {
    if (e && e.expose) return res.status(400).json({ error: e.message });
    next(e);
  });
  const pedidoRuim = (msg) => Object.assign(new Error(msg), { expose: true });
  const comMensagem = (fn) => async (...a) => {
    try { return await fn(...a); } catch (e) {
      if (!e.expose && /inválid|Informe|Não achei|obrigat/i.test(e.message)) e.expose = true;
      throw e;
    }
  };

  // ── públicas (o MapLibre baixa o estilo sem enviar login) ────────────────
  router.get("/health", (_req, res) => res.json({ ok: true, modulo: SLUG }));
  router.get("/estilo.json", (req, res) => {
    const camada = req.query.camada || "satelite";
    if (!CAMADAS.includes(camada)) return res.status(400).json({ error: `camada deve ser: ${CAMADAS.join(", ")}` });
    res.set("Cache-Control", "public, max-age=3600").json(estilo(camada));
  });
  router.get("/limites", (req, res) => res.json(LIMITES_MUNICIPIO));

  // ── login do app (token de longa duração, só vale para este módulo) ──────
  const tentativas = new Map();
  router.post("/app/login", rota(async (req, res) => {
    // req.ip já respeita o proxy configurado (trust proxy no server.js).
    const ip = String(req.ip || "").split(",")[0].trim();
    const agora = Date.now();
    const lista = (tentativas.get(ip) || []).filter((t) => agora - t < 60_000);
    if (lista.length >= 5) return res.status(429).json({ error: "Muitas tentativas. Aguarde um minuto." });
    lista.push(agora);
    tentativas.set(ip, lista);

    const cpf = String((req.body && req.body.cpf) || "").replace(/\D/g, "");
    const senha = (req.body && req.body.senha) || "";
    if (!cpf || !senha) return res.status(400).json({ error: "Informe CPF e senha." });
    const { rows } = await db.query("SELECT * FROM users WHERE cpf = $1", [cpf]);
    const user = rows[0];
    const ok = user && (await bcrypt.compare(senha, user.password_hash));
    if (!ok) return res.status(401).json({ error: "CPF ou senha inválidos." });
    const u = await loadUserById(user.id);
    if (!temAcesso(u)) return res.status(403).json({ error: "Seu usuário não tem acesso ao módulo Kode Maps." });
    const token = jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { audience: AUD_APP, expiresIn: TOKEN_APP_TTL });
    res.json({ token, nome: u.name, limites: LIMITES_MUNICIPIO });
  }));

  // ── sync do app ──────────────────────────────────────────────────────────
  router.get("/app/sync", exigeAcesso, rota(async (req, res) => {
    res.json(await repo.changesDesde(db, req.query.desde, { limite: req.query.limite }));
  }));

  router.post("/app/sync", exigeAcesso, rota(comMensagem(async (req, res) => {
    const alteracoes = Array.isArray(req.body && req.body.alteracoes) ? req.body.alteracoes : null;
    if (!alteracoes) throw pedidoRuim("Informe 'alteracoes'.");
    const resultados = [];
    for (const a of alteracoes) {
      try {
        const r = await repo.salvarDomicilio(db, a, {
          origem: "app", usuarioId: req.user.id,
          operacaoId: a.operacao_id || null, baseRevisao: a.base_revisao ?? null, forcar: !!a.forcar,
        });
        resultados.push({ id: r.id, ok: true, revisao: r.revisao });
      } catch (e) {
        if (e.conflito) resultados.push({ id: a.id || null, ok: false, conflito: true, erro: e.message, servidor: e.servidor });
        else resultados.push({ id: a.id || null, ok: false, erro: e.message });
      }
    }
    res.json({ resultados, servidor_agora: (await db.query("SELECT now() AS t")).rows[0].t });
  })));

  // ── painel ───────────────────────────────────────────────────────────────
  router.get("/resumo", exigeAcesso, rota(async (req, res) => res.json(await repo.resumo(db))));

  router.post("/importar/territorio", exigeAcesso, rota(comMensagem(async (req, res) => {
    const { filtros, linhas } = req.body || {};
    if (!Array.isArray(linhas)) throw pedidoRuim("Envie as linhas do CSV.");
    res.json(await importaTerritorio(db, filtros || {}, linhas));
  })));

  router.post("/importar/vinculados", exigeAcesso, rota(comMensagem(async (req, res) => {
    const { linhas } = req.body || {};
    if (!Array.isArray(linhas)) throw pedidoRuim("Envie as linhas do CSV.");
    res.json(await importaVinculados(db, linhas));
  })));

  router.get("/domicilios", exigeAcesso, rota(async (req, res) => {
    res.json(await repo.listarDomicilios(db, {
      microarea: req.query.microarea, q: req.query.q, status: req.query.status,
      tipo_imovel: req.query.tipo, bairro: req.query.bairro, logradouro: req.query.logradouro,
      numero: req.query.numero, doc: req.query.doc, prontuario: req.query.prontuario,
      referencia: req.query.referencia, origem: req.query.origem, gps: req.query.gps,
      com_familia: req.query.com_familia, sem_familia: req.query.sem_familia,
      desde: req.query.desde, ate: req.query.ate,
      limite: req.query.limite, deslocamento: req.query.deslocamento,
    }));
  }));

  router.get("/mapa", exigeAcesso, rota(async (req, res) => {
    res.json(await repo.listarMapa(db, {
      microarea: req.query.microarea, q: req.query.q, tipo_imovel: req.query.tipo,
      bairro: req.query.bairro, logradouro: req.query.logradouro, numero: req.query.numero,
      origem: req.query.origem, desde: req.query.desde, ate: req.query.ate, limite: req.query.limite,
    }));
  }));

  router.get("/domicilios/:id", exigeAcesso, rota(async (req, res) => {
    const d = await repo.obterDomicilio(db, req.params.id);
    if (!d) return res.status(404).json({ error: "Domicílio não encontrado." });
    res.json(d);
  }));

  router.get("/domicilios/:id/moradores", exigeAcesso, rota(async (req, res) => {
    if (!(await repo.obterDomicilio(db, req.params.id))) return res.status(404).json({ error: "Domicílio não encontrado." });
    res.json(await repo.listarMoradores(db, req.params.id, { limite: req.query.limite, deslocamento: req.query.deslocamento }));
  }));

  router.get("/domicilios/:id/historico", exigeAcesso, rota(async (req, res) => {
    if (!(await repo.obterDomicilio(db, req.params.id))) return res.status(404).json({ error: "Domicílio não encontrado." });
    res.json(await repo.historico(db, req.params.id, { limite: req.query.limite, deslocamento: req.query.deslocamento }));
  }));

  router.post("/domicilios", exigeAcesso, rota(comMensagem(async (req, res) => {
    const { id, ...dados } = req.body || {};
    res.status(201).json(await repo.salvarDomicilio(db, dados, { origem: "painel", usuarioId: req.user.id }));
  })));

  router.patch("/domicilios/:id", exigeAcesso, rota(comMensagem(async (req, res) => {
    if (!(await repo.obterDomicilio(db, req.params.id))) return res.status(404).json({ error: "Domicílio não encontrado." });
    res.json(await repo.salvarDomicilio(db, { ...req.body, id: req.params.id }, {
      origem: "painel", usuarioId: req.user.id,
      operacaoId: req.body.operacao_id || null, baseRevisao: req.body.base_revisao ?? null, forcar: !!req.body.forcar,
    }));
  })));

  router.delete("/domicilios/:id", exigeAcesso, rota(async (req, res) => {
    const d = await repo.obterDomicilio(db, req.params.id);
    if (!d) return res.status(404).json({ error: "Domicílio não encontrado." });
    await repo.salvarDomicilio(db, { id: req.params.id, excluido: true }, { origem: "painel", usuarioId: req.user.id, forcar: true });
    res.json({ ok: true });
  }));

  router.post("/domicilios/:id/restaurar", exigeAcesso, rota(async (req, res) => {
    try { res.json(await repo.restaurarDomicilio(db, req.params.id, req.user.id)); }
    catch (e) { res.status(404).json({ error: e.message }); }
  }));

  router.delete("/domicilios/:id/familias/:fid", exigeAcesso, rota(async (req, res) => {
    try { res.json(await repo.excluirFamilia(db, req.params.id, req.params.fid, req.user.id)); }
    catch (e) { res.status(404).json({ error: e.message }); }
  }));

  router.post("/domicilios/:id/familias/:fid/transferir", exigeAcesso, rota(async (req, res) => {
    try { res.json(await repo.transferirFamilia(db, req.params.id, req.params.fid, req.body && req.body.para_id, req.user.id)); }
    catch (e) { res.status(400).json({ error: e.message }); }
  }));

  router.get("/exportar/mymaps.csv", exigeAcesso, rota(async (req, res) => {
    const { domicilios } = await repo.listarDomicilios(db, { microarea: req.query.microarea || undefined, status: "coletado", limite: 100000 });
    const sufixo = req.query.microarea ? `_microarea_${String(req.query.microarea).replace(/\W/g, "")}` : "";
    res.set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="kode-maps${sufixo}.csv"`,
    }).send(repo.csvMyMaps(domicilios));
  }));

  router.get("/versao-apk", exigeAcesso, rota(async (_req, res) => {
    const fs = require("fs");
    const path = require("path");
    const p = path.join(__dirname, "..", "public", "downloads", "kode-maps", "manifest.json");
    if (!fs.existsSync(p)) return res.json({ versao: null, url: null, aviso: "Nenhum APK publicado ainda." });
    res.json(JSON.parse(fs.readFileSync(p, "utf8")));
  }));

  router.use((req, res) => res.status(404).json({ error: "Rota não encontrada." }));
  return router;
}

module.exports = { criarRouter };
