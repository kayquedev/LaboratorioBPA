-- 001_kodemaps_sync.sql — revisão, idempotência, auditoria e famílias removíveis.
-- Idempotente: pode rodar em banco novo (schema.sql já inclui) ou existente.
ALTER TABLE km_domicilio ADD COLUMN IF NOT EXISTS revisao BIGINT NOT NULL DEFAULT 1;
ALTER TABLE km_domicilio ADD COLUMN IF NOT EXISTS chave_importacao TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS km_domicilio_chave_importacao ON km_domicilio (chave_importacao) WHERE chave_importacao IS NOT NULL;
ALTER TABLE km_familia ADD COLUMN IF NOT EXISTS excluido BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS km_operacao (
  operacao_id TEXT PRIMARY KEY,
  domicilio_id UUID REFERENCES km_domicilio(id) ON DELETE CASCADE,
  resultado JSONB NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS km_historico (
  id SERIAL PRIMARY KEY,
  domicilio_id UUID NOT NULL REFERENCES km_domicilio(id) ON DELETE CASCADE,
  acao TEXT NOT NULL,
  usuario_id INT,
  detalhes JSONB NOT NULL DEFAULT '{}'::jsonb,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS km_historico_dom ON km_historico (domicilio_id, criado_em DESC);
