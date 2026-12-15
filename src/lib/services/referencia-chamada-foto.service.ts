import "server-only"
import { db } from "@/lib/db"
import { registrarLog } from "@/lib/services/auditoria.service"

/** Mantém a retirada de referências do piloto anterior durante a transição. */
export async function temReferenciaLegadaChamadaFoto(usuarioId: string) {
  const aluno = await db.aluno.findUnique({
    where: { usuarioId },
    select: { referenciaChamadaFoto: { select: { id: true } } },
  })
  return Boolean(aluno?.referenciaChamadaFoto)
}

export async function revogarReferenciaChamadaFoto(usuarioId: string) {
  return db.$transaction(async (tx) => {
    const [aluno] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT "id" FROM "Aluno" WHERE "usuarioId" = ${usuarioId} FOR UPDATE`
    if (!aluno) return { erro: "Cadastro de aluno não localizado." }
    const removidas = await tx.referenciaChamadaFoto.deleteMany({ where: { alunoId: aluno.id } })
    if (removidas.count) {
      await registrarLog(
        {
          autorId: usuarioId,
          acao: "CONFIGURACAO",
          entidade: "ReferenciaChamadaFoto",
          entidadeId: aluno.id,
          valorNovo: { autorizado: false },
        },
        tx,
      )
    }
    return { ok: true as const }
  })
}
