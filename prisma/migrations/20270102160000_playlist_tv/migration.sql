CREATE TABLE "PlaylistTv" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "playlistId" VARCHAR(128),
    "sessao" TEXT NOT NULL DEFAULT '',
    "tocando" BOOLEAN NOT NULL DEFAULT false,
    "volume" INTEGER NOT NULL DEFAULT 50,
    "repetir" BOOLEAN NOT NULL DEFAULT true,
    "pulos" INTEGER NOT NULL DEFAULT 0,
    "reproducao" INTEGER NOT NULL DEFAULT 0,
    "versao" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PlaylistTv_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PlaylistTv_volume_check" CHECK ("volume" BETWEEN 0 AND 100)
);
