(function () {
  "use strict";
  var config = null; // {municipio, plano, status, qb_configurado, unidades, setores}
  var unidadesEl, setoresEl, msgEl, municipioEl;

  function esc(s) { return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function setMsg(type, text) { if (!msgEl) return; msgEl.className = "msg show " + type; msgEl.textContent = text; }
  function clearMsg() { if (msgEl) { msgEl.className = "msg"; msgEl.textContent = ""; } }

  function unidadeRow(u) {
    var d = document.createElement("div"); d.className = "cfg-row";
    d.innerHTML = '<input class="cfg-cnes" inputmode="numeric" maxlength="7" placeholder="CNES (7 dígitos)" value="' + esc(u && u.cnes) + '">' +
      '<input class="cfg-nome" placeholder="Nome da unidade" value="' + esc(u && u.nome) + '">' +
      '<button type="button" class="btn btn-ghost-dark cfg-remove">✕</button>';
    d.querySelector(".cfg-remove").addEventListener("click", function () { d.remove(); });
    return d;
  }
  function procRow(p) {
    var d = document.createElement("div"); d.className = "cfg-row";
    d.innerHTML = '<input class="cfg-sigtap" inputmode="numeric" maxlength="10" placeholder="SIGTAP (10 dígitos)" value="' + esc(p && p.sigtap) + '">' +
      '<input class="cfg-cbo" inputmode="numeric" maxlength="6" placeholder="CBO (opcional)" value="' + esc(p && p.cbo) + '">' +
      '<input class="cfg-min" type="number" min="1" placeholder="Mín." value="' + esc(p && p.min_quantidade != null ? p.min_quantidade : "") + '">' +
      '<button type="button" class="btn btn-ghost-dark cfg-remove">✕</button>';
    d.querySelector(".cfg-remove").addEventListener("click", function () { d.remove(); });
    return d;
  }
  function setorBlock(s) {
    var d = document.createElement("div"); d.className = "cfg-setor";
    d.innerHTML = '<div class="cfg-setor-head"><input class="cfg-setor-nome" placeholder="Nome do setor (ex.: Pronto Atendimento)">' +
      '<input class="cfg-setor-min" type="number" min="1" placeholder="Mín. geral" value="1">' +
      '<button type="button" class="btn btn-ghost-dark cfg-setor-remove">✕ Remover setor</button></div>' +
      '<div class="cfg-procs"></div><button type="button" class="btn btn-ghost-dark cfg-add-proc">+ Procedimento</button>';
    if (s) {
      d.querySelector(".cfg-setor-nome").value = s.nome || "";
      if (s.min_quantidade) d.querySelector(".cfg-setor-min").value = s.min_quantidade;
      (s.procedimentos || []).forEach(function (p) { d.querySelector(".cfg-procs").appendChild(procRow(p)); });
    }
    d.querySelector(".cfg-setor-remove").addEventListener("click", function () { d.remove(); });
    d.querySelector(".cfg-add-proc").addEventListener("click", function () { d.querySelector(".cfg-procs").appendChild(procRow(null)); });
    return d;
  }

  function render() {
    if (!unidadesEl) return;
    unidadesEl.innerHTML = ""; setoresEl.innerHTML = "";
    (config && config.unidades || []).forEach(function (u) { unidadesEl.appendChild(unidadeRow(u)); });
    if (!unidadesEl.children.length) unidadesEl.appendChild(unidadeRow(null));
    (config && config.setores || []).forEach(function (s) { setoresEl.appendChild(setorBlock(s)); });
    if (!setoresEl.children.length) setoresEl.appendChild(setorBlock(null));
    if (municipioEl) municipioEl.value = (config && config.municipio) || "";
  }

  function coletar() {
    var unidades = Array.prototype.map.call(unidadesEl.querySelectorAll(".cfg-row"), function (r) {
      return { cnes: r.querySelector(".cfg-cnes").value.replace(/\D/g, ""), nome: r.querySelector(".cfg-nome").value.trim() };
    }).filter(function (u) { return u.cnes || u.nome; });
    var setores = Array.prototype.map.call(setoresEl.querySelectorAll(".cfg-setor"), function (b) {
      var procs = Array.prototype.map.call(b.querySelectorAll(".cfg-procs .cfg-row"), function (r) {
        return { sigtap: r.querySelector(".cfg-sigtap").value.replace(/\D/g, ""), cbo: r.querySelector(".cfg-cbo").value.replace(/\D/g, "") || null, min_quantidade: r.querySelector(".cfg-min").value ? parseInt(r.querySelector(".cfg-min").value, 10) : null };
      }).filter(function (p) { return p.sigtap; });
      return { nome: b.querySelector(".cfg-setor-nome").value.trim(), min_quantidade: parseInt(b.querySelector(".cfg-setor-min").value, 10) || 1, procedimentos: procs };
    }).filter(function (s) { return s.nome; });
    return { municipio: municipioEl ? municipioEl.value.trim() : "", unidades: unidades, setores: setores };
  }

  function showConfig() {
    document.getElementById("viewConfig").classList.remove("hidden");
    document.getElementById("viewUpload").classList.add("hidden");
    document.getElementById("viewDashboard").classList.add("hidden");
    document.getElementById("viewDrilldown").classList.add("hidden");
    var skip = document.getElementById("btnSkipConfig");
    if (skip) skip.classList.toggle("hidden", !!(config && config.qb_configurado));
  }
  function showUpload() {
    document.getElementById("viewConfig").classList.add("hidden");
    document.getElementById("viewUpload").classList.remove("hidden");
  }

  async function carregar() {
    try {
      var res = await fetch("/api/qualidade/config", { credentials: "include" });
      if (!res.ok) return null;
      config = await res.json();
      // Primeiro acesso sem configuração própria: pré-preenche com o padrão global do admin.
      if (!config.qb_configurado && !config.unidades.length && !config.setores.length) {
        try {
          var pr = await fetch("/api/qualidade/padrao", { credentials: "include" });
          if (pr.ok) {
            var padrao = await pr.json();
            if (padrao.unidades.length || padrao.setores.length) {
              config.unidades = padrao.unidades;
              config.setores = padrao.setores;
            }
          }
        } catch (e) { /* padrão é opcional */ }
      }
      render();
      return config;
    } catch (e) { return null; }
  }

  async function salvar() {
    var dados = coletar();
    if (!dados.unidades.length && !dados.setores.length) { setMsg("error", "Adicione ao menos uma unidade ou um setor esperado."); return; }
    var btn = document.getElementById("btnSaveConfig"); btn.disabled = true;
    try {
      var res = await fetch("/api/qualidade/configurar", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify(dados) });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) { setMsg("error", data.error || "Não foi possível salvar."); return; }
      await carregar();
      setMsg("ok", "Configuração salva.");
      window.setTimeout(showUpload, 400);
    } catch (e) { setMsg("error", "Falha de conexão. Tente novamente."); }
    finally { btn.disabled = false; }
  }

  function init() {
    unidadesEl = document.getElementById("cfgUnidades");
    setoresEl = document.getElementById("cfgSetores");
    msgEl = document.getElementById("configMsg");
    municipioEl = document.getElementById("cfgMunicipio");
    if (!unidadesEl) return;
    document.getElementById("btnAddUnidade").addEventListener("click", function () { unidadesEl.appendChild(unidadeRow(null)); });
    document.getElementById("btnAddSetor").addEventListener("click", function () { setoresEl.appendChild(setorBlock(null)); });
    document.getElementById("btnSaveConfig").addEventListener("click", salvar);
    var skip = document.getElementById("btnSkipConfig");
    if (skip) skip.addEventListener("click", showUpload);
    var btnCfg = document.getElementById("btnConfig");
    if (btnCfg) btnCfg.addEventListener("click", function () { render(); showConfig(); });
    carregar().then(function (c) { if (c && !c.qb_configurado) showConfig(); });
  }

  window.QualidadeConfig = {
    carregar: carregar,
    getSetoresEsperados: function () { return (config && config.setores) || []; },
    getUnidades: function () { return (config && config.unidades) || []; },
    getConfig: function () { return config; }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
