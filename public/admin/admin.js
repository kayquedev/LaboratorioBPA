(function () {
  "use strict";

  let modules = [];
  let editingId = null;

  const form = document.getElementById("userForm");
  const userId = document.getElementById("userId");
  const fName = document.getElementById("fName");
  const fEmail = document.getElementById("fEmail");
  const fCpf = document.getElementById("fCpf");
  const fSenha = document.getElementById("fSenha");
  const fIsAdmin = document.getElementById("fIsAdmin");
  const modulesCheck = document.getElementById("modulesCheck");
  const formMsg = document.getElementById("formMsg");
  const formTitle = document.getElementById("formTitle");
  const btnSubmit = document.getElementById("btnSubmit");
  const btnCancel = document.getElementById("btnCancel");
  const usersBody = document.getElementById("usersBody");

  fCpf.addEventListener("input", () => { fCpf.value = fCpf.value.replace(/\D/g, "").slice(0, 11); });

  function setMsg(type, text) {
    formMsg.className = "msg show " + type;
    formMsg.textContent = text;
  }
  function clearMsg() {
    formMsg.className = "msg";
    formMsg.textContent = "";
  }
  function escapeHtml(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function renderModulesCheck(selectedSlugs) {
    selectedSlugs = selectedSlugs || [];
    modulesCheck.innerHTML = "";
    modules.forEach((m) => {
      const id = "modChk_" + m.slug;
      const wrap = document.createElement("label");
      wrap.innerHTML =
        '<input type="checkbox" value="' + m.slug + '" id="' + id + '" ' +
        (selectedSlugs.includes(m.slug) ? "checked" : "") + "> " + escapeHtml(m.name);
      modulesCheck.appendChild(wrap);
    });
  }

  function getSelectedModules() {
    return Array.from(modulesCheck.querySelectorAll("input[type=checkbox]:checked")).map((c) => c.value);
  }

  function enterEditMode(user) {
    editingId = user.id;
    userId.value = user.id;
    fName.value = user.name;
    fEmail.value = user.email || "";
    fCpf.value = user.cpf;
    fSenha.value = "";
    fSenha.placeholder = "Deixe em branco para manter a senha atual";
    fIsAdmin.checked = user.isAdmin;
    renderModulesCheck(user.modules);
    formTitle.innerHTML = '<span id="formIcon">✎</span> Editando: ' + escapeHtml(user.name);
    btnSubmit.textContent = "Salvar alterações";
    btnCancel.classList.remove("hidden");
    clearMsg();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetForm() {
    editingId = null;
    form.reset();
    userId.value = "";
    fSenha.placeholder = "";
    renderModulesCheck([]);
    formTitle.innerHTML = '<span id="formIcon">＋</span> Cadastrar usuário';
    btnSubmit.textContent = "Cadastrar usuário";
    btnCancel.classList.add("hidden");
    clearMsg();
  }

  function renderUsers(users) {
    usersBody.innerHTML = "";
    if (!users.length) {
      usersBody.innerHTML = '<tr><td colspan="4" style="color:var(--cinza-600);">Nenhum usuário cadastrado.</td></tr>';
      return;
    }
    users.forEach((u) => {
      const tr = document.createElement("tr");
      const modBadges = u.modules.length
        ? u.modules.map((slug) => {
            const mod = modules.find((m) => m.slug === slug);
            return '<span class="badge">' + escapeHtml(mod ? mod.name : slug) + "</span>";
          }).join("")
        : "—";
      const online = (u.lastSeenAt || u.last_seen_at) && (Date.now() - new Date(u.lastSeenAt || u.last_seen_at).getTime() < 5 * 60 * 1000);
      const statusSel = '<select data-status="' + u.id + '">' + ["ativo", "pendente", "inativo"].map(function (s) {
        return '<option value="' + s + '"' + (u.status === s ? " selected" : "") + '>' + s + "</option>";
      }).join("") + "</select>";
      const planoSel = '<select data-plano="' + u.id + '">' + ["gratuito", "mensal", "anual"].map(function (p) {
        return '<option value="' + p + '"' + (u.plano === p ? " selected" : "") + '>' + p + "</option>";
      }).join("");
      const badge = u.isSuper ? ' <span class="badge">super</span>' : (u.isAdmin ? ' <span class="badge">admin</span>' : "");
      const delBtn = u.isSuper ? "" : '<button data-action="del" class="danger">Excluir</button>';
      const qbBtn = (u.modules.includes("qualidade_bpa") && u.modules.includes("correcao_bpa"))
        ? '<button data-action="qb">Qualidade BPA</button>' : "";
      tr.innerHTML =
        "<td>" + escapeHtml(u.name) + badge + (u.municipio ? '<br><small>' + escapeHtml(u.municipio) + "</small>" : "") + "</td>" +
        "<td>" + escapeHtml(u.cpf) + "</td>" +
        "<td>" + modBadges + "</td>" +
        "<td>" + statusSel + " " + planoSel + "</td>" +
        "<td>" + (online ? '<span class="badge">● online</span>' : '<span style="color:var(--cinza-600)">offline</span>') + "</td>" +
        '<td class="row-actions"><button data-action="edit">Editar</button>' + qbBtn + delBtn + "</td>";
      tr.querySelector('[data-action="edit"]').addEventListener("click", () => enterEditMode(u));
      const qb = tr.querySelector('[data-action="qb"]');
      if (qb) qb.addEventListener("click", () => openUserEditor(u));
      const del = tr.querySelector('[data-action="del"]');
      if (del) del.addEventListener("click", () => deleteUser(u));
      tr.querySelector("[data-status]").addEventListener("change", async (e) => {
        const res = await fetch("/api/admin/users/" + u.id + "/status", { method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ status: e.target.value }) });
        if (res.ok) renderUsers((await res.json()).users);
      });
      tr.querySelector("[data-plano]").addEventListener("change", async (e) => {
        const res = await fetch("/api/admin/users/" + u.id + "/plano", { method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ plano: e.target.value }) });
        if (res.ok) renderUsers((await res.json()).users);
      });
      usersBody.appendChild(tr);
    });
  }

  async function loadAll() {
    const [modRes, userRes] = await Promise.all([
      fetch("/api/admin/modules", { credentials: "include" }),
      fetch("/api/admin/users", { credentials: "include" }),
    ]);
    modules = await modRes.json();
    const users = await userRes.json();
    if (!editingId) renderModulesCheck([]);
    renderUsers(users);
  }

  async function deleteUser(u) {
    if (!confirm('Remover o usuário "' + u.name + '"?')) return;
    const res = await fetch("/api/admin/users/" + u.id, { method: "DELETE", credentials: "include" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { alert(data.error || "Não foi possível remover."); return; }
    if (editingId === u.id) resetForm();
    renderUsers(data.users);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMsg();

    const payload = {
      name: fName.value.trim(),
      email: fEmail.value.trim(),
      cpf: fCpf.value.trim(),
      senha: fSenha.value,
      isAdmin: fIsAdmin.checked,
      modules: getSelectedModules(),
    };

    if (!payload.name || payload.cpf.length !== 11 || (!editingId && !payload.senha)) {
      setMsg("error", "Confira nome, CPF (11 dígitos)" + (!editingId ? " e senha." : "."));
      return;
    }

    const url = editingId ? "/api/admin/users/" + editingId : "/api/admin/users";
    const method = editingId ? "PUT" : "POST";

    btnSubmit.disabled = true;
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) { setMsg("error", data.error || "Não foi possível salvar."); return; }
      renderUsers(data.users);
      const wasEditing = !!editingId;
      resetForm();
      setMsg("ok", wasEditing ? "Usuário atualizado com sucesso." : "Usuário cadastrado com sucesso.");
    } finally {
      btnSubmit.disabled = false;
    }
  });

  btnCancel.addEventListener("click", resetForm);

  // ── Qualidade BPA: padrão global + editor por usuário ──
  let editingQbUserId = null;

  function qbUnidadeRow(u) {
    const d = document.createElement("div"); d.className = "cfg-row";
    d.innerHTML = '<input class="cfg-cnes" inputmode="numeric" maxlength="7" placeholder="CNES (7 dígitos)" value="' + escapeHtml(u && u.cnes) + '">' +
      '<input class="cfg-nome" placeholder="Nome da unidade" value="' + escapeHtml(u && u.nome) + '">' +
      '<button type="button" class="btn btn-ghost btn-small cfg-remove">✕</button>';
    d.querySelector(".cfg-remove").addEventListener("click", () => d.remove());
    return d;
  }
  function qbProcRow(p) {
    const d = document.createElement("div"); d.className = "cfg-row";
    d.innerHTML = '<input class="cfg-sigtap" inputmode="numeric" maxlength="10" placeholder="SIGTAP (10 dígitos)" value="' + escapeHtml(p && p.sigtap) + '">' +
      '<input class="cfg-cbo" inputmode="numeric" maxlength="6" placeholder="CBO (opcional)" value="' + escapeHtml(p && p.cbo) + '">' +
      '<input class="cfg-min cfg-min" type="number" min="1" placeholder="Mín." value="' + escapeHtml(p && p.min_quantidade != null ? p.min_quantidade : "") + '">' +
      '<button type="button" class="btn btn-ghost btn-small cfg-remove">✕</button>';
    d.querySelector(".cfg-remove").addEventListener("click", () => d.remove());
    return d;
  }
  function qbSetorBlock(s) {
    const d = document.createElement("div"); d.className = "cfg-setor";
    d.innerHTML = '<div class="cfg-setor-head"><input class="cfg-setor-nome" placeholder="Nome do setor (ex.: Pronto Atendimento)">' +
      '<input class="cfg-setor-min" type="number" min="1" placeholder="Mín. geral" value="1">' +
      '<button type="button" class="btn btn-ghost btn-small cfg-setor-remove">✕ Remover setor</button></div>' +
      '<div class="cfg-procs"></div><button type="button" class="btn btn-ghost btn-small cfg-add-proc">+ Procedimento</button>';
    if (s) {
      d.querySelector(".cfg-setor-nome").value = s.nome || "";
      if (s.min_quantidade) d.querySelector(".cfg-setor-min").value = s.min_quantidade;
      (s.procedimentos || []).forEach((p) => d.querySelector(".cfg-procs").appendChild(qbProcRow(p)));
    }
    d.querySelector(".cfg-setor-remove").addEventListener("click", () => d.remove());
    d.querySelector(".cfg-add-proc").addEventListener("click", () => d.querySelector(".cfg-procs").appendChild(qbProcRow(null)));
    return d;
  }
  function qbRender(containerU, containerS, data) {
    containerU.innerHTML = ""; containerS.innerHTML = "";
    (data && data.unidades || []).forEach((u) => containerU.appendChild(qbUnidadeRow(u)));
    if (!containerU.children.length) containerU.appendChild(qbUnidadeRow(null));
    (data && data.setores || []).forEach((s) => containerS.appendChild(qbSetorBlock(s)));
    if (!containerS.children.length) containerS.appendChild(qbSetorBlock(null));
  }
  function qbColetar(containerU, containerS) {
    const unidades = Array.from(containerU.querySelectorAll(".cfg-row")).map((r) => ({
      cnes: r.querySelector(".cfg-cnes").value.replace(/\D/g, ""),
      nome: r.querySelector(".cfg-nome").value.trim(),
    })).filter((u) => u.cnes || u.nome);
    const setores = Array.from(containerS.querySelectorAll(".cfg-setor")).map((b) => ({
      nome: b.querySelector(".cfg-setor-nome").value.trim(),
      min_quantidade: Number(b.querySelector(".cfg-setor-min").value) || 1,
      procedimentos: Array.from(b.querySelectorAll(".cfg-procs .cfg-row")).map((r) => ({
        sigtap: r.querySelector(".cfg-sigtap").value.replace(/\D/g, ""),
        cbo: r.querySelector(".cfg-cbo").value.replace(/\D/g, "") || null,
        min_quantidade: r.querySelector(".cfg-min").value ? Number(r.querySelector(".cfg-min").value) : null,
      })).filter((p) => p.sigtap || p.cbo || p.min_quantidade),
    })).filter((s) => s.nome || s.procedimentos.length);
    return { unidades, setores };
  }
  function qbMsg(el, type, text) {
    if (!el) return;
    el.className = "msg show " + type; el.textContent = text;
  }

  const padraoU = document.getElementById("qbPadraoUnidades");
  const padraoS = document.getElementById("qbPadraoSetores");
  const padraoMsg = document.getElementById("qbPadraoMsg");
  const userEditor = document.getElementById("qbUserEditor");
  const userU = document.getElementById("qbUserUnidades");
  const userS = document.getElementById("qbUserSetores");
  const userMsg = document.getElementById("qbUserMsg");

  async function loadPadrao() {
    const res = await fetch("/api/admin/qualidade-bpa/padrao", { credentials: "include" });
    if (res.ok) qbRender(padraoU, padraoS, await res.json());
  }
  document.getElementById("btnAddPadraoUnidade").addEventListener("click", () => padraoU.appendChild(qbUnidadeRow(null)));
  document.getElementById("btnAddPadraoSetor").addEventListener("click", () => padraoS.appendChild(qbSetorBlock(null)));
  document.getElementById("btnSavePadrao").addEventListener("click", async () => {
    const res = await fetch("/api/admin/qualidade-bpa/padrao", {
      method: "PUT", headers: { "Content-Type": "application/json" }, credentials: "include",
      body: JSON.stringify(qbColetar(padraoU, padraoS)),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { qbMsg(padraoMsg, "error", data.error || "Não foi possível salvar o padrão."); return; }
    qbRender(padraoU, padraoS, data.padrao);
    qbMsg(padraoMsg, "ok", "Padrão global salvo. Novos usuários verão esses CNES e setores no primeiro acesso.");
  });

  async function openUserEditor(user) {
    editingQbUserId = user.id;
    document.getElementById("qbUserTitle").textContent = "Qualidade BPA · " + user.name;
    userEditor.classList.remove("hidden");
    userMsg.className = "msg"; userMsg.textContent = "";
    const res = await fetch("/api/admin/qualidade-bpa/usuarios/" + user.id, { credentials: "include" });
    if (!res.ok) { qbMsg(userMsg, "error", "Não foi possível carregar a configuração do usuário."); return; }
    qbRender(userU, userS, await res.json());
    userEditor.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  document.getElementById("btnAddUserUnidade").addEventListener("click", () => userU.appendChild(qbUnidadeRow(null)));
  document.getElementById("btnAddUserSetor").addEventListener("click", () => userS.appendChild(qbSetorBlock(null)));
  document.getElementById("btnCloseUserEditor").addEventListener("click", () => {
    userEditor.classList.add("hidden"); editingQbUserId = null;
  });
  document.getElementById("btnSaveUserConfig").addEventListener("click", async () => {
    if (!editingQbUserId) return;
    const res = await fetch("/api/admin/qualidade-bpa/usuarios/" + editingQbUserId, {
      method: "PUT", headers: { "Content-Type": "application/json" }, credentials: "include",
      body: JSON.stringify(qbColetar(userU, userS)),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { qbMsg(userMsg, "error", data.error || "Não foi possível salvar."); return; }
    qbRender(userU, userS, data.config);
    qbMsg(userMsg, "ok", "Configuração do usuário salva.");
  });
  document.getElementById("btnApplyPadrao").addEventListener("click", async () => {
    if (!editingQbUserId) return;
    const res = await fetch("/api/admin/qualidade-bpa/usuarios/" + editingQbUserId + "/aplicar-padrao", {
      method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { qbMsg(userMsg, "error", data.error || "Não foi possível aplicar o padrão."); return; }
    qbRender(userU, userS, data.config);
    qbMsg(userMsg, "ok", "Padrão global aplicado a este usuário.");
  });

  loadAll();
  loadPadrao();
})();
