import "server-only"
import { randomUUID } from "node:crypto"
import type { Papel, Prisma, PlaylistTv as Registro } from "@prisma/client"
import { z } from "zod"
import { db } from "@/lib/db"
import type { PlaylistTv } from "@/lib/playlist-tv"
import { registrarLog } from "@/lib/services/auditoria.service"

const id = "global"

function extrairPlaylist(link: string) {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null
  if (url.hostname === "youtu.be") {
    if (!/^\/[\w-]+$/.test(url.pathname)) return null
  } else {
    if (
      !["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(
        url.hostname,
      )
    )
      return null
    if (!/^\/(playlist|watch)\/?$/.test(url.pathname)) return null
  }
  const listas = url.searchParams.getAll("list")
  return listas.length === 1 ? listas[0] : null
}

const comandoSchema = z.discriminatedUnion("tipo", [
  z.object({
    tipo: z.literal("definir"),
    url: z
      .string()
      .trim()
      .max(2048)
      .transform(extrairPlaylist)
      .pipe(z.string().regex(/^[\w-]{10,128}$/)),
  }),
  z.object({ tipo: z.enum(["tocar", "pausar", "proxima", "anterior", "remover"]) }),
  z.object({ tipo: z.literal("volume"), volume: z.int().min(0).max(100) }),
  z.object({ tipo: z.literal("repetir"), repetir: z.boolean() }),
])

function alteracao(
  comando: z.output<typeof comandoSchema>,
): Prisma.PlaylistTvUpdateManyMutationInput {
  switch (comando.tipo) {
    case "definir":
      return {
        playlistId: comando.url,
        sessao: randomUUID(),
        tocando: true,
        pulos: 0,
        reproducao: 0,
      }
    case "remover":
      return {
        playlistId: null,
        sessao: "",
        tocando: false,
        volume: 50,
        repetir: true,
        pulos: 0,
        reproducao: 0,
      }
    case "proxima":
    case "anterior":
      return { pulos: { increment: comando.tipo === "proxima" ? 1 : -1 } }
    case "tocar":
    case "pausar":
      return { tocando: comando.tipo === "tocar", reproducao: { increment: 1 } }
    case "volume":
      return { volume: comando.volume }
    case "repetir":
      return { repetir: comando.repetir }
  }
}

function estado(registro: Registro | null): PlaylistTv | null {
  if (!registro?.playlistId) return null
  const { playlistId, sessao, tocando, volume, repetir, pulos, reproducao, versao } = registro
  return { playlistId, sessao, tocando, volume, repetir, pulos, reproducao, versao }
}

export async function obterPlaylistTv(): Promise<PlaylistTv | null> {
  return estado(await db.playlistTv.findUnique({ where: { id } }))
}

export class ControleDesatualizado extends Error {}

export async function controlarPlaylistTv(
  autor: { id: string; papel: Papel },
  entrada: unknown,
  versaoEsperada: unknown,
): Promise<PlaylistTv | null> {
  if (autor.papel !== "GESTOR" && autor.papel !== "PROFESSOR") throw new Error("Acesso negado")
  const comando = comandoSchema.parse(entrada)
  const versao = z.int().positive().max(2147483647).nullable().parse(versaoEsperada)
  if (versao === null && comando.tipo !== "definir") throw new ControleDesatualizado()
  return db.$transaction(async (tx) => {
    if (autor.papel === "PROFESSOR") {
      const professor = await tx.professor.findFirst({
        where: { usuarioId: autor.id, ativo: true },
        select: { id: true },
      })
      if (!professor) throw new Error("Acesso negado")
    }
    if (versao === null) {
      await tx.playlistTv.createMany({ data: [{ id }], skipDuplicates: true })
    }
    // Comparação e escrita na mesma instrução. Após remover, a versão não é reutilizada.
    const [novo] = await tx.playlistTv.updateManyAndReturn({
      where: versao === null ? { id, playlistId: null } : { id, versao, playlistId: { not: null } },
      data: { ...alteracao(comando), versao: { increment: 1 } },
    })
    if (!novo) throw new ControleDesatualizado()
    await registrarLog(
      {
        autorId: autor.id,
        acao: "CONFIGURACAO",
        entidade: "PlaylistTv",
        entidadeId: id,
        valorNovo: {
          operacao: comando.tipo,
          versao: novo.versao,
          tocando: novo.tocando,
          repetir: novo.repetir,
          volume: novo.volume,
        },
      },
      tx,
    )
    return estado(novo)
  })
}
