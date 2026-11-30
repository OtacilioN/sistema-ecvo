"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { exigirPapel } from "@/lib/auth/dal"
import { emitirPixReativacao } from "@/lib/services/pix-reativacao.service"
import { formatarDataHora } from "@/lib/utils/datas"
import { formatarBRL } from "@/lib/utils/formato"

export type EstadoPixReativacaoGestao =
  | { erro?: string; pix?: { valor: string; validade: string } }
  | undefined

const alunoIdSchema = z.string().trim().min(1).max(128)

export async function acaoEmitirPixReativacaoGestao(
  _: EstadoPixReativacaoGestao,
  formData: FormData,
): Promise<EstadoPixReativacaoGestao> {
  const gestor = await exigirPapel("GESTOR")
  const alunoId = alunoIdSchema.safeParse(formData.get("alunoId"))
  if (!alunoId.success) return { erro: "Aluno inválido." }

  const resultado = await emitirPixReativacao({ alunoId: alunoId.data, autorId: gestor.id })
  if (!resultado.ok) return { erro: resultado.motivo }
  if (
    !resultado.pixCopiaECola ||
    !resultado.qrCodeExpiraEm ||
    !(resultado.qrCodeExpiraEm.getTime() > Date.now())
  ) {
    return { erro: "O QR Code ainda não está disponível. Tente novamente em instantes." }
  }

  revalidatePath("/reativar-matricula")
  revalidatePath("/gestao/alunos")
  revalidatePath("/gestao/financeiro")
  revalidatePath("/gestao/auditoria")
  return {
    pix: {
      valor: formatarBRL(resultado.valor),
      validade: formatarDataHora(resultado.qrCodeExpiraEm),
    },
  }
}
