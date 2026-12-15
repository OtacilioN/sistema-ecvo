export const DIMENSAO_VETOR_FACIAL = 128
export const MAX_PESSOAS_CHAMADA_FOTO = 60
export const ID_PAINEL_CHAMADA_FOTO = "chamada-por-foto"
export const ROTA_PARTICIPACAO_CHAMADA_FOTO = "/participacao-chamada-foto"

export type AlunoChamadaFoto = { alunoId: string; nome: string }

export type SugestaoChamadaFoto = AlunoChamadaFoto & {
  jaTinhaCheckin: boolean
  inadimplente: boolean
}

export type SelecaoChamadaFoto = { alunoId: string; identificadoPorFoto?: boolean }

export type ResultadoChamadaFoto = {
  alunoId: string
  status: "JA_REGISTRADO" | "REGISTRADO" | "INADIMPLENTE" | "SEM_MATRICULA" | "BLOQUEADO"
  inadimplente?: boolean
  motivo?: string
}
