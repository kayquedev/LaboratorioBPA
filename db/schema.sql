CREATE TABLE IF NOT EXISTS modules (
  id SERIAL PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'soon', -- 'live' | 'soon'
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  cpf TEXT UNIQUE NOT NULL, -- somente digitos, 11 chars
  password_hash TEXT NOT NULL,
  is_admin BOOLEAN NOT NULL DEFAULT false,
  is_super BOOLEAN NOT NULL DEFAULT false, -- conta super-admin, nao pode ser excluida
  municipio TEXT,
  plano TEXT NOT NULL DEFAULT 'gratuito', -- gratuito | mensal | anual
  status TEXT NOT NULL DEFAULT 'ativo', -- ativo | pendente | inativo
  last_seen_at TIMESTAMPTZ,
  qb_configurado BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_super BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS municipio TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS plano TEXT NOT NULL DEFAULT 'gratuito';
ALTER TABLE users ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ativo';
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS qb_configurado BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS user_modules (
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module_id INT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, module_id)
);

-- ───────────────────────── QUALIDADE BPA ─────────────────────────
CREATE TABLE IF NOT EXISTS qb_unidades (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cnes TEXT NOT NULL,
  nome TEXT NOT NULL,
  ativo BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (user_id, cnes)
);

CREATE TABLE IF NOT EXISTS qb_setores (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  min_quantidade INT NOT NULL DEFAULT 1,
  ativo BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  UNIQUE (user_id, nome)
);

CREATE TABLE IF NOT EXISTS qb_setor_procedimentos (
  id SERIAL PRIMARY KEY,
  setor_id INT NOT NULL REFERENCES qb_setores(id) ON DELETE CASCADE,
  sigtap TEXT NOT NULL,
  cbo TEXT,
  min_quantidade INT,
  UNIQUE (setor_id, sigtap, cbo)
);

-- ───────────────────────── QUALIDADE BPA · PADRÃO GLOBAL ─────────────────────────
-- Cadastro manual do administrador, usado como pré-preenchimento no primeiro
-- acesso de quem tem qualidade_bpa + correcao_bpa. Não pertence a nenhum usuário.
CREATE TABLE IF NOT EXISTS qb_padrao_unidades (
  id SERIAL PRIMARY KEY,
  cnes TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  ativo BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS qb_padrao_setores (
  id SERIAL PRIMARY KEY,
  nome TEXT NOT NULL UNIQUE,
  min_quantidade INT NOT NULL DEFAULT 1,
  ativo BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS qb_padrao_setor_procedimentos (
  id SERIAL PRIMARY KEY,
  setor_id INT NOT NULL REFERENCES qb_padrao_setores(id) ON DELETE CASCADE,
  sigtap TEXT NOT NULL,
  cbo TEXT,
  min_quantidade INT,
  UNIQUE (setor_id, sigtap, cbo)
);

-- ───────────────────────── KODE MAPS ─────────────────────────
-- Domicílio = ponto do MyMaps. Família = responsável familiar (uma linha do
-- CSV do MyMaps). Cidadão = só identificação (sem dado de saúde).
CREATE TABLE IF NOT EXISTS km_domicilio (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chave TEXT UNIQUE,                       -- endereço normalizado (null = cadastrado à mão)
  microarea TEXT,
  tipo_logradouro TEXT,
  logradouro TEXT,
  numero TEXT,
  complemento TEXT,
  cep TEXT,
  bairro TEXT,
  cidade TEXT,
  uf TEXT,
  ponto_referencia TEXT,
  tipo_imovel TEXT NOT NULL DEFAULT 'SEM INFO'
    CHECK (tipo_imovel IN ('DPO','DUO','VAGO','EST','OUTROS','SEM INFO')),
  observacao TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  precisao_m REAL,
  coletado_em TIMESTAMPTZ,
  origem TEXT NOT NULL DEFAULT 'territorio', -- territorio | vinculados | app | painel
  excluido BOOLEAN NOT NULL DEFAULT false,
  revisao BIGINT NOT NULL DEFAULT 1,
  chave_importacao TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS km_domicilio_chave_importacao ON km_domicilio (chave_importacao) WHERE chave_importacao IS NOT NULL;
CREATE INDEX IF NOT EXISTS km_domicilio_atualizado ON km_domicilio (atualizado_em);
CREATE INDEX IF NOT EXISTS km_domicilio_microarea ON km_domicilio (microarea);

CREATE TABLE IF NOT EXISTS km_familia (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domicilio_id UUID NOT NULL REFERENCES km_domicilio(id) ON DELETE CASCADE,
  resp_chave TEXT NOT NULL,                -- cpf/cns do responsável (ou nome)
  responsavel_nome TEXT,
  responsavel_cpf TEXT,
  responsavel_cns TEXT,
  prontuario TEXT,
  excluido BOOLEAN NOT NULL DEFAULT false,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (domicilio_id, resp_chave)
);

CREATE TABLE IF NOT EXISTS km_cidadao (
  id SERIAL PRIMARY KEY,
  chave TEXT UNIQUE NOT NULL,              -- cpf || cns || nome
  nome TEXT,
  cpf TEXT,
  cns TEXT,
  microarea TEXT,
  domicilio_id UUID REFERENCES km_domicilio(id) ON DELETE SET NULL,
  familia_id UUID REFERENCES km_familia(id) ON DELETE SET NULL,
  e_responsavel BOOLEAN NOT NULL DEFAULT false,
  endereco_texto TEXT
);
CREATE INDEX IF NOT EXISTS km_cidadao_dom ON km_cidadao (domicilio_id);

-- Idempotência do sync: uma operação enviada duas vezes (timeout após o
-- commit) devolve o mesmo resultado sem duplicar nada.
CREATE TABLE IF NOT EXISTS km_operacao (
  operacao_id TEXT PRIMARY KEY,
  domicilio_id UUID REFERENCES km_domicilio(id) ON DELETE CASCADE,
  resultado JSONB NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Auditoria mínima: quem mudou o quê, para resolver conflitos sem perda.
CREATE TABLE IF NOT EXISTS km_historico (
  id SERIAL PRIMARY KEY,
  domicilio_id UUID NOT NULL REFERENCES km_domicilio(id) ON DELETE CASCADE,
  acao TEXT NOT NULL,
  usuario_id INT,
  detalhes JSONB NOT NULL DEFAULT '{}'::jsonb,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS km_historico_dom ON km_historico (domicilio_id, criado_em DESC);
