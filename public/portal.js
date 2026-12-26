(function () {
  "use strict";

  // Remove o marcador de consulta vazio criado por submissões nativas antigas
  // do formulário de login, sem descartar parâmetros reais.
  if (window.location.pathname === "/" && !window.location.search && window.location.href.endsWith("?")) {
    window.history.replaceState(null, "", "/");
  }

  const ICONS = { laboratorio: "🧪", oftalmo: "👁", esus_pec: "🏥", qualidade_bpa: "📊", correcao_bpa: "🛠", bolsa_familia: "👪", siaps_indicadores: "📈", datasus_sia: "💰", acompanhamento_pec: "🏘", mapa_territorio: "🗺️", "kode-maps": "📍", declaracao_endereco: "📄", admin_siaps: "⚙️", kode_gestao_saude: "🩺", site_kode: "🌐", acompanha_site_kode: "📉", gestao_empresa_kode: "🏢", admin_kode_aps: "🏥", licitacoes: "📋", vacinas_pec_off: "💉", kode_endemias: "🦟" };
  // texto da tag de status pros módulos disponíveis - substitui o "Disponível"
  // genérico por uma etiqueta específica do que aquele módulo faz.
  const STATUS_TAGS = {
    siaps_indicadores: "INDICADORES",
    laboratorio: "BPA",
    bolsa_familia: "ACOMPANHAMENTO",
    qualidade_bpa: "FATURAMENTO",
    correcao_bpa: "FATURAMENTO",
    oftalmo: "FATURAMENTO",
    datasus_sia: "FATURAMENTO",
    acompanhamento_pec: "ACOMPANHAMENTO",
    mapa_territorio: "TERRITÓRIO",
    "kode-maps": "GEORREFERENCIAMENTO",
    declaracao_endereco: "DECLARAÇÃO",
    admin_siaps: "ADMIN",
    kode_gestao_saude: "GESTÃO",
    site_kode: "INSTITUCIONAL",
    acompanha_site_kode: "MÉTRICAS",
    gestao_empresa_kode: "CORPORATIVO",
    admin_kode_aps: "APS",
    licitacoes: "LICITAÇÕES",
    vacinas_pec_off: "VACINAÇÃO",
    kode_endemias: "ENDEMIAS",
  };
  // módulos que não são páginas internas nossas, e sim links pra fora - mesmo
  // cartão/mesma regra de acesso (status live + grant), só o destino muda.
  const EXTERNAL_URLS = {
    siaps_indicadores: "https://siaps.kodesaude.com.br/",
    declaracao_endereco: "https://github.com/kayquedev/ext-declaracao-esuspec",
    admin_siaps: "https://admin.siaps.kodesaude.com.br/",
    kode_gestao_saude: "https://gestao.kodesaude.com.br/entrar",
    site_kode: "https://www.kodesaude.com.br/",
    acompanha_site_kode: "https://kodesaude.com.br/admin/login",
    gestao_empresa_kode: "https://admin.kodesaude.com.br/login",
    admin_kode_aps: "https://aps.kodesaude.com.br/",
    licitacoes: "https://licitacoes.kayque.site/",
    vacinas_pec_off: "https://vacinas.kodesaude.com.br/",
    kode_endemias: "https://endemias.kodesaude.com.br/",
  };

  const loginView = document.getElementById("loginView");
  const modulesView = document.getElementById("modulesView");
  const sessionBar = document.getElementById("sessionBar");
  const sessionName = document.getElementById("sessionName");
  const adminLink = document.getElementById("adminLink");
  const btnLogout = document.getElementById("btnLogout");

  const loginForm = document.getElementById("loginForm");
  const loginCpf = document.getElementById("loginCpf");
  const loginSenha = document.getElementById("loginSenha");
  const loginMsg = document.getElementById("loginMsg");
  const btnLogin = document.getElementById("btnLogin");

  loginCpf.addEventListener("input", () => {
    loginCpf.value = loginCpf.value.replace(/\D/g, "").slice(0, 11);
  });

  function showError(text) {
    loginMsg.textContent = text;
    loginMsg.classList.add("show");
  }
  function clearError() {
    loginMsg.textContent = "";
    loginMsg.classList.remove("show");
  }

  // só mostra módulos (disponíveis ou "em breve") que o usuário tem
  // permissão de ver - nada de card desabilitado/"sem acesso" pra quem
  // não foi liberado.
  function renderModules(modules) {
    modulesView.innerHTML = "";
    const visiveis = modules.filter((m) => m.granted);

    if (!visiveis.length) {
      modulesView.innerHTML = '<p style="grid-column:1/-1;color:var(--text-dim);font-size:13.5px;">Nenhum módulo liberado para o seu usuário ainda — fale com o administrador.</p>';
      return;
    }

    visiveis.forEach((m) => {
      const clickable = m.status === "live";
      const externo = EXTERNAL_URLS[m.slug];
      const el = document.createElement(clickable ? "a" : "div");
      if (clickable) {
        el.href = externo || ("/" + m.slug + "/");
        if (externo) { el.target = "_blank"; el.rel = "noopener"; }
      }

      const statusClass = clickable ? "live" : "soon";
      const statusText = clickable ? (STATUS_TAGS[m.slug] || "Disponível") : "Em breve";

      el.className = "mod " + (clickable ? "active" : statusClass);
      el.innerHTML =
        '<div class="mod-icon">' + (ICONS[m.slug] || "📦") + "</div>" +
        "<h2>" + escapeHtml(m.name) + "</h2>" +
        "<p>" + escapeHtml(m.description || "") + "</p>" +
        '<div class="status ' + statusClass + '">' + statusText + "</div>";
      modulesView.appendChild(el);
    });
  }

  function escapeHtml(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function showApp(me) {
    loginView.classList.add("hidden");
    modulesView.classList.remove("hidden");
    sessionBar.classList.remove("hidden");
    sessionName.textContent = me.name;
    adminLink.classList.toggle("hidden", !me.isAdmin);
    renderModules(me.modules);
  }

  const registerView = document.getElementById("registerView");
  const registerForm = document.getElementById("registerForm");
  const regName = document.getElementById("regName");
  const regEmail = document.getElementById("regEmail");
  const regCpf = document.getElementById("regCpf");
  const regSenha = document.getElementById("regSenha");
  const regMunicipio = document.getElementById("regMunicipio");
  const registerMsg = document.getElementById("registerMsg");
  const btnRegister = document.getElementById("btnRegister");

  regCpf.addEventListener("input", () => { regCpf.value = regCpf.value.replace(/\D/g, "").slice(0, 11); });

  function showRegister() {
    loginView.classList.add("hidden");
    registerView.classList.remove("hidden");
    regName.focus();
  }
  function showLoginForm() {
    registerView.classList.add("hidden");
    loginView.classList.remove("hidden");
    loginCpf.focus();
  }
  document.getElementById("btnShowRegister").addEventListener("click", showRegister);
  document.getElementById("btnShowLogin").addEventListener("click", showLoginForm);

  registerForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    registerMsg.textContent = ""; registerMsg.classList.remove("show");
    const payload = { name: regName.value.trim(), email: regEmail.value.trim(), cpf: regCpf.value.trim(), senha: regSenha.value, municipio: regMunicipio.value.trim() };
    if (!payload.name || payload.cpf.length !== 11 || payload.senha.length < 6) {
      registerMsg.textContent = "Informe nome, CPF (11 dígitos) e senha com no mínimo 6 caracteres."; registerMsg.classList.add("show"); return;
    }
    btnRegister.disabled = true;
    try {
      const res = await fetch("/api/register", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify(payload) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { registerMsg.textContent = data.error || "Não foi possível criar a conta."; registerMsg.classList.add("show"); return; }
      const loginRes = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ cpf: payload.cpf, senha: payload.senha }) });
      if (loginRes.ok) { window.location.href = "/qualidade_bpa/"; return; }
      showLoginForm();
    } catch (err) {
      registerMsg.textContent = "Falha de conexão. Tente novamente."; registerMsg.classList.add("show");
    } finally { btnRegister.disabled = false; }
  });

  function showLogin() {
    modulesView.classList.add("hidden");
    sessionBar.classList.add("hidden");
    registerView.classList.add("hidden");
    loginView.classList.remove("hidden");
    loginCpf.focus();
  }

  async function refresh() {
    try {
      const res = await fetch("/api/me", { credentials: "include" });
      if (res.ok) {
        showApp(await res.json());
      } else {
        showLogin();
      }
    } catch (err) {
      showLogin();
    }
  }

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearError();
    const cpf = loginCpf.value.trim();
    const senha = loginSenha.value;
    if (!cpf || !senha) { showError("Informe CPF e senha."); return; }

    btnLogin.disabled = true;
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ cpf, senha }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        showError(data.error || "Não foi possível entrar.");
        return;
      }
      loginSenha.value = "";
      await refresh();
    } catch (err) {
      showError("Falha de conexão. Tente novamente.");
    } finally {
      btnLogin.disabled = false;
    }
  });

  btnLogout.addEventListener("click", async () => {
    await fetch("/api/logout", { method: "POST", credentials: "include" });
    loginCpf.value = "";
    loginSenha.value = "";
    showLogin();
  });

  refresh();
})();
