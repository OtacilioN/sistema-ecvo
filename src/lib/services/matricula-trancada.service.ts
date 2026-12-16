import "server-only"
import type { Mensalidade, Prisma } from "@prisma/client"
import { STATUS_ALUNO_OPERACIONAIS } from "@/lib/alunos/status"
import { VALOR_MENSALIDADE_AULA_AVULSA } from "@/lib/aula-avulsa"
import { db } from "@/lib/db"
import { vencimentoDoPagamentoInicial } from "@/lib/financeiro/vencimento"
import { registrarLog } from "@/lib/services/auditoria.service"
import { isencaoAtualDoTrancamento } from "@/lib/services/elegibilidade-reativacao.service"
import {
  lerRepasseSnapshotMensalidade,
  montarRepasseSnapshotMensalidade,
  vencimentoDaCompetencia,
} from "@/lib/services/financeiro.service"
import {
  agendarIsencaoTrancamento,
  processarIsencoesTrancamento,
} from "@/lib/services/isencao-trancamento.service"
import { chaveCompetencia, formatarDataInput } from "@/lib/utils/datas"

/** Também executado na autenticação, para proteger sessões abertas antes do vencimento. */
export async function trancarAvulsosExpirados(params: { alunoId?: string; agora?: Date } = {}) {
  const agora = params.agora ?? new Date()
  const acessoVigente = {
    status: { in: ["ATIVO", "USADO"] },
    prazoConversao: { gt: agora },
    aula: { cancelada: false },
  } satisfies Prisma.AcessoAulaAvulsaWhereInput
  const acessos = await db.acessoAulaAvulsa.findMany({
    where: {
      ...(params.alunoId ? { alunoId: params.alunoId } : {}),
      status: { in: ["ATIVO", "USADO"] },
      prazoConversao: { lte: agora },
      aluno: {
        tipo: "AVULSO",
        planoId: null,
        status: { in: [...STATUS_ALUNO_OPERACIONAIS] },
        acessosAulaAvulsa: { none: acessoVigente },
      },
    },
    select: { id: true, alunoId: true },
    orderBy: { id: "asc" },
  })
  let trancados = 0
  for (const acesso of acessos) {
    const mudou = await db.$transaction(async (tx) => {
      // Mesma ordem de locks da conversão do complemento: acesso, depois aluno.
      await tx.$queryRaw`SELECT "id" FROM "AcessoAulaAvulsa" WHERE "id" = ${acesso.id} FOR UPDATE`
      await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${acesso.alunoId} FOR UPDATE`
      const atual = await tx.aluno.findUnique({
        where: { id: acesso.alunoId },
        select: { status: true },
      })
      const resultado = await tx.aluno.updateMany({
        where: {
          id: acesso.alunoId,
          tipo: "AVULSO",
          planoId: null,
          status: { in: [...STATUS_ALUNO_OPERACIONAIS] },
          acessosAulaAvulsa: {
            none: acessoVigente,
            some: {
              id: acesso.id,
              status: { in: ["ATIVO", "USADO"] },
              prazoConversao: { lte: agora },
            },
          },
        },
        data: { status: "TRANCADO" },
      })
      if (!resultado.count) return null
      const operacao = await agendarIsencaoTrancamento(tx, acesso.alunoId, null)
      await registrarLog(
        {
          autorId: null,
          acao: "STATUS_ALUNO",
          entidade: "Aluno",
          entidadeId: acesso.alunoId,
          valorAntigo: { status: atual?.status ?? "ATIVO" },
          valorNovo: { status: "TRANCADO", acessoAulaAvulsaId: acesso.id },
          justificativa:
            "Prazo do complemento da aula avulsa encerrado sem conversão em mensalista.",
        },
        tx,
      )
      return operacao.id
    })
    if (mudou) {
      trancados++
      await processarIsencoesTrancamento({ operacaoId: mudou }).catch(() => undefined)
    }
  }
  return { trancados }
}

const modalidadeParaRepasse = {
  id: true,
  nome: true,
  valorRepasseProfessor: true,
  turmas: {
    where: { ativa: true, professorId: { not: null } },
    orderBy: { criadoEm: "asc" },
    select: { professorId: true, professor: { select: { usuario: { select: { nome: true } } } } },
  },
} satisfies Prisma.ModalidadeSelect

/** Reserva uma mensalidade, sem liberar o aluno nem contratar o plano antes do recebimento. */
export async function prepararMensalidadeReativacao(params: {
  alunoId: string
  autorId: string
  agora?: Date
}) {
  const agora = params.agora ?? new Date()
  const competencia = chaveCompetencia(agora)
  return db.$transaction(async (tx) => {
    // Serializa visitas simultâneas sem inverter os locks de mensalidade/aluno do webhook.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`reativacao:${params.alunoId}`}))::text`
    await tx.$queryRaw`SELECT "id" FROM "Mensalidade" WHERE "alunoId" = ${params.alunoId} ORDER BY "id" FOR UPDATE`
    await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${params.alunoId} FOR UPDATE`
    const isencaoPendente = await tx.operacaoIsencaoTrancamento.findFirst({
      where: { alunoId: params.alunoId, status: { in: ["PENDENTE", "PROCESSANDO"] } },
      select: { id: true },
    })
    if (isencaoPendente)
      return {
        ok: false as const,
        motivo: "A isenção está sendo processada. Tente novamente mais tarde.",
      }
    const aluno = await tx.aluno.findUnique({
      where: { id: params.alunoId },
      include: {
        plano: true,
        modalidadesPlano: { include: { modalidade: { select: modalidadeParaRepasse } } },
        solicitacaoMatricula: {
          select: { plano: true, modalidadePrincipal: { select: modalidadeParaRepasse } },
        },
      },
    })
    if (aluno?.status !== "TRANCADO") {
      return { ok: false as const, motivo: "A matrícula não está trancada." }
    }
    const planoOriginalAvulso = aluno.solicitacaoMatricula?.plano
    const plano =
      aluno.plano ??
      (aluno.tipo === "AVULSO" &&
      planoOriginalAvulso?.ativo &&
      planoOriginalAvulso.periodicidade === "MENSAL" &&
      Number(planoOriginalAvulso.valor) === VALOR_MENSALIDADE_AULA_AVULSA
        ? planoOriginalAvulso
        : null) ??
      (aluno.tipo === "AVULSO"
        ? await tx.plano.findFirst({
            where: {
              ativo: true,
              periodicidade: "MENSAL",
              valor: VALOR_MENSALIDADE_AULA_AVULSA,
            },
            orderBy: [{ padrao: "desc" }, { criadoEm: "asc" }],
          })
        : null)
    if (!plano?.ativo || plano.periodicidade !== "MENSAL") {
      return {
        ok: false as const,
        motivo: "O plano mensal para reativação não está disponível. Procure a gestão.",
      }
    }
    const modalidades = aluno.plano
      ? aluno.modalidadesPlano.filter((item) => !item.plataformaExterna)
      : aluno.solicitacaoMatricula
        ? [{ modalidade: aluno.solicitacaoMatricula.modalidadePrincipal, plataformaExterna: null }]
        : []
    if (!modalidades.length) {
      return {
        ok: false as const,
        motivo: "Nenhuma modalidade está vinculada à mensalidade. Procure a gestão.",
      }
    }
    const existente = await tx.mensalidade.findUnique({
      where: { alunoId_competencia: { alunoId: aluno.id, competencia } },
    })
    const valorReativacao = plano.valorBase ?? plano.valor
    if (existente?.status === "ISENTA") {
      if (!(await isencaoAtualDoTrancamento(tx, existente))) {
        return {
          ok: false as const,
          motivo:
            "A mensalidade isenta deste mês requer revisão da gestão para reativar a matrícula.",
        }
      }
      return {
        ok: false as const,
        exigeCobrancaAvulsa: true as const,
        motivo: "A mensalidade isenta será preservada; gere a cobrança de reativação.",
      }
    }
    if (
      existente &&
      (existente.planoId !== plano.id ||
        Number(existente.valor) !== Number(valorReativacao) ||
        Number(existente.valorBase ?? existente.valor) !== Number(valorReativacao) ||
        Number(existente.valorComDesconto ?? existente.valor) !== Number(valorReativacao) ||
        !["EM_ABERTO", "VENCIDA"].includes(existente.status) ||
        existente.contratoPixAutomaticoId)
    ) {
      return {
        ok: false as const,
        motivo: "A mensalidade deste mês requer revisão da gestão para reativar a matrícula.",
      }
    }
    if (existente?.reativacaoMatricula) return { ok: true as const, mensalidade: existente, plano }
    const repasseSnapshot = montarRepasseSnapshotMensalidade({ modalidadesPlano: modalidades })
    const mensalidade = existente
      ? await tx.mensalidade.update({
          where: { id: existente.id },
          data: { reativacaoMatricula: true, reativadaEm: null },
        })
      : await tx.mensalidade.create({
          data: {
            alunoId: aluno.id,
            planoId: plano.id,
            competencia,
            valor: valorReativacao,
            valorBase: valorReativacao,
            valorComDesconto: valorReativacao,
            vencimento: vencimentoDaCompetencia(
              competencia,
              Number(formatarDataInput(agora).slice(-2)),
            ),
            reativacaoMatricula: true,
            repasseSnapshot: repasseSnapshot as unknown as Prisma.InputJsonValue,
            observacao: "Reativação da matrícula; sem crédito da aula avulsa.",
          },
        })
    await registrarLog(
      {
        autorId: params.autorId,
        acao: "PAGAMENTO",
        entidade: "Mensalidade",
        entidadeId: mensalidade.id,
        valorNovo: {
          reativacaoMatricula: true,
          competencia,
          valor: Number(mensalidade.valor),
          valorBase: Number(mensalidade.valorBase ?? mensalidade.valor),
          valorComDesconto: Number(mensalidade.valorComDesconto ?? mensalidade.valor),
          planoId: plano.id,
        },
        justificativa:
          "Mensalidade preparada para reativação; matrícula permanece trancada até o recebimento.",
      },
      tx,
    )
    return { ok: true as const, mensalidade, plano }
  })
}

/** Chamado exclusivamente após a baixa validada de um PAYMENT_RECEIVED, na mesma transação. */
export async function efetivarReativacaoMatricula(
  tx: Prisma.TransactionClient,
  mensalidade: Pick<
    Mensalidade,
    | "id"
    | "alunoId"
    | "planoId"
    | "valor"
    | "repasseSnapshot"
    | "reativacaoMatricula"
    | "reativadaEm"
  >,
  recebidaEm: Date,
) {
  if (!mensalidade.reativacaoMatricula || mensalidade.reativadaEm) return
  await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${mensalidade.alunoId} FOR UPDATE`
  const aluno = await tx.aluno.findUnique({ where: { id: mensalidade.alunoId } })
  if (
    !aluno ||
    (aluno.status !== "TRANCADO" &&
      !(aluno.status === "ATIVO" && aluno.tipo === "AVULSO" && !aluno.planoId))
  )
    return
  if (aluno.planoId && aluno.planoId !== mensalidade.planoId) {
    throw new Error("O plano foi alterado durante a reativação. Conciliação necessária.")
  }
  const modalidadeIds = [
    ...new Set(
      lerRepasseSnapshotMensalidade(mensalidade.repasseSnapshot)
        .filter((item) => !item.plataformaExterna && item.modalidadeId)
        .map((item) => item.modalidadeId!),
    ),
  ]
  if (!mensalidade.planoId || !modalidadeIds.length) {
    throw new Error("A mensalidade de reativação não possui plano ou modalidade.")
  }
  if (!aluno.planoId) {
    for (const modalidadeId of modalidadeIds) {
      await tx.alunoPlanoModalidade.upsert({
        where: { alunoId_modalidadeId: { alunoId: aluno.id, modalidadeId } },
        update: { plataformaExterna: null },
        create: { alunoId: aluno.id, modalidadeId, plataformaExterna: null },
      })
    }
  }
  await tx.aluno.update({
    where: { id: aluno.id },
    data: {
      status: "ATIVO",
      tipo: aluno.tipo === "AVULSO" ? "MENSALISTA" : aluno.tipo,
      planoId: mensalidade.planoId,
      ...(aluno.planoId ? {} : vencimentoDoPagamentoInicial(recebidaEm)),
    },
  })
  await tx.mensalidade.update({ where: { id: mensalidade.id }, data: { reativadaEm: recebidaEm } })
  await registrarLog(
    {
      autorId: null,
      acao: "STATUS_ALUNO",
      entidade: "Aluno",
      entidadeId: aluno.id,
      valorAntigo: { status: aluno.status, tipo: aluno.tipo, planoId: aluno.planoId },
      valorNovo: {
        status: "ATIVO",
        tipo: aluno.tipo === "AVULSO" ? "MENSALISTA" : aluno.tipo,
        planoId: mensalidade.planoId,
        mensalidadeId: mensalidade.id,
      },
      justificativa: "Matrícula reativada após recebimento da mensalidade pelo Asaas.",
    },
    tx,
  )
}
