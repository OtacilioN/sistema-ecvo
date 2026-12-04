import { somarMesesCompetencia } from "@/lib/asaas/ciclos"
import { chaveCompetencia } from "@/lib/utils/datas"

export const STATUS_PIX_AUTOMATICO_EM_ANDAMENTO = [
  "CRIANDO",
  "PENDENTE_AUTORIZACAO",
  "ATIVO",
  "CANCELANDO",
] as const

export const MOTIVO_ANTECIPACAO_PIX_AUTOMATICO =
  "O adiantamento não está disponível enquanto houver Pix Automático em andamento."

export const MOTIVO_ANTECIPACAO_PLANO =
  "O adiantamento exige um plano mensal individual ativo e com valor maior que zero."

export function competenciasParaAdiantar(agora = new Date()) {
  const atual = chaveCompetencia(agora)
  return [atual, somarMesesCompetencia(atual, 1), somarMesesCompetencia(atual, 2)]
}

export function planoPermiteAdiantamento(
  plano: {
    ativo: boolean
    periodicidade: string
    familia: boolean
    valor: number | string | { toString(): string }
  } | null,
) {
  return Boolean(
    plano?.ativo && plano.periodicidade === "MENSAL" && !plano.familia && Number(plano.valor) > 0,
  )
}
