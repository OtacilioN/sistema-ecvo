-- CreateTable
CREATE TABLE "AvisoTv" (
    "id" TEXT NOT NULL,
    "autorId" TEXT NOT NULL,
    "texto" VARCHAR(140) NOT NULL,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AvisoTv_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PainelTv" (
    "id" TEXT NOT NULL,
    "codigoHash" TEXT,
    "codigoExpiraEm" TIMESTAMP(3),
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "gestorId" TEXT,
    "dispositivoHash" TEXT,
    "conectadoEm" TIMESTAMP(3),

    CONSTRAINT "PainelTv_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AvisoTv_autorId_key" ON "AvisoTv"("autorId");

-- AddForeignKey
ALTER TABLE "AvisoTv" ADD CONSTRAINT "AvisoTv_autorId_fkey" FOREIGN KEY ("autorId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;
