import "server-only"
import type { StatusCobrancaAsaas } from "@prisma/client"
import { db } from "@/lib/db"
import { gerarCobrancaPixMensal } from "@/lib/services/asaas.service"
import { prepararCobrancaReativacaoAvulsa } from "@/lib/services/cobranca-reativacao.service"
import { prepararMensalidadeReativacao } from "@/lib/services/matricula-trancada.service"

export async function emitirPixReativacao(params: { alunoId: string; autorId: string }) {
  const pixDisponivel = {
    ativa: true,
    status: { in: ["PENDENTE", "VENCIDA"] satisfies StatusCobrancaAsaas[] },
    asaasPaymentId: { not: null },
    pixCopiaECola: { not: null },
    qrCodeExpiraEm: { gt: new Date() },
  }
  // O PIX emitido pela gestão continua disponível na virada da competência, até expirar.
  const avulsaPronta = await db.cobrancaReativacaoAsaas.findFirst({
    where: {
      ...pixDisponivel,
      alunoId: params.alunoId,
      aluno: { status: "TRANCADO" },
    },
    include: {
      aluno: {
        select: { plano: { select: { id: true, ativo: true, valorBase: true, valor: true } } },
      },
    },
  })
  if (avulsaPronta) {
    const plano = avulsaPronta.aluno.plano
    if (
      !plano?.ativo ||
      plano.id !== avulsaPronta.planoId ||
      Number(plano.valorBase ?? plano.valor) !== Number(avulsaPronta.valor)
    )
      return {
        ok: false as const,
        motivo: "A cobrança de reativação requer conciliação com a gestão.",
      }
    return {
      ok: true as const,
      tipo: "AVULSA" as const,
      cobrancaReativacaoId: avulsaPronta.id,
      valor: Number(avulsaPronta.valor),
      nomePlano: avulsaPronta.planoNome,
      pixCopiaECola: avulsaPronta.pixCopiaECola,
      qrCodeExpiraEm: avulsaPronta.qrCodeExpiraEm,
    }
  }

  const resultado = await prepararMensalidadeReativacao(params)
  if (!resultado.ok) {
    if (!("exigeCobrancaAvulsa" in resultado && resultado.exigeCobrancaAvulsa)) return resultado
    const avulsa = await prepararCobrancaReativacaoAvulsa(params)
    if (!avulsa.ok) return avulsa
    return {
      ok: true as const,
      tipo: "AVULSA" as const,
      cobrancaReativacaoId: avulsa.cobranca.id,
      valor: Number(avulsa.cobranca.valor),
      nomePlano: avulsa.plano.nome,
      pixCopiaECola: avulsa.cobranca.pixCopiaECola,
      qrCodeExpiraEm: avulsa.cobranca.qrCodeExpiraEm,
    }
  }

  const mensalidadeId = resultado.mensalidade.id
  const existente = await db.cobrancaAsaas.findFirst({
    where: {
      ...pixDisponivel,
      mensalidadeId,
      valorCobrado: resultado.mensalidade.valor,
    },
    orderBy: { geracao: "desc" },
  })
  const mensal = existente
    ? { ok: true as const, cobranca: existente }
    : await gerarCobrancaPixMensal({ ...params, mensalidadeId })
  if (!mensal.ok) return mensal
  return {
    ok: true as const,
    tipo: "MENSAL" as const,
    mensalidadeId,
    valor: Number(resultado.mensalidade.valor),
    nomePlano: resultado.plano.nome,
    pixCopiaECola: mensal.cobranca.pixCopiaECola,
    qrCodeExpiraEm: mensal.cobranca.qrCodeExpiraEm,
  }
}
