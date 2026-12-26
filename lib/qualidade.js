"use strict";

// Validação pura do Qualidade BPA (sem acesso a banco).
// As funções validar* devolvem o valor normalizado (só dígitos) ou null
// quando inválido. validarCbo devolve null também quando ausente.

function digitos(valor) {
  return String(valor ?? "").replace(/\D/g, "");
}

function validarCnes(valor) {
  const d = digitos(valor);
  return d.length === 7 ? d : null;
}

function validarSigtap(valor) {
  const d = digitos(valor);
  return d.length === 10 ? d : null;
}

function validarCbo(valor) {
  if (valor === null || valor === undefined || String(valor).trim() === "") return null;
  const d = digitos(valor);
  return d.length === 6 ? d : null;
}

function validarMinQuantidade(valor, padrao) {
  if (valor === undefined || valor === null || valor === "") return padrao;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 0) throw new Error("min_quantidade deve ser um inteiro maior ou igual a zero.");
  return n;
}

// Normaliza um setor vindo da borda (POST /setores, PUT /setores/:id,
// POST /configurar). Lança Error com mensagem pronta para { error }.
// Retorna { nome, min_quantidade, procedimentos: [{ sigtap, cbo, min_quantidade }] }.
function normalizarSetor(entrada) {
  const corpo = entrada && typeof entrada === "object" ? entrada : {};
  const nome = typeof corpo.nome === "string" ? corpo.nome.trim() : "";
  if (!nome) throw new Error("Informe o nome do setor.");
  const min_quantidade = validarMinQuantidade(corpo.min_quantidade, 1);

  const brutos = corpo.procedimentos;
  if (!Array.isArray(brutos)) throw new Error("procedimentos deve ser uma lista.");
  const procedimentos = [];
  const vistos = new Set();
  for (const p of brutos) {
    const item = p && typeof p === "object" ? p : {};
    const sigtap = validarSigtap(item.sigtap);
    if (!sigtap) throw new Error("Cada procedimento precisa de um SIGTAP com 10 dígitos.");
    const cbo = validarCbo(item.cbo);
    if (item.cbo !== null && item.cbo !== undefined && String(item.cbo).trim() !== "" && !cbo) {
      throw new Error("CBO deve ter 6 dígitos ou ser omitido.");
    }
    const chave = `${sigtap}|${cbo || ""}`;
    if (vistos.has(chave)) throw new Error("Procedimento duplicado no setor.");
    vistos.add(chave);
    procedimentos.push({
      sigtap,
      cbo,
      min_quantidade: validarMinQuantidade(item.min_quantidade, null),
    });
  }
  return { nome, min_quantidade, procedimentos };
}

module.exports = { validarCnes, validarSigtap, validarCbo, normalizarSetor };
