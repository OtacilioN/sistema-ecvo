import "server-only"
import { type Papel, Prisma } from "@prisma/client"
import { alunoSemMatriculaAtiva } from "@/lib/alunos/status"
import type {
  AlunoChamadaFoto,
  ResultadoChamadaFoto,
  SelecaoChamadaFoto,
  SugestaoChamadaFoto,
} from "@/lib/chamada-foto"
import { podeRealizarCheckinNaJanela } from "@/lib/checkin-horario"
import { db } from "@/lib/db"
import { filtroMensalidadeVencida, realizarCheckin } from "@/lib/services/checkin.service"
import { menorDeIdade } from "@/lib/termo-responsabilidade"

export type AutorChamadaFoto = { id: string; papel: Papel; professor: { id: string } | null }

export type AulaChamadaFoto = {
  id: string
  professorId: string | null
  inicio: Date
  fim: Date
  cancelada: boolean
  turma: {
    professorId: string | null
    ativa: boolean
    modalidadeId: string
    modalidade: { ativa: boolean }
  }
}

function chamadaFotoHabilitada() {
  return process.env.NEXT_PUBLIC_PHOTO_ATTENDANCE_ENABLED === "1"
}

export function aulaNaJanelaChamadaFoto(aula: AulaChamadaFoto, agora = new Date()) {
  return (
    chamadaFotoHabilitada() &&
    !aula.cancelada &&
    aula.turma.ativa &&
    aula.turma.modalidade.ativa &&
    agora <= aula.fim &&
    podeRealizarCheckinNaJanela({ inicioAula: aula.inicio, fimAula: aula.fim, agora })
  )
}

export function aulaDisponivelChamadaFoto(
  aula: AulaChamadaFoto,
  autor: AutorChamadaFoto,
  agora = new Date(),
) {
  const professorResponsavel = aula.professorId ?? aula.turma.professorId
  return (
    aulaNaJanelaChamadaFoto(aula, agora) &&
    (autor.papel === "GESTOR" ||
      (autor.papel === "PROFESSOR" && autor.professor?.id === professorResponsavel))
  )
}

const MENSAGEM_AULA_INDISPONIVEL =
  "Chamada por foto indisponível para esta aula. Use a chamada da aula."

async function obterAula(
  aulaId: string,
  autor: AutorChamadaFoto,
  agora?: Date,
  client: Prisma.TransactionClient = db,
) {
  if (!chamadaFotoHabilitada()) return null
  const aula = await client.aula.findUnique({
    where: { id: aulaId },
    select: {
      id: true,
      inicio: true,
      fim: true,
      cancelada: true,
      professorId: true,
      turma: {
        select: {
          professorId: true,
          ativa: true,
          modalidadeId: true,
          modalidade: { select: { ativa: true } },
        },
      },
    },
  })
  return aula && aulaDisponivelChamadaFoto(aula, autor, agora) ? aula : null
}

function alunosDaModalidade(aula: AulaChamadaFoto) {
  return {
    status: { not: "CANCELADO" },
    usuario: { ativo: true },
    modalidades: { some: { id: aula.turma.modalidadeId } },
  } satisfies Prisma.AlunoWhereInput
}

function alunoAdulto(aluno: {
  dataNascimento: Date | null
  usuario: { dataNascimento: Date | null }
}) {
  const nascimento = aluno.dataNascimento ?? aluno.usuario.dataNascimento
  return Boolean(nascimento && !menorDeIdade(nascimento))
}

function selecaoAluno(aula: AulaChamadaFoto) {
  const modalidadeId = aula.turma.modalidadeId
  return {
    status: true,
    dataNascimento: true,
    usuario: { select: { ativo: true, nome: true, dataNascimento: true } },
    modalidades: { where: { id: modalidadeId }, select: { id: true } },
    modalidadesPlano: {
      where: { modalidadeId, plataformaExterna: null },
      select: { modalidadeId: true },
    },
    mensalidades: { where: filtroMensalidadeVencida(), take: 1, select: { id: true } },
    checkins: { where: { aulaId: aula.id }, select: { status: true } },
  } satisfies Prisma.AlunoSelect
}

type AlunoDaFoto = Prisma.AlunoGetPayload<{ select: ReturnType<typeof selecaoAluno> }>

function inadimplenteNaAula(aluno: AlunoDaFoto) {
  return (
    aluno.modalidades.length > 0 &&
    (aluno.status === "INADIMPLENTE" ||
      (aluno.modalidadesPlano.length > 0 && aluno.mensalidades.length > 0))
  )
}

/** Candidatos para referência temporária, restritos à modalidade da aula. */
export async function listarCandidatosReferenciaChamadaFoto(
  aulaId: string,
  autor: AutorChamadaFoto,
) {
  const aula = await obterAula(aulaId, autor)
  if (!aula) return { erro: MENSAGEM_AULA_INDISPONIVEL }

  const matriculados = await db.aluno.findMany({
    where: alunosDaModalidade(aula),
    orderBy: [{ usuario: { nome: "asc" } }, { id: "asc" }],
    select: {
      id: true,
      dataNascimento: true,
      usuario: { select: { nome: true, dataNascimento: true } },
    },
  })
  const alunos: AlunoChamadaFoto[] = matriculados.filter(alunoAdulto).map((aluno) => ({
    alunoId: aluno.id,
    nome: aluno.usuario.nome,
  }))
  return { alunos }
}

/** O navegador já fez as correspondências. Retorna somente os dados do relatório. */
export async function consultarChamadaFoto(
  aulaId: string,
  autor: AutorChamadaFoto,
  alunoIds: string[],
) {
  const aula = await obterAula(aulaId, autor)
  if (!aula) return { erro: MENSAGEM_AULA_INDISPONIVEL }

  const alunos = await db.aluno.findMany({
    where: { ...alunosDaModalidade(aula), id: { in: alunoIds } },
    select: { id: true, ...selecaoAluno(aula) },
  })
  const sugestoes: SugestaoChamadaFoto[] = alunos.filter(alunoAdulto).map((aluno) => ({
    alunoId: aluno.id,
    nome: aluno.usuario.nome,
    jaTinhaCheckin: aluno.checkins[0]?.status === "VALIDO",
    inadimplente: inadimplenteNaAula(aluno),
  }))
  return { sugestoes }
}

export async function buscarAlunoChamadaFoto(
  aulaId: string,
  autor: AutorChamadaFoto,
  busca: string,
) {
  if (!(await obterAula(aulaId, autor))) return { erro: MENSAGEM_AULA_INDISPONIVEL }
  const alunos = await db.aluno.findMany({
    where: {
      status: { not: "CANCELADO" },
      usuario: { ativo: true, nome: { contains: busca, mode: "insensitive" } },
    },
    take: 12,
    orderBy: [{ usuario: { nome: "asc" } }, { id: "asc" }],
    select: { id: true, usuario: { select: { nome: true } } },
  })
  const resultados: AlunoChamadaFoto[] = alunos.map((aluno) => ({
    alunoId: aluno.id,
    nome: aluno.usuario.nome,
  }))
  return { alunos: resultados }
}

async function registrarPessoa(
  tx: Prisma.TransactionClient,
  aulaId: string,
  autor: AutorChamadaFoto,
  selecao: SelecaoChamadaFoto,
): Promise<ResultadoChamadaFoto> {
  const { alunoId, identificadoPorFoto } = selecao
  const agora = new Date()
  const aula = await obterAula(aulaId, autor, agora, tx)
  if (!aula) return { alunoId, status: "BLOQUEADO", motivo: MENSAGEM_AULA_INDISPONIVEL }
  const aluno = await tx.aluno.findUnique({ where: { id: alunoId }, select: selecaoAluno(aula) })
  if (!aluno?.usuario.ativo || aluno.status === "CANCELADO") {
    return { alunoId, status: "SEM_MATRICULA" }
  }
  if (identificadoPorFoto && !alunoAdulto(aluno)) {
    return {
      alunoId,
      status: "BLOQUEADO",
      motivo: "A identificação por foto é reservada a adultos. Identifique a pessoa pela lista.",
    }
  }
  const inadimplente = inadimplenteNaAula(aluno)
  const checkin = aluno.checkins[0]
  if (checkin?.status === "VALIDO") {
    return { alunoId, status: "JA_REGISTRADO", inadimplente }
  }
  if (inadimplente) return { alunoId, status: "INADIMPLENTE", inadimplente }
  if (!aluno.modalidades.length || alunoSemMatriculaAtiva(aluno.status)) {
    return { alunoId, status: "SEM_MATRICULA" }
  }
  if (checkin) {
    return {
      alunoId,
      status: "BLOQUEADO",
      motivo: "O registro existente precisa ser tratado na chamada da aula.",
    }
  }

  const resultado = await realizarCheckin(
    {
      alunoId,
      aulaId,
      autorId: autor.id,
      lancadoPorId: autor.id,
      origem: "CHAMADA_FOTO",
      agora,
      justificativa: identificadoPorFoto
        ? "Chamada por foto com identificação revisada"
        : "Chamada por foto com identificação manual",
    },
    tx,
  )
  if (resultado.ok) return { alunoId, status: "REGISTRADO" }
  if (resultado.codigo === "INADIMPLENTE")
    return { alunoId, status: "INADIMPLENTE", inadimplente: true }
  return { alunoId, status: "BLOQUEADO", motivo: resultado.motivo }
}

export async function registrarChamadaFoto(
  aulaId: string,
  autor: AutorChamadaFoto,
  selecoes: SelecaoChamadaFoto[],
) {
  if (!(await obterAula(aulaId, autor))) return { erro: MENSAGEM_AULA_INDISPONIVEL }
  const resultados: ResultadoChamadaFoto[] = []
  for (const selecao of new Map(selecoes.map((item) => [item.alunoId, item])).values()) {
    for (let tentativa = 1; tentativa <= 3; tentativa++) {
      try {
        // Um aluno por transação permite repetir apenas uma gravação em conflito.
        resultados.push(
          await db.$transaction((tx) => registrarPessoa(tx, aulaId, autor, selecao), {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          }),
        )
        break
      } catch (erro) {
        if (
          erro instanceof Prisma.PrismaClientKnownRequestError &&
          erro.code === "P2034" &&
          tentativa < 3
        )
          continue
        console.error(
          "Falha ao registrar pessoa na chamada por foto.",
          erro instanceof Error ? erro.name : "Erro",
        )
        resultados.push({
          alunoId: selecao.alunoId,
          status: "BLOQUEADO",
          motivo: "Não foi possível gravar este check-in. Tente novamente.",
        })
        break
      }
    }
  }
  return { resultados }
}
