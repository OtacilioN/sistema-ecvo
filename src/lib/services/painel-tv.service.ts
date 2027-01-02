import "server-only"
import { getTimezoneOffset } from "date-fns-tz"
import { db } from "@/lib/db"
import { listarAvisosTv } from "@/lib/services/avisos-tv.service"
import { TIMEZONE } from "@/lib/utils/datas"

const grade = { cancelada: false, turma: { ativa: true, modalidade: { ativa: true } } }
const horario = {
  inicio: true,
  fim: true,
  turma: { select: { nome: true, modalidade: { select: { nome: true } } } },
} as const

function resumirAula(aula: {
  inicio: Date
  fim: Date
  turma: { nome: string | null; modalidade: { nome: string } }
}) {
  return {
    inicio: aula.inicio.getTime(),
    fim: aula.fim.getTime(),
    modalidade: aula.turma.modalidade.nome,
    turma: aula.turma.nome,
  }
}

function nomeNaTv(nome: string) {
  const [primeiro, ...resto] = nome.trim().split(/\s+/)
  const inicial = resto.at(-1)?.[0]
  return inicial ? `${primeiro} ${inicial.toLocaleUpperCase("pt-BR")}.` : primeiro
}

export async function carregarPainelTv(agora = new Date()) {
  // Intervalo semiaberto: no instante da troca a turma anterior já saiu da TV.
  const [atuais, proxima, avisos] = await Promise.all([
    db.aula.findMany({
      where: { ...grade, inicio: { lte: agora }, fim: { gt: agora } },
      orderBy: [{ inicio: "asc" }, { id: "asc" }],
      select: {
        ...horario,
        checkins: {
          where: { status: "VALIDO" },
          select: { aluno: { select: { usuario: { select: { nome: true } } } } },
        },
      },
    }),
    db.aula.findFirst({
      where: { ...grade, inicio: { gt: agora } },
      orderBy: [{ inicio: "asc" }, { id: "asc" }],
      select: horario,
    }),
    listarAvisosTv(agora),
  ])
  return {
    agora: agora.getTime(),
    fusoMinutos: getTimezoneOffset(TIMEZONE, agora) / 60000,
    aulas: atuais.map((aula) => ({
      ...resumirAula(aula),
      nomes: aula.checkins
        .map((c) => nomeNaTv(c.aluno.usuario.nome))
        .sort((a, b) => a.localeCompare(b, "pt-BR")),
    })),
    proxima: proxima ? resumirAula(proxima) : null,
    avisos: avisos.map(({ texto, expiraEm }) => ({ texto, expiraEm: expiraEm.getTime() })),
  }
}
export type DadosTv = Awaited<ReturnType<typeof carregarPainelTv>>
