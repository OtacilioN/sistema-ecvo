export const INTERVALO_LEMBRETE_TREINO_MINUTOS = 15

export function limiteLembretesTreino(
  agora: Date,
  antecedenciaMinutos = 60,
  janelaMinutos = INTERVALO_LEMBRETE_TREINO_MINUTOS,
): Date {
  return new Date(agora.getTime() + (antecedenciaMinutos + janelaMinutos) * 60_000)
}
