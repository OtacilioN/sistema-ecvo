"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { ROTA_COMPRA_AULA_AVULSA } from "@/lib/aula-avulsa"
import { exigirAlunoParaCompraAvulsa } from "@/lib/auth/dal"
import { gerarPixRecompraAulaAvulsa } from "@/lib/services/pagamento-matricula.service"

export type EstadoCompraAvulsa = { erro?: string; mensagem?: string } | undefined

const compraSchema = z.object({
  aulaId: z.string().min(1).max(128),
  operacao: z.enum(["gerar", "verificar"]),
})

export async function acaoPagamentoCompraAvulsa(
  _estado: EstadoCompraAvulsa,
  dados: FormData,
): Promise<EstadoCompraAvulsa> {
  const { alunoId, usuario } = await exigirAlunoParaCompraAvulsa()
  const compra = compraSchema.safeParse({
    aulaId: dados.get("aulaId"),
    operacao: dados.get("operacao"),
  })
  if (!compra.success) return { erro: "Selecione uma aula para continuar." }

  const verificar = compra.data.operacao === "verificar"
  const resultado = await gerarPixRecompraAulaAvulsa({
    alunoId,
    aulaId: compra.data.aulaId,
    autorId: usuario.id,
    verificar,
  })
  revalidatePath(ROTA_COMPRA_AULA_AVULSA)
  if (!resultado.ok) return { erro: resultado.motivo }
  if (verificar) {
    revalidatePath("/aluno")
    revalidatePath("/aluno/financeiro")
    return { mensagem: "Situação do pagamento atualizada." }
  }

  redirect(`${ROTA_COMPRA_AULA_AVULSA}?compra=${encodeURIComponent(compra.data.aulaId)}`)
}
