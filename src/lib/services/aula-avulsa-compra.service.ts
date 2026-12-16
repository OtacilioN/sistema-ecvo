import "server-only"
import type { Prisma } from "@prisma/client"
import { planoCompativelComAulaAvulsa, VALOR_AULA_AVULSA } from "@/lib/aula-avulsa"
import { db } from "@/lib/db"
import { registrarLog } from "@/lib/services/auditoria.service"
import {
  chaveCompetencia,
  dataCivilParaDate,
  fimExclusivoDaSemanaAcademia,
  fimExclusivoDoDiaAcademia,
  formatarDataInput,
  inicioDoDiaAcademia,
} from "@/lib/utils/datas"

export async function obterCadastroRecompraAulaAvulsa(
  alunoId: string,
  client: Pick<Prisma.TransactionClient, "aluno"> = db,
) {
  const aluno = await client.aluno.findFirst({
    where: {
      id: alunoId,
      tipo: "AVULSO",
      planoId: null,
      status: { in: ["ATIVO", "TRANCADO"] },
      solicitacaoMatricula: { tipoPagamento: "AULA_AVULSA", status: "APROVADA" },
    },
    select: {
      solicitacaoMatricula: {
        select: {
          id: true,
          nome: true,
          email: true,
          cpf: true,
          telefone: true,
          modalidadePrincipal: { select: { id: true, nome: true } },
          plano: { select: { ativo: true, periodicidade: true, valor: true } },
        },
      },
    },
  })
  const cadastro = aluno?.solicitacaoMatricula
  if (!cadastro) return null
  return {
    ...cadastro,
    modalidade: cadastro.modalidadePrincipal,
    disponivel: Boolean(
      cadastro.cpf &&
        cadastro.plano?.ativo &&
        cadastro.plano.periodicidade === "MENSAL" &&
        planoCompativelComAulaAvulsa(Number(cadastro.plano.valor)),
    ),
  }
}

export function filtrosAulasDeRecompra(alunoId: string, modalidadeId: string, agora: Date) {
  return {
    inicio: { gt: agora },
    cancelada: false,
    turma: { modalidadeId, ativa: true, ehEvento: false, modalidade: { ativa: true } },
    acessosAvulsos: { none: { alunoId } },
  } satisfies Prisma.AulaWhereInput
}

export function filtrosAulasMesmoDia(modalidadeId: string, inicio: Date) {
  return {
    cancelada: false,
    inicio: { gte: inicioDoDiaAcademia(inicio), lt: fimExclusivoDoDiaAcademia(inicio) },
    turma: { modalidadeId },
  } satisfies Prisma.AulaWhereInput
}

const aulaDaCompra = {
  id: true,
  inicio: true,
  fim: true,
  cancelada: true,
  turma: { select: { nome: true, local: true } },
} satisfies Prisma.AulaSelect

export async function listarRecomprasAulaAvulsa(alunoId: string) {
  const cadastro = await obterCadastroRecompraAulaAvulsa(alunoId)
  if (!cadastro) return null
  const agora = new Date()
  const filtroAulasDoAluno = {
    cancelada: false,
    inicio: { gte: inicioDoDiaAcademia(agora) },
    turma: { modalidadeId: cadastro.modalidade.id },
    OR: [
      {
        acessosAvulsos: {
          some: { alunoId, status: { in: ["PENDENTE_PAGAMENTO", "ATIVO", "USADO"] } },
        },
      },
      { checkins: { some: { alunoId, status: { in: ["VALIDO", "PENDENTE_REVISAO"] } } } },
    ],
  } satisfies Prisma.AulaWhereInput
  const [aulas, acessos, aulasDoAluno] = await Promise.all([
    cadastro.disponivel
      ? db.aula.findMany({
          where: filtrosAulasDeRecompra(alunoId, cadastro.modalidade.id, agora),
          orderBy: { inicio: "asc" },
          take: 60,
          select: aulaDaCompra,
        })
      : [],
    db.acessoAulaAvulsa.findMany({
      where: { alunoId, cobrancasAsaas: { some: { finalidade: "AULA_AVULSA" } } },
      orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
      take: 30,
      select: {
        id: true,
        aulaId: true,
        status: true,
        aula: { select: aulaDaCompra },
        cobrancasAsaas: {
          where: { finalidade: "AULA_AVULSA" },
          orderBy: { geracao: "desc" },
          take: 1,
          select: {
            status: true,
            statusAsaas: true,
            pixCopiaECola: true,
            qrCodeExpiraEm: true,
            ultimoErro: true,
          },
        },
      },
    }),
    cadastro.disponivel
      ? db.aula.findMany({ where: filtroAulasDoAluno, select: { inicio: true } })
      : [],
  ])
  const diasOcupados = new Set(aulasDoAluno.map(({ inicio }) => formatarDataInput(inicio)))
  return {
    modalidade: cadastro.modalidade.nome,
    disponivel: cadastro.disponivel,
    aulas: aulas.filter((aula) => !diasOcupados.has(formatarDataInput(aula.inicio))),
    compras: acessos.map(({ cobrancasAsaas, ...acesso }) => ({
      ...acesso,
      cobranca: cobrancasAsaas[0] ?? null,
    })),
  }
}

export type PedidoRecompra = {
  alunoId: string
  aulaId: string
  autorId: string
  verificar?: boolean
}

export function criarCobrancaRecompra(
  tx: Prisma.TransactionClient,
  acesso: { id: string; solicitacaoId: string },
  geracao: number,
  asaasCustomerId: string | null,
  agora: Date,
) {
  return tx.cobrancaMatriculaAsaas.create({
    data: {
      solicitacaoId: acesso.solicitacaoId,
      acessoAulaAvulsaId: acesso.id,
      finalidade: "AULA_AVULSA",
      geracao,
      asaasCustomerId,
      externalReference: `aula-avulsa:${acesso.id}:${geracao}`,
      competencia: chaveCompetencia(agora),
      valor: VALOR_AULA_AVULSA,
      vencimentoAsaas: dataCivilParaDate(formatarDataInput(agora)),
    },
  })
}

export async function reservarPixRecompra(pedido: PedidoRecompra) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Aula" WHERE "id" = ${pedido.aulaId} FOR UPDATE`
    await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${pedido.alunoId} FOR UPDATE`
    const cadastro = await obterCadastroRecompraAulaAvulsa(pedido.alunoId, tx)
    if (!cadastro) return { ok: false as const, motivo: "Seu cadastro não aceita compra avulsa." }

    const existente = await tx.acessoAulaAvulsa.findUnique({
      where: { alunoId_aulaId: { alunoId: pedido.alunoId, aulaId: pedido.aulaId } },
      include: {
        aula: {
          select: {
            inicio: true,
            cancelada: true,
            turma: {
              select: {
                ativa: true,
                ehEvento: true,
                modalidadeId: true,
                modalidade: { select: { ativa: true } },
              },
            },
          },
        },
        cobrancasAsaas: {
          where: { finalidade: "AULA_AVULSA" },
          orderBy: { geracao: "desc" },
          take: 1,
        },
      },
    })
    const agora = new Date()
    if (existente) {
      const cobranca = existente.cobrancasAsaas[0]
      if (!cobranca) return { ok: false as const, motivo: "Já existe um acesso para esta aula." }
      const podeEmitir =
        existente.status === "PENDENTE_PAGAMENTO" &&
        !existente.aula.cancelada &&
        existente.aula.inicio > agora &&
        existente.aula.turma.ativa &&
        !existente.aula.turma.ehEvento &&
        existente.aula.turma.modalidade.ativa &&
        existente.aula.turma.modalidadeId === cadastro.modalidade.id &&
        cadastro.disponivel
      return { ok: true as const, existente: true, podeEmitir, cadastro, cobranca }
    }
    if (pedido.verificar) return { ok: false as const, motivo: "Compra não encontrada." }
    if (!cadastro.disponivel) return { ok: false as const, motivo: "Compra avulsa indisponível." }

    const aula = await tx.aula.findFirst({
      where: {
        ...filtrosAulasDeRecompra(pedido.alunoId, cadastro.modalidade.id, agora),
        id: pedido.aulaId,
      },
      select: { id: true, inicio: true, turma: { select: { capacidade: true } } },
    })
    if (!aula) return { ok: false as const, motivo: "Esta aula não está disponível para compra." }
    const mesmoDia = filtrosAulasMesmoDia(cadastro.modalidade.id, aula.inicio)
    const [outroAcesso, outroCheckin, comparecimentos, checkins, inicial] = await Promise.all([
      tx.acessoAulaAvulsa.findFirst({
        where: {
          alunoId: pedido.alunoId,
          status: { in: ["PENDENTE_PAGAMENTO", "ATIVO", "USADO"] },
          aula: mesmoDia,
        },
        select: { id: true },
      }),
      tx.checkin.findFirst({
        where: {
          alunoId: pedido.alunoId,
          status: { in: ["VALIDO", "PENDENTE_REVISAO"] },
          aula: mesmoDia,
        },
        select: { id: true },
      }),
      tx.comparecimento.findMany({
        where: { aulaId: aula.id, status: { in: ["CONFIRMADO", "CONVERTIDO_CHECKIN"] } },
        select: { alunoId: true },
      }),
      tx.checkin.findMany({
        where: { aulaId: aula.id, status: "VALIDO" },
        select: { alunoId: true },
      }),
      tx.cobrancaMatriculaAsaas.findFirst({
        where: {
          solicitacaoId: cadastro.id,
          acessoAulaAvulsaId: null,
          finalidade: "AULA_AVULSA",
          asaasCustomerId: { not: null },
        },
        orderBy: { geracao: "desc" },
        select: { asaasCustomerId: true },
      }),
    ])
    if (outroAcesso || outroCheckin) {
      return {
        ok: false as const,
        motivo: "Já existe uma aula desta modalidade para você nesse dia.",
      }
    }
    const ocupacao = new Set([...comparecimentos, ...checkins].map(({ alunoId }) => alunoId))
    if (
      aula.turma.capacidade > 0 &&
      ocupacao.size >= aula.turma.capacidade &&
      !ocupacao.has(pedido.alunoId)
    ) {
      return { ok: false as const, motivo: "Esta aula está lotada. Escolha outro horário." }
    }
    const acesso = await tx.acessoAulaAvulsa.create({
      data: {
        alunoId: pedido.alunoId,
        aulaId: aula.id,
        solicitacaoId: cadastro.id,
        status: "PENDENTE_PAGAMENTO",
        prazoConversao: fimExclusivoDaSemanaAcademia(aula.inicio),
      },
      select: { id: true, solicitacaoId: true },
    })
    const cobranca = await criarCobrancaRecompra(
      tx,
      acesso,
      1,
      inicial?.asaasCustomerId ?? null,
      agora,
    )
    await registrarLog(
      {
        autorId: pedido.autorId,
        acao: "PAGAMENTO",
        entidade: "AcessoAulaAvulsa",
        entidadeId: acesso.id,
        valorNovo: { aulaId: aula.id, cobrancaId: cobranca.id, status: "PENDENTE_PAGAMENTO" },
      },
      tx,
    )
    return { ok: true as const, existente: false, podeEmitir: true, cadastro, cobranca }
  })
}
