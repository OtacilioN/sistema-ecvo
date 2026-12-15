ALTER TYPE "OrigemCheckin" ADD VALUE 'WELLBHOOK';

CREATE TABLE "VinculoWellbhook" (
    "plataforma" "Plataforma" NOT NULL,
    "pessoaId" TEXT NOT NULL,
    "alunoId" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VinculoWellbhook_pkey" PRIMARY KEY ("plataforma", "pessoaId"),
    CONSTRAINT "VinculoWellbhook_alunoId_fkey" FOREIGN KEY ("alunoId") REFERENCES "Aluno"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "VinculoWellbhook_alunoId_idx" ON "VinculoWellbhook"("alunoId");

CREATE TABLE "EventoWellbhook" (
    "id" TEXT NOT NULL,
    "plataforma" "Plataforma" NOT NULL,
    "checkinExternoId" TEXT NOT NULL,
    "pessoaId" TEXT NOT NULL,
    "nomePessoa" TEXT,
    "ocorridoEm" TIMESTAMP(3) NOT NULL,
    "recebidoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvidoEm" TIMESTAMP(3),
    "motivo" TEXT,
    "checkinId" TEXT,
    CONSTRAINT "EventoWellbhook_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EventoWellbhook_plataforma_checkinExternoId_key" ON "EventoWellbhook"("plataforma", "checkinExternoId");
CREATE INDEX "EventoWellbhook_resolvidoEm_ocorridoEm_idx" ON "EventoWellbhook"("resolvidoEm", "ocorridoEm");
