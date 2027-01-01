import "server-only"
import { obterCobrancaAsaas } from "@/lib/asaas/client"
import { db } from "@/lib/db"
import {
  type ConfirmacaoPixGestao,
  confirmaPixGestao,
  correspondeAoPixMensal,
  filtroPixGestao,
  MENSALIDADE_INDISPONIVEL,
  urlPixMensalGestao,
} from "@/lib/financeiro/pix-mensal-gestao"
import { gerarCobrancaPixMensal } from "@/lib/services/asaas.service"
import { registrarLog } from "@/lib/services/auditoria.service"
import { formatarDataInput } from "@/lib/utils/datas"

const indisponivel = { ok: false, motivo: MENSALIDADE_INDISPONIVEL } as const
const semFatura = {
  ok: false,
  motivo:
    "Não foi possível confirmar uma fatura Pix pendente com os mesmos dados. Confira a cobrança antes de compartilhar.",
} as const

export async function gerarLinkPixGestao(params: {
  mensalidadeId: string
  autorId: string
  confirmacao: ConfirmacaoPixGestao
}) {
  const { mensalidadeId, autorId, confirmacao } = params
  const mensalidade = await db.mensalidade.findFirst({
    where: { id: mensalidadeId, ...filtroPixGestao },
    select: {
      alunoId: true,
      competencia: true,
      status: true,
      vencimento: true,
      valor: true,
      valorBase: true,
      valorComDesconto: true,
    },
  })
  if (!mensalidade || !confirmaPixGestao(mensalidade, confirmacao)) return indisponivel

  const resultado = await gerarCobrancaPixMensal({
    alunoId: mensalidade.alunoId,
    mensalidadeId,
    autorId,
    confirmacaoGestor: confirmacao,
  })
  if (!resultado.ok) return resultado
  const c = resultado.cobranca
  const vencimentoAsaas = c.vencimentoAsaas
  const referencia = `mensalidade:${mensalidadeId}`
  if (
    !c.ativa ||
    c.status !== "PENDENTE" ||
    c.tipo !== "PIX_MENSAL" ||
    c.mensalidadeId !== mensalidadeId ||
    !c.asaasPaymentId ||
    !vencimentoAsaas ||
    c.cobrancaFamiliaId ||
    c.contratoPixAutomaticoId ||
    (c.externalReference !== referencia &&
      c.externalReference !== `${referencia}:tentativa:${c.geracao}`) ||
    Math.round(Number(c.valorCobrado) * 100) !== confirmacao.valorCentavos
  )
    return semFatura

  // Mesmo ao reutilizar um QR local, consulte o provedor antes de liberar a fatura a terceiros.
  const remota = await obterCobrancaAsaas(c.asaasPaymentId).catch(() => null)
  if (!remota) return semFatura
  const url = urlPixMensalGestao(remota)
  const hoje = formatarDataInput(new Date())
  if (
    !url ||
    !correspondeAoPixMensal(remota, {
      id: c.asaasPaymentId,
      referencia: c.externalReference,
      vencimento: vencimentoAsaas,
      valorCentavos: confirmacao.valorCentavos,
    }) ||
    remota.dueDate !== (confirmacao.vencimento < hoje ? hoje : confirmacao.vencimento)
  )
    return semFatura

  // O webhook pode ter chegado durante a consulta ao Asaas. Não registre o link no log.
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Mensalidade" WHERE "id" = ${mensalidadeId} FOR UPDATE`
    const atual = await tx.mensalidade.findFirst({
      where: {
        ...filtroPixGestao,
        id: mensalidadeId,
        alunoId: mensalidade.alunoId,
        aluno: { ...filtroPixGestao.aluno, clienteAsaas: { asaasCustomerId: remota.customer } },
        cobrancasAsaas: {
          ...filtroPixGestao.cobrancasAsaas,
          some: {
            id: c.id,
            ativa: true,
            status: "PENDENTE",
            asaasPaymentId: remota.id,
            externalReference: c.externalReference,
            valorCobrado: remota.value,
            vencimentoAsaas,
          },
        },
      },
    })
    if (!atual || !confirmaPixGestao(atual, confirmacao)) return indisponivel
    await registrarLog(
      {
        autorId,
        acao: "PAGAMENTO",
        entidade: "CobrancaAsaas",
        entidadeId: c.id,
        valorNovo: { mensalidadeId, valor: remota.value, vencimento: remota.dueDate },
        justificativa: "Gestor consultou o link da fatura Pix mensal.",
      },
      tx,
    )
    return { ok: true as const, url, valor: remota.value, vencimento: vencimentoAsaas }
  })
}
