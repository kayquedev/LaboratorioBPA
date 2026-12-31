"use strict";

const { norm, limpo, digitos, TIPOS_IMOVEL } = require("./texto");
const { chaveDomicilio } = require("./endereco");

// Campos que qualquer cliente (painel/app) pode editar num domicílio importado.
const CAMPOS_LIVRES = ["complemento", "ponto_referencia", "tipo_imovel", "observacao", "lat", "lng", "precisao_m", "coletado_em"];
// Endereço editável também em registros importados (edição controlada: a chave
// de importação é preservada, então a próxima reimportação não duplica).
const CAMPOS_ENDERECO = ["microarea", "tipo_logradouro", "logradouro", "numero", "cep", "bairro", "cidade", "uf"];

const SELECT_DOM = `
  SELECT d.id, d.microarea, d.tipo_logradouro, d.logradouro, d.numero, d.complemento, d.cep, d.bairro,
         d.cidade, d.uf, d.ponto_referencia, d.tipo_imovel, d.observacao, d.lat, d.lng, d.precisao_m, d.coletado_em,
         d.origem, d.excluido, d.revisao, d.atualizado_em,
         (SELECT count(*)::int FROM km_cidadao c WHERE c.domicilio_id = d.id) AS moradores,
         COALESCE((SELECT json_agg(json_build_object(
              'id', f.id, 'responsavel_nome', f.responsavel_nome, 'responsavel_cpf', f.responsavel_cpf,
              'responsavel_cns', f.responsavel_cns, 'prontuario', f.prontuario) ORDER BY f.responsavel_nome)
            FROM km_familia f WHERE f.domicilio_id = d.id AND NOT f.excluido), '[]'::json) AS familias
  FROM km_domicilio d`;

// Busca sem acento/caixa sem depender da extensão unaccent do Postgres.
const sa = (expr) => `translate(upper(${expr}), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'AAAAAEEEEIIIIOOOOOUUUUC')`;

/** Executa fn em uma única conexão/transação quando o pool permite. */
async function comTransacao(db, fn) {
  if (typeof db.connect !== "function") return fn(db);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const r = await fn(client);
    await client.query("COMMIT");
    return r;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

function validaCoord(lat, lng, existente) {
  const a = lat != null && lat !== "" ? Number(lat) : existente ? existente.lat : null;
  const o = lng != null && lng !== "" ? Number(lng) : existente ? existente.lng : null;
  if (a == null && o == null) return null;
  if (a == null || o == null) throw new Error("Coordenada incompleta: informe latitude e longitude juntas.");
  if (!Number.isFinite(a) || !Number.isFinite(o) || Math.abs(a) > 90 || Math.abs(o) > 180) throw new Error("Coordenada inválida.");
  return [a, o];
}

function validaPrecisao(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error("Precisão inválida.");
  return n;
}

function validaData(v) {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error("Data inválida.");
  return d;
}

function valorCampo(campo, v) {
  if (campo === "tipo_imovel") {
    const t = String(v || "").toUpperCase().trim();
    if (!TIPOS_IMOVEL.includes(t)) throw new Error(`Tipo de imóvel inválido: ${v}`);
    return t;
  }
  if (campo === "lat" || campo === "lng" || campo === "precisao_m") return v == null || v === "" ? null : Number(v);
  if (campo === "coletado_em") return validaData(v);
  return limpo(v);
}

function erroConflito(exist) {
  const e = new Error("O registro foi alterado no servidor. Revise antes de enviar.");
  e.expose = true;
  e.conflito = true;
  e.servidor = exist;
  return e;
}

async function registrarHistorico(db, domicilioId, acao, detalhes, usuarioId) {
  await db.query(
    `INSERT INTO km_historico (domicilio_id, acao, usuario_id, detalhes) VALUES ($1, $2, $3, $4)`,
    [domicilioId, acao, usuarioId || null, JSON.stringify(detalhes || {})]
  );
}

async function listaFamilias(db, domicilioId, familias, agora, usuarioId) {
  for (const f of familias || []) {
    const nome = limpo(f.responsavel_nome);
    const cpf = digitos(f.responsavel_cpf);
    const cns = digitos(f.responsavel_cns);
    const cpfOk = cpf.length === 11 ? cpf : null;
    const cnsOk = cns.length === 15 ? cns : null;
    if (f.excluido) {
      if (f.id) await db.query("UPDATE km_familia SET excluido = true, atualizado_em = $2 WHERE id = $1 AND domicilio_id = $3", [f.id, agora, domicilioId]);
      continue;
    }
    if (f.domicilio_id && f.domicilio_id !== domicilioId && f.id) {
      // Transferência: move a família para outro domicílio.
      const r = await db.query(
        `UPDATE km_familia SET domicilio_id = $2, excluido = false, atualizado_em = $3 WHERE id = $1 AND domicilio_id <> $2`,
        [f.id, f.domicilio_id, agora]
      );
      if (r.rowCount) continue;
    }
    if (f.id) {
      const r = await db.query(
        `UPDATE km_familia SET responsavel_nome = $3, responsavel_cpf = $4, responsavel_cns = $5, prontuario = $6, atualizado_em = $7
         WHERE id = $1 AND domicilio_id = $2`,
        [f.id, domicilioId, nome, cpfOk, cnsOk, limpo(f.prontuario), agora]
      );
      if (r.rowCount) continue;
    }
    if (!nome && !cpfOk && !cnsOk) continue;
    await db.query(
      `INSERT INTO km_familia (id, domicilio_id, resp_chave, responsavel_nome, responsavel_cpf, responsavel_cns, prontuario, atualizado_em)
       VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (domicilio_id, resp_chave) DO UPDATE SET responsavel_nome = EXCLUDED.responsavel_nome,
         responsavel_cpf = EXCLUDED.responsavel_cpf, responsavel_cns = EXCLUDED.responsavel_cns,
         prontuario = EXCLUDED.prontuario, atualizado_em = EXCLUDED.atualizado_em, excluido = false`,
      [f.id || null, domicilioId, cpfOk || cnsOk || norm(nome), nome, cpfOk, cnsOk, limpo(f.prontuario), agora]
    );
  }
}

// Cria ou atualiza um domicílio (usado pelo painel e pelo sync do app).
// Tudo numa transação: se uma família falhar, o imóvel não fica salvo sozinho.
async function salvarDomicilio(db, dados, { origem, usuarioId, operacaoId, baseRevisao, forcar } = {}) {
  return comTransacao(db, async (tx) => {
    if (operacaoId) {
      const ja = (await tx.query("SELECT resultado FROM km_operacao WHERE operacao_id = $1", [operacaoId])).rows[0];
      if (ja) return ja.resultado;
    }
    const agora = new Date();
    const exist = dados.id ? (await tx.query("SELECT * FROM km_domicilio WHERE id = $1", [dados.id])).rows[0] : null;

    if (!exist) {
      const d = {};
      for (const c of [...CAMPOS_LIVRES, ...CAMPOS_ENDERECO]) if (c in dados) d[c] = valorCampo(c, dados[c]);
      const [lat, lng] = validaCoord(d.lat, d.lng, null) || [null, null];
      if (d.precisao_m != null) d.precisao_m = validaPrecisao(d.precisao_m);
      if (!d.logradouro && !d.complemento && !d.ponto_referencia) throw new Error("Informe ao menos o logradouro ou um ponto de referência.");
      const chave = d.tipo_logradouro || d.logradouro ? chaveDomicilio(d) : null;
      const r = await tx.query(
        `INSERT INTO km_domicilio (id, chave, chave_importacao, microarea, tipo_logradouro, logradouro, numero, complemento, cep, bairro, cidade, uf,
                                     ponto_referencia, tipo_imovel, observacao, lat, lng, precisao_m, coletado_em, origem, revisao, atualizado_em)
         VALUES (COALESCE($1, gen_random_uuid()), $2, $2, $3,$4,$5,$6,$7,$8,$9,$10,$11,$12, COALESCE($13,'SEM INFO'), $14,$15,$16,$17,$18,$19, 1, $20)
         RETURNING id`,
        [dados.id || null, chave, d.microarea ?? null, d.tipo_logradouro ?? null, d.logradouro ?? null, d.numero ?? null, d.complemento ?? null,
         d.cep ?? null, d.bairro ?? null, d.cidade ?? null, d.uf ?? null, d.ponto_referencia ?? null, d.tipo_imovel ?? null, d.observacao ?? null,
         lat, lng, d.precisao_m ?? null, d.coletado_em ?? null, origem, agora]
      );
      await listaFamilias(tx, r.rows[0].id, dados.familias, agora, usuarioId);
      await registrarHistorico(tx, r.rows[0].id, "criado", { origem }, usuarioId);
      const resultado = { id: r.rows[0].id, criado: true, revisao: 1 };
      if (operacaoId) await tx.query("INSERT INTO km_operacao (operacao_id, domicilio_id, resultado) VALUES ($1,$2,$3)", [operacaoId, r.rows[0].id, JSON.stringify(resultado)]);
      return resultado;
    }

    if (!forcar && baseRevisao != null && Number(baseRevisao) !== Number(exist.revisao)) throw erroConflito(exist);

    const permitidos = [...CAMPOS_LIVRES, ...CAMPOS_ENDERECO];
    const pares = []; // [campo, valor] — montados e só então numerados
    const d = {};
    for (const c of permitidos) {
      if (!(c in dados)) continue;
      const v = valorCampo(c, dados[c]);
      d[c] = v;
      pares.push([c, v]);
    }
    if ("lat" in d || "lng" in d) {
      const [lat, lng] = validaCoord(d.lat, d.lng, exist) || [null, null];
      // Par combinado: um campo pode vir sozinho do cliente.
      for (let i = pares.length - 1; i >= 0; i--) if (pares[i][0] === "lat" || pares[i][0] === "lng") pares.splice(i, 1);
      pares.push(["lat", lat], ["lng", lng]);
    }
    if ("precisao_m" in d) {
      const i = pares.findIndex((p) => p[0] === "precisao_m");
      if (i >= 0) pares.splice(i, 1);
      pares.push(["precisao_m", validaPrecisao(d.precisao_m)]);
    }
    if ("coletado_em" in d) {
      const i = pares.findIndex((p) => p[0] === "coletado_em");
      if (i >= 0) pares.splice(i, 1);
      pares.push(["coletado_em", validaData(d.coletado_em)]);
    }
    if ("excluido" in dados) pares.push(["excluido", !!dados.excluido]);
    // Edição de endereço preserva a chave de importação (alias) para não duplicar.
    if (["tipo_logradouro", "logradouro", "numero", "complemento"].some((c) => c in d)) {
      const novo = chaveDomicilio({
        tipo_logradouro: d.tipo_logradouro ?? exist.tipo_logradouro,
        logradouro: d.logradouro ?? exist.logradouro,
        numero: d.numero ?? exist.numero,
        complemento: d.complemento ?? exist.complemento,
      });
      if (novo && novo !== exist.chave) {
        pares.push(["chave", novo]);
        if (!exist.chave_importacao) pares.push(["chave_importacao", exist.chave]);
      }
    }
    const sets = [];
    const vals = [exist.id];
    for (const [campo, valor] of pares) {
      vals.push(valor);
      sets.push(`${campo} = $${vals.length}`);
    }
    vals.push(agora);
    sets.push(`atualizado_em = $${vals.length}`);
    vals.push(exist.revisao + 1);
    sets.push(`revisao = $${vals.length}`);
    await tx.query(`UPDATE km_domicilio SET ${sets.join(", ")} WHERE id = $1`, vals);
    await listaFamilias(tx, exist.id, dados.familias, agora, usuarioId);
    await registrarHistorico(tx, exist.id, dados.excluido ? "excluido" : "atualizado", { origem, campos: Object.keys(d) }, usuarioId);
    const resultado = { id: exist.id, criado: false, revisao: exist.revisao + 1 };
    if (operacaoId) await tx.query("INSERT INTO km_operacao (operacao_id, domicilio_id, resultado) VALUES ($1,$2,$3)", [operacaoId, exist.id, JSON.stringify(resultado)]);
    return resultado;
  });
}

async function obterDomicilio(db, id) {
  return (await db.query(`${SELECT_DOM} WHERE d.id = $1`, [id])).rows[0] || null;
}

function validarPaginacao(limite, deslocamento, max = 1000) {
  const l = limite == null ? 200 : Number(limite);
  const o = deslocamento == null ? 0 : Number(deslocamento);
  if (!Number.isInteger(l) || l < 1 || l > max) throw new Error(`Limite inválido (inteiro de 1 a ${max}).`);
  if (!Number.isInteger(o) || o < 0) throw new Error("Deslocamento inválido (inteiro >= 0).");
  return { limite: l, deslocamento: o };
}

async function listarDomicilios(db, f = {}) {
  const { limite, deslocamento } = validarPaginacao(f.limite, f.deslocamento);
  const w = ["NOT d.excluido"];
  const v = [];
  const add = (cond, val) => { v.push(val); w.push(cond.replace("?", `$${v.length}`)); };
  if (f.microarea) add("d.microarea = ?", f.microarea);
  if (f.tipo_imovel) add("d.tipo_imovel = ?", String(f.tipo_imovel).toUpperCase());
  if (f.bairro) add(`${sa("d.bairro")} LIKE ?`, `%${norm(f.bairro)}%`);
  if (f.logradouro) add(`${sa("d.logradouro")} LIKE ?`, `%${norm(f.logradouro)}%`);
  if (f.numero) add("d.numero = ?", String(f.numero));
  if (f.origem) add("d.origem = ?", f.origem);
  if (f.gps === "com") w.push("d.lat IS NOT NULL");
  if (f.gps === "sem") w.push("d.lat IS NULL");
  if (f.status === "coletado") w.push("d.lat IS NOT NULL");
  if (f.status === "pendente") w.push("d.lat IS NULL");
  if (f.com_familia === true || f.com_familia === "true") w.push("EXISTS (SELECT 1 FROM km_familia f WHERE f.domicilio_id = d.id AND NOT f.excluido)");
  if (f.sem_familia === true || f.sem_familia === "true") w.push("NOT EXISTS (SELECT 1 FROM km_familia f WHERE f.domicilio_id = d.id AND NOT f.excluido)");
  if (f.desde) { const d = new Date(f.desde); if (Number.isNaN(d.getTime())) throw new Error("Data inicial inválida."); add("d.atualizado_em >= ?", d); }
  if (f.ate) { const d = new Date(f.ate); if (Number.isNaN(d.getTime())) throw new Error("Data final inválida."); add("d.atualizado_em <= ?", d); }
  if (f.q) {
    v.push(`%${norm(f.q)}%`);
    w.push(`(${sa("coalesce(d.logradouro,'') || ' ' || coalesce(d.numero,'') || ' ' || coalesce(d.complemento,'') || ' ' || coalesce(d.ponto_referencia,'')")} LIKE $${v.length}
             OR EXISTS (SELECT 1 FROM km_familia f WHERE f.domicilio_id = d.id AND ${sa("coalesce(f.responsavel_nome,'')")} LIKE $${v.length}))`);
  }
  if (f.doc) {
    const doc = String(f.doc).replace(/\D/g, "");
    if (doc.length === 11 || doc.length === 15) {
      v.push(doc);
      w.push(`EXISTS (SELECT 1 FROM km_familia f WHERE f.domicilio_id = d.id AND (f.responsavel_cpf = $${v.length} OR f.responsavel_cns = $${v.length}))`);
    } else if (doc) {
      v.push(`%${norm(f.doc)}%`);
      w.push(`EXISTS (SELECT 1 FROM km_familia f WHERE f.domicilio_id = d.id AND (${sa("coalesce(f.responsavel_cpf,'')")} LIKE $${v.length} OR ${sa("coalesce(f.responsavel_cns,'')")} LIKE $${v.length}))`);
    }
  }
  if (f.prontuario) add("EXISTS (SELECT 1 FROM km_familia f WHERE f.domicilio_id = d.id AND f.prontuario = ?)", String(f.prontuario));
  if (f.referencia) add(`${sa("coalesce(d.ponto_referencia,'')")} LIKE ?`, `%${norm(f.referencia)}%`);
  const where = w.join(" AND ");
  const total = (await db.query(`SELECT count(*)::int AS n FROM km_domicilio d WHERE ${where}`, v)).rows[0].n;
  v.push(limite, deslocamento);
  const rows = (await db.query(
    `${SELECT_DOM} WHERE ${where} ORDER BY d.microarea NULLS LAST, d.logradouro, NULLIF(regexp_replace(d.numero,'\\D','','g'),'')::bigint NULLS LAST, d.complemento
     LIMIT $${v.length - 1} OFFSET $${v.length}`, v)).rows;
  return { total, limite, deslocamento, domicilios: rows };
}

async function listarMapa(db, f = {}) {
  // Só os pontos: sem famílias/moradores, para o mapa representar todos os
  // resultados filtrados (não só a página atual da lista).
  const { limite } = validarPaginacao(f.limite ?? 5000, 0, 5000);
  const w = ["NOT d.excluido", "d.lat IS NOT NULL", "d.lng IS NOT NULL"];
  const v = [];
  const add = (cond, val) => { v.push(val); w.push(cond.replace("?", `$${v.length}`)); };
  if (f.microarea) add("d.microarea = ?", f.microarea);
  if (f.tipo_imovel) add("d.tipo_imovel = ?", String(f.tipo_imovel).toUpperCase());
  if (f.bairro) add(`${sa("d.bairro")} LIKE ?`, `%${norm(f.bairro)}%`);
  if (f.logradouro) add(`${sa("d.logradouro")} LIKE ?`, `%${norm(f.logradouro)}%`);
  if (f.numero) add("d.numero = ?", String(f.numero));
  if (f.origem) add("d.origem = ?", f.origem);
  if (f.q) {
    v.push(`%${norm(f.q)}%`);
    w.push(`(${sa("coalesce(d.logradouro,'') || ' ' || coalesce(d.numero,'') || ' ' || coalesce(d.complemento,'')")} LIKE $${v.length}
             OR EXISTS (SELECT 1 FROM km_familia f WHERE f.domicilio_id = d.id AND ${sa("coalesce(f.responsavel_nome,'')")} LIKE $${v.length}))`);
  }
  if (f.desde) { const d = new Date(f.desde); if (Number.isNaN(d.getTime())) throw new Error("Data inicial inválida."); add("d.atualizado_em >= ?", d); }
  if (f.ate) { const d = new Date(f.ate); if (Number.isNaN(d.getTime())) throw new Error("Data final inválida."); add("d.atualizado_em <= ?", d); }
  v.push(limite);
  const rows = (await db.query(
    `SELECT d.id, d.lat, d.lng, d.tipo_imovel, d.microarea, d.logradouro, d.numero, d.complemento, d.ponto_referencia
     FROM km_domicilio d WHERE ${w.join(" AND ")} ORDER BY d.microarea NULLS LAST, d.logradouro LIMIT $${v.length}`, v)).rows;
  return { limite, pontos: rows };
}

async function listarMoradores(db, domicilioId, { limite = 100, deslocamento = 0 } = {}) {
  const { limite: l, deslocamento: o } = validarPaginacao(limite, deslocamento);
  const total = (await db.query("SELECT count(*)::int AS n FROM km_cidadao WHERE domicilio_id = $1", [domicilioId])).rows[0].n;
  const rows = (await db.query(
    `SELECT id, chave, nome, cpf, cns, microarea, e_responsavel, endereco_texto
     FROM km_cidadao WHERE domicilio_id = $1 ORDER BY nome LIMIT $2 OFFSET $3`, [domicilioId, l, o])).rows;
  return { total, limite: l, deslocamento: o, moradores: rows };
}

async function historico(db, domicilioId, { limite = 50, deslocamento = 0 } = {}) {
  const { limite: l, deslocamento: o } = validarPaginacao(limite, deslocamento);
  const rows = (await db.query(
    `SELECT id, acao, usuario_id, detalhes, criado_em FROM km_historico WHERE domicilio_id = $1 ORDER BY criado_em DESC LIMIT $2 OFFSET $3`,
    [domicilioId, l, o])).rows;
  return { historico: rows };
}

async function resumo(db) {
  const r = (await db.query(
    `SELECT d.microarea, count(*)::int AS domicilios,
            count(*) FILTER (WHERE d.lat IS NOT NULL)::int AS coletados,
            (SELECT count(*)::int FROM km_familia f JOIN km_domicilio d2 ON d2.id = f.domicilio_id
               WHERE NOT d2.excluido AND NOT f.excluido AND d2.microarea IS NOT DISTINCT FROM d.microarea) AS familias
     FROM km_domicilio d WHERE NOT d.excluido GROUP BY d.microarea ORDER BY d.microarea NULLS LAST`)).rows;
  const sem = (await db.query("SELECT count(*)::int AS n FROM km_cidadao WHERE domicilio_id IS NULL")).rows[0].n;
  return { microareas: r, cidadaos_sem_domicilio: sem };
}

async function changesDesde(db, desde, { limite = 500 } = {}) {
  const { limite: l } = validarPaginacao(limite, 0);
  const agora = (await db.query("SELECT now() AS t")).rows[0].t;
  const d = desde ? new Date(desde) : new Date(0);
  if (Number.isNaN(d.getTime())) throw new Error("Parâmetro 'desde' inválido.");
  const rows = (await db.query(`${SELECT_DOM} WHERE d.atualizado_em > $1 ORDER BY d.atualizado_em LIMIT $2`, [d, l])).rows;
  const proximo = rows.length ? rows[rows.length - 1].atualizado_em : null;
  return { servidor_agora: agora, domicilios: rows, tem_mais: rows.length >= l, proximo_desde: proximo };
}

async function excluirFamilia(db, domicilioId, familiaId, usuarioId) {
  return comTransacao(db, async (tx) => {
    const r = await tx.query("UPDATE km_familia SET excluido = true, atualizado_em = now() WHERE id = $1 AND domicilio_id = $2 AND NOT excluido", [familiaId, domicilioId]);
    if (!r.rowCount) throw new Error("Família não encontrada.");
    await registrarHistorico(tx, domicilioId, "familia_removida", { familia_id: familiaId }, usuarioId);
    return { ok: true };
  });
}

async function transferirFamilia(db, domicilioId, familiaId, paraId, usuarioId) {
  return comTransacao(db, async (tx) => {
    const alvo = (await tx.query("SELECT id FROM km_domicilio WHERE id = $1 AND NOT excluido", [paraId])).rows[0];
    if (!alvo) throw new Error("Domicílio de destino não encontrado.");
    const r = await tx.query("UPDATE km_familia SET domicilio_id = $2, atualizado_em = now() WHERE id = $1 AND domicilio_id = $3 AND NOT excluido", [familiaId, paraId, domicilioId]);
    if (!r.rowCount) throw new Error("Família não encontrada neste domicílio.");
    await registrarHistorico(tx, domicilioId, "familia_transferida", { familia_id: familiaId, para: paraId }, usuarioId);
    return { ok: true };
  });
}

async function restaurarDomicilio(db, id, usuarioId) {
  return comTransacao(db, async (tx) => {
    const r = await tx.query("UPDATE km_domicilio SET excluido = false, revisao = revisao + 1, atualizado_em = now() WHERE id = $1 AND excluido", [id]);
    if (!r.rowCount) throw new Error("Domicílio não encontrado ou já ativo.");
    await registrarHistorico(tx, id, "restaurado", {}, usuarioId);
    return { ok: true };
  });
}

// ── Exportação MyMaps ──────────────────────────────────────────────────────
const COLUNAS_MYMAPS = ["WKT", "nome", "Tipo Imovel", "Nº Prontuário Familiar", "Responsavel Familiar", "CPF", "Endereco", "Complemento", "Ponto de Referencia", "descrição"];

function csvCampo(v) {
  const s = v == null ? "" : String(v);
  return /[",\r\n;]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function fmtCpf(c) {
  const d = digitos(c);
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : "";
}

function enderecoTexto(d) {
  const rua = [d.tipo_logradouro, d.logradouro].filter(Boolean).join(" ");
  return [rua, d.numero].filter(Boolean).join(", ");
}

function linhasMyMaps(domicilios) {
  const out = [];
  for (const d of domicilios) {
    if (d.lat == null || d.lng == null) continue;
    const wkt = `POINT (${Number(d.lng)} ${Number(d.lat)})`;
    const end = enderecoTexto(d);
    const desc = [d.microarea ? `Microárea ${d.microarea}` : null, d.observacao].filter(Boolean).join(" | ");
    const familias = d.familias && d.familias.length ? d.familias : [null];
    for (const f of familias) {
      const resp = f && f.responsavel_nome;
      out.push([wkt, resp || end || "Domicílio", d.tipo_imovel, f && f.prontuario, resp, f && fmtCpf(f.responsavel_cpf), end, d.complemento, d.ponto_referencia, desc]);
    }
  }
  return out;
}

function csvMyMaps(domicilios) {
  const linhas = [COLUNAS_MYMAPS, ...linhasMyMaps(domicilios)];
  return linhas.map((l) => l.map(csvCampo).join(",")).join("\r\n") + "\r\n";
}

module.exports = {
  salvarDomicilio, obterDomicilio, listarDomicilios, listarMapa, listarMoradores, historico,
  resumo, changesDesde, excluirFamilia, transferirFamilia, restaurarDomicilio,
  csvMyMaps, linhasMyMaps, COLUNAS_MYMAPS, enderecoTexto, fmtCpf, validaCoord, comTransacao,
};
