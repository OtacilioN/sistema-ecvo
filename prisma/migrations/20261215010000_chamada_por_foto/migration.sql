ALTER TYPE "OrigemCheckin" ADD VALUE 'CHAMADA_FOTO';

CREATE TABLE "ReferenciaChamadaFoto" (
    "id" TEXT NOT NULL,
    "alunoId" TEXT NOT NULL,
    "modelo" TEXT NOT NULL,
    "vetorCifrado" TEXT NOT NULL,
    "versaoConsentimento" TEXT NOT NULL,
    "autorizadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferenciaChamadaFoto_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ReferenciaChamadaFoto_alunoId_key" ON "ReferenciaChamadaFoto"("alunoId");

ALTER TABLE "ReferenciaChamadaFoto" ADD CONSTRAINT "ReferenciaChamadaFoto_alunoId_fkey"
    FOREIGN KEY ("alunoId") REFERENCES "Aluno"("id") ON DELETE CASCADE ON UPDATE CASCADE;
