"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { exigirPapel } from "@/lib/auth/dal"
import { gerarLinkPixGestao } from "@/lib/services/pix-mensal-gestao.service"
import { formatarData } from "@/lib/utils/datas"
import { formatarBRL } from "@/lib/utils/formato"

export type EstadoLinkPixGestao =
  | {
      erro?: string
      pix?: { url: string; valor: string; vencimento: string }
    }
  | undefined

const dadosPix = z.object({
  mensalidadeId: z.string().trim().min(1).max(128),
  competencia: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  vencimento: z.iso.date(),
  valorCentavos: z.coerce.number().int().positive(),
})

export async function acaoGerarLinkPixGestao(
  _: EstadoLinkPixGestao,
  formData: FormData,
): Promise<EstadoLinkPixGestao> {
  const gestor = await exigirPapel("GESTOR")
  const entrada = dadosPix.safeParse({
    mensalidadeId: formData.get("mensalidadeId"),
    competencia: formData.get("competencia"),
    vencimento: formData.get("vencimento"),
    valorCentavos: formData.get("valorCentavos"),
  })
  if (!entrada.success) return { erro: "Confira os dados da mensalidade e tente novamente." }
  const { mensalidadeId, ...confirmacao } = entrada.data
  const resultado = await gerarLinkPixGestao({ mensalidadeId, autorId: gestor.id, confirmacao })
  revalidatePath("/gestao/financeiro")
  revalidatePath("/gestao/auditoria")
  revalidatePath("/aluno/financeiro")
  if (!resultado.ok) return { erro: resultado.motivo }
  return {
    pix: {
      url: resultado.url,
      valor: formatarBRL(resultado.valor),
      vencimento: formatarData(resultado.vencimento),
    },
  }
}
