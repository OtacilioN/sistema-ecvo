import { Prisma } from "@prisma/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WebhookAsaas } from "@/lib/validations/asaas"
import {
  aplicarWebhookPagamentoMatricula,
  reconciliarPagamentosAulasAvulsas,
} from "./pagamento-matricula.service"

const mocks = vi.hoisted(() => ({
  tx: {
    $queryRaw: vi.fn(),
    acessoAulaAvulsa: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
    aluno: { update: vi.fn(), updateMany: vi.fn() },
    usuario: { findMany: vi.fn() },
    cobrancaMatriculaAsaas: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
    comparecimento: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    checkin: { findMany: vi.fn() },
  },
  registrarLog: vi.fn(),
  criarNotificacao: vi.fn(),
  agendarIsencaoTrancamento: vi.fn(),
  isencaoTrancamentoPendente: vi.fn(),
  buscarPendencias: vi.fn(),
  atualizarConferencia: vi.fn(),
  obterCobrancaAsaas: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: async (callback: (tx: typeof mocks.tx) => unknown) => callback(mocks.tx),
    cobrancaMatriculaAsaas: {
      findMany: mocks.buscarPendencias,
      updateMany: mocks.atualizarConferencia,
    },
  },
}))
vi.mock("@/lib/asaas/client", () => ({ obterCobrancaAsaas: mocks.obterCobrancaAsaas }))
vi.mock("@/lib/services/auditoria.service", () => ({ registrarLog: mocks.registrarLog }))
vi.mock("@/lib/services/notificacao.service", () => ({ criarNotificacao: mocks.criarNotificacao }))
vi.mock("@/lib/services/isencao-trancamento.service", () => ({
  agendarIsencaoTrancamento: mocks.agendarIsencaoTrancamento,
  isencaoTrancamentoPendente: mocks.isencaoTrancamentoPendente,
}))

const cobranca = {
  id: "cobranca-1",
  solicitacaoId: "solicitacao-1",
  acessoAulaAvulsaId: "acesso-1",
  status: "PENDENTE",
  statusAsaas: "PENDING",
  finalidade: "AULA_AVULSA",
  ativa: true,
  asaasPaymentId: "pay-1",
  asaasCustomerId: "cus-1",
  externalReference: "aula-avulsa:acesso-1:1",
  valor: new Prisma.Decimal(20),
  vencimentoAsaas: new Date("2026-12-16T03:00:00.000Z"),
} as const

const acesso = {
  aulaId: "aula-1",
  alunoId: "aluno-1",
  status: "PENDENTE_PAGAMENTO",
  cobrancaQuitacaoId: null,
  checkinId: null,
  aluno: {
    tipo: "AVULSO",
    status: "TRANCADO",
    planoId: null,
    usuarioId: "usuario-1",
    usuario: { nome: "Aluno" },
  },
  solicitacao: { modalidadePrincipalId: "modalidade-1" },
  aula: {
    inicio: new Date("2026-12-16T20:00:00.000Z"),
    fim: new Date("2026-12-16T21:00:00.000Z"),
    cancelada: false,
    turma: {
      capacidade: 1,
      ativa: true,
      ehEvento: false,
      modalidadeId: "modalidade-1",
      modalidade: { ativa: true },
    },
  },
}

function evento(event: string, customer = "cus-1"): WebhookAsaas {
  return {
    id: `evt-${event}`,
    event,
    dateCreated: "2026-12-16 14:00:00",
    payment: {
      id: "pay-1",
      customer,
      billingType: "PIX",
      externalReference: cobranca.externalReference,
      value: 20,
      dueDate: "2026-12-16",
      paymentDate: "2026-12-16 14:00:00",
    },
  }
}

const tx = mocks.tx as unknown as Prisma.TransactionClient

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-16T17:00:00.000Z"))
  mocks.tx.acessoAulaAvulsa.findUniqueOrThrow.mockResolvedValue(acesso)
  mocks.tx.cobrancaMatriculaAsaas.findUniqueOrThrow.mockResolvedValue(cobranca)
  mocks.tx.cobrancaMatriculaAsaas.update.mockImplementation(async ({ data }) => ({
    ...cobranca,
    ...data,
  }))
  mocks.tx.usuario.findMany.mockResolvedValue([{ id: "gestor-1" }])
  mocks.tx.comparecimento.findMany.mockResolvedValue([])
  mocks.tx.comparecimento.findUnique.mockResolvedValue(null)
  mocks.tx.checkin.findMany.mockResolvedValue([])
  mocks.tx.aluno.updateMany.mockResolvedValue({ count: 0 })
  mocks.criarNotificacao.mockResolvedValue(null)
})

afterEach(() => vi.useRealTimers())

describe("liquidação da recompra de aula avulsa", () => {
  it("aguarda o recebimento efetivo do PIX", async () => {
    await aplicarWebhookPagamentoMatricula(tx, cobranca, evento("PAYMENT_CONFIRMED"))

    expect(mocks.tx.cobrancaMatriculaAsaas.update).toHaveBeenCalledWith({
      where: { id: cobranca.id },
      data: expect.objectContaining({ status: "PENDENTE", statusAsaas: "CONFIRMED" }),
    })
    expect(mocks.tx.comparecimento.create).not.toHaveBeenCalled()
    expect(mocks.tx.aluno.update).not.toHaveBeenCalled()
  })

  it("libera apenas a aula da recompra e recupera uma matrícula trancada", async () => {
    await aplicarWebhookPagamentoMatricula(tx, cobranca, evento("PAYMENT_RECEIVED"))

    expect(mocks.tx.acessoAulaAvulsa.update).toHaveBeenCalledWith({
      where: { id: cobranca.acessoAulaAvulsaId },
      data: { status: "ATIVO", cobrancaQuitacaoId: cobranca.id },
    })
    expect(mocks.tx.comparecimento.create).toHaveBeenCalledWith({
      data: { alunoId: acesso.alunoId, aulaId: acesso.aulaId, status: "CONFIRMADO" },
    })
    expect(mocks.tx.aluno.update).toHaveBeenCalledWith({
      where: { id: acesso.alunoId },
      data: { status: "ATIVO" },
    })
  })

  it("preserva a baixa financeira quando a vaga foi preenchida antes da confirmação", async () => {
    mocks.tx.checkin.findMany.mockResolvedValue([{ alunoId: "outro-aluno" }])

    await aplicarWebhookPagamentoMatricula(tx, cobranca, evento("PAYMENT_RECEIVED"))

    expect(mocks.tx.acessoAulaAvulsa.update).toHaveBeenCalledWith({
      where: { id: cobranca.acessoAulaAvulsaId },
      data: { status: "CANCELADO", cobrancaQuitacaoId: cobranca.id },
    })
    expect(mocks.tx.cobrancaMatriculaAsaas.update).toHaveBeenCalledWith({
      where: { id: cobranca.id },
      data: expect.objectContaining({ status: "RECEBIDA", ativa: false }),
    })
    expect(mocks.tx.cobrancaMatriculaAsaas.update).toHaveBeenCalledWith({
      where: { id: cobranca.id },
      data: { ultimoErro: expect.stringContaining("lotada") },
    })
    expect(mocks.criarNotificacao).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ usuarioId: "gestor-1" }),
      { enviarPush: false },
    )
    expect(mocks.tx.comparecimento.create).not.toHaveBeenCalled()
    expect(mocks.tx.aluno.update).not.toHaveBeenCalled()
  })

  it("usa a mesma reserva quando o Asaas repete o evento de recebimento", async () => {
    mocks.tx.cobrancaMatriculaAsaas.findUniqueOrThrow.mockResolvedValue({
      ...cobranca,
      status: "RECEBIDA",
    })

    await aplicarWebhookPagamentoMatricula(tx, cobranca, evento("PAYMENT_RECEIVED"))

    expect(mocks.tx.cobrancaMatriculaAsaas.update).not.toHaveBeenCalled()
    expect(mocks.tx.comparecimento.create).not.toHaveBeenCalled()
  })

  it("preserva a reserva quando o PIX estornado é de outra tentativa", async () => {
    mocks.tx.acessoAulaAvulsa.findUniqueOrThrow.mockResolvedValue({
      ...acesso,
      status: "ATIVO",
      cobrancaQuitacaoId: "cobranca-2",
    })

    await aplicarWebhookPagamentoMatricula(tx, cobranca, evento("PAYMENT_REFUNDED"))

    expect(mocks.tx.acessoAulaAvulsa.update).not.toHaveBeenCalled()
    expect(mocks.tx.comparecimento.updateMany).not.toHaveBeenCalled()
    expect(mocks.tx.aluno.updateMany).not.toHaveBeenCalled()
  })

  it("encerra somente a reserva paga pelo PIX estornado", async () => {
    mocks.tx.acessoAulaAvulsa.findUniqueOrThrow.mockResolvedValue({
      ...acesso,
      status: "ATIVO",
      cobrancaQuitacaoId: cobranca.id,
    })

    await aplicarWebhookPagamentoMatricula(tx, cobranca, evento("PAYMENT_REFUNDED"))

    expect(mocks.tx.acessoAulaAvulsa.update).toHaveBeenCalledWith({
      where: { id: cobranca.acessoAulaAvulsaId },
      data: { status: "CANCELADO" },
    })
    expect(mocks.tx.comparecimento.updateMany).toHaveBeenCalledWith({
      where: { alunoId: acesso.alunoId, aulaId: acesso.aulaId, status: "CONFIRMADO" },
      data: { status: "CANCELADO_GESTOR", canceladoEm: expect.any(Date) },
    })
    expect(mocks.agendarIsencaoTrancamento).not.toHaveBeenCalled()
  })

  it("ignora a confirmação de cobrança com cliente divergente", async () => {
    const resultado = await aplicarWebhookPagamentoMatricula(
      tx,
      cobranca,
      evento("PAYMENT_RECEIVED", "cus-outra-pessoa"),
    )

    expect(resultado.ok).toBe(false)
    expect(mocks.tx.cobrancaMatriculaAsaas.update).not.toHaveBeenCalled()
  })

  it("liquida o recebimento de uma tentativa cancelada quando ainda há vaga", async () => {
    const cancelada = { ...cobranca, status: "CANCELADA", ativa: false } as const
    mocks.tx.cobrancaMatriculaAsaas.findUniqueOrThrow.mockResolvedValue(cancelada)

    await aplicarWebhookPagamentoMatricula(tx, cancelada, evento("PAYMENT_RECEIVED"))

    expect(mocks.tx.acessoAulaAvulsa.update).toHaveBeenCalledWith({
      where: { id: cobranca.acessoAulaAvulsaId },
      data: { status: "ATIVO", cobrancaQuitacaoId: cobranca.id },
    })
  })

  it("recupera o recebimento quando o webhook não atualizou a compra", async () => {
    const pendente = { ...cobranca, atualizadoEm: new Date("2026-12-16T16:00:00.000Z") }
    mocks.buscarPendencias.mockResolvedValue([pendente])
    mocks.tx.cobrancaMatriculaAsaas.findUniqueOrThrow
      .mockResolvedValueOnce(pendente)
      .mockResolvedValueOnce({ ...pendente, status: "RECEBIDA" })
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...evento("PAYMENT_RECEIVED").payment,
      status: "RECEIVED",
    })

    await expect(reconciliarPagamentosAulasAvulsas()).resolves.toEqual({
      ok: true,
      analisadas: 1,
      recebidas: 1,
      falhas: 0,
    })
    expect(mocks.obterCobrancaAsaas).toHaveBeenCalledWith(cobranca.asaasPaymentId)
    expect(mocks.tx.acessoAulaAvulsa.update).toHaveBeenCalledWith({
      where: { id: cobranca.acessoAulaAvulsaId },
      data: { status: "ATIVO", cobrancaQuitacaoId: cobranca.id },
    })
  })
})
