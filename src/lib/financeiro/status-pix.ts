import type { Prisma, StatusCobrancaAsaas } from "@prisma/client"

export const selecaoStatusCobrancaPix = {
  status: true,
  statusAsaas: true,
  pixCopiaECola: true,
  qrCodeExpiraEm: true,
  atualizadoEm: true,
} satisfies Prisma.CobrancaMatriculaAsaasSelect

export const ordemCobrancaPixMatricula = [
  { ativa: "desc" },
  { geracao: "desc" },
] satisfies Prisma.CobrancaMatriculaAsaasOrderByWithRelationInput[]

export type ConsultaStatusPix =
  | { tipo: "matricula" | "familia"; token: string; versao: string }
  | { tipo: "complemento"; versao: string }
  | { tipo: "reativacao"; qrExpiraEmMs: number }

export function pixCobrancaMatriculaDisponivel(
  cobranca: {
    status: StatusCobrancaAsaas
    statusAsaas?: string | null
    pixCopiaECola: string | null
    qrCodeExpiraEm: Date | null
  },
  agora = new Date(),
) {
  return Boolean(
    cobranca.status === "PENDENTE" &&
      (!cobranca.statusAsaas || cobranca.statusAsaas === "PENDING") &&
      cobranca.pixCopiaECola &&
      cobranca.qrCodeExpiraEm &&
      cobranca.qrCodeExpiraEm.getTime() > agora.getTime(),
  )
}

export function versaoStatusPix(
  estado: string | boolean,
  cobranca: { status: string; statusAsaas?: string | null; atualizadoEm: Date } | null,
  pixDisponivel: boolean,
) {
  return JSON.stringify([
    estado,
    cobranca?.status ?? null,
    cobranca?.statusAsaas ?? null,
    cobranca?.atualizadoEm?.getTime() ?? null,
    pixDisponivel,
  ])
}
