import { TOLERANCIA_PADRAO_CHECKIN_MINUTOS } from "@/lib/checkin-horario"

export type JanelaAtualizacaoAula = { inicioMs: number; fimMs: number }

export function obterJanelaAtualizacaoAula(
  aula: { inicio: Date; fim: Date; cancelada: boolean } | null,
): JanelaAtualizacaoAula | null {
  if (!aula || aula.cancelada) return null
  return {
    inicioMs: aula.inicio.getTime() - TOLERANCIA_PADRAO_CHECKIN_MINUTOS * 60_000,
    fimMs: aula.fim.getTime(),
  }
}
