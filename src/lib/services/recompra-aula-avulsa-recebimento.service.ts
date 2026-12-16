import "server-only"
import type { Prisma } from "@prisma/client"
import { registrarLog } from "@/lib/services/auditoria.service"
import {
  agendarIsencaoTrancamento,
  isencaoTrancamentoPendente,
} from "@/lib/services/isencao-trancamento.service"
import { criarNotificacao } from "@/lib/services/notificacao.service"
import { formatarDataHora } from "@/lib/utils/datas"

async function notificarGestao(
  tx: Prisma.TransactionClient,
  params: { titulo: string; mensagem: string },
) {
  const gestores = await tx.usuario.findMany({
    where: { papel: "GESTOR", ativo: true },
    select: { id: true },
  })
  return Promise.all(
    gestores.map(({ id }) =>
      criarNotificacao(tx, { ...params, usuarioId: id, tipo: "MATRICULA" }, { enviarPush: false }),
    ),
  )
}

export async function concluirRecompraAulaAvulsa(
  tx: Prisma.TransactionClient,
  params: { acessoId: string; cobrancaId: string; recebidaEm: Date; agora?: Date },
) {
  const { acessoId, cobrancaId, recebidaEm } = params
  const agora = params.agora ?? new Date()
  const { aulaId, alunoId } = await tx.acessoAulaAvulsa.findUniqueOrThrow({
    where: { id: acessoId },
    select: { aulaId: true, alunoId: true },
  })
  // A reserva de vagas e o check-in também começam pelo lock da aula.
  await tx.$queryRaw`SELECT "id" FROM "Aula" WHERE "id" = ${aulaId} FOR UPDATE`
  await tx.$queryRaw`SELECT "id" FROM "AcessoAulaAvulsa" WHERE "id" = ${acessoId} FOR UPDATE`
  await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${alunoId} FOR UPDATE`
  const acesso = await tx.acessoAulaAvulsa.findUniqueOrThrow({
    where: { id: acessoId },
    include: {
      aluno: {
        select: {
          tipo: true,
          status: true,
          planoId: true,
          usuarioId: true,
          usuario: { select: { nome: true } },
          modalidadesPlano: {
            where: { plataformaExterna: null },
            select: { modalidadeId: true },
          },
        },
      },
      solicitacao: { select: { modalidadePrincipalId: true } },
      aula: {
        select: {
          inicio: true,
          fim: true,
          cancelada: true,
          turma: {
            select: {
              capacidade: true,
              ativa: true,
              ehEvento: true,
              modalidadeId: true,
              modalidade: { select: { ativa: true } },
            },
          },
        },
      },
    },
  })
  if (acesso.cobrancaQuitacaoId === cobrancaId) return []
  const { aluno, aula, solicitacao } = acesso

  const motivoRevisao = async () => {
    if (acesso.status !== "PENDENTE_PAGAMENTO") {
      return "Já existe pagamento ou conciliação para esta aula."
    }
    const avulsoElegivel =
      aluno.tipo === "AVULSO" &&
      !aluno.planoId &&
      (aluno.status === "ATIVO" || aluno.status === "TRANCADO")
    const mensalistaDaModalidade =
      aluno.tipo === "MENSALISTA" &&
      aluno.planoId &&
      aluno.status === "ATIVO" &&
      aluno.modalidadesPlano.some(({ modalidadeId }) => modalidadeId === aula.turma.modalidadeId)
    if (!(avulsoElegivel || mensalistaDaModalidade)) {
      return "A situação da matrícula mudou antes da confirmação do pagamento."
    }
    if (
      aula.cancelada ||
      !aula.turma.ativa ||
      aula.turma.ehEvento ||
      !aula.turma.modalidade.ativa ||
      aula.turma.modalidadeId !== solicitacao.modalidadePrincipalId
    ) {
      return "A aula escolhida ficou indisponível."
    }
    if (aula.fim <= agora || aula.fim <= recebidaEm) {
      return "A aula terminou antes da confirmação do pagamento."
    }

    if (aluno.status === "TRANCADO" && (await isencaoTrancamentoPendente(tx, alunoId))) {
      throw new Error("A isenção do trancamento está em andamento. Aguarde a conciliação.")
    }
    if (aula.turma.capacidade <= 0) return null

    const [comparecimentos, checkins] = await Promise.all([
      tx.comparecimento.findMany({
        where: { aulaId, status: { in: ["CONFIRMADO", "CONVERTIDO_CHECKIN"] } },
        select: { alunoId: true },
      }),
      tx.checkin.findMany({ where: { aulaId, status: "VALIDO" }, select: { alunoId: true } }),
    ])
    const ocupantes = new Set([
      ...comparecimentos.map((item) => item.alunoId),
      ...checkins.map((item) => item.alunoId),
    ])
    return !ocupantes.has(alunoId) && ocupantes.size >= aula.turma.capacidade
      ? "A aula escolhida ficou lotada."
      : null
  }

  const motivo = await motivoRevisao()
  const notificacoes = []
  const dataAula = formatarDataHora(aula.inicio)
  if (motivo) {
    const estavaPendente = acesso.status === "PENDENTE_PAGAMENTO"
    if (estavaPendente) {
      await tx.acessoAulaAvulsa.update({
        where: { id: acessoId },
        data: { status: "CANCELADO", cobrancaQuitacaoId: cobrancaId },
      })
    }
    await tx.cobrancaMatriculaAsaas.update({
      where: { id: cobrancaId },
      data: { ultimoErro: `Pagamento recebido e encaminhado à gestão. ${motivo}` },
    })
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "AcessoAulaAvulsa",
        entidadeId: acessoId,
        valorAntigo: { status: acesso.status },
        valorNovo: { status: estavaPendente ? "CANCELADO" : acesso.status, cobrancaId },
        justificativa: motivo,
      },
      tx,
    )
    notificacoes.push(
      ...(await notificarGestao(tx, {
        titulo: "Aula avulsa paga aguardando conciliação",
        mensagem: `${aluno.usuario.nome} pagou a aula de ${dataAula}. ${motivo}`,
      })),
      await criarNotificacao(
        tx,
        {
          usuarioId: aluno.usuarioId,
          tipo: "FINANCEIRO",
          titulo: "Pagamento de aula avulsa em análise",
          mensagem: `Recebemos o PIX da aula de ${dataAula}. A ECVO vai analisar a compra.`,
        },
        { enviarPush: false },
      ),
    )
    return notificacoes.filter((notificacao) => notificacao !== null)
  }

  await tx.acessoAulaAvulsa.update({
    where: { id: acessoId },
    data: { status: "ATIVO", cobrancaQuitacaoId: cobrancaId },
  })
  const comparecimento = await tx.comparecimento.findUnique({
    where: { alunoId_aulaId: { alunoId, aulaId } },
    select: { id: true, status: true },
  })
  if (!comparecimento) {
    await tx.comparecimento.create({ data: { alunoId, aulaId, status: "CONFIRMADO" } })
  } else if (!["CONFIRMADO", "CONVERTIDO_CHECKIN"].includes(comparecimento.status)) {
    await tx.comparecimento.update({
      where: { id: comparecimento.id },
      data: { status: "CONFIRMADO", canceladoEm: null },
    })
  }
  if (aluno.status === "TRANCADO") {
    await tx.aluno.update({ where: { id: alunoId }, data: { status: "ATIVO" } })
    await registrarLog(
      {
        autorId: null,
        acao: "STATUS_ALUNO",
        entidade: "Aluno",
        entidadeId: alunoId,
        valorAntigo: { status: "TRANCADO" },
        valorNovo: { status: "ATIVO", acessoAulaAvulsaId: acessoId },
        justificativa: "Nova aula avulsa quitada pelo Asaas.",
      },
      tx,
    )
  }
  await registrarLog(
    {
      autorId: null,
      acao: "PAGAMENTO",
      entidade: "AcessoAulaAvulsa",
      entidadeId: acessoId,
      valorAntigo: { status: acesso.status },
      valorNovo: { status: "ATIVO", cobrancaId, aulaId },
      justificativa: "Nova aula avulsa quitada pelo Asaas.",
    },
    tx,
  )
  const notificacao = await criarNotificacao(
    tx,
    {
      usuarioId: aluno.usuarioId,
      tipo: "FINANCEIRO",
      titulo: "Aula avulsa confirmada",
      mensagem: `Recebemos o PIX. Sua vaga na aula de ${dataAula} está confirmada.`,
    },
    { enviarPush: false },
  )
  return notificacao ? [notificacao] : []
}

export async function tratarEstornoRecompraAulaAvulsa(
  tx: Prisma.TransactionClient,
  params: { acessoId: string; cobrancaId: string; parcial: boolean },
) {
  const { acessoId, cobrancaId, parcial } = params
  const { aulaId, alunoId } = await tx.acessoAulaAvulsa.findUniqueOrThrow({
    where: { id: acessoId },
    select: { aulaId: true, alunoId: true },
  })
  await tx.$queryRaw`SELECT "id" FROM "Aula" WHERE "id" = ${aulaId} FOR UPDATE`
  await tx.$queryRaw`SELECT "id" FROM "AcessoAulaAvulsa" WHERE "id" = ${acessoId} FOR UPDATE`
  await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${alunoId} FOR UPDATE`
  const acesso = await tx.acessoAulaAvulsa.findUniqueOrThrow({
    where: { id: acessoId },
    include: {
      aluno: { select: { status: true, usuarioId: true, usuario: { select: { nome: true } } } },
      aula: { select: { inicio: true } },
    },
  })
  const removeAcesso =
    !parcial &&
    acesso.cobrancaQuitacaoId === cobrancaId &&
    (acesso.status === "ATIVO" || acesso.status === "USADO")
  if (removeAcesso) {
    await tx.acessoAulaAvulsa.update({ where: { id: acessoId }, data: { status: "CANCELADO" } })
    if (acesso.status === "ATIVO" && !acesso.checkinId) {
      await tx.comparecimento.updateMany({
        where: { alunoId: acesso.alunoId, aulaId, status: "CONFIRMADO" },
        data: { status: "CANCELADO_GESTOR", canceladoEm: new Date() },
      })
    }
    const trancados = await tx.aluno.updateMany({
      where: {
        id: alunoId,
        tipo: "AVULSO",
        planoId: null,
        status: { in: ["ATIVO", "INADIMPLENTE"] },
        acessosAulaAvulsa: {
          none: {
            status: { in: ["ATIVO", "USADO"] },
            prazoConversao: { gt: new Date() },
            aula: { cancelada: false },
          },
        },
      },
      data: { status: "TRANCADO" },
    })
    if (trancados.count) {
      await agendarIsencaoTrancamento(tx, alunoId, null)
      await registrarLog(
        {
          autorId: null,
          acao: "STATUS_ALUNO",
          entidade: "Aluno",
          entidadeId: alunoId,
          valorAntigo: { status: acesso.aluno.status },
          valorNovo: { status: "TRANCADO", acessoAulaAvulsaId: acessoId },
          justificativa: "A última aula avulsa vigente foi estornada.",
        },
        tx,
      )
    }
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "AcessoAulaAvulsa",
        entidadeId: acessoId,
        valorAntigo: { status: acesso.status },
        valorNovo: { status: "CANCELADO", cobrancaId },
        justificativa: "Estorno integral da aula avulsa confirmado pelo Asaas.",
      },
      tx,
    )
  }
  // A presença já registrada e o vínculo mensal são preservados para a conciliação.
  const notificacoes = await notificarGestao(tx, {
    titulo: parcial ? "Estorno parcial de aula avulsa" : "Estorno de aula avulsa",
    mensagem: `${acesso.aluno.usuario.nome} teve estorno ${parcial ? "parcial" : "integral"} no pagamento da aula de ${formatarDataHora(acesso.aula.inicio)}.`,
  })
  notificacoes.push(
    await criarNotificacao(
      tx,
      {
        usuarioId: acesso.aluno.usuarioId,
        tipo: "FINANCEIRO",
        titulo: parcial ? "Estorno parcial de aula avulsa" : "Pagamento de aula avulsa estornado",
        mensagem: removeAcesso
          ? "O pagamento foi estornado e o acesso avulso desta aula foi encerrado."
          : "O estorno do pagamento foi registrado. A ECVO vai conferir a compra.",
      },
      { enviarPush: false },
    ),
  )
  return notificacoes.filter((notificacao) => notificacao !== null)
}
