BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TYPE "StatusAcessoAulaAvulsa" ADD VALUE 'PENDENTE_PAGAMENTO';

ALTER TABLE "CobrancaMatriculaAsaas"
  ADD COLUMN "acessoAulaAvulsaId" TEXT;

ALTER TABLE "AcessoAulaAvulsa"
  ADD COLUMN "cobrancaQuitacaoId" TEXT;

ALTER TABLE "CobrancaMatriculaAsaas"
  ADD CONSTRAINT "CobrancaMatriculaAsaas_acessoAulaAvulsaId_fkey"
  FOREIGN KEY ("acessoAulaAvulsaId") REFERENCES "AcessoAulaAvulsa"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AcessoAulaAvulsa"
  ADD CONSTRAINT "AcessoAulaAvulsa_cobrancaQuitacaoId_fkey"
  FOREIGN KEY ("cobrancaQuitacaoId") REFERENCES "CobrancaMatriculaAsaas"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

DROP INDEX "AcessoAulaAvulsa_solicitacaoId_key";
CREATE INDEX "AcessoAulaAvulsa_solicitacaoId_idx" ON "AcessoAulaAvulsa"("solicitacaoId");
CREATE UNIQUE INDEX "AcessoAulaAvulsa_alunoId_aulaId_key"
  ON "AcessoAulaAvulsa"("alunoId", "aulaId");
CREATE UNIQUE INDEX "AcessoAulaAvulsa_cobrancaQuitacaoId_key"
  ON "AcessoAulaAvulsa"("cobrancaQuitacaoId");

DROP INDEX "CobrancaMatriculaAsaas_solicitacaoId_geracao_key";
CREATE UNIQUE INDEX "CobrancaMatriculaAsaas_solicitacaoId_geracao_key"
  ON "CobrancaMatriculaAsaas"("solicitacaoId", "geracao")
  WHERE "acessoAulaAvulsaId" IS NULL;
CREATE UNIQUE INDEX "CobrancaMatriculaAsaas_acessoAulaAvulsaId_geracao_key"
  ON "CobrancaMatriculaAsaas"("acessoAulaAvulsaId", "geracao");

DROP INDEX "CobrancaMatriculaAsaas_uma_ativa_por_solicitacao_key";
CREATE UNIQUE INDEX "CobrancaMatriculaAsaas_uma_ativa_por_solicitacao_key"
  ON "CobrancaMatriculaAsaas"("solicitacaoId")
  WHERE "ativa" AND "acessoAulaAvulsaId" IS NULL;
CREATE UNIQUE INDEX "CobrancaMatriculaAsaas_uma_ativa_por_acesso_key"
  ON "CobrancaMatriculaAsaas"("acessoAulaAvulsaId")
  WHERE "ativa" AND "acessoAulaAvulsaId" IS NOT NULL;

COMMIT;
