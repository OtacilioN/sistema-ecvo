import "server-only"
import type { Papel, Prisma } from "@prisma/client"
import { z } from "zod"
import { db } from "@/lib/db"
import { registrarLog } from "@/lib/services/auditoria.service"
import { fimExclusivoDoDiaAcademia } from "@/lib/utils/datas"

type Autor = { id: string; papel: Papel }
const avisoSchema = z.object({
  texto: z
    .string()
    .max(140)
    .transform((s) => s.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(1)),
  validade: z.enum(["hoje", "semana"]),
})

function avisosAtivos(agora: Date) {
  return {
    where: {
      expiraEm: { gt: agora },
      autor: {
        ativo: true,
        OR: [{ papel: "GESTOR" }, { papel: "PROFESSOR", professor: { ativo: true } }],
      },
    },
    orderBy: [{ atualizadoEm: "desc" }, { id: "asc" }],
  } satisfies Prisma.AvisoTvFindManyArgs
}

export function listarAvisosTv(agora: Date) {
  return db.avisoTv.findMany({
    ...avisosAtivos(agora),
    select: { texto: true, expiraEm: true },
  })
}

export function listarAvisosTvParaEdicao(agora: Date) {
  return db.avisoTv.findMany({
    ...avisosAtivos(agora),
    select: {
      id: true,
      texto: true,
      expiraEm: true,
      atualizadoEm: true,
      autorId: true,
      autor: { select: { nome: true } },
    },
  })
}

export async function salvarAvisoTv(autor: Autor, entrada: unknown) {
  if (autor.papel !== "GESTOR" && autor.papel !== "PROFESSOR") throw new Error("Acesso negado")
  const { texto, validade } = avisoSchema.parse(entrada)
  const agora = new Date()
  const expiraEm =
    validade === "hoje"
      ? fimExclusivoDoDiaAcademia(agora)
      : new Date(agora.getTime() + 7 * 86_400_000)
  await db.$transaction(async (tx) => {
    const aviso = await tx.avisoTv.upsert({
      where: { autorId: autor.id },
      create: { autorId: autor.id, texto, expiraEm },
      update: { texto, expiraEm },
      select: { id: true },
    })
    await registrarLog(
      {
        autorId: autor.id,
        acao: "CONFIGURACAO",
        entidade: "AvisoTv",
        entidadeId: aviso.id,
        valorNovo: { operacao: "PUBLICAR", expiraEm: expiraEm.toISOString() },
      },
      tx,
    )
  })
}

export async function retirarAvisoTv(autor: Autor, entrada: unknown) {
  if (autor.papel !== "GESTOR" && autor.papel !== "PROFESSOR") throw new Error("Acesso negado")
  const { id, atualizadoEm } = z
    .object({ id: z.string().min(1), atualizadoEm: z.iso.datetime() })
    .parse(entrada)
  return db.$transaction(async (tx) => {
    // Uma tela antiga não pode retirar uma versão mais recente do aviso.
    const removidos = await tx.avisoTv.deleteMany({
      where: { id, atualizadoEm, ...(autor.papel === "GESTOR" ? {} : { autorId: autor.id }) },
    })
    if (!removidos.count) return false
    await registrarLog(
      {
        autorId: autor.id,
        acao: "CONFIGURACAO",
        entidade: "AvisoTv",
        entidadeId: id,
        valorNovo: { operacao: "RETIRAR" },
      },
      tx,
    )
    return true
  })
}
