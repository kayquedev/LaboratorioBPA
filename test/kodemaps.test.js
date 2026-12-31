"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { PGlite } = require("@electric-sql/pglite");

const parser = require("../public/mapa_territorio/js/parserCsvGenerico.js");
const { importaTerritorio, importaVinculados } = require("../lib/kodemaps/importador");
const { parseEnderecoVinculados, chaveDomicilio } = require("../lib/kodemaps/endereco");
const repo = require("../lib/kodemaps/repo");

const DOCS = "D:/Documentos/KODE/kode-maps/docs";
const temDocs = fs.existsSync(DOCS);

function lerCsv(nome) {
  const buf = fs.readFileSync(path.join(DOCS, nome));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return parser.parseCsv(parser.decodeArrayBuffer(ab));
}

async function novoBanco() {
  const pg = new PGlite();
  const schema = fs.readFileSync(path.join(__dirname, "../db/schema.sql"), "utf8");
  await pg.exec(schema);
  return { query: async (t, p) => { const r = await pg.query(t, p); return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length }; } };
}

test("parseEnderecoVinculados: com e sem complemento", () => {
  const a = parseEnderecoVinculados("Praça JK, 400. CASA FUNDOS - CENTRO, Brasília - DF | 35544-000");
  assert.deepEqual(
    [a.tipo_logradouro, a.logradouro, a.numero, a.complemento, a.bairro, a.cidade, a.uf, a.cep],
    ["Praça", "JK", "400", "CASA FUNDOS", "CENTRO", "Brasília", "DF", "35544000"]
  );
  const b = parseEnderecoVinculados("Praça JK, 300. CENTRO, Brasília - DF | 35544-000");
  assert.equal(b.complemento, null);
  assert.equal(b.bairro, "CENTRO");
  assert.equal(parseEnderecoVinculados("-"), null);
});

test("a chave bate entre Território e Vinculados", () => {
  const t = chaveDomicilio({ tipo_logradouro: "PRAÇA", logradouro: "JK", numero: "400", complemento: "CASA FUNDOS" });
  const v = parseEnderecoVinculados("Praça JK, 400. CASA FUNDOS - CENTRO, Brasília - DF | 35544-000").chave;
  assert.equal(t, v);
});

test("importa Território + Vinculados, liga, coleta GPS e exporta MyMaps", { skip: !temDocs }, async () => {
  const db = await novoBanco();
  const t1 = lerCsv("TERRITORIO (1).csv");
  const t2 = lerCsv("TERRITORIO (2).csv");
  assert.equal(t1.erro, null);

  const r1 = await importaTerritorio(db, t1.filtros, t1.linhas);
  assert.equal(r1.microarea, "04");
  const r2 = await importaTerritorio(db, t2.filtros, t2.linhas);
  assert.equal(r2.microarea, "03");

  const v = lerCsv("VINCULADOS.csv");
  const rv = await importaVinculados(db, v.linhas);
  assert.ok(rv.cidadaos > 10);
  assert.ok(rv.ligados > 0);

  // Reimportar não duplica nem apaga GPS.
  const { domicilios } = await repo.listarDomicilios(db, { microarea: "04" });
  const dom = domicilios.find((d) => d.numero === "150");
  assert.ok(dom, "Praça JK 150 deve existir");
  assert.equal(dom.familias.length, 1);
  assert.equal(dom.familias[0].responsavel_nome, "DIEGO MATHEUS TEIXEIRA FARIAS");
  assert.equal(dom.familias[0].responsavel_cpf, "86854266009");
  assert.equal(dom.moradores, 2);

  await repo.salvarDomicilio(db, { id: dom.id, lat: -19.9781, lng: -44.8726, tipo_imovel: "DPO", ponto_referencia: "Ao lado da praça" }, { origem: "app" });
  const antes = (await repo.listarDomicilios(db, {})).total;
  await importaTerritorio(db, t1.filtros, t1.linhas);
  const depois = await repo.listarDomicilios(db, {});
  assert.equal(depois.total, antes);
  const igual = depois.domicilios.find((d) => d.id === dom.id);
  assert.equal(igual.lat, -19.9781);
  assert.equal(igual.tipo_imovel, "DPO");

  const csv = repo.csvMyMaps(depois.domicilios);
  const linhas = csv.trim().split("\r\n");
  assert.equal(linhas[0], "WKT,nome,Tipo Imovel,Nº Prontuário Familiar,Responsavel Familiar,CPF,Endereco,Complemento,Ponto de Referencia,descrição");
  assert.equal(linhas.length, 2);
  assert.match(linhas[1], /^POINT \(-44\.8726 -19\.9781\),DIEGO MATHEUS TEIXEIRA FARIAS,DPO,,DIEGO MATHEUS TEIXEIRA FARIAS,868\.542\.660-09,"?PRAÇA JK, 150"?,,Ao lado/);

  // Domicílio recusado fica marcado e sem família.
  const todos = depois.domicilios;
  const recusado = todos.find((d) => d.numero === "360");
  assert.match(recusado.observacao, /RECUSADO/);
  assert.equal(recusado.familias.length, 0);
});

test("domicílio rural criado no app (sem endereço padronizado) e sync incremental", async () => {
  const db = await novoBanco();
  const id = "11111111-1111-4111-8111-111111111111";
  await repo.salvarDomicilio(db, {
    id, tipo_imovel: "DPO", ponto_referencia: "Após entrada Jacaré, 2ª fazenda", logradouro: "Fazenda Bom Sucesso",
    lat: -19.97, lng: -44.88, familias: [{ responsavel_nome: "Antonio Celso", responsavel_cpf: "529.982.247-25", prontuario: "207" }],
  }, { origem: "app" });
  const s1 = await repo.changesDesde(db, null);
  assert.equal(s1.domicilios.length, 1);
  assert.equal(s1.domicilios[0].origem, "app");
  const s2 = await repo.changesDesde(db, s1.servidor_agora);
  assert.equal(s2.domicilios.length, 0);
  await assert.rejects(() => repo.salvarDomicilio(db, { id, tipo_imovel: "XYZ" }, { origem: "app" }), /inválido/);
  await assert.rejects(() => repo.salvarDomicilio(db, { logradouro: "x", lat: 999, lng: 0 }, { origem: "app" }), /Coordenada/);
});

test("par de coordenadas incompleto é rejeitado e só lat usa a lng existente", async () => {
  const db = await novoBanco();
  const id = "22222222-2222-4222-8222-222222222222";
  await repo.salvarDomicilio(db, { id, logradouro: "Rua Teste" }, { origem: "app" });
  await assert.rejects(() => repo.salvarDomicilio(db, { id, lat: -19.96 }, { origem: "app" }), /incompleta/);
  await repo.salvarDomicilio(db, { id, lat: -19.97, lng: -44.88 }, { origem: "app" });
  const r = await repo.salvarDomicilio(db, { id, lat: -19.96 }, { origem: "app" }); // usa lng existente
  assert.equal(r.revisao, 3);
  const d = await repo.obterDomicilio(db, id);
  assert.equal(d.lat, -19.96);
  assert.equal(d.lng, -44.88);
  assert.equal(d.revisao, 3);
});

test("conflito por revisão e idempotência por operação", async () => {
  const db = await novoBanco();
  const id = "33333333-3333-4333-8333-333333333333";
  await repo.salvarDomicilio(db, { id, logradouro: "Rua Conflito", lat: -19.97, lng: -44.88 }, { origem: "app" });
  await repo.salvarDomicilio(db, { id, tipo_imovel: "DPO" }, { origem: "painel" }); // revisao 2
  await assert.rejects(
    () => repo.salvarDomicilio(db, { id, tipo_imovel: "VAGO" }, { origem: "app", baseRevisao: 1 }),
    (e) => e.conflito === true && e.servidor.revisao === 2
  );
  const a = await repo.salvarDomicilio(db, { id, observacao: "timeout" }, { origem: "app", operacaoId: "op-1" });
  const b = await repo.salvarDomicilio(db, { id, observacao: "timeout" }, { origem: "app", operacaoId: "op-1" });
  assert.deepEqual(a, b);
  assert.equal((await repo.obterDomicilio(db, id)).revisao, a.revisao);
});

test("filtros combináveis, mapa e paginação validada", async () => {
  const db = await novoBanco();
  const base = { lat: -19.97, lng: -44.88, tipo_imovel: "DPO" };
  await repo.salvarDomicilio(db, { id: "44444444-4444-4444-8444-444444444444", microarea: "04", logradouro: "Rua Alfa", numero: "10", bairro: "CENTRO", ...base, familias: [{ responsavel_nome: "Maria Alfa", responsavel_cpf: "52998224725", prontuario: "101" }] }, { origem: "app" });
  await repo.salvarDomicilio(db, { id: "55555555-5555-5555-8555-555555555555", microarea: "03", logradouro: "Rua Beta", numero: "20", bairro: "JARDIM", ...base, tipo_imovel: "VAGO" }, { origem: "app" });
  assert.equal((await repo.listarDomicilios(db, { tipo_imovel: "DPO" })).total, 1);
  assert.equal((await repo.listarDomicilios(db, { bairro: "centro" })).total, 1);
  assert.equal((await repo.listarDomicilios(db, { doc: "52998224725" })).total, 1);
  assert.equal((await repo.listarDomicilios(db, { prontuario: "101" })).total, 1);
  assert.equal((await repo.listarDomicilios(db, { numero: "20" })).total, 1);
  assert.equal((await repo.listarDomicilios(db, { com_familia: true })).total, 1);
  assert.equal((await repo.listarDomicilios(db, { sem_familia: true })).total, 1);
  assert.equal((await repo.listarMapa(db, { microarea: "04" })).pontos.length, 1);
  assert.equal((await repo.listarMapa(db, {})).pontos.length, 2);
  await assert.rejects(() => repo.listarDomicilios(db, { limite: 0 }), /Limite/);
  await assert.rejects(() => repo.listarDomicilios(db, { deslocamento: -1 }), /Deslocamento/);
  await assert.rejects(() => repo.listarDomicilios(db, { limite: 1.5 }), /Limite/);
});

test("família: remover, transferir e restaurar domicílio", async () => {
  const db = await novoBanco();
  const a = "66666666-6666-4666-8666-666666666666";
  const b = "77777777-7777-4777-8777-777777777777";
  await repo.salvarDomicilio(db, { id: a, logradouro: "Rua A", familias: [{ responsavel_nome: "Resp A", responsavel_cpf: "52998224725", prontuario: "1" }] }, { origem: "app" });
  await repo.salvarDomicilio(db, { id: b, logradouro: "Rua B" }, { origem: "app" });
  const fam = (await repo.obterDomicilio(db, a)).familias[0];
  assert.ok(fam.id);
  await repo.transferirFamilia(db, a, fam.id, b, 1);
  assert.equal((await repo.obterDomicilio(db, a)).familias.length, 0);
  assert.equal((await repo.obterDomicilio(db, b)).familias.length, 1);
  await repo.excluirFamilia(db, b, fam.id, 1);
  assert.equal((await repo.obterDomicilio(db, b)).familias.length, 0);
  await repo.salvarDomicilio(db, { id: b, excluido: true }, { origem: "painel", forcar: true });
  assert.equal((await repo.listarDomicilios(db, {})).total, 1);
  await repo.restaurarDomicilio(db, b, 1);
  assert.equal((await repo.listarDomicilios(db, {})).total, 2);
  const h = await repo.historico(db, b);
  assert.ok(h.historico.some((x) => x.acao === "restaurado"));
});

test("changesDesde pagina com tem_mais e proximo_desde", async () => {
  const db = await novoBanco();
  for (let i = 0; i < 3; i++) {
    await repo.salvarDomicilio(db, { id: `88888888-8888-4888-8888-88888888888${i}`, logradouro: `Rua ${i}` }, { origem: "app" });
  }
  const p1 = await repo.changesDesde(db, null, { limite: 2 });
  assert.equal(p1.domicilios.length, 2);
  assert.equal(p1.tem_mais, true);
  const p2 = await repo.changesDesde(db, p1.proximo_desde, { limite: 2 });
  assert.equal(p2.domicilios.length, 1);
  assert.equal(p2.tem_mais, false);
});
