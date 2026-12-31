require("dotenv").config({ path: process.env.ENV_FILE || ".env" });

const path = require("path");
const express = require("express");
const cookieParser = require("cookie-parser");

const { requireModulePage, requireAdminPage } = require("./middleware/auth");
const { criarRouter: kodeMapsApi } = require("./routes/kodemaps");
const authRoutes = require("./routes/auth");
const adminRoutes = require("./routes/admin");
const qualidadeRoutes = require("./routes/qualidade");

const app = express();
// Confia apenas no proxy local (Nginx) para req.ip / X-Forwarded-For.
app.set("trust proxy", process.env.TRUST_PROXY || 1);
const PUBLIC_DIR = path.join(__dirname, "public");

// Kode Maps traz o próprio parser JSON (importações grandes) e vem antes do global.
app.use("/kode-maps/api", kodeMapsApi());

app.get("/health", (_req, res) => res.json({ ok: true, servico: "sgp" }));

app.use(express.json());
app.use(cookieParser());

app.use("/api", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/qualidade", qualidadeRoutes);

app.use("/admin", requireAdminPage, express.static(path.join(PUBLIC_DIR, "admin")));
app.use("/laboratorio", requireModulePage("laboratorio"), express.static(path.join(PUBLIC_DIR, "laboratorio")));
app.use("/qualidade_bpa", requireModulePage("qualidade_bpa"), express.static(path.join(PUBLIC_DIR, "qualidade_bpa")));
app.use("/correcao_bpa", requireModulePage("correcao_bpa"), express.static(path.join(PUBLIC_DIR, "correcao_bpa")));
app.use("/bolsa_familia", requireModulePage("bolsa_familia"), express.static(path.join(PUBLIC_DIR, "bolsa_familia")));
app.use("/datasus_sia", requireModulePage("datasus_sia"), express.static(path.join(PUBLIC_DIR, "datasus_sia")));
app.use("/acompanhamento_pec", requireModulePage("acompanhamento_pec"), express.static(path.join(PUBLIC_DIR, "acompanhamento_pec")));
app.use("/mapa_territorio", requireModulePage("mapa_territorio"), express.static(path.join(PUBLIC_DIR, "mapa_territorio")));
app.use("/oftalmo", requireModulePage("oftalmo"), express.static(path.join(PUBLIC_DIR, "oftalmo")));

app.use("/kode-maps", requireModulePage("kode-maps"), express.static(path.join(PUBLIC_DIR, "kode-maps")));

app.use(["/portal.js", "/favicon.png", "/img/kode-logo-white.jpg"], (_req, res, next) => {
  res.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
  next();
});

app.use(express.static(PUBLIC_DIR));

const PORT = process.env.PORT || 4000;
app.listen(PORT, "127.0.0.1", () => {
  console.log(`SGP rodando em http://127.0.0.1:${PORT}`);
});
