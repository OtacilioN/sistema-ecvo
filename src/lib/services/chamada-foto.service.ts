import "server-only"
import { type Papel, Prisma } from "@prisma/client"
import { alunoSemMatriculaAtiva } from "@/lib/alunos/status"
import {
  type AlunoChamadaFoto,
  encontrarCorrespondenciasFaciais,
  MODELO_CHAMADA_FOTO,
  type ResultadoChamadaFoto,
  type SelecaoChamadaFoto,
  type SugestaoChamadaFoto,
  VERSAO_CONSENTIMENTO_CHAMADA_FOTO,
} from "@/lib/chamada-foto"
import { podeRealizarCheckinNaJanela } from "@/lib/checkin-horario"
import { db } from "@/lib/db"
import { filtroMensalidadeVencida, realizarCheckin } from "@/lib/services/checkin.service"
import {
  abrirReferenciaChamadaFoto,
  adultoChamadaFoto,
  chamadaFotoHabilitada,
} from "@/lib/services/referencia-chamada-foto.service"

type Autor = { id: string; papel: Papel; professor: { id: string } | null }

type AulaChamadaFoto = {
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

export function aulaDisponivelChamadaFoto(aula: AulaChamadaFoto, autor: Autor, agora = new Date()) {
  const professorResponsavel = aula.professorId ?? aula.turma.professorId
  return (
    chamadaFotoHabilitada() &&
    !aula.cancelada &&
    aula.turma.ativa &&
    aula.turma.modalidade.ativa &&
    (autor.papel === "GESTOR" ||
      (autor.papel === "PROFESSOR" && autor.professor?.id === professorResponsavel)) &&
    agora <= aula.fim &&
    podeRealizarCheckinNaJanela({ inicioAula: aula.inicio, fimAula: aula.fim, agora })
  )
}

const MENSAGEM_AULA_INDISPONIVEL =
  "Chamada por foto indisponível para esta aula. Use a chamada da aula."

async function obterAula(
  aulaId: string,
  autor: Autor,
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

const versaoReferencia = {
  modelo: MODELO_CHAMADA_FOTO,
  versaoConsentimento: VERSAO_CONSENTIMENTO_CHAMADA_FOTO,
}

function selecaoAluno(aula: AulaChamadaFoto) {
  const modalidadeId = aula.turma.modalidadeId
  return {
    status: true,
    dataNascimento: true,
    usuario: { select: { ativo: true, dataNascimento: true } },
    modalidades: { where: { id: modalidadeId }, select: { id: true } },
    modalidadesPlano: {
      where: { modalidadeId, plataformaExterna: null },
      select: { modalidadeId: true },
    },
    mensalidades: { where: filtroMensalidadeVencida(), take: 1, select: { id: true } },
    checkins: { where: { aulaId: aula.id }, select: { status: true } },
    referenciaChamadaFoto: { select: { id: true, modelo: true, versaoConsentimento: true } },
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

export async function analisarChamadaFoto(
  aulaId: string,
  autor: Autor,
  vetores: (number[] | null)[],
) {
  const aula = await obterAula(aulaId, autor)
  if (!aula) return { erro: MENSAGEM_AULA_INDISPONIVEL }

  const referencias = await db.referenciaChamadaFoto.findMany({
    where: {
      ...versaoReferencia,
      aluno: {
        status: { not: "CANCELADO" },
        usuario: { ativo: true },
        modalidades: { some: { id: aula.turma.modalidadeId } },
      },
    },
    select: {
      id: true,
      alunoId: true,
      vetorCifrado: true,
      aluno: {
        select: { dataNascimento: true, usuario: { select: { nome: true, dataNascimento: true } } },
      },
    },
  })
  const candidatas = referencias.flatMap((referencia) => {
    const { aluno } = referencia
    if (!adultoChamadaFoto(aluno.dataNascimento ?? aluno.usuario.dataNascimento)) return []
    const vetor = abrirReferenciaChamadaFoto(referencia)
    return vetor
      ? [
          {
            referenciaId: referencia.id,
            alunoId: referencia.alunoId,
            nome: aluno.usuario.nome,
            vetor,
          },
        ]
      : []
  })
  const correspondencias = encontrarCorrespondenciasFaciais(vetores, candidatas)
  const alunos = await db.aluno.findMany({
    where: { id: { in: correspondencias.flatMap((item) => (item ? [item.alunoId] : [])) } },
    select: { id: true, ...selecaoAluno(aula) },
  })
  const alunosPorId = new Map(alunos.map((aluno) => [aluno.id, aluno]))
  const sugestoes = correspondencias.map((item): SugestaoChamadaFoto | null => {
    if (!item) return null
    const aluno = alunosPorId.get(item.alunoId)
    if (!aluno || !referenciaAindaAutorizada(aluno, item.referenciaId) || !aluno.modalidades.length)
      return null
    return {
      alunoId: item.alunoId,
      nome: item.nome,
      referenciaId: item.referenciaId,
      jaTinhaCheckin: aluno.checkins[0]?.status === "VALIDO",
      inadimplente: inadimplenteNaAula(aluno),
    }
  })
  return { sugestoes }
}

export async function buscarAlunoChamadaFoto(aulaId: string, autor: Autor, busca: string) {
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

function referenciaAindaAutorizada(aluno: AlunoDaFoto, referenciaId: string) {
  const referencia = aluno.referenciaChamadaFoto
  return (
    aluno.usuario.ativo &&
    aluno.status !== "CANCELADO" &&
    referencia?.id === referenciaId &&
    referencia.modelo === versaoReferencia.modelo &&
    referencia.versaoConsentimento === versaoReferencia.versaoConsentimento &&
    adultoChamadaFoto(aluno.dataNascimento ?? aluno.usuario.dataNascimento)
  )
}

async function registrarPessoa(
  tx: Prisma.TransactionClient,
  aulaId: string,
  autor: Autor,
  selecao: SelecaoChamadaFoto,
): Promise<ResultadoChamadaFoto> {
  const { alunoId, referenciaId } = selecao
  const agora = new Date()
  const aula = await obterAula(aulaId, autor, agora, tx)
  if (!aula) return { alunoId, status: "BLOQUEADO", motivo: MENSAGEM_AULA_INDISPONIVEL }
  if (referenciaId) {
    await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${alunoId} FOR KEY SHARE`
    await tx.$queryRaw`SELECT "id" FROM "ReferenciaChamadaFoto" WHERE "id" = ${referenciaId} FOR SHARE`
  }
  const aluno = await tx.aluno.findUnique({ where: { id: alunoId }, select: selecaoAluno(aula) })
  if (!aluno?.usuario.ativo) return { alunoId, status: "SEM_MATRICULA" }
  if (referenciaId && !referenciaAindaAutorizada(aluno, referenciaId)) {
    return {
      alunoId,
      status: "BLOQUEADO",
      motivo: "A referência mudou. Identifique a pessoa pela lista.",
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
      justificativa: referenciaId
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
  autor: Autor,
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
