import "server-only"
import { revalidateTag, unstable_cache } from "next/cache"
import { db } from "@/lib/db"
import { INTERVALO_LEMBRETE_TREINO_MINUTOS, limiteLembretesTreino } from "@/lib/lembretes-treino"
import { MINUTO_ROTINAS_HORARIAS } from "@/lib/tarefas-agendadas"

const TAG_AGENDA = "agenda-lembretes-treino"
const HORA_MS = 3_600_000
const DESLOCAMENTO_MS = MINUTO_ROTINAS_HORARIAS * 60_000

const consultarAgenda = unstable_cache(
  async (inicioPeriodo: number) => {
    const fimPeriodo = new Date(inicioPeriodo + HORA_MS)
    const aulas = await db.aula.findMany({
      where: {
        cancelada: false,
        inicio: { gte: new Date(inicioPeriodo), lt: limiteLembretesTreino(fimPeriodo) },
      },
      select: { inicio: true },
    })
    return aulas.map((aula) => aula.inicio.getTime())
  },
  [TAG_AGENDA],
  { tags: [TAG_AGENDA], revalidate: 3600 },
)

export async function precisaExecutarLembretesTreino(agora: Date): Promise<boolean> {
  const instante = agora.getTime()
  // A chave muda no disparo horário, junto aos outros crons. Uma agenda vazia
  // nunca é reaproveitada no próximo período, mesmo se a invalidação falhar.
  const inicioPeriodo =
    Math.floor((instante - DESLOCAMENTO_MS) / HORA_MS) * HORA_MS + DESLOCAMENTO_MS
  const verificacaoHoraria = instante - inicioPeriodo < INTERVALO_LEMBRETE_TREINO_MINUTOS * 60_000
  try {
    const inicios = await consultarAgenda(inicioPeriodo)
    const limite = limiteLembretesTreino(agora).getTime()
    return verificacaoHoraria || inicios.some((inicio) => inicio > instante && inicio < limite)
  } catch {
    // Se a agenda estiver indisponível, o serviço regular consulta o banco e registra o resultado.
    return true
  }
}

export function invalidarAgendaLembretesTreino() {
  try {
    revalidateTag(TAG_AGENDA, { expire: 0 })
  } catch {
    // A alteração de aula já foi confirmada. A agenda será recarregada no próximo período.
    console.error("Não foi possível invalidar a agenda dos lembretes de treino.")
  }
}
