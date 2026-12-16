import type { CobrancaMatriculaAsaas } from "@prisma/client"

export function urlFaturaAsaas(valor: string | null | undefined): string | null {
  if (!valor) return null
  try {
    const url = new URL(valor)
    if (
      url.protocol !== "https:" ||
      !["www.asaas.com", "sandbox.asaas.com"].includes(url.host) ||
      url.username ||
      url.password ||
      !/^\/i\/[\w-]+\/?$/.test(url.pathname)
    )
      return null
    return url.href
  } catch {
    return null
  }
}

export function faturaPixComplementoDisponivel(
  cobranca:
    | Pick<
        CobrancaMatriculaAsaas,
        "finalidade" | "status" | "ativa" | "asaasPaymentId" | "vencimentoAsaas" | "invoiceUrl"
      >
    | null
    | undefined,
  agora = new Date(),
) {
  if (
    cobranca?.finalidade !== "COMPLEMENTO_MENSALIDADE" ||
    cobranca.status !== "PENDENTE" ||
    !cobranca.ativa ||
    !cobranca.asaasPaymentId ||
    cobranca.vencimentoAsaas <= agora
  )
    return null
  return urlFaturaAsaas(cobranca.invoiceUrl)
}
