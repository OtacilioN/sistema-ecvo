import { precisaExecutarLembretesTreino } from "@/lib/services/agenda-lembretes-treino.service"
import { gerarLembretesTreino } from "@/lib/services/notificacao.service"
import { responderTarefaAgendada } from "@/lib/tarefa-agendada-http"

// Resposta dinâmica, com cache apenas para a leitura da agenda.
export const revalidate = 0
export const maxDuration = 300

export async function GET(request: Request) {
  const agora = new Date()
  return responderTarefaAgendada(
    request,
    "lembretes-treino",
    () => gerarLembretesTreino(undefined, { agora }),
    () => precisaExecutarLembretesTreino(agora),
  )
}
