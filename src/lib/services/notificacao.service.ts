import "server-only"
import type { Prisma, TipoNotificacao } from "@prisma/client"
import { formatInTimeZone, fromZonedTime } from "date-fns-tz"
import { STATUS_ALUNO_OPERACIONAIS } from "@/lib/alunos/status"
import { db } from "@/lib/db"
import { limiteLembretesTreino } from "@/lib/lembretes-treino"
import { enviarPushParaNotificacao } from "@/lib/services/push.service"
import {
  chaveMesDiaDataCivil,
  formatarData,
  formatarDataHora,
  formatarDiaMesDataCivil,
  formatarHora,
  TIMEZONE,
} from "@/lib/utils/datas"

type Cliente = Prisma.TransactionClient | typeof db

type NotificacaoParaPush = {
  id: string
  usuarioId: string
  tipo: TipoNotificacao
  titulo: string
  mensagem: string
}

type CampoConfiguracaoNotificacao =
  | "notificarComparecimento"
  | "notificarLembreteTreino"
  | "notificarLembreteAgendamento"
  | "notificarCancelamentoAula"
  | "notificarFinanceiro"
  | "notificarGraduacao"
  | "notificarCheckinInvalidado"
  | "notificarCheckinRealizado"
  | "notificarAniversario"

const CAMPO_CONFIG: Record<TipoNotificacao, CampoConfiguracaoNotificacao | null> = {
  MATRICULA: null,
  TAREFA_AGENDADA: null,
  COMPARECIMENTO: "notificarComparecimento",
  LEMBRETE_TREINO: "notificarLembreteTreino",
  LEMBRETE_AGENDAMENTO: "notificarLembreteAgendamento",
  CANCELAMENTO_AULA: "notificarCancelamentoAula",
  FINANCEIRO: "notificarFinanceiro",
  GRADUACAO: "notificarGraduacao",
  CHECKIN_INVALIDADO: "notificarCheckinInvalidado",
  CHECKIN_REALIZADO: "notificarCheckinRealizado",
  ANIVERSARIO: "notificarAniversario",
}

export const DIAS_RETENCAO_NOTIFICACOES_LIDAS = 45
export const DIAS_RETENCAO_NOTIFICACOES_TODAS = 90

function subtrairDias(data: Date, dias: number) {
  return new Date(data.getTime() - dias * 24 * 60 * 60 * 1000)
}

function intervaloDiaAcademia(chaveData: string): { inicio: Date; fim: Date } {
  const inicio = fromZonedTime(`${chaveData}T00:00:00`, TIMEZONE)
  const fim = new Date(inicio.getTime() + 24 * 60 * 60 * 1000)
  return { inicio, fim }
}

function intervaloAmanhaAcademia(agora: Date): { inicio: Date; fim: Date } {
  const amanha = new Date(agora.getTime() + 24 * 60 * 60 * 1000)
  return intervaloDiaAcademia(formatInTimeZone(amanha, TIMEZONE, "yyyy-MM-dd"))
}

export function campoConfiguracaoNotificacao(
  tipo: TipoNotificacao,
): CampoConfiguracaoNotificacao | null {
  return CAMPO_CONFIG[tipo]
}

async function campoNotificacaoAtivo(
  cliente: Cliente,
  campo: CampoConfiguracaoNotificacao,
): Promise<boolean> {
  const config = await cliente.configuracaoAcademia.findUnique({
    where: { id: "default" },
    select: { [campo]: true },
  })
  return config?.[campo] ?? true
}

export async function notificacaoAtiva(cliente: Cliente, tipo: TipoNotificacao): Promise<boolean> {
  const campo = campoConfiguracaoNotificacao(tipo)
  return campo ? campoNotificacaoAtivo(cliente, campo) : true
}

export async function criarNotificacao(
  cliente: Cliente,
  params: {
    usuarioId: string
    tipo: TipoNotificacao
    titulo: string
    mensagem: string
    chaveDeduplicacao?: string
  },
  opcoes?: { enviarPush?: boolean },
) {
  if (!(await notificacaoAtiva(cliente, params.tipo))) return null

  const notificacao = await cliente.notificacao.create({
    data: {
      usuarioId: params.usuarioId,
      tipo: params.tipo,
      titulo: params.titulo,
      mensagem: params.mensagem,
      ...(params.chaveDeduplicacao ? { chaveDeduplicacao: params.chaveDeduplicacao } : {}),
    },
  })

  if (opcoes?.enviarPush !== false) {
    try {
      await enviarPushParaNotificacao(notificacao)
    } catch {
      // Push é um canal secundário; a notificação interna continua sendo a fonte de verdade.
    }
  }

  return notificacao
}

export async function enviarPushParaNotificacoes(notificacoes: NotificacaoParaPush[]) {
  for (const notificacao of notificacoes) {
    try {
      await enviarPushParaNotificacao(notificacao)
    } catch {
      // A persistência já foi concluída; falhas do canal não desfazem a operação principal.
    }
  }
}

export async function gerarLembretesAluguelGestores(
  cliente: Cliente = db,
  params?: { agora?: Date },
) {
  const agora = params?.agora ?? new Date()
  if (formatInTimeZone(agora, TIMEZONE, "dd") !== "15") {
    return { ok: true as const, total: 0 }
  }
  if (!(await notificacaoAtiva(cliente, "FINANCEIRO"))) {
    return { ok: true as const, total: 0 }
  }

  const competencia = formatInTimeZone(agora, TIMEZONE, "yyyy-MM")
  const gestores = await cliente.usuario.findMany({
    where: { papel: "GESTOR", ativo: true },
    select: { id: true },
  })

  let total = 0
  for (const gestor of gestores) {
    const notificacao: NotificacaoParaPush = {
      id: `lembrete-aluguel:${competencia}:${gestor.id}`,
      usuarioId: gestor.id,
      tipo: "FINANCEIRO",
      titulo: "Lembrete de aluguel",
      mensagem: "Hoje é dia 15. Lembre-se de pagar o aluguel da academia.",
    }
    // A chave mensal impede duplicação inclusive em execuções simultâneas do cron.
    const criada = await cliente.notificacao.createMany({
      data: [notificacao],
      skipDuplicates: true,
    })
    if (criada.count === 0) continue

    total++
    await enviarPushParaNotificacoes([notificacao])
  }

  return { ok: true as const, total }
}

export async function gerarLembretesTreino(
  cliente: typeof db = db,
  params?: { agora?: Date; antecedenciaMinutos?: number; janelaMinutos?: number },
) {
  if (!(await campoNotificacaoAtivo(cliente, "notificarLembreteTreino"))) {
    return { ok: true as const, total: 0 }
  }

  const agora = params?.agora ?? new Date()
  // A janela sobreposta recupera disparos perdidos enquanto a aula ainda não começou.
  // A chave única abaixo impede que essa recuperação gere outro aviso da mesma aula.
  const limite = limiteLembretesTreino(agora, params?.antecedenciaMinutos, params?.janelaMinutos)
  let total = 0
  let cursor: string | undefined
  while (true) {
    const comparecimentos = await cliente.comparecimento.findMany({
      where: {
        status: "CONFIRMADO",
        aula: {
          cancelada: false,
          inicio: { gt: agora, lt: limite },
        },
      },
      take: 200,
      orderBy: { id: "asc" },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: {
        aluno: { select: { usuarioId: true } },
        aula: {
          include: {
            turma: { select: { nome: true, modalidade: { select: { nome: true } } } },
            checkins: { where: { status: "VALIDO" }, select: { alunoId: true } },
          },
        },
      },
    })

    for (const comparecimento of comparecimentos) {
      const jaFezCheckin = comparecimento.aula.checkins.some(
        (checkin) => checkin.alunoId === comparecimento.alunoId,
      )
      if (jaFezCheckin) continue

      const titulo = "Treino em breve"
      const mensagem = `${
        comparecimento.aula.turma.nome ?? comparecimento.aula.turma.modalidade.nome
      } começa em ${formatarDataHora(comparecimento.aula.inicio)}.`
      const existente = await cliente.notificacao.findFirst({
        where: {
          usuarioId: comparecimento.aluno.usuarioId,
          tipo: "LEMBRETE_TREINO",
          titulo,
          mensagem,
        },
        select: { id: true },
      })
      if (existente) continue

      const chaveDeduplicacao = `lembrete-treino:${comparecimento.aulaId}:${comparecimento.aluno.usuarioId}`
      const notificacao: NotificacaoParaPush = {
        id: chaveDeduplicacao,
        usuarioId: comparecimento.aluno.usuarioId,
        tipo: "LEMBRETE_TREINO",
        titulo,
        mensagem,
      }
      const criada = await cliente.notificacao.createMany({
        data: [{ ...notificacao, chaveDeduplicacao }],
        skipDuplicates: true,
      })
      if (criada.count === 0) continue
      total++
      // Este serviço recebe o cliente raiz: a gravação terminou antes de acessar o provedor push.
      await enviarPushParaNotificacoes([notificacao])
    }

    if (comparecimentos.length < 200) break
    cursor = comparecimentos[comparecimentos.length - 1].id
  }

  return { ok: true as const, total }
}

export function mensagemLembreteAgendamentoAmanha(params: {
  aulas: Array<{ inicio: Date; nome: string; modalidade: string }>
}): { titulo: string; mensagem: string } {
  const aulas = [...params.aulas].sort((a, b) => a.inicio.getTime() - b.inicio.getTime())
  const data = aulas[0] ? formatarData(aulas[0].inicio) : "amanhã"
  const resumo = aulas
    .map((aula) => `${aula.nome || aula.modalidade} às ${formatarHora(aula.inicio)}`)
    .join("; ")

  return {
    titulo: "Aulas de amanhã",
    mensagem: `Em ${data}: ${resumo}. Agende sua vaga no sistema.`,
  }
}

export async function gerarLembretesAgendamentoAulasAmanha(
  cliente: Cliente = db,
  params?: { agora?: Date },
) {
  if (!(await campoNotificacaoAtivo(cliente, "notificarLembreteAgendamento"))) {
    return { ok: true as const, total: 0 }
  }

  const agora = params?.agora ?? new Date()
  const { inicio, fim } = intervaloAmanhaAcademia(agora)
  const aulas = await cliente.aula.findMany({
    where: {
      cancelada: false,
      inicio: { gte: inicio, lt: fim },
      turma: { ativa: true, modalidade: { ativa: true } },
    },
    orderBy: { inicio: "asc" },
    select: {
      id: true,
      inicio: true,
      turma: {
        select: {
          nome: true,
          modalidade: {
            select: {
              nome: true,
              alunos: {
                where: {
                  status: { in: [...STATUS_ALUNO_OPERACIONAIS] },
                  usuario: { ativo: true },
                },
                select: {
                  id: true,
                  usuarioId: true,
                },
              },
            },
          },
        },
      },
      comparecimentos: {
        where: { status: { in: ["CONFIRMADO", "LISTA_ESPERA"] } },
        select: { alunoId: true },
      },
    },
  })

  const aulasPorUsuario = new Map<
    string,
    Array<{ inicio: Date; nome: string; modalidade: string }>
  >()

  for (const aula of aulas) {
    const alunosJaAgendados = new Set(aula.comparecimentos.map((item) => item.alunoId))
    for (const aluno of aula.turma.modalidade.alunos) {
      if (alunosJaAgendados.has(aluno.id)) continue

      const lista = aulasPorUsuario.get(aluno.usuarioId) ?? []
      lista.push({
        inicio: aula.inicio,
        nome: aula.turma.nome ?? aula.turma.modalidade.nome,
        modalidade: aula.turma.modalidade.nome,
      })
      aulasPorUsuario.set(aluno.usuarioId, lista)
    }
  }

  let total = 0
  for (const [usuarioId, aulasAluno] of aulasPorUsuario) {
    const conteudo = mensagemLembreteAgendamentoAmanha({ aulas: aulasAluno })
    if (await criarNotificacaoUnica(cliente, usuarioId, "LEMBRETE_AGENDAMENTO", conteudo)) total++
  }

  return {
    ok: true as const,
    data: formatInTimeZone(inicio, TIMEZONE, "yyyy-MM-dd"),
    aulasEncontradas: aulas.length,
    alunosNotificados: total,
    total,
  }
}

export function mensagemLembreteAniversario(params: { alunoNome: string; dataNascimento: Date }): {
  titulo: string
  mensagem: string
} {
  return {
    titulo: "Aniversário amanhã",
    mensagem: `${params.alunoNome} faz aniversário em ${formatarDiaMesDataCivil(
      params.dataNascimento,
    )}.`,
  }
}

export async function gerarLembretesAniversario(cliente: Cliente = db, params?: { agora?: Date }) {
  if (!(await notificacaoAtiva(cliente, "ANIVERSARIO"))) return { ok: true as const, total: 0 }

  const agora = params?.agora ?? new Date()
  const alvo = new Date(agora.getTime() + 24 * 60 * 60 * 1000)
  const chaveAlvo = formatInTimeZone(alvo, TIMEZONE, "MM-dd")

  const [gestores, alunos] = await Promise.all([
    cliente.usuario.findMany({
      where: { papel: "GESTOR", ativo: true },
      select: { id: true },
    }),
    cliente.aluno.findMany({
      where: {
        status: { in: [...STATUS_ALUNO_OPERACIONAIS] },
        dataNascimento: { not: null },
        usuario: { ativo: true },
      },
      include: {
        usuario: { select: { nome: true } },
        modalidades: {
          where: { ativa: true },
          select: {
            professores: {
              where: { ativo: true, usuario: { ativo: true } },
              select: { usuarioId: true },
            },
          },
        },
      },
    }),
  ])

  let total = 0
  for (const aluno of alunos) {
    if (!aluno.dataNascimento) continue
    if (chaveMesDiaDataCivil(aluno.dataNascimento) !== chaveAlvo) continue

    const destinatarios = new Set(gestores.map((gestor) => gestor.id))
    for (const modalidade of aluno.modalidades) {
      for (const professor of modalidade.professores) {
        destinatarios.add(professor.usuarioId)
      }
    }

    const conteudo = mensagemLembreteAniversario({
      alunoNome: aluno.usuario.nome,
      dataNascimento: aluno.dataNascimento,
    })

    for (const usuarioId of destinatarios) {
      if (await criarNotificacaoUnica(cliente, usuarioId, "ANIVERSARIO", conteudo)) total++
    }
  }

  return { ok: true as const, total }
}

export async function expurgarNotificacoesAntigas(
  cliente: Cliente = db,
  params?: { agora?: Date },
) {
  const agora = params?.agora ?? new Date()
  const limiteLidas = subtrairDias(agora, DIAS_RETENCAO_NOTIFICACOES_LIDAS)
  const limiteTodas = subtrairDias(agora, DIAS_RETENCAO_NOTIFICACOES_TODAS)

  const resultado = await cliente.notificacao.deleteMany({
    where: {
      OR: [{ criadoEm: { lt: limiteTodas } }, { lida: true, criadoEm: { lt: limiteLidas } }],
    },
  })

  return {
    ok: true as const,
    notificacoesExpurgadas: resultado.count,
    lidasAntesDe: limiteLidas,
    todasAntesDe: limiteTodas,
  }
}

async function criarNotificacaoUnica(
  cliente: Cliente,
  usuarioId: string,
  tipo: TipoNotificacao,
  conteudo: { titulo: string; mensagem: string },
): Promise<boolean> {
  const existente = await cliente.notificacao.findFirst({
    where: {
      usuarioId,
      tipo,
      titulo: conteudo.titulo,
      mensagem: conteudo.mensagem,
    },
    select: { id: true },
  })
  if (existente) return false

  const notificacao = await criarNotificacao(cliente, {
    usuarioId,
    tipo,
    ...conteudo,
  })
  return Boolean(notificacao)
}
