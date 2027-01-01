import type { Mensalidade, Prisma } from "@prisma/client"
import { STATUS_ALUNO_OPERACIONAIS } from "@/lib/alunos/status"
import type { CobrancaAsaas } from "@/lib/asaas/client"
import { urlFaturaAsaas } from "@/lib/asaas/fatura"
import { resumoAdimplencia } from "@/lib/financeiro/adimplencia"
import { STATUS_PIX_AUTOMATICO_EM_ANDAMENTO } from "@/lib/financeiro/pix-automatico"
import { formatarDataInput } from "@/lib/utils/datas"

export type ConfirmacaoPixGestao = {
  competencia: string
  vencimento: string
  valorCentavos: number
}

export const MENSALIDADE_INDISPONIVEL =
  "A mensalidade mudou ou não permite Pix mensal. Atualize a página e confira os dados."

// A confirmação só detecta alterações desde a exibição do diálogo. O valor cobrado vem do banco.
export function confirmaPixGestao(
  mensalidade: Pick<
    Mensalidade,
    "competencia" | "status" | "valor" | "valorBase" | "valorComDesconto" | "vencimento"
  >,
  esperado: ConfirmacaoPixGestao,
) {
  return (
    mensalidade.competencia === esperado.competencia &&
    formatarDataInput(mensalidade.vencimento) === esperado.vencimento &&
    Math.round(resumoAdimplencia(mensalidade).valorAtual * 100) === esperado.valorCentavos
  )
}

export const filtroPixGestao = {
  status: { in: ["EM_ABERTO", "VENCIDA"] },
  pagoEm: null,
  cobrancaQuitacaoAsaasId: null,
  reativacaoMatricula: false,
  contratoPixAutomaticoId: null,
  cobrancaMatriculaAsaas: null,
  aluno: {
    status: { in: [...STATUS_ALUNO_OPERACIONAIS] },
    tipoCobrancaPix: "MENSAL",
    contratosPixAutomatico: { none: { status: { in: [...STATUS_PIX_AUTOMATICO_EM_ANDAMENTO] } } },
    operacoesIsencaoTrancamento: { none: { status: { in: ["PENDENTE", "PROCESSANDO"] } } },
  },
  cobrancasAsaas: {
    none: {
      OR: [
        { estornoParcialPendenteEm: { not: null } },
        { ativa: true, tipo: { not: "PIX_MENSAL" } },
        { ativa: true, cobrancaFamiliaId: { not: null } },
        { ativa: true, status: { in: ["CANCELANDO", "RECEBIDA"] } },
      ],
    },
  },
} satisfies Prisma.MensalidadeWhereInput

export function correspondeAoPixMensal(
  remota: CobrancaAsaas,
  esperado: {
    id: string | null
    referencia: string
    vencimento: Date
    valorCentavos: number
  },
) {
  return Boolean(
    remota.id &&
      (!esperado.id || remota.id === esperado.id) &&
      remota.customer &&
      !remota.deleted &&
      !remota.pixAutomaticAuthorizationId &&
      !remota.subscription &&
      remota.billingType === "PIX" &&
      remota.externalReference === esperado.referencia &&
      remota.dueDate === formatarDataInput(esperado.vencimento) &&
      Math.round(remota.value * 100) === esperado.valorCentavos,
  )
}

export function urlPixMensalGestao(remota: CobrancaAsaas) {
  if (remota.status !== "PENDING") return null
  const url = urlFaturaAsaas(remota.invoiceUrl)
  const sandbox = process.env.ASAAS_ENVIRONMENT?.trim().toLowerCase() === "sandbox"
  const host = sandbox ? "sandbox.asaas.com" : "www.asaas.com"
  return url && new URL(url).hostname === host ? url : null
}
