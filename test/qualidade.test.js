"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { validarCnes, validarSigtap, validarCbo, normalizarSetor, normalizarUnidades } = require("../lib/qualidade");

test("validarCnes aceita 7 dígitos e rejeita outros tamanhos", () => {
  assert.equal(validarCnes("1234567"), "1234567");
  assert.equal(validarCnes("123456"), null);
  assert.equal(validarCnes("12345678"), null);
  assert.equal(validarCnes(""), null);
  assert.equal(validarCnes(null), null);
});

test("validarSigtap aceita 10 dígitos e rejeita outros tamanhos", () => {
  assert.equal(validarSigtap("0101010101"), "0101010101");
  assert.equal(validarSigtap("010101010"), null);
  assert.equal(validarSigtap("01010101011"), null);
  assert.equal(validarSigtap(undefined), null);
});

test("validarCbo aceita 6 dígitos, null quando ausente e rejeita outros tamanhos", () => {
  assert.equal(validarCbo("123456"), "123456");
  assert.equal(validarCbo(null), null);
  assert.equal(validarCbo(undefined), null);
  assert.equal(validarCbo(""), null);
  assert.equal(validarCbo("12345"), null);
  assert.equal(validarCbo("1234567"), null);
});

test("normalizarSetor normaliza nome, min_quantidade e procedimentos", () => {
  const setor = normalizarSetor({
    nome: "  UBS Central  ",
    min_quantidade: 2,
    procedimentos: [
      { sigtap: "0101010101", cbo: "123456", min_quantidade: 3 },
      { sigtap: "0202020202" },
    ],
  });
  assert.deepEqual(setor, {
    nome: "UBS Central",
    min_quantidade: 2,
    procedimentos: [
      { sigtap: "0101010101", cbo: "123456", min_quantidade: 3 },
      { sigtap: "0202020202", cbo: null, min_quantidade: null },
    ],
  });
});

test("normalizarSetor usa min_quantidade 1 por padrão e aceita lista vazia", () => {
  assert.deepEqual(normalizarSetor({ nome: "Setor", procedimentos: [] }), {
    nome: "Setor",
    min_quantidade: 1,
    procedimentos: [],
  });
});

test("normalizarUnidades normaliza CNES e nome e rejeita duplicados", () => {
  assert.deepEqual(normalizarUnidades([{ cnes: "1234567", nome: "  UBS Central  " }]), [
    { cnes: "1234567", nome: "UBS Central" },
  ]);
  assert.deepEqual(normalizarUnidades([]), []);
  assert.throws(() => normalizarUnidades("x"), /lista/);
  assert.throws(() => normalizarUnidades([{ cnes: "123", nome: "UBS" }]), /7 dígitos/);
  assert.throws(() => normalizarUnidades([{ cnes: "1234567", nome: " " }]), /nome/);
  assert.throws(
    () => normalizarUnidades([{ cnes: "1234567", nome: "A" }, { cnes: "1234567", nome: "B" }]),
    /duplicado/
  );
});

test("normalizarSetor rejeita nome vazio, procedimentos ausentes e valores inválidos", () => {
  assert.throws(() => normalizarSetor({ nome: "  ", procedimentos: [] }), /nome/);
  assert.throws(() => normalizarSetor({ nome: "Setor" }), /procedimentos/);
  assert.throws(() => normalizarSetor({ nome: "Setor", min_quantidade: -1, procedimentos: [] }), /min_quantidade/);
  assert.throws(() => normalizarSetor({ nome: "Setor", min_quantidade: 1.5, procedimentos: [] }), /min_quantidade/);
  assert.throws(
    () => normalizarSetor({ nome: "Setor", procedimentos: [{ sigtap: "123" }] }),
    /SIGTAP/
  );
  assert.throws(
    () => normalizarSetor({ nome: "Setor", procedimentos: [{ sigtap: "0101010101", cbo: "123" }] }),
    /CBO/
  );
  assert.throws(
    () =>
      normalizarSetor({
        nome: "Setor",
        procedimentos: [
          { sigtap: "0101010101", cbo: "123456" },
          { sigtap: "0101010101", cbo: "123456" },
        ],
      }),
    /duplicado/
  );
});
