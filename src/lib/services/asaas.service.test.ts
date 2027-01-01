import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const tx = {
    solicitacaoMatricula: { findUnique: vi.fn() },
    operacaoIsencaoTrancamento: { findFirst: vi.fn() },
    $queryRaw: vi.fn(),
    eventoWebhookAsaas: { createMany: vi.fn(), delete: vi.fn(), findFirst: vi.fn() },
    clienteAsaas: { findUnique: vi.fn() },
    cobrancaMatriculaAsaas: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    cobrancaReativacaoAsaas: { findFirst: vi.fn() },
    cobrancaAsaas: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
    },
    mensalidade: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    notificacao: { create: vi.fn(), createMany: vi.fn() },
    usuario: { findMany: vi.fn() },
    contratoPixAutomatico: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    aluno: { update: vi.fn(), updateMany: vi.fn() },
    contaAsaasProfessor: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    splitPagamentoAsaas: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  }
  const db = {
    cobrancaAsaas: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    contratoPixAutomatico: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    mensalidade: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
    aluno: { findUnique: vi.fn() },
    splitPagamentoAsaas: { findMany: vi.fn() },
    $transaction: vi.fn(async (callback: ((cliente: typeof tx) => unknown) | Promise<unknown>[]) =>
      Array.isArray(callback) ? Promise.all(callback) : callback(tx),
    ),
  }
  return {
    db,
    tx,
    obterCobrancaAsaas: vi.fn(),
    obterAutorizacaoPixAutomaticoAsaas: vi.fn(),
    cancelarAutorizacaoPixAutomaticoAsaas: vi.fn(),
    criarCobrancaAsaas: vi.fn(),
    criarAutorizacaoPixAutomaticoAsaas: vi.fn(),
    gerarMensalidade: vi.fn(),
    excluirCobrancaAsaas: vi.fn(),
    listarCobrancasAsaas: vi.fn(),
    listarAutorizacoesPixAutomaticoAsaas: vi.fn(),
    obterQrCodePixAsaas: vi.fn(),
    registrarLog: vi.fn(),
    sincronizarStatusFinanceiroAluno: vi.fn(),
    efetivarReativacaoMatricula: vi.fn(),
    enviarPushParaNotificacoes: vi.fn(),
  }
})

vi.mock("@/lib/db", () => ({ db: mocks.db }))
vi.mock("@/lib/asaas/client", () => ({
  cancelarAutorizacaoPixAutomaticoAsaas: mocks.cancelarAutorizacaoPixAutomaticoAsaas,
  criarAutorizacaoPixAutomaticoAsaas: mocks.criarAutorizacaoPixAutomaticoAsaas,
  criarClienteAsaas: vi.fn(),
  criarCobrancaAsaas: mocks.criarCobrancaAsaas,
  erroApiAsaasTemCodigo: (erro: unknown, codigo: string) =>
    Boolean(
      erro &&
        typeof erro === "object" &&
        Reflect.get(erro, "name") === "ErroApiAsaas" &&
        Array.isArray(Reflect.get(erro, "codes")) &&
        Reflect.get(erro, "codes").includes(codigo),
    ),
  excluirCobrancaAsaas: mocks.excluirCobrancaAsaas,
  listarAutorizacoesPixAutomaticoAsaas: mocks.listarAutorizacoesPixAutomaticoAsaas,
  listarClientesAsaas: vi.fn(),
  listarCobrancasAsaas: mocks.listarCobrancasAsaas,
  obterAutorizacaoPixAutomaticoAsaas: mocks.obterAutorizacaoPixAutomaticoAsaas,
  obterCobrancaAsaas: mocks.obterCobrancaAsaas,
  obterQrCodePixAsaas: mocks.obterQrCodePixAsaas,
}))
vi.mock("@/lib/services/auditoria.service", () => ({ registrarLog: mocks.registrarLog }))
vi.mock("@/lib/services/matricula-trancada.service", () => ({
  efetivarReativacaoMatricula: mocks.efetivarReativacaoMatricula,
}))
vi.mock("@/lib/services/notificacao.service", () => ({
  enviarPushParaNotificacoes: mocks.enviarPushParaNotificacoes,
}))
vi.mock("@/lib/services/financeiro.service", () => ({
  calcularRepasseFinanceiro: vi.fn(),
  gerarMensalidade: mocks.gerarMensalidade,
  lerRepasseSnapshotMensalidade: () => [],
  sincronizarStatusFinanceiroAluno: mocks.sincronizarStatusFinanceiroAluno,
  sincronizarValorMensalidadeAdimplencia: async (tx: typeof mocks.tx, mensalidadeId: string) =>
    tx.mensalidade.findUnique({ where: { id: mensalidadeId } }),
  statusMensalidadeEfetivo: ({ vencimento }: { vencimento: Date }) =>
    vencimento.getTime() < Date.now() ? "VENCIDA" : "EM_ABERTO",
}))

import {
  cancelarCobrancaAsaasAntesDeBaixaManual,
  cancelarCobrancaAsaasPendente,
  cancelarPixAutomatico,
  configurarTipoCobrancaPix,
  gerarCobrancaPixMensal,
  processarCobrancasPixAutomaticoPendentes,
  processarWebhookAsaas,
  reconciliarPendenciasAsaas,
  sincronizarCobrancasDescontoAdimplencia,
  verificarPagamentoReativacaoAsaas,
} from "./asaas.service"
import * as pagamentoMatriculaService from "./pagamento-matricula.service"

const vencimento = new Date("2026-09-10T12:00:00.000Z")
const cobrancaLocal = {
  id: "cobranca-1",
  mensalidadeId: "mensalidade-1",
  contratoPixAutomaticoId: null,
  asaasPaymentId: "pay_1",
  externalReference: "mensalidade:mensalidade-1",
  valorCobrado: null,
  tipo: "PIX_MENSAL" as const,
  status: "PENDENTE" as const,
  mensalidade: {
    valor: 150,
    vencimento,
    aluno: { clienteAsaas: { asaasCustomerId: "cus_1" } },
  },
  contratoPixAutomatico: null,
}

beforeEach(() => {
  mocks.db.cobrancaAsaas.updateMany.mockResolvedValue({ count: 1 })
  mocks.tx.splitPagamentoAsaas.findMany.mockResolvedValue([])
  mocks.tx.contaAsaasProfessor.findMany.mockResolvedValue([])
  mocks.db.splitPagamentoAsaas.findMany.mockResolvedValue([])
  mocks.tx.contratoPixAutomatico.findUniqueOrThrow.mockResolvedValue({
    status: "ATIVO",
    totalCiclos: 6,
  })
})

afterEach(() => {
  vi.useRealTimers()
})

function pagamentoRemoto(status: "RECEIVED" | "REFUNDED" | "PARTIALLY_REFUNDED" = "RECEIVED") {
  return {
    object: "payment" as const,
    id: "pay_1",
    customer: "cus_1",
    billingType: "PIX" as const,
    value: 150,
    status,
    dueDate: "2026-09-10",
    paymentDate: "2026-09-10",
    externalReference: "mensalidade:mensalidade-1",
    pixAutomaticAuthorizationId: null,
  }
}

describe("sincronizarCobrancasDescontoAdimplencia", () => {
  const mensalidade = {
    id: "mensalidade-1",
    status: "VENCIDA" as const,
    valor: 100,
    valorBase: 120,
    valorComDesconto: 100,
    vencimento,
  }
  const cobranca = {
    ...cobrancaLocal,
    ativa: true,
    valorCobrado: 100,
    atualizadoEm: vencimento,
    mensalidade: {
      ...mensalidade,
      aluno: { clienteAsaas: { asaasCustomerId: "cus_1" } },
    },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([cobranca])
    mocks.db.cobrancaAsaas.findUnique.mockResolvedValue(cobranca)
    mocks.db.cobrancaAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({ ...cobranca, status: "CANCELANDO" })
    mocks.tx.mensalidade.findUnique.mockResolvedValue(mensalidade)
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      status: "OVERDUE",
      value: 100,
    })
    mocks.excluirCobrancaAsaas.mockResolvedValue({ deleted: true, id: "pay_1" })
  })

  it("mantém o QR e o contrato até o fim do dia do vencimento", async () => {
    const resultado = await sincronizarCobrancasDescontoAdimplencia(
      new Date("2026-09-11T02:59:59.999Z"),
    )

    expect(resultado).toEqual({ ok: true, analisadas: 1, canceladas: 0, falhas: [] })
    expect(mocks.obterCobrancaAsaas).not.toHaveBeenCalled()
    expect(mocks.excluirCobrancaAsaas).not.toHaveBeenCalled()
    expect(mocks.cancelarAutorizacaoPixAutomaticoAsaas).not.toHaveBeenCalled()
  })

  it("confirma a exclusão remota antes de invalidar o QR e permitir o novo valor", async () => {
    const resultado = await sincronizarCobrancasDescontoAdimplencia(
      new Date("2026-09-11T03:00:00.000Z"),
    )

    expect(resultado).toEqual({ ok: true, analisadas: 1, canceladas: 1, falhas: [] })
    expect(mocks.excluirCobrancaAsaas).toHaveBeenCalledWith("pay_1")
    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenCalledWith({
      where: { id: "cobranca-1" },
      data: expect.objectContaining({ status: "CANCELADA", ativa: false, pixCopiaECola: null }),
    })
    expect(mocks.excluirCobrancaAsaas.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.tx.cobrancaAsaas.update.mock.invocationCallOrder[0],
    )
    expect(mocks.cancelarAutorizacaoPixAutomaticoAsaas).not.toHaveBeenCalled()
  })

  it("preserva o bloqueio e não cria outra cobrança quando a exclusão remota falha", async () => {
    mocks.excluirCobrancaAsaas.mockRejectedValueOnce(new Error("Falha temporária remota."))

    const resultado = await sincronizarCobrancasDescontoAdimplencia(
      new Date("2026-09-11T03:00:00.000Z"),
    )

    expect(resultado.ok).toBe(false)
    expect(resultado.canceladas).toBe(0)
    expect(mocks.tx.cobrancaAsaas.update).not.toHaveBeenCalled()
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
    expect(mocks.tx.mensalidade.findUnique).not.toHaveBeenCalled()
    expect(mocks.db.cobrancaAsaas.updateMany).toHaveBeenCalledWith({
      where: { id: "cobranca-1", status: "CANCELANDO" },
      data: { status: "ERRO", ultimoErro: "Falha temporária remota." },
    })
  })
})

describe("processarWebhookAsaas", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.db.cobrancaAsaas.findFirst.mockResolvedValue({ id: "cobranca-1" })
    mocks.tx.eventoWebhookAsaas.createMany.mockResolvedValue({ count: 1 })
    mocks.tx.splitPagamentoAsaas.findMany.mockResolvedValue([])
    mocks.tx.contaAsaasProfessor.findMany.mockResolvedValue([])
    mocks.db.splitPagamentoAsaas.findMany.mockResolvedValue([])
    mocks.tx.cobrancaMatriculaAsaas.findFirst.mockResolvedValue(null)
    mocks.tx.cobrancaMatriculaAsaas.findUnique.mockImplementation(() =>
      mocks.tx.cobrancaMatriculaAsaas.findFirst(),
    )
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR ? cobrancaLocal : null,
    )
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({ status: "PENDENTE", ativa: true })
    mocks.tx.cobrancaAsaas.update.mockResolvedValue({ id: "cobranca-1" })
    mocks.tx.cobrancaAsaas.updateMany.mockResolvedValue({ count: 0 })
    mocks.tx.cobrancaAsaas.count.mockResolvedValue(0)
    mocks.tx.cobrancaAsaas.groupBy.mockResolvedValue([])
    mocks.tx.contratoPixAutomatico.updateMany.mockResolvedValue({ count: 0 })
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 150,
      vencimento,
      status: "EM_ABERTO",
      formaPagamento: null,
      observacao: null,
      aluno: { usuarioId: "usuario-1" },
    })
    mocks.tx.mensalidade.updateMany.mockResolvedValue({ count: 1 })
    mocks.tx.notificacao.create.mockResolvedValue({ id: "notificacao-1" })
    mocks.tx.usuario.findMany.mockResolvedValue([])
    mocks.obterCobrancaAsaas.mockResolvedValue(pagamentoRemoto())
  })

  it("confirma o pagamento no Asaas e só então baixa a mensalidade", async () => {
    const resultado = await processarWebhookAsaas({
      id: "evt_1",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.obterCobrancaAsaas).toHaveBeenCalledWith("pay_1")
    expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledWith({
      where: { id: "mensalidade-1", status: { in: ["EM_ABERTO", "VENCIDA"] } },
      data: {
        status: "PAGA",
        pagoEm: new Date("2026-09-10T15:00:00.000Z"),
        formaPagamento: "PIX_ASAAS",
        cobrancaQuitacaoAsaasId: "cobranca-1",
      },
    })
    expect(mocks.sincronizarStatusFinanceiroAluno).toHaveBeenCalledWith(mocks.tx, "aluno-1")
  })

  it("preserva a isenção e alerta gestores quando o pagamento chega depois dela", async () => {
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({ status: "CANCELADA", ativa: false })
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 150,
      vencimento,
      status: "ISENTA",
      aluno: { usuarioId: "usuario-1" },
    })
    mocks.tx.usuario.findMany.mockResolvedValue([{ id: "gestor-1" }])

    const resultado = await processarWebhookAsaas({
      id: "evt_recebido_apos_isencao",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
    expect(mocks.efetivarReativacaoMatricula).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenCalledWith({
      where: { id: "cobranca-1" },
      data: expect.objectContaining({
        ultimoErro: "Pagamento identificado após isenção; conciliação manual necessária.",
      }),
    })
    expect(mocks.registrarLog).toHaveBeenCalledWith(
      expect.objectContaining({
        entidade: "CobrancaAsaas",
        entidadeId: "cobranca-1",
        valorNovo: expect.objectContaining({
          mensalidadeId: "mensalidade-1",
          statusMensalidade: "ISENTA",
          valorRecebido: 150,
        }),
      }),
      mocks.tx,
    )
    expect(mocks.tx.notificacao.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          usuarioId: "gestor-1",
          chaveDeduplicacao: "pagamento-isenta:cobranca-1:gestor-1",
        }),
      ],
      skipDuplicates: true,
    })
  })

  it.each([
    { total: 3, recebidas: 2, concluido: false },
    { total: 3, recebidas: 3, concluido: true },
    { total: 6, recebidas: 3, concluido: false },
    { total: 6, recebidas: 5, concluido: false },
    { total: 6, recebidas: 6, concluido: true },
  ])("conclusão=$concluido com $recebidas de $total mensalidades quitadas", async ({
    total,
    recebidas,
    concluido,
  }) => {
    const cobranca = {
      ...cobrancaLocal,
      tipo: "PIX_AUTOMATICO_FALLBACK",
      contratoPixAutomaticoId: "contrato-1",
    }
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR ? cobranca : null,
    )
    mocks.tx.contratoPixAutomatico.findUniqueOrThrow.mockResolvedValue({
      status: "ATIVO",
      totalCiclos: total,
    })
    mocks.tx.contratoPixAutomatico.update.mockResolvedValue({
      id: "contrato-1",
      alunoId: "aluno-1",
    })
    mocks.tx.cobrancaAsaas.groupBy.mockResolvedValue(
      Array.from({ length: recebidas }, (_, i) => ({ mensalidadeId: `mensalidade-${i + 1}` })),
    )

    const resultado = await processarWebhookAsaas({
      id: `evt_ciclo_${total}_${recebidas}`,
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    })

    expect(resultado.ok).toBe(true)
    expect(mocks.tx.cobrancaAsaas.groupBy).toHaveBeenCalledWith({
      by: ["mensalidadeId"],
      where: {
        contratoPixAutomaticoId: "contrato-1",
        status: "RECEBIDA",
        mensalidade: {
          status: "PAGA",
          contratoPixAutomaticoId: "contrato-1",
          numeroCicloPix: { gte: 1, lte: total },
        },
      },
    })
    const conclusao = { where: { id: "contrato-1" }, data: { status: "CONCLUIDO" } }
    if (concluido) expect(mocks.tx.contratoPixAutomatico.update).toHaveBeenCalledWith(conclusao)
    else expect(mocks.tx.contratoPixAutomatico.update).not.toHaveBeenCalledWith(conclusao)
  })

  it("não apaga o novo modo recorrente quando chega outro evento do contrato já concluído", async () => {
    const cobranca = {
      ...cobrancaLocal,
      tipo: "PIX_AUTOMATICO_FALLBACK",
      contratoPixAutomaticoId: "contrato-antigo",
    }
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR ? cobranca : null,
    )
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      status: "PAGA",
      formaPagamento: "PIX_ASAAS",
      cobrancaQuitacaoAsaasId: cobranca.id,
    })
    mocks.tx.contratoPixAutomatico.findUniqueOrThrow.mockResolvedValue({
      status: "CONCLUIDO",
      totalCiclos: 3,
    })
    mocks.tx.cobrancaAsaas.groupBy.mockResolvedValue(
      Array.from({ length: 3 }, (_, i) => ({ mensalidadeId: `mensalidade-${i}` })),
    )

    await processarWebhookAsaas({
      id: "evt_antigo_com_novo_id",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    })

    expect(mocks.tx.contratoPixAutomatico.update).not.toHaveBeenCalled()
    expect(mocks.tx.aluno.update).not.toHaveBeenCalled()
    expect(mocks.tx.aluno.updateMany).not.toHaveBeenCalled()
  })

  it("protege outro contrato aberto ao processar cancelamento atrasado da autorização anterior", async () => {
    const contrato = {
      id: "contrato-antigo",
      alunoId: "aluno-1",
      status: "CANCELADO",
      totalCiclos: 3,
      valor: 150,
      inicio: new Date("2026-09-10T15:00:00Z"),
      fim: new Date("2026-11-11T15:00:00Z"),
      aluno: { clienteAsaas: { asaasCustomerId: "cus_1" } },
      mensalidades: [],
    }
    mocks.db.contratoPixAutomatico.findUnique.mockResolvedValue(contrato)
    mocks.tx.contratoPixAutomatico.findUnique.mockResolvedValue(contrato)
    mocks.tx.contratoPixAutomatico.findUniqueOrThrow.mockResolvedValue(contrato)
    mocks.obterAutorizacaoPixAutomaticoAsaas.mockResolvedValue({
      id: "auth-antiga",
      customerId: "cus_1",
      contractId: "ecvo-contrato-antigo",
      status: "CANCELLED",
      frequency: "MONTHLY",
      paymentCreationMode: "MANUAL",
      retryPolicy: "NOT_ALLOWED",
      value: 150,
      startDate: "2026-09-10",
      finishDate: "2026-11-11",
    })

    await processarWebhookAsaas({
      id: "evt_cancelamento_antigo",
      event: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED",
      authorization: { id: "auth-antiga" },
    })

    expect(mocks.tx.aluno.update).not.toHaveBeenCalled()
    expect(mocks.tx.aluno.updateMany).toHaveBeenCalledWith({
      where: {
        id: "aluno-1",
        contratosPixAutomatico: {
          none: {
            id: { not: "contrato-antigo" },
            status: { in: ["CRIANDO", "PENDENTE_AUTORIZACAO", "ATIVO", "CANCELANDO", "ERRO"] },
          },
        },
      },
      data: { tipoCobrancaPix: "MENSAL" },
    })
  })

  it("preserva o desconto do pagamento no vencimento quando o webhook chega depois", async () => {
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR ? { ...cobrancaLocal, valorCobrado: 100 } : null,
    )
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 120,
      valorBase: 120,
      valorComDesconto: 100,
      vencimento,
      status: "VENCIDA",
      aluno: { usuarioId: "usuario-1" },
    })
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      value: 100,
      paymentDate: "2026-09-10",
    })

    const resultado = await processarWebhookAsaas({
      id: "evt_desconto_tardio",
      event: "PAYMENT_RECEIVED",
      dateCreated: "2026-10-01T12:00:00.000Z",
      payment: { id: "pay_1" },
    })

    expect(resultado.ok).toBe(true)
    expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledWith({
      where: { id: "mensalidade-1", status: { in: ["EM_ABERTO", "VENCIDA"] } },
      data: expect.objectContaining({
        status: "PAGA",
        valor: 100,
        pagoEm: new Date("2026-09-10T15:00:00.000Z"),
      }),
    })
  })

  describe("Pix Automático recorrente", () => {
    const cobranca = {
      ...cobrancaLocal,
      ativa: true,
      contratoPixAutomaticoId: "contrato-1",
      externalReference: "pixauto:contrato-1:2",
      status: "RECEBIDA" as const,
      tipo: "PIX_AUTOMATICO_RECORRENTE" as const,
      valorCobrado: 90,
      atualizadoEm: vencimento,
      contratoPixAutomatico: {
        asaasAuthorizationId: "auth-1",
        asaasConciliationId: "conc-inicial",
      },
    }
    const remota = {
      ...pagamentoRemoto(),
      externalReference: cobranca.externalReference,
      value: 90,
    }
    const webhook = {
      id: "evt_pix_recorrente",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    }

    beforeEach(() => {
      mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
        args?.where?.OR ? cobranca : null,
      )
      mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue(cobranca)
      mocks.tx.eventoWebhookAsaas.findFirst.mockResolvedValue(null)
      mocks.tx.mensalidade.findUnique.mockResolvedValue({
        id: "mensalidade-1",
        alunoId: "aluno-1",
        competencia: "2026-09",
        status: "VENCIDA",
        valor: 120,
        valorBase: 120,
        valorComDesconto: 90,
        vencimento,
        aluno: { usuarioId: "usuario-1" },
      })
      mocks.obterCobrancaAsaas.mockResolvedValue(remota)
    })

    it("reconcilia o pagamento no vencimento com o agendamento da mesma cobrança e autorização", async () => {
      mocks.db.cobrancaAsaas.findMany.mockResolvedValue([cobranca])
      mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
      mocks.listarCobrancasAsaas.mockResolvedValue({ data: [remota] })
      mocks.tx.cobrancaAsaas.findUniqueOrThrow.mockResolvedValue({ ...cobranca, splits: [] })
      mocks.tx.eventoWebhookAsaas.findFirst.mockResolvedValue({ asaasEventId: "evt_agendado" })

      const resultado = await reconciliarPendenciasAsaas({
        somenteRecuperacao: true,
        agora: new Date("2026-09-11T12:00:00.000Z"),
      })

      expect(resultado).toMatchObject({ ok: true, pagamentosAtualizados: 1 })
      expect(mocks.tx.eventoWebhookAsaas.findFirst).toHaveBeenCalledWith({
        where: {
          evento: "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_SCHEDULED",
          asaasPaymentId: "pay_1",
          asaasAuthorizationId: "auth-1",
        },
        select: { asaasEventId: true },
      })
      expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledWith({
        where: { id: "mensalidade-1", status: { in: ["EM_ABERTO", "VENCIDA"] } },
        data: {
          status: "PAGA",
          valor: 90,
          pagoEm: new Date("2026-09-10T15:00:00.000Z"),
          formaPagamento: "PIX_ASAAS",
          cobrancaQuitacaoAsaasId: "cobranca-1",
        },
      })
      expect(mocks.sincronizarStatusFinanceiroAluno).toHaveBeenCalledWith(mocks.tx, "aluno-1")
    })

    it("aguarda reentrega quando a autorização está ausente e não há agendamento correspondente", async () => {
      expect(await processarWebhookAsaas(webhook)).toMatchObject({
        ok: false,
        motivo: "Autorização PIX Automático divergente no webhook.",
      })
      expect(mocks.tx.eventoWebhookAsaas.findFirst).toHaveBeenCalledOnce()
      expect(mocks.tx.eventoWebhookAsaas.delete).toHaveBeenCalledWith({
        where: { asaasEventId: webhook.id },
      })
      expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
    })

    it.each([
      ["na consulta", "auth-outra", null],
      ["no evento", null, "auth-outra"],
    ])("rejeita autorização divergente %s mesmo com agendamento", async (_, naConsulta, noEvento) => {
      mocks.obterCobrancaAsaas.mockResolvedValue({
        ...remota,
        pixAutomaticAuthorizationId: naConsulta,
      })
      mocks.tx.eventoWebhookAsaas.findFirst.mockResolvedValue({ asaasEventId: "evt_agendado" })

      const resultado = await processarWebhookAsaas({
        ...webhook,
        payment: { ...webhook.payment, pixAutomaticAuthorizationId: noEvento },
      })

      expect(resultado).toMatchObject({
        ok: false,
        motivo: "Autorização PIX Automático divergente no webhook.",
      })
      expect(mocks.tx.eventoWebhookAsaas.findFirst).not.toHaveBeenCalled()
      expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
    })
  })

  it("não quita nem cobra outra integral quando um QR antigo recebe 100 no dia seguinte e deve 120", async () => {
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR ? { ...cobrancaLocal, valorCobrado: 100 } : null,
    )
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 120,
      valorBase: 120,
      valorComDesconto: 100,
      vencimento,
      status: "VENCIDA",
      aluno: { usuarioId: "usuario-1" },
    })
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      value: 100,
      paymentDate: "2026-09-11",
    })

    const resultado = await processarWebhookAsaas({
      id: "evt_qr_antigo",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    })

    expect(resultado.ok).toBe(true)
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenCalledWith({
      where: { id: "cobranca-1" },
      data: expect.objectContaining({
        ultimoErro: expect.stringContaining("conciliação manual"),
        pixCopiaECola: null,
      }),
    })
    expect(mocks.registrarLog).toHaveBeenCalledWith(
      expect.objectContaining({
        valorNovo: expect.objectContaining({ valorRecebido: 100, valorDevido: 120 }),
      }),
      mocks.tx,
    )
  })

  it("CONFIRMED não quita nem reativa uma matrícula trancada", async () => {
    const atual = await mocks.tx.mensalidade.findUnique()
    mocks.tx.mensalidade.findUnique.mockResolvedValue({ ...atual, reativacaoMatricula: true })
    mocks.obterCobrancaAsaas.mockResolvedValue({ ...pagamentoRemoto(), status: "CONFIRMED" })
    await processarWebhookAsaas({
      id: "evt-reativacao-confirmed",
      event: "PAYMENT_CONFIRMED",
      payment: { id: "pay_1" },
    })
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
    expect(mocks.efetivarReativacaoMatricula).not.toHaveBeenCalled()
  })

  it("RECEIVED quita e reativa na mesma transação após validar o pagamento", async () => {
    const atual = await mocks.tx.mensalidade.findUnique()
    const reativacao = { ...atual, reativacaoMatricula: true, reativadaEm: null }
    mocks.tx.mensalidade.findUnique.mockResolvedValue(reativacao)
    await processarWebhookAsaas({
      id: "evt-reativacao-received",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    })
    expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalled()
    expect(mocks.efetivarReativacaoMatricula).toHaveBeenCalledWith(
      mocks.tx,
      reativacao,
      new Date("2026-09-10T15:00:00Z"),
    )
  })

  it("não consulta nem aceita pagamento de reativação de outro aluno", async () => {
    mocks.db.cobrancaAsaas.findFirst.mockResolvedValue(null)
    expect(
      (
        await verificarPagamentoReativacaoAsaas({
          alunoId: "outro-aluno",
          mensalidadeId: "mensalidade-1",
        })
      ).ok,
    ).toBe(false)
    expect(mocks.db.cobrancaAsaas.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          mensalidade: { alunoId: "outro-aluno", reativacaoMatricula: true },
        }),
      }),
    )
    expect(mocks.obterCobrancaAsaas).not.toHaveBeenCalled()
  })

  it("consulta PENDING mantém a matrícula aguardando sem falsa baixa", async () => {
    mocks.db.cobrancaAsaas.findFirst.mockResolvedValue({ asaasPaymentId: "pay_1" })
    mocks.obterCobrancaAsaas.mockResolvedValue({ ...pagamentoRemoto(), status: "PENDING" })
    expect(
      (
        await verificarPagamentoReativacaoAsaas({
          alunoId: "aluno-1",
          mensalidadeId: "mensalidade-1",
        })
      ).ok,
    ).toBe(true)
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
    expect(mocks.efetivarReativacaoMatricula).not.toHaveBeenCalled()
  })

  it.each([
    "PAYMENT_RECEIVED",
    "PAYMENT_CONFIRMED",
  ])("%s baixa a mensalidade pelo valor cobrado do complemento após aula avulsa", async (event) => {
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR
        ? {
            ...cobrancaLocal,
            valorCobrado: 80,
            mensalidade: { ...cobrancaLocal.mensalidade, valor: 100 },
          }
        : null,
    )
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 100,
      status: "VENCIDA",
      aluno: { usuarioId: "usuario-1" },
    })
    mocks.obterCobrancaAsaas.mockResolvedValue({ ...pagamentoRemoto(), value: 80 })

    const resultado = await processarWebhookAsaas({
      id: `evt_complemento_${event}`,
      event,
      payment: { id: "pay_1" },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledWith({
      where: { id: "mensalidade-1", status: { in: ["EM_ABERTO", "VENCIDA"] } },
      data: {
        status: "PAGA",
        pagoEm: new Date("2026-09-10T15:00:00.000Z"),
        formaPagamento: "PIX_ASAAS",
        cobrancaQuitacaoAsaasId: "cobranca-1",
      },
    })
    expect(mocks.sincronizarStatusFinanceiroAluno).toHaveBeenCalledWith(mocks.tx, "aluno-1")
    expect(mocks.tx.cobrancaAsaas.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "ERRO" }) }),
    )
  })

  it("rejeita valor diferente do complemento mesmo quando coincide com a mensalidade", async () => {
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR ? { ...cobrancaLocal, valorCobrado: 80 } : null,
    )

    const resultado = await processarWebhookAsaas({
      id: "evt_complemento_divergente",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    })

    expect(resultado).toMatchObject({ ok: false, motivo: "Valor divergente no webhook." })
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
    expect(mocks.sincronizarStatusFinanceiroAluno).not.toHaveBeenCalled()
  })

  it.each([
    { referencia: "matricula:solicitacao-1:complemento:1", dueDate: "2026-09-13", aceita: true },
    { referencia: "matricula:solicitacao-1:complemento:1", dueDate: "2026-09-14", aceita: false },
    { referencia: "mensalidade:mensalidade-1", dueDate: "2026-09-14", aceita: true },
    { referencia: "mensalidade:mensalidade-1", dueDate: "2026-09-13", aceita: false },
  ])("confere a data emitida por cada origem no limite do dia: %o", async (cenario) => {
    const cobranca = {
      ...cobrancaLocal,
      externalReference: cenario.referencia,
      vencimentoAsaas: new Date("2026-09-14T02:59:59.999Z"),
      valorCobrado: 80,
      mensalidade: { ...cobrancaLocal.mensalidade, valor: 100 },
    }
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR ? cobranca : null,
    )
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      externalReference: cenario.referencia,
      value: 80,
      dueDate: cenario.dueDate,
    })

    const resultado = await processarWebhookAsaas({
      id: "evt_vencimento_fim_dia",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    })

    if (cenario.aceita) {
      expect(resultado).toEqual({ ok: true, duplicado: false })
      expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledOnce()
    } else {
      expect(resultado).toMatchObject({ ok: false, motivo: "Vencimento divergente no webhook." })
      expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
      expect(mocks.tx.eventoWebhookAsaas.delete).toHaveBeenCalledWith({
        where: { asaasEventId: "evt_vencimento_fim_dia" },
      })
    }
  })

  it("habilita a wallet somente com aprovação geral da conta", async () => {
    mocks.tx.contaAsaasProfessor.findUnique.mockResolvedValue({
      id: "conta-professor-1",
      status: "AGUARDANDO_APROVACAO",
      statusGeralAsaas: "AWAITING_APPROVAL",
    })
    mocks.tx.contaAsaasProfessor.update.mockResolvedValue({})

    const resultado = await processarWebhookAsaas({
      id: "evt_account_1",
      event: "ACCOUNT_STATUS_GENERAL_APPROVAL_APPROVED",
      account: { id: "acc_1" },
      accountStatus: { general: "APPROVED" },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.tx.contaAsaasProfessor.update).toHaveBeenCalledWith({
      where: { id: "conta-professor-1" },
      data: {
        status: "HABILITADA",
        statusGeralAsaas: "APPROVED",
        ultimoEventoAsaas: "ACCOUNT_STATUS_GENERAL_APPROVAL_APPROVED",
      },
    })
  })

  it("concilia a liquidação individual do split", async () => {
    mocks.tx.splitPagamentoAsaas.findFirst.mockResolvedValue({
      id: "split-local-1",
      asaasSplitId: "split-remoto-1",
    })
    mocks.tx.splitPagamentoAsaas.update.mockResolvedValue({})
    mocks.tx.splitPagamentoAsaas.findMany.mockResolvedValue([])

    const resultado = await processarWebhookAsaas({
      id: "evt_split_1",
      event: "PAYMENT_SPLIT_DONE",
      payment: {
        id: "pay_1",
        split: [
          {
            id: "split-remoto-1",
            walletId: "wallet-professor",
            fixedValue: 50,
            status: "DONE",
          },
        ],
      },
      additionalInfo: { splitId: "split-remoto-1" },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.tx.splitPagamentoAsaas.update).toHaveBeenCalledWith({
      where: { id: "split-local-1" },
      data: expect.objectContaining({ status: "CONCLUIDO", statusAsaas: "DONE" }),
    })
  })

  it("bloqueia split remoto inesperado sem apagar o marcador de repasse manual", async () => {
    const motivoContingencia =
      "O Asaas recusou o split automático (invalid_action). O split foi desativado nesta cobrança; qualquer recebimento exige repasse manual."
    const cobrancaContingencia = {
      ...cobrancaLocal,
      status: "CRIANDO" as const,
      asaasPaymentId: null,
      ativa: true,
      splits: [
        {
          id: "split-contingencia",
          asaasSplitId: null,
          status: "RECUSADO",
          statusAsaas: null,
          motivo: motivoContingencia,
        },
      ],
    }
    mocks.tx.cobrancaAsaas.findFirst.mockResolvedValue({
      id: cobrancaContingencia.id,
      mensalidadeId: cobrancaContingencia.mensalidadeId,
    })
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue(cobrancaContingencia)
    mocks.tx.cobrancaAsaas.update.mockImplementation(({ data }) => ({
      ...cobrancaContingencia,
      ...data,
    }))

    const resultado = await processarWebhookAsaas({
      id: "evt_split_contingencia",
      event: "PAYMENT_SPLIT_DONE",
      payment: {
        id: "pay_split_contingencia",
        externalReference: cobrancaContingencia.externalReference,
        split: [
          {
            id: "split-remoto-contingencia",
            walletId: "wallet-professor",
            fixedValue: 60,
            status: "DONE",
            externalReference: "mensalidade:mensalidade-1:split:0",
          },
        ],
      },
      additionalInfo: { splitId: "split-remoto-contingencia" },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenCalledWith({
      where: { id: cobrancaContingencia.id },
      data: expect.objectContaining({
        status: "ERRO",
        ativa: false,
        ultimoErro:
          "A cobrança emitida pela contingência retornou um split inesperado; concilie antes de cobrar.",
      }),
    })
    expect(mocks.tx.splitPagamentoAsaas.update).not.toHaveBeenCalled()
    expect(cobrancaContingencia.splits[0].motivo).toBe(motivoContingencia)
  })

  it("solicita reentrega quando o split ainda não foi materializado", async () => {
    mocks.tx.splitPagamentoAsaas.findFirst.mockResolvedValue(null)
    mocks.tx.splitPagamentoAsaas.findUnique.mockResolvedValue(null)
    mocks.tx.splitPagamentoAsaas.findMany.mockResolvedValue([])
    mocks.tx.eventoWebhookAsaas.delete.mockResolvedValue({})

    const resultado = await processarWebhookAsaas({
      id: "evt_split_precoce",
      event: "PAYMENT_SPLIT_DONE",
      payment: {
        id: "pay_precoce",
        externalReference: "mensalidade:mensalidade-1",
      },
      additionalInfo: { splitId: "split-remoto-precoce" },
    })

    expect(resultado).toMatchObject({ ok: false, duplicado: false })
    expect(mocks.tx.eventoWebhookAsaas.delete).toHaveBeenCalledWith({
      where: { asaasEventId: "evt_split_precoce" },
    })
  })

  it("confirma a cobrança da pré-matrícula sem criar uma baixa mensal prematura", async () => {
    const cobrancaMatricula = {
      id: "cobranca-matricula-1",
      status: "PENDENTE" as const,
      asaasPaymentId: "pay_matricula",
      asaasCustomerId: "cus_matricula",
      externalReference: "matricula:solicitacao-1",
      valor: 100,
      vencimentoAsaas: new Date("2026-09-10T12:00:00.000Z"),
    }
    mocks.tx.cobrancaMatriculaAsaas.findFirst.mockResolvedValue(cobrancaMatricula)
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      id: "pay_matricula",
      customer: "cus_matricula",
      value: 100,
      externalReference: "matricula:solicitacao-1",
    })

    const resultado = await processarWebhookAsaas({
      id: "evt_matricula",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_matricula" },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.tx.cobrancaMatriculaAsaas.update).toHaveBeenCalledWith({
      where: { id: "cobranca-matricula-1" },
      data: expect.objectContaining({
        status: "RECEBIDA",
        asaasPaymentId: "pay_matricula",
        asaasCustomerId: "cus_matricula",
        recebidaEmAsaas: new Date("2026-09-10T15:00:00.000Z"),
      }),
    })
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
  })

  it("consome vencimento remoto de matrícula cancelada já vinculada à mensalidade", async () => {
    const cobrancaMatricula = {
      id: "cobranca-matricula-cancelada",
      solicitacaoId: "solicitacao-1",
      mensalidadeId: "mensalidade-1",
      status: "CANCELADA" as const,
      asaasPaymentId: "pay_matricula_cancelada",
      asaasCustomerId: "cus_matricula",
      externalReference: "matricula:solicitacao-1:tentativa:2",
      finalidade: "PRIMEIRA_MENSALIDADE" as const,
      valor: 100,
      vencimentoAsaas: new Date("2026-09-23T12:00:00.000Z"),
    }
    mocks.tx.cobrancaMatriculaAsaas.findFirst.mockResolvedValue(cobrancaMatricula)
    mocks.tx.cobrancaMatriculaAsaas.findUnique.mockResolvedValue(cobrancaMatricula)
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      id: "pay_matricula_cancelada",
      customer: "cus_matricula",
      value: 100,
      status: "OVERDUE",
      dueDate: "2026-09-23",
      externalReference: "matricula:solicitacao-1:tentativa:2",
    })

    const resultado = await processarWebhookAsaas({
      id: "evt_matricula_cancelada_vencida",
      event: "PAYMENT_OVERDUE",
      payment: { id: "pay_matricula_cancelada" },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.tx.cobrancaMatriculaAsaas.update).toHaveBeenCalledWith({
      where: { id: cobrancaMatricula.id },
      data: { statusAsaas: "OVERDUE", ultimoEventoAsaas: "PAYMENT_OVERDUE" },
    })
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
    expect(mocks.tx.eventoWebhookAsaas.delete).not.toHaveBeenCalled()
  })

  it("envia o push de aprovação automática somente após confirmar a transação do webhook", async () => {
    const cobrancaMatricula = {
      id: "cobranca-matricula-1",
      solicitacaoId: "solicitacao-1",
      mensalidadeId: null,
      status: "PENDENTE" as const,
      asaasPaymentId: "pay_matricula",
      asaasCustomerId: "cus_matricula",
      externalReference: "matricula:solicitacao-1",
      finalidade: "PRIMEIRA_MENSALIDADE" as const,
      valor: 100,
      vencimentoAsaas: new Date("2026-09-10T12:00:00.000Z"),
    }
    const notificacao = {
      id: "notificacao-gestor-1",
      criadoEm: new Date("2026-09-10T15:00:00.000Z"),
      usuarioId: "gestor-1",
      tipo: "MATRICULA" as const,
      titulo: "Matrícula aprovada",
      mensagem: "Acesso liberado.",
      lida: false,
      chaveDeduplicacao: null,
    }
    mocks.tx.cobrancaMatriculaAsaas.findFirst.mockResolvedValue(cobrancaMatricula)
    mocks.tx.cobrancaMatriculaAsaas.findUnique.mockResolvedValue(cobrancaMatricula)
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      id: "pay_matricula",
      customer: "cus_matricula",
      value: 100,
      externalReference: "matricula:solicitacao-1",
    })
    const aplicar = vi
      .spyOn(pagamentoMatriculaService, "aplicarWebhookPagamentoMatricula")
      .mockResolvedValue({ ok: true, duplicado: false, notificacoes: [notificacao] })
    mocks.db.$transaction.mockImplementationOnce(
      async (callback: ((cliente: typeof mocks.tx) => unknown) | Promise<unknown>[]) => {
        if (Array.isArray(callback)) return Promise.all(callback)
        const resultado = await callback(mocks.tx)
        expect(mocks.enviarPushParaNotificacoes).not.toHaveBeenCalled()
        return resultado
      },
    )

    const resultado = await processarWebhookAsaas({
      id: "evt_matricula_push",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_matricula" },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false, notificacoes: [notificacao] })
    expect(mocks.enviarPushParaNotificacoes).toHaveBeenCalledWith([notificacao])
    aplicar.mockRestore()
  })

  it("não conclui a pré-matrícula no estado cautelar CONFIRMED", async () => {
    mocks.tx.cobrancaMatriculaAsaas.findFirst.mockResolvedValue({
      id: "cobranca-matricula-1",
      status: "PENDENTE",
      asaasPaymentId: "pay_matricula",
      asaasCustomerId: "cus_matricula",
      externalReference: "matricula:solicitacao-1",
      valor: 100,
      vencimentoAsaas: new Date("2026-09-10T12:00:00.000Z"),
    })
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      id: "pay_matricula",
      customer: "cus_matricula",
      value: 100,
      status: "CONFIRMED",
      externalReference: "matricula:solicitacao-1",
    })

    await processarWebhookAsaas({
      id: "evt_matricula_confirmed",
      event: "PAYMENT_CONFIRMED",
      payment: { id: "pay_matricula" },
    })

    expect(mocks.tx.cobrancaMatriculaAsaas.update).toHaveBeenCalledWith({
      where: { id: "cobranca-matricula-1" },
      data: expect.objectContaining({ status: "PENDENTE", recebidaEmAsaas: undefined }),
    })
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
  })

  it("aceita a exclusão terminal autenticada sem reconsultar um recurso remoto já removido", async () => {
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({ status: "CANCELADA", ativa: false })

    const resultado = await processarWebhookAsaas({
      id: "evt_exclusao",
      event: "PAYMENT_DELETED",
      payment: {
        id: "pay_1",
        customer: "cus_1",
        billingType: "PIX",
        externalReference: "mensalidade:mensalidade-1",
        status: "PENDING",
        value: 150,
        dueDate: "2026-09-10",
        pixAutomaticAuthorizationId: null,
      },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.obterCobrancaAsaas).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenCalledWith({
      where: { id: "cobranca-1" },
      data: expect.objectContaining({
        status: "CANCELADA",
        ativa: false,
        statusAsaas: "DELETED",
        ultimoEventoAsaas: "PAYMENT_DELETED",
        ultimoErro: null,
      }),
    })
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
  })

  it("rejeita a baixa quando os dados canônicos divergem da intenção local", async () => {
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      externalReference: "outra-referencia",
    })

    const resultado = await processarWebhookAsaas({
      id: "evt_2",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    })

    expect(resultado).toMatchObject({
      ok: false,
      motivo: "Referência externa divergente no webhook.",
    })
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenCalledWith({
      where: { id: "cobranca-1" },
      data: {
        status: "ERRO",
        ultimoErro: "Referência externa divergente no webhook.",
        ultimoEventoAsaas: "PAYMENT_RECEIVED",
      },
    })
    expect(mocks.tx.eventoWebhookAsaas.delete).toHaveBeenCalledWith({
      where: { asaasEventId: "evt_2" },
    })
  })

  it("processa a reentrega do mesmo evento depois que a divergência é corrigida", async () => {
    mocks.obterCobrancaAsaas
      .mockResolvedValueOnce({
        ...pagamentoRemoto(),
        externalReference: "outra-referencia",
      })
      .mockResolvedValueOnce(pagamentoRemoto())

    const evento = {
      id: "evt_recuperavel",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    }
    const primeira = await processarWebhookAsaas(evento)
    const segunda = await processarWebhookAsaas(evento)

    expect(primeira.ok).toBe(false)
    expect(segunda).toEqual({ ok: true, duplicado: false })
    expect(mocks.tx.eventoWebhookAsaas.createMany).toHaveBeenCalledTimes(2)
    expect(mocks.tx.eventoWebhookAsaas.delete).toHaveBeenCalledTimes(1)
    expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledOnce()
  })

  it("não consome evento de autorização recebido antes do vínculo local e aceita a reentrega", async () => {
    const evento = {
      id: "evt_auth_corrida",
      event: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED",
      authorization: { id: "auth-corrida" },
    }
    mocks.db.contratoPixAutomatico.findUnique.mockResolvedValueOnce(null)
    mocks.obterAutorizacaoPixAutomaticoAsaas.mockResolvedValue({
      id: "auth-corrida",
      customerId: "cus_1",
      contractId: "ecvo-contrato-corrida",
      status: "ACTIVE",
      frequency: "MONTHLY",
      paymentCreationMode: "MANUAL",
      retryPolicy: "NOT_ALLOWED",
      value: 150,
      startDate: "2026-09-10",
      finishDate: "2027-02-10",
    })

    const primeira = await processarWebhookAsaas(evento)

    expect(primeira).toEqual({
      ok: false,
      duplicado: false,
      motivo: "A autorização ainda não foi vinculada ao contrato local.",
    })
    expect(mocks.tx.eventoWebhookAsaas.createMany).not.toHaveBeenCalled()

    const contrato = {
      id: "contrato-corrida",
      alunoId: "aluno-1",
      status: "PENDENTE_AUTORIZACAO",
      totalCiclos: 6,
      valor: 150,
      inicio: new Date("2026-09-10T15:00:00.000Z"),
      fim: new Date("2027-02-10T15:00:00.000Z"),
      aluno: { clienteAsaas: { asaasCustomerId: "cus_1" } },
      mensalidades: [],
    }
    mocks.db.contratoPixAutomatico.findUnique.mockResolvedValueOnce(contrato)
    mocks.tx.contratoPixAutomatico.findUnique.mockResolvedValueOnce(contrato)
    mocks.tx.contratoPixAutomatico.update.mockResolvedValue({ ...contrato, status: "ATIVO" })

    const segunda = await processarWebhookAsaas(evento)

    expect(segunda).toEqual({ ok: true, duplicado: false })
    expect(mocks.tx.eventoWebhookAsaas.createMany).toHaveBeenCalledOnce()
    expect(mocks.tx.contratoPixAutomatico.update).toHaveBeenCalledWith({
      where: { id: contrato.id },
      data: { status: "ATIVO", ultimoErro: null },
    })
  })

  it("limpa somente o aviso falso quando a autorização inicial continua pendente", async () => {
    const contrato = {
      id: "contrato-1",
      alunoId: "aluno-1",
      status: "PENDENTE_AUTORIZACAO" as const,
      totalCiclos: 6,
      valor: 150,
      inicio: new Date("2026-09-10T15:00:00.000Z"),
      fim: new Date("2027-02-10T15:00:00.000Z"),
      aluno: { clienteAsaas: { asaasCustomerId: "cus_1" } },
    }
    const cobrancaInicial = {
      id: "cobranca-inicial",
      status: "PENDENTE" as const,
      externalReference: "pixauto:contrato-1:1",
      ultimoErro: "A intenção local não possui cobrança correspondente no Asaas.",
    }
    mocks.db.contratoPixAutomatico.findUnique.mockResolvedValue(contrato)
    mocks.obterAutorizacaoPixAutomaticoAsaas.mockResolvedValue({
      id: "auth-1",
      customerId: "cus_1",
      contractId: "ecvo-contrato-1",
      status: "CREATED",
      frequency: "MONTHLY",
      paymentCreationMode: "MANUAL",
      retryPolicy: "NOT_ALLOWED",
      value: 150,
      startDate: "2026-09-10",
      finishDate: "2027-02-10",
    })
    mocks.tx.contratoPixAutomatico.findUnique.mockResolvedValue({
      ...contrato,
      mensalidades: [
        {
          id: "mensalidade-1",
          cobrancasAsaas: [cobrancaInicial],
        },
      ],
    })
    mocks.tx.contratoPixAutomatico.update.mockResolvedValue(contrato)

    const resultado = await processarWebhookAsaas({
      id: "evt_auth_created",
      event: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CREATED",
      authorization: { id: "auth-1" },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.tx.cobrancaAsaas.updateMany).toHaveBeenCalledWith({
      where: {
        id: cobrancaInicial.id,
        ultimoErro: "A intenção local não possui cobrança correspondente no Asaas.",
      },
      data: { ultimoErro: null },
    })
  })

  it("não consome instrução automática antes de a cobrança local receber o ID remoto", async () => {
    mocks.db.cobrancaAsaas.findUnique.mockResolvedValue(null)
    mocks.db.contratoPixAutomatico.findUnique.mockResolvedValue(null)
    mocks.obterAutorizacaoPixAutomaticoAsaas.mockResolvedValue({
      id: "auth-1",
      contractId: "ecvo-contrato-1",
    })

    const resultado = await processarWebhookAsaas({
      id: "evt_instrucao_corrida",
      event: "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_SCHEDULED",
      paymentInstruction: {
        id: "instrucao-1",
        status: "SCHEDULED",
        payment: "pay-corrida",
        authorization: "auth-1",
      },
    })

    expect(resultado).toEqual({
      ok: false,
      duplicado: false,
      motivo: "A instrução ainda não foi vinculada à cobrança local.",
    })
    expect(mocks.tx.eventoWebhookAsaas.createMany).not.toHaveBeenCalled()
  })

  it.each([
    "mensalidade:mensalidade-1",
    "matricula:solicitacao-1",
    "pixauto:contrato-1:1",
    "pixauto-fallback:contrato-1:2:1",
  ])("não consome pagamento com referência ECVO %s antes da intenção local", async (referencia) => {
    mocks.tx.cobrancaAsaas.findFirst.mockResolvedValue(null)
    mocks.tx.clienteAsaas.findUnique.mockResolvedValue({ id: "cliente-local" })
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      externalReference: referencia,
    })

    const resultado = await processarWebhookAsaas({
      id: "evt_pagamento_corrida",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    })

    expect(resultado).toEqual({
      ok: false,
      duplicado: false,
      motivo: "A cobrança ainda não foi vinculada à intenção local.",
    })
    expect(mocks.tx.eventoWebhookAsaas.delete).toHaveBeenCalledWith({
      where: { asaasEventId: "evt_pagamento_corrida" },
    })
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
  })

  it("mantém reentrega de PIX Automático sem vínculo mesmo sem referência ECVO", async () => {
    mocks.tx.cobrancaAsaas.findFirst.mockResolvedValue(null)
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      externalReference: null,
      pixAutomaticAuthorizationId: "auth-1",
    })

    const resultado = await processarWebhookAsaas({
      id: "evt_pagamento_pixauto_corrida",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    })

    expect(resultado).toMatchObject({
      ok: false,
      motivo: "A cobrança ainda não foi vinculada à intenção local.",
    })
    expect(mocks.tx.eventoWebhookAsaas.delete).toHaveBeenCalledWith({
      where: { asaasEventId: "evt_pagamento_pixauto_corrida" },
    })
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
  })

  it.each([
    { clienteLocal: { id: "cliente-local" }, externalReference: null },
    { clienteLocal: null, externalReference: null },
    { clienteLocal: { id: "cliente-local" }, externalReference: "cobranca-manual-1" },
  ])("consome e audita cobrança não gerenciada sem baixar mensalidade ($externalReference)", async ({
    clienteLocal,
    externalReference,
  }) => {
    mocks.tx.cobrancaAsaas.findFirst.mockResolvedValue(null)
    mocks.tx.clienteAsaas.findUnique.mockResolvedValue(clienteLocal)
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      id: "pay_manual",
      externalReference,
    })

    const webhook = {
      id: "evt_pagamento_manual",
      event: "PAYMENT_RECEIVED" as const,
      // A consulta remota prevalece sobre uma referência enviada no evento.
      payment: { id: "pay_manual", externalReference: "mensalidade:mensalidade-1" },
    }
    const resultado = await processarWebhookAsaas(webhook)

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.tx.eventoWebhookAsaas.delete).not.toHaveBeenCalled()
    expect(mocks.registrarLog).toHaveBeenCalledWith(
      expect.objectContaining({
        entidade: "EventoWebhookAsaas",
        entidadeId: webhook.id,
        valorNovo: expect.objectContaining({
          asaasPaymentId: "pay_manual",
          clienteAsaasId: clienteLocal?.id ?? null,
          externalReference,
          resultado: "COBRANCA_NAO_GERENCIADA",
        }),
      }),
      mocks.tx,
    )
    expect(mocks.tx.cobrancaAsaas.update).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaMatriculaAsaas.update).not.toHaveBeenCalled()
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
    expect(mocks.tx.notificacao.create).not.toHaveBeenCalled()
    expect(mocks.tx.notificacao.createMany).not.toHaveBeenCalled()

    mocks.tx.eventoWebhookAsaas.createMany.mockResolvedValue({ count: 0 })
    expect(await processarWebhookAsaas(webhook)).toEqual({ ok: true, duplicado: true })
    expect(mocks.registrarLog).toHaveBeenCalledTimes(1)
  })

  it("mantém inativa uma tentativa antiga recebida depois da tentativa que já quitou", async () => {
    const tentativaAntiga = { ...cobrancaLocal, ativa: false, status: "PENDENTE" as const }
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) => {
      if (args?.where?.OR) return tentativaAntiga
      if (args?.where?.status === "RECEBIDA" || args?.where?.ativa === true) {
        return { id: "cobranca-atual", status: "RECEBIDA" }
      }
      return null
    })
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({ status: "PENDENTE", ativa: false })
    mocks.tx.usuario.findMany.mockResolvedValue([{ id: "gestor-1" }])
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 150,
      vencimento,
      status: "PAGA",
      formaPagamento: "PIX_ASAAS",
      cobrancaQuitacaoAsaasId: "cobranca-atual",
      observacao: null,
      aluno: { usuarioId: "usuario-1" },
    })

    await processarWebhookAsaas({
      id: "evt_tardio",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1" },
    })

    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenCalledWith({
      where: { id: "cobranca-1" },
      data: expect.objectContaining({ status: "RECEBIDA", ativa: false }),
    })
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
    expect(mocks.tx.notificacao.createMany).toHaveBeenCalled()
  })

  it("encaminha o estorno à cobrança canônica criada enquanto aguardava a conversão", async () => {
    const complemento = {
      id: "complemento-1",
      solicitacaoId: "solicitacao-1",
      finalidade: "COMPLEMENTO_MENSALIDADE",
      mensalidadeId: null,
      status: "PENDENTE",
      asaasPaymentId: "pay_1",
      asaasCustomerId: "cus_1",
      externalReference: "matricula:solicitacao-1:complemento:2",
      valor: 80,
      vencimentoAsaas: vencimento,
    }
    mocks.tx.cobrancaMatriculaAsaas.findFirst.mockResolvedValue(complemento)
    mocks.tx.$queryRaw.mockResolvedValueOnce([{ id: complemento.id }])
    mocks.tx.cobrancaMatriculaAsaas.findUnique.mockImplementationOnce(async () => {
      expect(mocks.tx.$queryRaw).toHaveBeenCalledWith(
        expect.arrayContaining([
          'SELECT "id" FROM "CobrancaMatriculaAsaas" WHERE "id" = ',
          " FOR UPDATE",
        ]),
        complemento.id,
      )
      return { ...complemento, status: "RECEBIDA", mensalidadeId: "mensalidade-1" }
    })
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto("REFUNDED"),
      value: 80,
      externalReference: complemento.externalReference,
    })
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR
        ? {
            ...cobrancaLocal,
            status: "RECEBIDA",
            valorCobrado: 80,
            externalReference: complemento.externalReference,
          }
        : null,
    )
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({ status: "RECEBIDA", ativa: true })

    const resultado = await processarWebhookAsaas({
      id: "evt_estorno_conversao_concorrente",
      event: "PAYMENT_REFUNDED",
      payment: { id: "pay_1" },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.tx.cobrancaMatriculaAsaas.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: complemento.id } }),
    )
    expect(mocks.tx.cobrancaMatriculaAsaas.update).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenCalledWith({
      where: { id: "cobranca-1" },
      data: expect.objectContaining({ status: "ESTORNADA", ultimoEventoAsaas: "PAYMENT_REFUNDED" }),
    })
  })

  it("reabre a mensalidade quando o Asaas confirma estorno integral", async () => {
    mocks.obterCobrancaAsaas.mockResolvedValue(pagamentoRemoto("REFUNDED"))
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR ? { ...cobrancaLocal, status: "RECEBIDA" } : null,
    )
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 150,
      vencimento: new Date("2026-01-10T12:00:00.000Z"),
      status: "PAGA",
      formaPagamento: "PIX_ASAAS",
      cobrancaQuitacaoAsaasId: "cobranca-1",
      observacao: null,
      aluno: { usuarioId: "usuario-1" },
    })

    await processarWebhookAsaas({
      id: "evt_3",
      event: "PAYMENT_REFUNDED",
      payment: { id: "pay_1" },
    })

    expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledWith({
      where: {
        id: "mensalidade-1",
        cobrancaQuitacaoAsaasId: "cobranca-1",
        OR: [{ status: "PAGA", formaPagamento: "PIX_ASAAS" }],
      },
      data: {
        status: "VENCIDA",
        pagoEm: null,
        formaPagamento: null,
        cobrancaQuitacaoAsaasId: null,
      },
    })
  })

  it("transfere a quitação duplicada e reabre após o estorno da última recebida", async () => {
    const cobrancaB = {
      ...cobrancaLocal,
      id: "cobranca-b",
      asaasPaymentId: "pay-b",
      externalReference: "mensalidade:mensalidade-1:tentativa:2",
      status: "RECEBIDA" as const,
    }
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto("REFUNDED"),
      id: "pay-b",
      externalReference: cobrancaB.externalReference,
    })
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) => {
      if (args?.where?.OR) return cobrancaB
      if (args?.where?.status === "RECEBIDA") {
        return { id: "cobranca-a", recebidaEmAsaas: new Date("2026-09-09T15:00:00.000Z") }
      }
      return null
    })
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({ status: "RECEBIDA", ativa: true })
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 150,
      vencimento: new Date("2026-01-10T12:00:00.000Z"),
      status: "PAGA",
      formaPagamento: "PIX_ASAAS",
      cobrancaQuitacaoAsaasId: "cobranca-b",
      observacao: null,
      pagoEm: new Date("2026-09-10T15:00:00.000Z"),
      aluno: { usuarioId: "usuario-1" },
    })

    await processarWebhookAsaas({
      id: "evt_estorno_b",
      event: "PAYMENT_REFUNDED",
      payment: { id: "pay-b" },
    })

    expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledWith({
      where: { id: "mensalidade-1", cobrancaQuitacaoAsaasId: "cobranca-b" },
      data: {
        status: "PAGA",
        pagoEm: new Date("2026-09-09T15:00:00.000Z"),
        formaPagamento: "PIX_ASAAS",
        cobrancaQuitacaoAsaasId: "cobranca-a",
      },
    })

    vi.clearAllMocks()
    const cobrancaA = {
      ...cobrancaLocal,
      id: "cobranca-a",
      asaasPaymentId: "pay-a",
      status: "RECEBIDA" as const,
    }
    mocks.db.cobrancaAsaas.findFirst.mockResolvedValue({ id: "cobranca-a" })
    mocks.tx.eventoWebhookAsaas.createMany.mockResolvedValue({ count: 1 })
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto("REFUNDED"),
      id: "pay-a",
    })
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR ? cobrancaA : null,
    )
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({ status: "RECEBIDA", ativa: true })
    mocks.tx.cobrancaAsaas.update.mockResolvedValue({ id: "cobranca-a" })
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 150,
      vencimento: new Date("2026-01-10T12:00:00.000Z"),
      status: "PAGA",
      formaPagamento: "PIX_ASAAS",
      cobrancaQuitacaoAsaasId: "cobranca-a",
      observacao: null,
      pagoEm: new Date("2026-09-09T15:00:00.000Z"),
      aluno: { usuarioId: "usuario-1" },
    })
    mocks.tx.mensalidade.updateMany.mockResolvedValue({ count: 1 })
    mocks.tx.notificacao.create.mockResolvedValue({ id: "notificacao-2" })

    await processarWebhookAsaas({
      id: "evt_estorno_a",
      event: "PAYMENT_REFUNDED",
      payment: { id: "pay-a" },
    })

    expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledWith({
      where: {
        id: "mensalidade-1",
        cobrancaQuitacaoAsaasId: "cobranca-a",
        OR: [{ status: "PAGA", formaPagamento: "PIX_ASAAS" }],
      },
      data: {
        status: "VENCIDA",
        pagoEm: null,
        formaPagamento: null,
        cobrancaQuitacaoAsaasId: null,
      },
    })
  })

  it("reabre uma mensalidade cancelada quando um estorno parcial evolui para integral", async () => {
    mocks.obterCobrancaAsaas.mockResolvedValue(pagamentoRemoto("PARTIALLY_REFUNDED"))
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR
        ? { ...cobrancaLocal, status: "RECEBIDA", estornoParcialPendenteEm: null }
        : null,
    )
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 150,
      vencimento,
      status: "PAGA",
      formaPagamento: "PIX_ASAAS",
      cobrancaQuitacaoAsaasId: "cobranca-1",
      observacao: null,
      aluno: { usuarioId: "usuario-1" },
    })

    await processarWebhookAsaas({
      id: "evt_parcial",
      event: "PAYMENT_PARTIALLY_REFUNDED",
      payment: { id: "pay_1" },
    })

    expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "CANCELADA" }) }),
    )

    vi.clearAllMocks()
    mocks.db.cobrancaAsaas.findFirst.mockResolvedValue({ id: "cobranca-1" })
    mocks.tx.eventoWebhookAsaas.createMany.mockResolvedValue({ count: 1 })
    mocks.obterCobrancaAsaas.mockResolvedValue(pagamentoRemoto("REFUNDED"))
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR
        ? {
            ...cobrancaLocal,
            status: "ESTORNADA",
            estornoParcialPendenteEm: new Date("2026-09-11T12:00:00.000Z"),
          }
        : null,
    )
    mocks.tx.cobrancaAsaas.update.mockResolvedValue({ id: "cobranca-1" })
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({ status: "ESTORNADA", ativa: false })
    mocks.tx.cobrancaAsaas.count.mockResolvedValue(0)
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 150,
      vencimento: new Date("2026-01-10T12:00:00.000Z"),
      status: "CANCELADA",
      formaPagamento: null,
      cobrancaQuitacaoAsaasId: "cobranca-1",
      observacao: "Conciliação manual pendente",
      aluno: { usuarioId: "usuario-1" },
    })
    mocks.tx.mensalidade.updateMany.mockResolvedValue({ count: 1 })

    await processarWebhookAsaas({
      id: "evt_integral",
      event: "PAYMENT_REFUNDED",
      payment: { id: "pay_1" },
    })

    expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledWith({
      where: {
        id: "mensalidade-1",
        cobrancaQuitacaoAsaasId: "cobranca-1",
        OR: [{ status: "PAGA", formaPagamento: "PIX_ASAAS" }, { status: "CANCELADA" }],
      },
      data: {
        status: "VENCIDA",
        pagoEm: null,
        formaPagamento: null,
        cobrancaQuitacaoAsaasId: null,
      },
    })
  })

  it("limpa a conciliação parcial quando o estorno integral já não é a quitação eleita", async () => {
    mocks.obterCobrancaAsaas.mockResolvedValue(pagamentoRemoto("REFUNDED"))
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR
        ? {
            ...cobrancaLocal,
            status: "ESTORNADA",
            estornoParcialPendenteEm: new Date("2026-09-11T12:00:00.000Z"),
          }
        : null,
    )
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({ status: "ESTORNADA", ativa: false })
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 150,
      vencimento,
      status: "PAGA",
      formaPagamento: "PIX_ASAAS",
      cobrancaQuitacaoAsaasId: "outra-cobranca",
      observacao: null,
      aluno: { usuarioId: "usuario-1" },
    })

    await processarWebhookAsaas({
      id: "evt_integral_nao_eleito",
      event: "PAYMENT_REFUNDED",
      payment: { id: "pay_1" },
    })

    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenCalledWith({
      where: { id: "cobranca-1" },
      data: { estornoParcialPendenteEm: null, ativa: false, ultimoErro: null },
    })
    expect(mocks.tx.mensalidade.updateMany).not.toHaveBeenCalled()
  })

  it("cancela a autorização e libera os ciclos quando o pagamento inicial é estornado", async () => {
    const cobrancaInicial = {
      ...cobrancaLocal,
      contratoPixAutomaticoId: "contrato-1",
      tipo: "PIX_AUTOMATICO_INICIAL" as const,
      status: "RECEBIDA" as const,
      contratoPixAutomatico: {
        asaasAuthorizationId: "auth-1",
        asaasConciliationId: "conc-inicial",
      },
    }
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto("REFUNDED"),
      conciliationIdentifier: "conc-inicial",
      dueDate: "2026-08-29",
      pixAutomaticAuthorizationId: "auth-1",
    })
    mocks.db.cobrancaAsaas.findFirst.mockResolvedValue({
      contratoPixAutomatico: {
        id: "contrato-1",
        asaasAuthorizationId: "auth-1",
        asaasConciliationId: "conc-inicial",
        aluno: { clienteAsaas: { asaasCustomerId: "cus_1" } },
      },
    })
    mocks.obterAutorizacaoPixAutomaticoAsaas.mockResolvedValue({
      id: "auth-1",
      customerId: "cus_1",
      contractId: "ecvo-contrato-1",
      status: "ACTIVE",
    })
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR ? cobrancaInicial : null,
    )
    mocks.tx.contratoPixAutomatico.findUnique.mockResolvedValue({
      alunoId: "aluno-1",
      status: "ATIVO",
    })
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 150,
      vencimento,
      status: "PAGA",
      formaPagamento: "PIX_ASAAS",
      cobrancaQuitacaoAsaasId: "cobranca-1",
      observacao: null,
      aluno: { usuarioId: "usuario-1" },
    })

    await processarWebhookAsaas({
      id: "evt_estorno_inicial",
      event: "PAYMENT_REFUNDED",
      payment: { id: "pay_1" },
    })

    expect(mocks.cancelarAutorizacaoPixAutomaticoAsaas).toHaveBeenCalledWith("auth-1")
    expect(mocks.tx.contratoPixAutomatico.update).toHaveBeenCalledWith({
      where: { id: "contrato-1" },
      data: {
        status: "CANCELADO",
        ultimoErro: "Pagamento inicial estornado; autorização recorrente encerrada.",
      },
    })
    expect(mocks.tx.aluno.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: "aluno-1", contratosPixAutomatico: expect.any(Object) }),
      data: { tipoCobrancaPix: "MENSAL" },
    })
    expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledWith({
      where: {
        contratoPixAutomaticoId: "contrato-1",
        status: { in: ["EM_ABERTO", "VENCIDA", "CANCELADA"] },
      },
      data: { contratoPixAutomaticoId: null, numeroCicloPix: null },
    })
  })

  it.each([
    { cenario: "com autorização informada", autorizacao: "auth-1" },
    { cenario: "com agendamento registrado", autorizacao: null },
  ])("reabre um ciclo recorrente estornado $cenario sem cancelar o contrato", async ({
    autorizacao,
  }) => {
    const cobrancaRecorrente = {
      ...cobrancaLocal,
      id: "cobranca-ciclo-2",
      mensalidadeId: "mensalidade-2",
      contratoPixAutomaticoId: "contrato-1",
      asaasPaymentId: "pay-ciclo-2",
      externalReference: "pixauto:contrato-1:2",
      tipo: "PIX_AUTOMATICO_RECORRENTE" as const,
      status: "RECEBIDA" as const,
      contratoPixAutomatico: {
        asaasAuthorizationId: "auth-1",
        asaasConciliationId: "conc-inicial",
      },
    }
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto("REFUNDED"),
      id: "pay-ciclo-2",
      conciliationIdentifier: "conc-ciclo-2",
      externalReference: "pixauto:contrato-1:2",
      pixAutomaticAuthorizationId: autorizacao,
    })
    mocks.tx.eventoWebhookAsaas.findFirst.mockResolvedValue(
      autorizacao ? null : { asaasEventId: "evt_agendado_ciclo_2" },
    )
    mocks.db.cobrancaAsaas.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null)
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) =>
      args?.where?.OR ? cobrancaRecorrente : null,
    )
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-2",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 150,
      vencimento,
      status: "PAGA",
      formaPagamento: "PIX_ASAAS",
      cobrancaQuitacaoAsaasId: "cobranca-ciclo-2",
      observacao: null,
      aluno: { usuarioId: "usuario-1" },
    })

    const resultado = await processarWebhookAsaas({
      id: "evt_estorno_ciclo_2",
      event: "PAYMENT_REFUNDED",
      payment: { id: "pay-ciclo-2" },
    })

    expect(resultado).toEqual({ ok: true, duplicado: false })
    expect(mocks.cancelarAutorizacaoPixAutomaticoAsaas).not.toHaveBeenCalled()
    expect(mocks.tx.contratoPixAutomatico.update).not.toHaveBeenCalled()
    expect(mocks.tx.mensalidade.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "mensalidade-2",
          cobrancaQuitacaoAsaasId: "cobranca-ciclo-2",
        }),
      }),
    )
  })
})

describe("reconciliarPendenciasAsaas", () => {
  it("mantém a revisão diária ampla sem cooldown", async () => {
    vi.clearAllMocks()
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])

    await reconciliarPendenciasAsaas()

    expect(mocks.db.cobrancaAsaas.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 100,
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({
              OR: expect.arrayContaining([
                { status: { in: ["CRIANDO", "PENDENTE", "CANCELANDO", "VENCIDA", "ERRO"] } },
              ]),
            }),
          ]),
        }),
      }),
    )
    expect(mocks.db.contratoPixAutomatico.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 100,
        where: {
          status: { in: ["PENDENTE_AUTORIZACAO", "ATIVO", "CANCELANDO", "ERRO"] },
          asaasAuthorizationId: { not: null },
        },
      }),
    )
  })

  it("usa cooldown de 15 minutos para exceções e de 6 horas para cobranças normais no mesmo lote", async () => {
    vi.clearAllMocks()
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
    const agora = new Date("2026-10-29T12:00:00Z")

    const resultado = await reconciliarPendenciasAsaas({ somenteRecuperacao: true, agora })

    const consulta = mocks.db.cobrancaAsaas.findMany.mock.calls[0]?.[0]
    expect(consulta.take).toBe(25)
    expect(consulta.where.AND[0].OR).toEqual([
      {
        status: { in: ["CRIANDO", "CANCELANDO", "ERRO"] },
        atualizadoEm: { lte: new Date("2026-10-29T11:45:00Z") },
      },
      {
        status: "RECEBIDA",
        mensalidade: { status: { in: ["EM_ABERTO", "VENCIDA"] } },
        atualizadoEm: { lte: new Date("2026-10-29T11:45:00Z") },
      },
      {
        status: { in: ["PENDENTE", "VENCIDA"] },
        ativa: true,
        asaasPaymentId: { not: null },
        atualizadoEm: { lte: new Date("2026-10-29T06:00:00Z") },
      },
    ])
    expect(mocks.db.contratoPixAutomatico.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 25,
        where: {
          status: { in: ["PENDENTE_AUTORIZACAO", "CANCELANDO", "ERRO"] },
          asaasAuthorizationId: { not: null },
          atualizadoEm: { lte: new Date("2026-10-29T11:45:00Z") },
        },
      }),
    )
    expect(resultado).toMatchObject({
      ok: true,
      pagamentosAnalisados: 0,
      autorizacoesAnalisadas: 0,
      interrompidaPorTempo: false,
    })
    expect(mocks.listarCobrancasAsaas).not.toHaveBeenCalled()
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
  })

  it.each([
    "PENDENTE",
    "VENCIDA",
  ])("revisa a cobrança %s antiga sem criar ou reemitir pagamento e rotaciona só a versão consultada", async (status) => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    const agora = new Date("2026-10-29T12:00:00Z")
    vi.setSystemTime(agora)
    const cobranca = {
      ...cobrancaLocal,
      ativa: true,
      status,
      atualizadoEm: new Date("2026-10-29T04:00:00Z"),
    }
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([cobranca])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [] })
    mocks.tx.cobrancaAsaas.updateMany.mockReset().mockResolvedValue({ count: 1 })

    const resultado = await reconciliarPendenciasAsaas({ somenteRecuperacao: true, agora })

    expect(resultado.pagamentosAnalisados).toBe(1)
    expect(mocks.listarCobrancasAsaas).toHaveBeenCalledWith({
      externalReference: cobranca.externalReference,
      limit: 2,
    })
    expect(mocks.db.cobrancaAsaas.updateMany).toHaveBeenCalledWith({
      where: {
        id: cobranca.id,
        status,
        asaasPaymentId: cobranca.asaasPaymentId,
        atualizadoEm: cobranca.atualizadoEm,
      },
      data: { atualizadoEm: agora },
    })
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
    expect(mocks.excluirCobrancaAsaas).not.toHaveBeenCalled()
    expect(mocks.criarAutorizacaoPixAutomaticoAsaas).not.toHaveBeenCalled()
  })

  it.each([
    "ausente",
    "erro-remoto",
  ])("não sobrescreve a cobrança recebida por webhook durante a consulta %s", async (respostaRemota) => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    const agora = new Date("2026-10-29T12:00:00Z")
    vi.setSystemTime(agora)
    const snapshot = {
      ...cobrancaLocal,
      ativa: true,
      atualizadoEm: new Date("2026-10-29T04:00:00Z"),
    }
    const persistida = { ...snapshot, status: "PENDENTE", ultimoErro: null as string | null }
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([snapshot])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
    mocks.listarCobrancasAsaas.mockImplementationOnce(async () => {
      persistida.status = "RECEBIDA"
      persistida.atualizadoEm = new Date("2026-10-29T12:00:00Z")
      if (respostaRemota === "erro-remoto") throw new Error("erro na consulta")
      return { data: [] }
    })
    const atualizarSeInalterada = async ({
      where,
      data,
    }: {
      where: { status: string; atualizadoEm: Date }
      data: Record<string, unknown>
    }) => {
      const corresponde =
        where.status === persistida.status &&
        where.atualizadoEm.getTime() === persistida.atualizadoEm.getTime()
      if (corresponde) Object.assign(persistida, data)
      return { count: corresponde ? 1 : 0 }
    }
    mocks.tx.cobrancaAsaas.updateMany.mockReset().mockImplementation(atualizarSeInalterada)
    mocks.db.cobrancaAsaas.updateMany.mockReset().mockImplementation(atualizarSeInalterada)

    const resultado = await reconciliarPendenciasAsaas({ somenteRecuperacao: true, agora })

    expect(resultado).toMatchObject({ ok: true, pagamentosAnalisados: 1 })
    expect(persistida).toMatchObject({
      status: "RECEBIDA",
      atualizadoEm: agora,
      ultimoErro: null,
    })
    expect(mocks.db.cobrancaAsaas.update).not.toHaveBeenCalled()
    expect(mocks.db.cobrancaAsaas.updateMany).toHaveBeenCalledWith({
      where: {
        id: snapshot.id,
        status: snapshot.status,
        asaasPaymentId: snapshot.asaasPaymentId,
        atualizadoEm: snapshot.atualizadoEm,
      },
      data: { atualizadoEm: agora },
    })
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
    expect(mocks.excluirCobrancaAsaas).not.toHaveBeenCalled()
  })

  it("rotaciona a revisão de uma autorização ainda pendente sem sobrescrever alterações concorrentes", async () => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    const agora = new Date("2026-10-29T12:00:00Z")
    vi.setSystemTime(agora)
    const contrato = {
      id: "contrato-1",
      status: "PENDENTE_AUTORIZACAO",
      atualizadoEm: new Date("2026-10-29T10:00:00Z"),
      asaasAuthorizationId: "aut-1",
      aluno: { clienteAsaas: { asaasCustomerId: "cus_1" } },
    }
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([contrato])
    mocks.listarAutorizacoesPixAutomaticoAsaas.mockResolvedValue({ data: [] })

    const resultado = await reconciliarPendenciasAsaas({ somenteRecuperacao: true, agora })

    expect(resultado).toMatchObject({
      ok: true,
      autorizacoesAnalisadas: 1,
      autorizacoesAtualizadas: 0,
    })
    expect(mocks.db.contratoPixAutomatico.updateMany).toHaveBeenCalledWith({
      where: { id: contrato.id, status: contrato.status, atualizadoEm: contrato.atualizadoEm },
      data: { atualizadoEm: agora },
    })
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
    expect(mocks.criarAutorizacaoPixAutomaticoAsaas).not.toHaveBeenCalled()
  })

  it("limita os lotes mesmo quando o chamador pede volume excessivo", async () => {
    vi.clearAllMocks()
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])

    await reconciliarPendenciasAsaas({ somenteRecuperacao: true, limite: 10_000 })

    expect(mocks.db.cobrancaAsaas.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100 }),
    )
    expect(mocks.db.contratoPixAutomatico.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100 }),
    )
  })

  it("interrompe entre itens e reserva orçamento para consultar autorizações", async () => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    const agora = new Date("2026-10-29T12:00:00Z")
    vi.setSystemTime(agora)
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([
      {
        ...cobrancaLocal,
        id: "erro-1",
        status: "ERRO",
        atualizadoEm: new Date("2026-10-29T10:00:00Z"),
      },
      {
        ...cobrancaLocal,
        id: "erro-2",
        status: "ERRO",
        atualizadoEm: new Date("2026-10-29T10:00:00Z"),
      },
    ])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
    mocks.listarCobrancasAsaas.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date(agora.getTime() + 65_000))
      throw new Error("falha remota")
    })

    const resultado = await reconciliarPendenciasAsaas({ somenteRecuperacao: true, agora })

    expect(mocks.listarCobrancasAsaas).toHaveBeenCalledOnce()
    expect(mocks.db.contratoPixAutomatico.findMany).toHaveBeenCalledOnce()
    expect(resultado).toMatchObject({
      ok: false,
      pagamentosAnalisados: 1,
      interrompidaPorTempo: true,
    })
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
  })

  it("não inicia novas consultas remotas quando o orçamento total acaba", async () => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    const agora = new Date("2026-10-29T12:00:00Z")
    vi.setSystemTime(agora)
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([
      { ...cobrancaLocal, status: "ERRO", atualizadoEm: new Date("2026-10-29T10:00:00Z") },
    ])
    mocks.listarCobrancasAsaas.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date(agora.getTime() + 95_000))
      throw new Error("falha remota")
    })

    const resultado = await reconciliarPendenciasAsaas({ somenteRecuperacao: true, agora })

    expect(resultado).toMatchObject({ ok: false, interrompidaPorTempo: true })
    expect(mocks.db.contratoPixAutomatico.findMany).not.toHaveBeenCalled()
    expect(mocks.listarAutorizacoesPixAutomaticoAsaas).not.toHaveBeenCalled()
  })

  it("não trata a intenção inicial sem pagamento remoto como uma cobrança convencional", async () => {
    vi.clearAllMocks()
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])

    const resultado = await reconciliarPendenciasAsaas()

    expect(resultado).toMatchObject({ ok: true, pagamentosAnalisados: 0 })
    const consulta = mocks.db.cobrancaAsaas.findMany.mock.calls[0]?.[0]
    expect(consulta.where.AND).toContainEqual({
      OR: [{ tipo: { not: "PIX_AUTOMATICO_INICIAL" } }, { asaasPaymentId: { not: null } }],
    })
    expect(mocks.listarCobrancasAsaas).not.toHaveBeenCalled()
  })

  it("marca como erro a intenção antiga ausente no Asaas sem apagar a causa original", async () => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-11T12:00:00.000Z"))
    const intencao = {
      ...cobrancaLocal,
      asaasPaymentId: null,
      status: "CRIANDO" as const,
      ultimoErro: "Informe um CPF válido para o aluno.",
      atualizadoEm: new Date("2026-09-11T11:00:00.000Z"),
    }
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([intencao])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [], totalCount: 0, hasMore: false })
    mocks.tx.cobrancaAsaas.updateMany.mockReset().mockResolvedValue({ count: 1 })

    const resultado = await reconciliarPendenciasAsaas()

    expect(resultado).toMatchObject({
      ok: false,
      falhasPagamentos: [
        { cobrancaId: intencao.id, motivo: "Informe um CPF válido para o aluno." },
      ],
    })
    expect(mocks.tx.cobrancaAsaas.updateMany).toHaveBeenCalledWith({
      where: {
        id: intencao.id,
        status: intencao.status,
        asaasPaymentId: null,
        atualizadoEm: intencao.atualizadoEm,
      },
      data: { status: "ERRO", ultimoErro: "Informe um CPF válido para o aluno." },
    })
    expect(mocks.registrarLog).toHaveBeenCalledWith(
      expect.objectContaining({
        autorId: null,
        entidadeId: intencao.id,
        valorAntigo: { status: "CRIANDO", ultimoErro: intencao.ultimoErro },
        valorNovo: { status: "ERRO", ultimoErro: intencao.ultimoErro },
      }),
      mocks.tx,
    )
  })

  it("usa a mensagem genérica somente quando a intenção antiga não possui causa", async () => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-11T12:00:00.000Z"))
    const intencao = {
      ...cobrancaLocal,
      asaasPaymentId: null,
      status: "CRIANDO" as const,
      ultimoErro: null,
      atualizadoEm: new Date("2026-09-11T11:00:00.000Z"),
    }
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([intencao])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [], totalCount: 0, hasMore: false })
    mocks.tx.cobrancaAsaas.updateMany.mockReset().mockResolvedValue({ count: 1 })

    const resultado = await reconciliarPendenciasAsaas()

    expect(resultado.falhasPagamentos).toEqual([
      {
        cobrancaId: intencao.id,
        motivo: "A intenção local não possui cobrança correspondente no Asaas.",
      },
    ])
    expect(mocks.tx.cobrancaAsaas.updateMany).toHaveBeenCalledWith({
      where: {
        id: intencao.id,
        status: intencao.status,
        asaasPaymentId: null,
        atualizadoEm: intencao.atualizadoEm,
      },
      data: {
        status: "ERRO",
        ultimoErro: "A intenção local não possui cobrança correspondente no Asaas.",
      },
    })
  })

  it("aguarda o prazo da reserva antes de classificar a intenção como ausente", async () => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-11T12:00:00.000Z"))
    const intencao = {
      ...cobrancaLocal,
      asaasPaymentId: null,
      status: "CRIANDO" as const,
      ultimoErro: null,
      atualizadoEm: new Date("2026-09-11T11:59:00.000Z"),
    }
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([intencao])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [], totalCount: 0, hasMore: false })
    mocks.tx.cobrancaAsaas.updateMany.mockReset().mockResolvedValue({ count: 1 })

    const resultado = await reconciliarPendenciasAsaas()

    expect(resultado).toMatchObject({ ok: true, falhasPagamentos: [] })
    expect(mocks.db.cobrancaAsaas.update).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.updateMany).not.toHaveBeenCalled()
  })

  it.each([
    "webhook",
    "retomada",
  ])("preserva o estado alterado por %s durante a consulta remota", async (concorrente) => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-11T12:00:00.000Z"))
    const intencao = {
      ...cobrancaLocal,
      asaasPaymentId: null as string | null,
      status: "CRIANDO",
      ultimoErro: null,
      atualizadoEm: new Date("2026-09-11T11:00:00.000Z"),
    }
    const persistida = { ...intencao }
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([intencao])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
    mocks.listarCobrancasAsaas.mockImplementationOnce(async () => {
      persistida.atualizadoEm = new Date()
      if (concorrente === "webhook") {
        persistida.status = "RECEBIDA"
        persistida.asaasPaymentId = "pay_recebido"
      }
      return { data: [], totalCount: 0, hasMore: false }
    })
    mocks.tx.cobrancaAsaas.updateMany.mockReset().mockImplementation(async ({ where, data }) => {
      const corresponde =
        where.id === persistida.id &&
        where.status === persistida.status &&
        where.asaasPaymentId === persistida.asaasPaymentId &&
        where.atualizadoEm.getTime() === persistida.atualizadoEm.getTime()
      if (corresponde) Object.assign(persistida, data)
      return { count: corresponde ? 1 : 0 }
    })

    const resultado = await reconciliarPendenciasAsaas()

    expect(resultado).toMatchObject({ ok: true, falhasPagamentos: [] })
    expect(persistida.status).toBe(concorrente === "webhook" ? "RECEBIDA" : "CRIANDO")
    expect(persistida.ultimoErro).toBeNull()
    expect(mocks.registrarLog).not.toHaveBeenCalled()
    expect(mocks.db.cobrancaAsaas.update).not.toHaveBeenCalled()
  })

  it.each([
    "PENDENTE",
    "RECEBIDA",
    "CANCELADA",
    "ESTORNADA",
  ])("preserva o status %s da cobrança com ID remoto ausente na listagem", async (status) => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-11T12:00:00.000Z"))
    const cobranca = {
      ...cobrancaLocal,
      status,
      ultimoErro: null,
      atualizadoEm: new Date("2026-09-11T11:00:00.000Z"),
    }
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([cobranca])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [], totalCount: 0, hasMore: false })
    mocks.tx.cobrancaAsaas.updateMany.mockReset().mockResolvedValue({ count: 1 })

    const resultado = await reconciliarPendenciasAsaas()

    expect(resultado.ok).toBe(false)
    expect(mocks.tx.cobrancaAsaas.updateMany).toHaveBeenCalledWith({
      where: {
        id: cobranca.id,
        status,
        asaasPaymentId: "pay_1",
        atualizadoEm: cobranca.atualizadoEm,
      },
      data: {
        status,
        ultimoErro: "A intenção local não possui cobrança correspondente no Asaas.",
      },
    })
    expect(mocks.registrarLog).not.toHaveBeenCalled()
  })

  it("exige conciliação manual quando duas cobranças convencionais usam a mesma referência", async () => {
    vi.clearAllMocks()
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([cobrancaLocal])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
    mocks.listarCobrancasAsaas.mockResolvedValue({
      data: [pagamentoRemoto(), { ...pagamentoRemoto(), id: "pay_2" }],
      totalCount: 2,
      hasMore: false,
    })

    const resultado = await reconciliarPendenciasAsaas()

    expect(resultado.falhasPagamentos).toEqual([
      {
        cobrancaId: cobrancaLocal.id,
        motivo: "Mais de uma cobrança Asaas usa a mesma referência; concilie manualmente.",
      },
    ])
    expect(mocks.tx.cobrancaAsaas.update).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.updateMany).not.toHaveBeenCalled()
  })

  it("consulta pelo ID remoto quando a intenção inicial já possui pagamento", async () => {
    vi.clearAllMocks()
    const intencaoInicial = {
      ...cobrancaLocal,
      tipo: "PIX_AUTOMATICO_INICIAL" as const,
      status: "PENDENTE" as const,
      ultimoErro: null,
      atualizadoEm: new Date("2026-09-11T11:00:00.000Z"),
    }
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([intencaoInicial])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
    mocks.obterCobrancaAsaas.mockRejectedValue(new Error("falha remota"))

    const resultado = await reconciliarPendenciasAsaas()

    expect(resultado.ok).toBe(false)
    expect(mocks.obterCobrancaAsaas).toHaveBeenCalledWith("pay_1")
    expect(mocks.listarCobrancasAsaas).not.toHaveBeenCalled()
  })

  it("não promove a tentativa histórica antes da eleição protegida pelo lock", async () => {
    vi.clearAllMocks()
    const tentativaHistorica = {
      ...cobrancaLocal,
      id: "cobranca-historica",
      asaasPaymentId: "pay-historico",
      externalReference: "mensalidade:mensalidade-1:tentativa:1",
      status: "PENDENTE" as const,
      ativa: false,
      geracao: 1,
      vencimentoAsaas: vencimento,
      pixCopiaECola: null,
      qrCodeExpiraEm: null,
      atualizadoEm: new Date("2026-09-11T12:00:00.000Z"),
    }
    const remota = {
      ...pagamentoRemoto("RECEIVED"),
      id: "pay-historico",
      externalReference: tentativaHistorica.externalReference,
    }
    mocks.db.cobrancaAsaas.findMany.mockResolvedValue([tentativaHistorica])
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([])
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [remota], totalCount: 1, hasMore: false })
    mocks.tx.cobrancaAsaas.findUniqueOrThrow.mockResolvedValue(tentativaHistorica)
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({ status: "RECEBIDA", ativa: false })
    mocks.tx.cobrancaAsaas.findFirst.mockImplementation((args) => {
      if (args?.where?.OR) return tentativaHistorica
      if (args?.where?.ativa === true) return { id: "cobranca-eleita", status: "RECEBIDA" }
      return null
    })
    mocks.tx.cobrancaAsaas.update.mockResolvedValue({
      ...tentativaHistorica,
      status: "RECEBIDA",
      ativa: false,
    })
    mocks.tx.eventoWebhookAsaas.createMany.mockResolvedValue({ count: 1 })
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      id: "mensalidade-1",
      alunoId: "aluno-1",
      competencia: "2026-09",
      valor: 150,
      vencimento,
      status: "PAGA",
      formaPagamento: "PIX_ASAAS",
      cobrancaQuitacaoAsaasId: "cobranca-eleita",
      observacao: null,
      aluno: { usuarioId: "usuario-1" },
    })
    mocks.tx.mensalidade.updateMany.mockResolvedValue({ count: 0 })
    mocks.tx.usuario.findMany.mockResolvedValue([])

    const resultado = await reconciliarPendenciasAsaas()

    expect(resultado).toMatchObject({ ok: true, pagamentosAnalisados: 1, pagamentosAtualizados: 1 })
    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenNthCalledWith(1, {
      where: { id: "cobranca-historica" },
      data: expect.objectContaining({ status: "RECEBIDA", ativa: false }),
    })
    expect(mocks.tx.$queryRaw).toHaveBeenCalled()
  })
})

describe("contratação do Pix Automático por 3 ou 6 meses", () => {
  function prepararCenario() {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-09T12:00:00.000Z"))
    const mensalidades = new Map<string, Record<string, unknown>>()
    let contrato = {} as Record<string, unknown>
    mocks.db.aluno.findUnique.mockReset().mockResolvedValue({
      id: "aluno-1",
      cpf: "39053344705",
      usuario: { nome: "Aluno", email: "aluno@example.com" },
      clienteAsaas: { asaasCustomerId: "cus_1" },
      plano: { valor: 100, periodicidade: "MENSAL" },
    })
    mocks.db.mensalidade.findUnique.mockReset().mockResolvedValue(null)
    mocks.db.contratoPixAutomatico.findFirst.mockReset().mockResolvedValue(null)
    mocks.db.contratoPixAutomatico.findMany.mockReset().mockResolvedValue([])
    mocks.db.cobrancaAsaas.findFirst.mockReset().mockResolvedValue(null)
    mocks.gerarMensalidade.mockReset().mockImplementation(({ competencia }) => {
      const mensalidade = {
        id: `mensalidade-${competencia}`,
        status: "EM_ABERTO",
        valor: 100,
        valorBase: 120,
        valorComDesconto: 100,
        vencimento: new Date(`${competencia}-10T12:00:00.000Z`),
        contratoPixAutomaticoId: null,
      }
      mensalidades.set(mensalidade.id, mensalidade)
      return { ok: true, mensalidade }
    })
    mocks.tx.mensalidade.findMany.mockReset().mockImplementation(() => [...mensalidades.values()])
    mocks.tx.mensalidade.update.mockReset().mockImplementation(({ where, data }) => ({
      ...mensalidades.get(where.id),
      ...data,
    }))
    mocks.tx.cobrancaAsaas.findFirst.mockReset().mockResolvedValue(null)
    mocks.tx.cobrancaAsaas.create.mockReset().mockImplementation(({ data }) => ({
      id: "cobranca-inicial",
      ...data,
    }))
    mocks.tx.contratoPixAutomatico.create.mockReset().mockImplementation(({ data }) => {
      contrato = { id: "contrato-1", status: "CRIANDO", ...data }
      return contrato
    })
    mocks.tx.contratoPixAutomatico.update.mockReset().mockImplementation(({ data }) => {
      contrato = { ...contrato, ...data }
      return contrato
    })
    mocks.listarAutorizacoesPixAutomaticoAsaas.mockReset().mockResolvedValue({ data: [] })
    mocks.criarAutorizacaoPixAutomaticoAsaas.mockReset().mockImplementation((dados) => ({
      ...dados,
      id: "auth-1",
      status: "CREATED",
      payload: "pix-autorizacao",
      immediateQrCode: {
        conciliationIdentifier: "conc-1",
        expirationDate: "2026-09-10T12:00:00.000Z",
      },
    }))
    return mensalidades
  }

  it.each([
    { tipo: "AUTOMATICO_TRIMESTRAL" as const, total: 3, fim: "2026-11-11" },
    { tipo: "AUTOMATICO_SEMESTRAL" as const, total: 6, fim: "2027-02-11" },
  ])("persiste $total ciclos e envia autorização mensal até $fim", async ({ tipo, total, fim }) => {
    prepararCenario()

    const resultado = await configurarTipoCobrancaPix({
      alunoId: "aluno-1",
      tipoCobrancaPix: tipo,
      autorId: "usuario-1",
    })

    expect(resultado.ok).toBe(true)
    expect(mocks.gerarMensalidade).toHaveBeenCalledTimes(total)
    expect(mocks.tx.contratoPixAutomatico.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ totalCiclos: total }),
    })
    expect(mocks.tx.mensalidade.update).toHaveBeenCalledTimes(total)
    expect(mocks.tx.mensalidade.update).toHaveBeenLastCalledWith({
      where: { id: total === 3 ? "mensalidade-2026-11" : "mensalidade-2027-02" },
      data: { contratoPixAutomaticoId: "contrato-1", numeroCicloPix: total },
    })
    expect(mocks.criarAutorizacaoPixAutomaticoAsaas).toHaveBeenCalledWith(
      expect.objectContaining({
        frequency: "MONTHLY",
        paymentCreationMode: "MANUAL",
        retryPolicy: "NOT_ALLOWED",
        startDate: "2026-09-09",
        finishDate: fim,
        value: 100,
        immediateQrCode: expect.objectContaining({
          originalValue: 100,
          description: `Mensalidade 1 de ${total}`,
        }),
      }),
    )
    expect(mocks.tx.aluno.update).toHaveBeenCalledWith({
      where: { id: "aluno-1" },
      data: { tipoCobrancaPix: tipo },
    })
  })

  it("rejeita plano gratuito antes de gerar mensalidades ou autorização", async () => {
    prepararCenario()
    mocks.db.aluno.findUnique.mockResolvedValue({
      id: "aluno-1",
      plano: { valor: 0, periodicidade: "MENSAL" },
    })

    const resultado = await configurarTipoCobrancaPix({
      alunoId: "aluno-1",
      tipoCobrancaPix: "AUTOMATICO_TRIMESTRAL",
      autorId: "usuario-1",
    })

    expect(resultado).toMatchObject({
      ok: false,
      motivo: expect.stringContaining("maior que zero"),
    })
    expect(mocks.gerarMensalidade).not.toHaveBeenCalled()
    expect(mocks.criarAutorizacaoPixAutomaticoAsaas).not.toHaveBeenCalled()
  })

  it("retoma um contrato ERRO de três meses preservando a mesma duração e referência", async () => {
    prepararCenario()
    const contrato = {
      id: "contrato-retomado-3",
      alunoId: "aluno-1",
      totalCiclos: 3,
      status: "ERRO",
      valor: 100,
      inicio: new Date("2026-09-09T12:00:00Z"),
      fim: new Date("2026-11-11T12:00:00Z"),
      atualizadoEm: new Date("2026-09-09T10:00:00Z"),
    }
    mocks.db.contratoPixAutomatico.findFirst.mockImplementation(({ where }) =>
      where.status === "ERRO" ? contrato : null,
    )
    mocks.tx.contratoPixAutomatico.updateMany.mockReset().mockResolvedValue({ count: 1 })
    mocks.tx.contratoPixAutomatico.findUniqueOrThrow.mockResolvedValue({
      ...contrato,
      status: "CRIANDO",
    })
    mocks.tx.contratoPixAutomatico.update.mockImplementation(({ data }) => ({
      ...contrato,
      ...data,
    }))

    const resultado = await configurarTipoCobrancaPix({
      alunoId: "aluno-1",
      tipoCobrancaPix: "AUTOMATICO_TRIMESTRAL",
      autorId: "usuario-1",
    })

    expect(resultado.ok).toBe(true)
    expect(mocks.tx.contratoPixAutomatico.create).not.toHaveBeenCalled()
    expect(mocks.tx.contratoPixAutomatico.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: contrato.id, totalCiclos: 3 }),
      data: expect.objectContaining({ totalCiclos: 3 }),
    })
    expect(mocks.criarAutorizacaoPixAutomaticoAsaas).toHaveBeenCalledWith(
      expect.objectContaining({ contractId: "ecvo-contrato-retomado-3", finishDate: "2026-11-11" }),
    )
  })

  it("preserva o contrato semestral ativo quando é solicitada a opção trimestral", async () => {
    prepararCenario()
    mocks.db.contratoPixAutomatico.findFirst.mockImplementation(({ where }) =>
      where.status?.in ? { id: "contrato-6", status: "ATIVO", totalCiclos: 6 } : null,
    )

    const resultado = await configurarTipoCobrancaPix({
      alunoId: "aluno-1",
      tipoCobrancaPix: "AUTOMATICO_TRIMESTRAL",
      autorId: "usuario-1",
    })

    expect(resultado).toMatchObject({ ok: false, motivo: expect.stringContaining("já possui") })
    expect(mocks.gerarMensalidade).not.toHaveBeenCalled()
    expect(mocks.tx.contratoPixAutomatico.updateMany).not.toHaveBeenCalled()
    expect(mocks.tx.contratoPixAutomatico.create).not.toHaveBeenCalled()
    expect(mocks.criarAutorizacaoPixAutomaticoAsaas).not.toHaveBeenCalled()
  })

  it("não reaproveita contrato ERRO de 6 meses nem reatribui mensalidades ao escolher 3", async () => {
    const mensalidades = prepararCenario()
    mocks.gerarMensalidade.mockImplementation(({ competencia }) => {
      const mensalidade = {
        id: `mensalidade-${competencia}`,
        status: "EM_ABERTO",
        valor: 100,
        vencimento: new Date(`${competencia}-10T12:00:00.000Z`),
        contratoPixAutomaticoId: "contrato-6-anterior",
      }
      mensalidades.set(mensalidade.id, mensalidade)
      return { ok: true, mensalidade }
    })
    mocks.db.contratoPixAutomatico.findMany.mockResolvedValue([{ id: "contrato-6-anterior" }])

    const resultado = await configurarTipoCobrancaPix({
      alunoId: "aluno-1",
      tipoCobrancaPix: "AUTOMATICO_TRIMESTRAL",
      autorId: "usuario-1",
    })

    expect(resultado).toMatchObject({ ok: false, motivo: expect.stringContaining("anterior") })
    expect(mocks.db.contratoPixAutomatico.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: "ERRO", totalCiclos: 3 }),
      }),
    )
    expect(mocks.tx.mensalidade.update).not.toHaveBeenCalled()
    expect(mocks.tx.contratoPixAutomatico.create).not.toHaveBeenCalled()
    expect(mocks.criarAutorizacaoPixAutomaticoAsaas).not.toHaveBeenCalled()
  })
})

describe("processarCobrancasPixAutomaticoPendentes", () => {
  it("não emite uma quarta mensalidade vinculada a um contrato trimestral", async () => {
    vi.clearAllMocks()
    mocks.db.mensalidade.findMany.mockResolvedValue([
      {
        id: "mensalidade-4",
        numeroCicloPix: 4,
        cobrancasAsaas: [],
        contratoPixAutomatico: {
          id: "contrato-trimestral",
          totalCiclos: 3,
          asaasAuthorizationId: "auth-3",
          aluno: { clienteAsaas: { asaasCustomerId: "cus_1" } },
        },
      },
    ])

    const resultado = await processarCobrancasPixAutomaticoPendentes()

    expect(resultado).toMatchObject({ ok: false, criadas: 0 })
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
  })
  it.each([
    3, 6,
  ])("materializa contingência respeitando o contrato de %i meses", async (totalCiclos) => {
    vi.clearAllMocks()
    const hoje = new Date("2026-09-10T12:00:00.000Z")
    const vencimentoPerdido = new Date("2026-09-09T12:00:00.000Z")
    const intencao = {
      id: "fallback-1",
      mensalidadeId: "mensalidade-2",
      contratoPixAutomaticoId: "contrato-1",
      tipo: "PIX_AUTOMATICO_FALLBACK" as const,
      status: "CRIANDO" as const,
      geracao: 1,
      ativa: true,
      asaasPaymentId: null,
      externalReference: "pixauto-fallback:contrato-1:2:1",
      vencimentoAsaas: new Date("2026-09-10T15:00:00.000Z"),
      statusAsaas: null,
      pixCopiaECola: null,
      qrCodeExpiraEm: null,
      invoiceUrl: null,
      ultimoEventoAsaas: null,
      ultimoErro: null,
      estornoParcialPendenteEm: null,
      criadoEm: hoje,
      atualizadoEm: hoje,
    }
    mocks.db.mensalidade.findMany.mockResolvedValue([
      {
        id: "mensalidade-2",
        status: "VENCIDA",
        valor: 150,
        vencimento: vencimentoPerdido,
        numeroCicloPix: 2,
        cobrancasAsaas: [],
        contratoPixAutomatico: {
          id: "contrato-1",
          totalCiclos,
          asaasAuthorizationId: "auth-1",
          aluno: { clienteAsaas: { asaasCustomerId: "cus-1" } },
        },
      },
    ])
    mocks.tx.mensalidade.findUnique
      .mockReset()
      .mockResolvedValueOnce({ status: "VENCIDA" })
      .mockResolvedValueOnce({
        competencia: "2026-09",
        aluno: { usuarioId: "usuario-1" },
      })
    mocks.tx.cobrancaAsaas.findFirst.mockReset().mockResolvedValue(null)
    mocks.tx.cobrancaAsaas.create.mockResolvedValue(intencao)
    mocks.tx.cobrancaAsaas.findUniqueOrThrow.mockResolvedValue(intencao)
    mocks.tx.cobrancaAsaas.update.mockResolvedValue({
      ...intencao,
      status: "PENDENTE",
      asaasPaymentId: "pay-fallback",
    })
    mocks.tx.notificacao.create.mockResolvedValue({ id: "notificacao-1" })
    mocks.tx.usuario.findMany.mockResolvedValue([{ id: "gestor-1" }])
    mocks.tx.notificacao.createMany.mockResolvedValue({ count: 1 })
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [], totalCount: 0, hasMore: false })
    mocks.criarCobrancaAsaas.mockResolvedValue({
      object: "payment",
      id: "pay-fallback",
      customer: "cus-1",
      billingType: "PIX",
      value: 150,
      status: "PENDING",
      dueDate: "2026-09-10",
      externalReference: intencao.externalReference,
    })
    mocks.obterQrCodePixAsaas.mockResolvedValue({
      encodedImage: "",
      payload: "pix-copia-e-cola",
      expirationDate: "2026-09-11 12:00:00",
    })

    const resultado = await processarCobrancasPixAutomaticoPendentes(hoje)

    expect(resultado).toMatchObject({ ok: true, analisadas: 1, criadas: 1, falhas: [] })
    expect(mocks.criarCobrancaAsaas).toHaveBeenCalledWith(
      expect.objectContaining({
        externalReference: intencao.externalReference,
        pixAutomaticAuthorizationId: undefined,
        dueDate: "2026-09-10",
        description: `Mensalidade 2 de ${totalCiclos} — contingência`,
      }),
    )
    expect(mocks.obterQrCodePixAsaas).toHaveBeenCalledWith("pay-fallback")
  })
})

describe("reserva do Pix mensal confirmado pelo gestor", () => {
  const mensalidade = {
    id: "mensalidade-1",
    alunoId: "aluno-1",
    status: "EM_ABERTO",
    valor: 150,
    vencimento,
    competencia: "2026-09",
    aluno: { tipoCobrancaPix: "MENSAL" },
    cobrancasAsaas: [],
  }
  const intencao = {
    ...cobrancaLocal,
    ativa: true,
    asaasPaymentId: null,
    status: "CRIANDO",
    valorCobrado: 150,
    vencimentoAsaas: vencimento,
    atualizadoEm: vencimento,
    splits: [],
  }
  const parametros = {
    alunoId: mensalidade.alunoId,
    mensalidadeId: mensalidade.id,
    autorId: "gestor",
    confirmacaoGestor: { competencia: "2026-09", vencimento: "2026-09-10", valorCentavos: 15000 },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-09T12:00:00Z"))
    mocks.db.mensalidade.findFirst.mockResolvedValue(mensalidade)
    mocks.db.aluno.findUnique.mockResolvedValue({
      id: mensalidade.alunoId,
      cpf: "39053344705",
      usuario: { nome: "Aluno", email: "aluno@example.com" },
      clienteAsaas: { asaasCustomerId: "cus_1" },
    })
    mocks.tx.operacaoIsencaoTrancamento.findFirst.mockResolvedValue(null)
    mocks.tx.cobrancaMatriculaAsaas.findFirst.mockResolvedValue(null)
    mocks.tx.mensalidade.findUnique.mockResolvedValue(mensalidade)
    mocks.tx.mensalidade.findFirst.mockResolvedValue({ id: mensalidade.id })
    mocks.tx.cobrancaAsaas.findFirst.mockResolvedValue(null)
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue(null)
    mocks.tx.cobrancaAsaas.create.mockResolvedValue(intencao)
    mocks.tx.cobrancaAsaas.findUniqueOrThrow.mockResolvedValue(intencao)
    mocks.tx.cobrancaAsaas.update.mockImplementation(({ data }) => ({ ...intencao, ...data }))
    mocks.tx.cobrancaAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [{ id: "pay_1" }] })
  })

  it("não cobra se o valor mudou antes de reservar sob lock", async () => {
    mocks.tx.mensalidade.findUnique.mockResolvedValueOnce({ ...mensalidade, valor: 175 })
    expect((await gerarCobrancaPixMensal(parametros)).ok).toBe(false)
    expect(mocks.tx.cobrancaAsaas.create).not.toHaveBeenCalled()
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
  })

  it("bloqueia uma segunda cobrança se a matrícula já cobre a competência", async () => {
    mocks.tx.cobrancaMatriculaAsaas.findFirst.mockResolvedValueOnce({ id: "matricula" })
    expect((await gerarCobrancaPixMensal(parametros)).ok).toBe(false)
    expect(mocks.tx.cobrancaAsaas.create).not.toHaveBeenCalled()
  })

  it("não salva um QR de outro cliente recuperado pela referência", async () => {
    mocks.obterCobrancaAsaas.mockResolvedValueOnce({
      ...pagamentoRemoto(),
      status: "PENDING",
      customer: "outro",
    })
    expect((await gerarCobrancaPixMensal(parametros)).ok).toBe(false)
    expect(mocks.obterQrCodePixAsaas).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.update).not.toHaveBeenCalled()
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
  })

  it("preserva a fatura pendente validada se o QR estiver temporariamente indisponível", async () => {
    const invoiceUrl = "https://www.asaas.com/i/fatura"
    mocks.obterCobrancaAsaas.mockResolvedValueOnce({
      ...pagamentoRemoto(),
      status: "PENDING",
      invoiceUrl,
    })
    mocks.obterQrCodePixAsaas.mockRejectedValueOnce(new Error("QR indisponível"))
    expect(await gerarCobrancaPixMensal(parametros)).toMatchObject({
      ok: true,
      cobranca: { asaasPaymentId: "pay_1", invoiceUrl, pixCopiaECola: null, status: "PENDENTE" },
    })
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
  })
})

describe("gerarCobrancaPixMensal", () => {
  it("bloqueia o adiantamento quando um ciclo automático é reservado entre a preparação e a emissão", async () => {
    vi.clearAllMocks()
    const mensalidade = {
      id: "mensalidade-antecipada",
      alunoId: "aluno-1",
      status: "EM_ABERTO",
      valor: 100,
      vencimento,
      aluno: { tipoCobrancaPix: "MENSAL" },
      cobrancasAsaas: [],
    }
    mocks.db.mensalidade.findFirst.mockResolvedValue(mensalidade)
    mocks.tx.mensalidade.findUnique.mockResolvedValue(mensalidade)
    mocks.db.aluno.findUnique.mockResolvedValue({
      id: "aluno-1",
      cpf: "39053344705",
      usuario: { nome: "Aluno", email: "aluno@example.com" },
      clienteAsaas: { asaasCustomerId: "cus_1" },
    })
    mocks.tx.contratoPixAutomatico.findFirst.mockResolvedValue({ id: "contrato-reservado" })

    expect(
      await gerarCobrancaPixMensal({
        alunoId: "aluno-1",
        mensalidadeId: mensalidade.id,
        autorId: "usuario-1",
        antecipacao: true,
      }),
    ).toMatchObject({ ok: false, motivo: expect.stringContaining("Pix Automático") })
    expect(mocks.tx.cobrancaAsaas.create).not.toHaveBeenCalled()
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
  })

  it.each([
    false,
    true,
  ])("emite 120 com o valor reservado sob lock e substitui QR antigo=%s", async (qrAntigo) => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-16T03:00:00.000Z"))
    const mensalidade = {
      id: "mensalidade-sem-desconto",
      alunoId: "aluno-1",
      status: "VENCIDA",
      valor: 100,
      valorBase: 120,
      valorComDesconto: 100,
      vencimento,
      competencia: "2026-09",
      contratoPixAutomaticoId: null,
      aluno: { tipoCobrancaPix: "MENSAL" },
      cobrancasAsaas: [],
      contratoPixAutomatico: null,
    }
    const intencao = {
      id: "cobranca-sem-desconto",
      mensalidadeId: mensalidade.id,
      tipo: "PIX_MENSAL",
      status: "CRIANDO",
      ativa: true,
      geracao: qrAntigo ? 2 : 1,
      asaasPaymentId: null,
      valorCobrado: 120,
      externalReference: `mensalidade:${mensalidade.id}${qrAntigo ? ":tentativa:2" : ""}`,
      vencimentoAsaas: new Date("2026-09-16T15:00:00.000Z"),
      atualizadoEm: new Date(),
      splits: [],
    }
    const antiga = {
      ...intencao,
      id: "cobranca-antiga",
      asaasPaymentId: "pay_antigo",
      geracao: 1,
      valorCobrado: 100,
      status: "PENDENTE",
      pixCopiaECola: "pix-100-antigo",
      qrCodeExpiraEm: new Date("2026-09-30T15:00:00.000Z"),
      externalReference: `mensalidade:${mensalidade.id}`,
      vencimentoAsaas: vencimento,
      mensalidade: {
        ...mensalidade,
        aluno: { clienteAsaas: { asaasCustomerId: "cus_1" } },
      },
      contratoPixAutomatico: null,
    }
    const cancelada = { ...antiga, ativa: false, status: "CANCELADA", pixCopiaECola: null }
    if (qrAntigo) {
      mocks.db.mensalidade.findFirst
        .mockReset()
        .mockResolvedValueOnce({ ...mensalidade, cobrancasAsaas: [antiga] })
        .mockResolvedValue({ ...mensalidade, cobrancasAsaas: [cancelada] })
      mocks.db.cobrancaAsaas.findUnique.mockResolvedValue(antiga)
      mocks.db.cobrancaAsaas.updateMany.mockResolvedValue({ count: 1 })
      mocks.obterCobrancaAsaas.mockResolvedValue({
        ...pagamentoRemoto(),
        id: antiga.asaasPaymentId,
        status: "OVERDUE",
        value: 100,
        externalReference: antiga.externalReference,
      })
      mocks.excluirCobrancaAsaas.mockResolvedValue({ deleted: true, id: antiga.asaasPaymentId })
    } else {
      mocks.db.mensalidade.findFirst.mockResolvedValue(mensalidade)
    }
    mocks.tx.mensalidade.findUnique.mockResolvedValue({ ...mensalidade, valor: 120 })
    mocks.db.aluno.findUnique.mockResolvedValue({
      id: "aluno-1",
      cpf: "39053344705",
      usuario: { nome: "Aluno", email: "aluno@example.com" },
      clienteAsaas: { asaasCustomerId: "cus_1" },
    })
    mocks.tx.cobrancaAsaas.findFirst.mockResolvedValue(qrAntigo ? cancelada : null)
    mocks.tx.cobrancaAsaas.findUnique.mockImplementation(({ where }) =>
      qrAntigo ? (where.id ? { ...antiga, status: "CANCELANDO" } : cancelada) : null,
    )
    mocks.tx.cobrancaAsaas.create.mockResolvedValue(intencao)
    mocks.tx.cobrancaAsaas.findUniqueOrThrow.mockResolvedValue(intencao)
    mocks.tx.cobrancaAsaas.update.mockImplementation(({ where, data }) => ({
      ...(where.id === antiga.id ? antiga : intencao),
      ...data,
    }))
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [] })
    mocks.criarCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      id: "pay_sem_desconto",
      status: "PENDING",
      value: 120,
      dueDate: "2026-09-16",
      externalReference: intencao.externalReference,
    })
    mocks.obterQrCodePixAsaas.mockResolvedValue({
      payload: "pix-120",
      expirationDate: "2026-09-16 23:59:59",
    })

    const resultado = await gerarCobrancaPixMensal({
      alunoId: mensalidade.alunoId,
      mensalidadeId: mensalidade.id,
      autorId: "gestor-1",
    })

    expect(resultado.ok).toBe(true)
    expect(mocks.tx.cobrancaAsaas.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ valorCobrado: 120 }),
    })
    expect(mocks.criarCobrancaAsaas).toHaveBeenCalledWith(expect.objectContaining({ value: 120 }))
    if (qrAntigo) {
      expect(mocks.excluirCobrancaAsaas).toHaveBeenCalledWith("pay_antigo")
      expect(mocks.excluirCobrancaAsaas.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.criarCobrancaAsaas.mock.invocationCallOrder[0],
      )
    }
  })

  it("emite a mensalidade sem split após invalid_action e mantém o repasse manual auditado", async () => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-09T12:00:00.000Z"))
    const intencao = {
      id: "cobranca-fallback-split",
      mensalidadeId: "mensalidade-fallback-split",
      contratoPixAutomaticoId: null,
      tipo: "PIX_MENSAL" as const,
      status: "CRIANDO" as const,
      geracao: 1,
      ativa: true,
      asaasPaymentId: null,
      externalReference: "mensalidade:mensalidade-fallback-split",
      vencimentoAsaas: vencimento,
      ultimoErro: null,
      atualizadoEm: new Date("2026-09-09T12:00:00.000Z"),
    }
    const split = {
      id: "split-fallback-mensalidade",
      cobrancaAsaasId: intencao.id,
      asaasSplitId: null,
      status: "PREPARADO",
      statusAsaas: null,
      motivo: null as string | null,
      walletIdSnapshot: "wallet-professor",
      valorFixoSnapshot: 60,
      externalReference: `${intencao.externalReference}:split:0`,
      criadoEm: new Date("2026-09-09T12:00:00.000Z"),
    }
    const remotoSemSplit = {
      object: "payment" as const,
      id: "pay-fallback-split",
      customer: "cus-fallback-split",
      billingType: "PIX" as const,
      value: 100,
      status: "PENDING" as const,
      dueDate: "2026-09-10",
      externalReference: intencao.externalReference,
      split: [],
    }
    mocks.db.mensalidade.findFirst.mockResolvedValue({
      id: intencao.mensalidadeId,
      alunoId: "aluno-fallback-split",
      status: "EM_ABERTO",
      valor: 100,
      vencimento,
      competencia: "2026-09",
      contratoPixAutomaticoId: null,
      aluno: { tipoCobrancaPix: "MENSAL" },
      cobrancasAsaas: [],
      contratoPixAutomatico: null,
    })
    mocks.db.aluno.findUnique.mockResolvedValue({
      id: "aluno-fallback-split",
      cpf: "39053344705",
      telefone: null,
      usuario: { nome: "Aluno", email: "aluno@example.com" },
      responsavel: null,
      clienteAsaas: { asaasCustomerId: "cus-fallback-split" },
    })
    mocks.tx.mensalidade.findUnique.mockResolvedValue({
      status: "EM_ABERTO",
      valor: 100,
      repasseSnapshot: [],
    })
    mocks.tx.cobrancaAsaas.findFirst.mockResolvedValue(null)
    mocks.tx.cobrancaAsaas.findUnique.mockImplementation(({ where }) =>
      where.id === intencao.id ? intencao : null,
    )
    mocks.tx.cobrancaAsaas.create.mockResolvedValue(intencao)
    mocks.tx.cobrancaAsaas.findUniqueOrThrow.mockImplementation(({ select }) =>
      select ? { mensalidadeId: intencao.mensalidadeId } : { ...intencao, splits: [split] },
    )
    mocks.tx.cobrancaAsaas.update.mockImplementation(({ data }) => ({
      ...intencao,
      ...data,
      id: intencao.id,
    }))
    mocks.tx.splitPagamentoAsaas.findMany.mockResolvedValue([split])
    mocks.tx.splitPagamentoAsaas.updateMany.mockImplementation(({ data }) => {
      Object.assign(split, data)
      return { count: 1 }
    })
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [], totalCount: 0, hasMore: false })
    const erroSplit = Object.assign(new Error("split recusado"), {
      name: "ErroApiAsaas",
      status: 400,
      codes: ["invalid_action"],
    })
    mocks.criarCobrancaAsaas.mockRejectedValueOnce(erroSplit).mockResolvedValueOnce(remotoSemSplit)
    mocks.obterQrCodePixAsaas.mockResolvedValue({
      encodedImage: "",
      payload: "pix-sem-split",
      expirationDate: "2026-09-10 12:00:00",
    })

    const resultado = await gerarCobrancaPixMensal({
      alunoId: "aluno-fallback-split",
      mensalidadeId: intencao.mensalidadeId,
      autorId: "usuario-fallback-split",
    })

    expect(resultado).toMatchObject({
      ok: true,
      cobranca: { status: "PENDENTE", pixCopiaECola: "pix-sem-split" },
    })
    expect(mocks.listarCobrancasAsaas).toHaveBeenCalledTimes(2)
    expect(mocks.criarCobrancaAsaas).toHaveBeenCalledTimes(2)
    expect(mocks.criarCobrancaAsaas.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        split: [expect.objectContaining({ walletId: "wallet-professor", fixedValue: 60 })],
      }),
    )
    expect(mocks.criarCobrancaAsaas.mock.calls[1]?.[0]).not.toHaveProperty("split")
    expect(mocks.tx.splitPagamentoAsaas.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: [split.id] },
        cobrancaAsaasId: intencao.id,
        status: "PREPARADO",
        asaasSplitId: null,
        statusAsaas: null,
      },
      data: expect.objectContaining({ status: "RECUSADO" }),
    })
    expect(mocks.registrarLog).toHaveBeenCalledWith(
      expect.objectContaining({
        entidade: "CobrancaAsaas",
        entidadeId: intencao.id,
        valorNovo: expect.objectContaining({ repasse: "CONCILIACAO_MANUAL" }),
      }),
      mocks.tx,
    )
  })

  it.each([
    null,
    "11111111111",
    "39053344700",
    "12345678901234",
  ])("rejeita o CPF inválido %s antes de reservar a intenção", async (cpf) => {
    vi.clearAllMocks()
    mocks.db.mensalidade.findFirst.mockResolvedValue({
      id: "mensalidade-cpf",
      alunoId: "aluno-cpf",
      status: "EM_ABERTO",
      valor: 100,
      vencimento,
      competencia: "2026-09",
      contratoPixAutomaticoId: null,
      aluno: { tipoCobrancaPix: "MENSAL" },
      cobrancasAsaas: [],
      contratoPixAutomatico: null,
    })
    mocks.db.aluno.findUnique.mockResolvedValue({
      id: "aluno-cpf",
      cpf,
      telefone: null,
      usuario: { nome: "Aluno", email: "aluno@example.com" },
      responsavel: null,
      clienteAsaas: null,
    })

    const resultado = await gerarCobrancaPixMensal({
      alunoId: "aluno-cpf",
      mensalidadeId: "mensalidade-cpf",
      autorId: "usuario-cpf",
    })

    expect(resultado).toEqual({ ok: false, motivo: "Informe um CPF válido para o aluno." })
    expect(mocks.tx.$queryRaw).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.create).not.toHaveBeenCalled()
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
  })

  it.each([
    null,
    "",
    "11111111111",
  ])("valida o CPF %s do responsável quando ele é o pagador financeiro", async (cpf) => {
    vi.clearAllMocks()
    mocks.db.mensalidade.findFirst.mockResolvedValue({
      id: "mensalidade-responsavel",
      alunoId: "aluno-responsavel",
      status: "EM_ABERTO",
      valor: 100,
      vencimento,
      competencia: "2026-09",
      contratoPixAutomaticoId: null,
      aluno: { tipoCobrancaPix: "MENSAL" },
      cobrancasAsaas: [],
      contratoPixAutomatico: null,
    })
    mocks.db.aluno.findUnique.mockResolvedValue({
      id: "aluno-responsavel",
      cpf: "39053344705",
      telefone: null,
      usuario: { nome: "Aluno", email: "aluno@example.com" },
      responsavel: {
        nome: "Responsável",
        cpf,
        email: "responsavel@example.com",
        telefone: null,
        responsavelFinanceiro: true,
      },
      clienteAsaas: null,
    })

    const resultado = await gerarCobrancaPixMensal({
      alunoId: "aluno-responsavel",
      mensalidadeId: "mensalidade-responsavel",
      autorId: "usuario-responsavel",
    })

    expect(resultado).toEqual({
      ok: false,
      motivo: "Informe um CPF válido para o responsável financeiro.",
    })
    expect(mocks.tx.cobrancaAsaas.create).not.toHaveBeenCalled()
  })

  it.each([
    "sucesso",
    "concorrencia",
    "falha auditoria",
  ])("trata cadastro invalidado após a reserva com %s", async (cenario) => {
    vi.clearAllMocks()
    const intencao = {
      id: "cobranca-cpf-corrida",
      mensalidadeId: "mensalidade-cpf-corrida",
      contratoPixAutomaticoId: null,
      tipo: "PIX_MENSAL" as const,
      status: "CRIANDO" as const,
      geracao: 1,
      ativa: true,
      asaasPaymentId: null,
      externalReference: "mensalidade:mensalidade-cpf-corrida",
      vencimentoAsaas: vencimento,
      ultimoErro: null,
      atualizadoEm: new Date("2026-09-10T12:00:00.000Z"),
    }
    mocks.db.mensalidade.findFirst.mockResolvedValue({
      id: "mensalidade-cpf-corrida",
      alunoId: "aluno-cpf-corrida",
      status: "EM_ABERTO",
      valor: 100,
      vencimento,
      competencia: "2026-09",
      contratoPixAutomaticoId: null,
      aluno: { tipoCobrancaPix: "MENSAL" },
      cobrancasAsaas: [],
      contratoPixAutomatico: null,
    })
    mocks.db.aluno.findUnique
      .mockReset()
      .mockResolvedValueOnce({
        id: "aluno-cpf-corrida",
        cpf: "39053344705",
        telefone: null,
        usuario: { nome: "Aluno", email: "aluno@example.com" },
        responsavel: null,
        clienteAsaas: null,
      })
      .mockResolvedValueOnce({
        id: "aluno-cpf-corrida",
        cpf: null,
        telefone: null,
        usuario: { nome: "Aluno", email: "aluno@example.com" },
        responsavel: null,
        clienteAsaas: null,
      })
    mocks.tx.mensalidade.findUnique.mockReset().mockResolvedValue({
      status: "EM_ABERTO",
      valor: 100,
      repasseSnapshot: null,
    })
    mocks.tx.cobrancaAsaas.findFirst.mockReset().mockResolvedValue(null)
    mocks.tx.cobrancaAsaas.findUnique.mockReset().mockResolvedValue(null)
    mocks.tx.cobrancaAsaas.create.mockReset().mockResolvedValue(intencao)
    mocks.tx.cobrancaAsaas.updateMany
      .mockReset()
      .mockResolvedValue({ count: cenario === "concorrencia" ? 0 : 1 })
    if (cenario === "falha auditoria") {
      mocks.registrarLog.mockRejectedValueOnce(new Error("Falha ao registrar auditoria."))
    }

    const resultado = await gerarCobrancaPixMensal({
      alunoId: "aluno-cpf-corrida",
      mensalidadeId: "mensalidade-cpf-corrida",
      autorId: "usuario-cpf-corrida",
    })

    expect(resultado).toEqual({
      ok: false,
      motivo:
        cenario === "falha auditoria"
          ? "Falha ao registrar auditoria."
          : "Informe um CPF válido para o aluno.",
    })
    expect(mocks.tx.cobrancaAsaas.updateMany).toHaveBeenCalledWith({
      where: {
        id: intencao.id,
        status: "CRIANDO",
        asaasPaymentId: null,
        atualizadoEm: intencao.atualizadoEm,
      },
      data: { status: "ERRO", ultimoErro: "Informe um CPF válido para o aluno." },
    })
    expect(mocks.db.cobrancaAsaas.update).not.toHaveBeenCalled()
    if (cenario === "concorrencia") {
      expect(mocks.registrarLog).not.toHaveBeenCalled()
    } else {
      expect(mocks.registrarLog).toHaveBeenCalledWith(
        expect.objectContaining({
          autorId: "usuario-cpf-corrida",
          entidadeId: intencao.id,
          valorAntigo: { status: "CRIANDO", ultimoErro: null },
          valorNovo: { status: "ERRO", ultimoErro: "Informe um CPF válido para o aluno." },
        }),
        mocks.tx,
      )
    }
    expect(mocks.criarCobrancaAsaas).not.toHaveBeenCalled()
  })

  it("preserva a tentativa estornada e cria uma nova geração sob lock da mensalidade", async () => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-11T12:00:00.000Z"))
    const vencimentoNormalizado = new Date("2026-09-11T15:00:00.000Z")
    const antiga = {
      id: "cobranca-antiga",
      mensalidadeId: "mensalidade-3",
      contratoPixAutomaticoId: null,
      tipo: "PIX_MENSAL" as const,
      status: "ESTORNADA" as const,
      geracao: 1,
      ativa: false,
      asaasPaymentId: "pay-antigo",
      externalReference: "mensalidade:mensalidade-3",
      vencimentoAsaas: vencimento,
      statusAsaas: "REFUNDED",
      pixCopiaECola: null,
      qrCodeExpiraEm: null,
      invoiceUrl: null,
      ultimoEventoAsaas: "PAYMENT_REFUNDED",
      ultimoErro: null,
      estornoParcialPendenteEm: null,
      criadoEm: vencimento,
      atualizadoEm: vencimento,
    }
    const nova = {
      ...antiga,
      id: "cobranca-nova",
      status: "CRIANDO" as const,
      geracao: 2,
      ativa: true,
      asaasPaymentId: null,
      externalReference: "mensalidade:mensalidade-3:tentativa:2",
      vencimentoAsaas: vencimentoNormalizado,
      statusAsaas: null,
      ultimoEventoAsaas: null,
    }
    mocks.db.mensalidade.findFirst.mockResolvedValue({
      id: "mensalidade-3",
      alunoId: "aluno-3",
      status: "VENCIDA",
      valor: 150,
      vencimento,
      competencia: "2026-09",
      contratoPixAutomaticoId: null,
      aluno: { tipoCobrancaPix: "MENSAL" },
      cobrancasAsaas: [antiga],
      contratoPixAutomatico: null,
    })
    mocks.tx.mensalidade.findUnique.mockReset().mockResolvedValue({ status: "VENCIDA" })
    mocks.tx.cobrancaAsaas.findFirst.mockReset().mockResolvedValue(antiga)
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue(antiga)
    mocks.tx.cobrancaAsaas.update
      .mockResolvedValueOnce({ ...antiga, ativa: false })
      .mockResolvedValueOnce({ ...nova, status: "PENDENTE", asaasPaymentId: "pay-novo" })
    mocks.tx.cobrancaAsaas.create.mockResolvedValue(nova)
    mocks.tx.cobrancaAsaas.findUniqueOrThrow.mockResolvedValue(nova)
    mocks.db.aluno.findUnique.mockResolvedValue({
      id: "aluno-3",
      cpf: "39053344705",
      telefone: null,
      usuario: { nome: "Aluno", email: "aluno@example.com" },
      responsavel: null,
      clienteAsaas: { asaasCustomerId: "cus-3" },
    })
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [], totalCount: 0, hasMore: false })
    mocks.criarCobrancaAsaas.mockResolvedValue({
      object: "payment",
      id: "pay-novo",
      customer: "cus-3",
      billingType: "PIX",
      value: 150,
      status: "PENDING",
      dueDate: "2026-09-11",
      externalReference: nova.externalReference,
    })
    mocks.obterQrCodePixAsaas.mockResolvedValue({
      encodedImage: "",
      payload: "pix-novo",
      expirationDate: "2026-09-11 12:00:00",
    })

    const resultado = await gerarCobrancaPixMensal({
      alunoId: "aluno-3",
      mensalidadeId: "mensalidade-3",
      autorId: "usuario-3",
    })

    expect(resultado.ok).toBe(true)
    expect(mocks.tx.cobrancaAsaas.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        geracao: 2,
        externalReference: nova.externalReference,
        vencimentoAsaas: vencimentoNormalizado,
      }),
    })
    expect(mocks.criarCobrancaAsaas).toHaveBeenCalledWith(
      expect.objectContaining({
        externalReference: nova.externalReference,
        dueDate: "2026-09-11",
      }),
    )
    expect(mocks.tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.tx.cobrancaAsaas.create.mock.invocationCallOrder[0],
    )
  })

  it("retoma a geração mais recente em erro sem voltar à referência da primeira tentativa", async () => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-11T12:00:00.000Z"))
    const vencimentoNormalizado = new Date("2026-09-11T15:00:00.000Z")
    const primeira = {
      id: "cobranca-primeira",
      mensalidadeId: "mensalidade-4",
      contratoPixAutomaticoId: null,
      tipo: "PIX_MENSAL" as const,
      status: "ESTORNADA" as const,
      geracao: 1,
      ativa: false,
      asaasPaymentId: "pay-primeiro",
      externalReference: "mensalidade:mensalidade-4",
      vencimentoAsaas: vencimento,
      atualizadoEm: vencimento,
    }
    const segunda = {
      ...primeira,
      id: "cobranca-segunda",
      status: "ERRO" as const,
      geracao: 2,
      ativa: true,
      asaasPaymentId: null,
      externalReference: "mensalidade:mensalidade-4:tentativa:2",
      ultimoErro: "falha transitória",
    }
    const retomada = {
      ...segunda,
      status: "CRIANDO" as const,
      vencimentoAsaas: vencimentoNormalizado,
      ultimoErro: null,
    }
    mocks.db.mensalidade.findFirst.mockResolvedValue({
      id: "mensalidade-4",
      alunoId: "aluno-4",
      status: "VENCIDA",
      valor: 150,
      vencimento,
      competencia: "2026-09",
      contratoPixAutomaticoId: null,
      aluno: { tipoCobrancaPix: "MENSAL" },
      cobrancasAsaas: [segunda],
      contratoPixAutomatico: null,
    })
    mocks.tx.mensalidade.findUnique.mockReset().mockResolvedValue({ status: "VENCIDA" })
    mocks.tx.cobrancaAsaas.findFirst.mockResolvedValue(segunda)
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue(primeira)
    mocks.tx.cobrancaAsaas.update
      .mockResolvedValueOnce(retomada)
      .mockResolvedValueOnce({ ...retomada, status: "PENDENTE", asaasPaymentId: "pay-segundo" })
    mocks.tx.cobrancaAsaas.findUniqueOrThrow.mockResolvedValue(retomada)
    mocks.db.aluno.findUnique.mockResolvedValue({
      id: "aluno-4",
      cpf: "39053344705",
      telefone: null,
      usuario: { nome: "Aluno", email: "aluno@example.com" },
      responsavel: null,
      clienteAsaas: { asaasCustomerId: "cus-4" },
    })
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [], totalCount: 0, hasMore: false })
    mocks.criarCobrancaAsaas.mockResolvedValue({
      object: "payment",
      id: "pay-segundo",
      customer: "cus-4",
      billingType: "PIX",
      value: 150,
      status: "PENDING",
      dueDate: "2026-09-11",
      externalReference: segunda.externalReference,
    })
    mocks.obterQrCodePixAsaas.mockResolvedValue({
      encodedImage: "",
      payload: "pix-segundo",
      expirationDate: "2026-09-11 12:00:00",
    })

    const resultado = await gerarCobrancaPixMensal({
      alunoId: "aluno-4",
      mensalidadeId: "mensalidade-4",
      autorId: "usuario-4",
    })

    expect(resultado.ok).toBe(true)
    expect(mocks.tx.cobrancaAsaas.create).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenCalledWith({
      where: { id: "cobranca-segunda" },
      data: {
        ativa: true,
        status: "CRIANDO",
        vencimentoAsaas: vencimentoNormalizado,
        ultimoErro: null,
      },
    })
    expect(mocks.criarCobrancaAsaas).toHaveBeenCalledWith(
      expect.objectContaining({
        externalReference: segunda.externalReference,
        dueDate: "2026-09-11",
      }),
    )
  })
})

describe("cancelamento operacional Asaas", () => {
  const atualizadaEm = new Date("2026-09-11T12:00:00.000Z")
  const cobrancaOperacional = {
    ...cobrancaLocal,
    ativa: true,
    atualizadoEm: atualizadaEm,
    vencimentoAsaas: vencimento,
    estornoParcialPendenteEm: null,
  }

  it("libera uma intenção local em erro somente depois de confirmar ausência remota", async () => {
    vi.clearAllMocks()
    mocks.db.cobrancaAsaas.findUnique.mockResolvedValue({
      ...cobrancaOperacional,
      asaasPaymentId: null,
      status: "ERRO",
    })
    mocks.db.cobrancaAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.listarCobrancasAsaas.mockResolvedValue({ data: [], totalCount: 0, hasMore: false })
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({
      ...cobrancaOperacional,
      asaasPaymentId: null,
      status: "CANCELANDO",
    })
    mocks.tx.cobrancaAsaas.update.mockResolvedValue({ id: cobrancaOperacional.id })

    const resultado = await cancelarCobrancaAsaasPendente({
      cobrancaId: cobrancaOperacional.id,
      autorId: "gestor-1",
    })

    expect(resultado).toEqual({ ok: true })
    expect(mocks.listarCobrancasAsaas).toHaveBeenCalledWith({
      externalReference: cobrancaOperacional.externalReference,
      limit: 2,
    })
    expect(mocks.excluirCobrancaAsaas).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenCalledWith({
      where: { id: cobrancaOperacional.id },
      data: expect.objectContaining({ status: "CANCELADA", ativa: false }),
    })
    expect(mocks.registrarLog).toHaveBeenCalled()
  })

  it("consulta e exclui a cobrança pendente antes de liberar a baixa manual", async () => {
    vi.clearAllMocks()
    mocks.db.cobrancaAsaas.findUnique.mockResolvedValue(cobrancaOperacional)
    mocks.db.cobrancaAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      status: "PENDING",
      paymentDate: null,
    })
    mocks.excluirCobrancaAsaas.mockResolvedValue({ deleted: true, id: "pay_1" })
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({
      ...cobrancaOperacional,
      status: "CANCELANDO",
    })
    mocks.tx.cobrancaAsaas.update.mockResolvedValue({ id: cobrancaOperacional.id })

    const resultado = await cancelarCobrancaAsaasPendente({
      cobrancaId: cobrancaOperacional.id,
      autorId: "gestor-1",
    })

    expect(resultado).toEqual({ ok: true })
    expect(mocks.excluirCobrancaAsaas).toHaveBeenCalledWith("pay_1")
    expect(mocks.tx.cobrancaAsaas.update).toHaveBeenCalledWith({
      where: { id: cobrancaOperacional.id },
      data: expect.objectContaining({ status: "CANCELADA", statusAsaas: "DELETED" }),
    })
  })

  it("permite cancelar a cobrança da competência antes de encerrar o PIX Automático", async () => {
    vi.clearAllMocks()
    const cobrancaAutomatica = {
      ...cobrancaOperacional,
      tipo: "PIX_AUTOMATICO_RECORRENTE" as const,
      contratoPixAutomaticoId: "contrato-1",
      contratoPixAutomatico: {
        asaasAuthorizationId: "autorizacao-1",
        asaasConciliationId: "conciliacao-1",
      },
    }
    mocks.db.cobrancaAsaas.findUnique.mockResolvedValue(cobrancaAutomatica)
    mocks.db.cobrancaAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.obterCobrancaAsaas.mockResolvedValue({
      ...pagamentoRemoto(),
      pixAutomaticAuthorizationId: "autorizacao-1",
      status: "PENDING",
      paymentDate: null,
    })
    mocks.excluirCobrancaAsaas.mockResolvedValue({ deleted: true, id: "pay_1" })
    mocks.tx.cobrancaAsaas.findUnique.mockResolvedValue({
      ...cobrancaAutomatica,
      status: "CANCELANDO",
    })
    mocks.tx.cobrancaAsaas.update.mockResolvedValue({ id: cobrancaAutomatica.id })

    const resultado = await cancelarCobrancaAsaasAntesDeBaixaManual({
      cobrancaId: cobrancaAutomatica.id,
      autorId: "gestor-1",
    })

    expect(resultado).toEqual({ ok: true })
    expect(mocks.excluirCobrancaAsaas).toHaveBeenCalledWith("pay_1")
  })

  it("cancela localmente um contrato interrompido sem autorização remota", async () => {
    vi.clearAllMocks()
    const contrato = {
      id: "contrato-cancelar",
      alunoId: "aluno-1",
      status: "ERRO",
      atualizadoEm: atualizadaEm,
      criadoEm: atualizadaEm,
      asaasAuthorizationId: null,
      inicio: vencimento,
      fim: new Date("2027-02-10T15:00:00.000Z"),
      valor: 150,
      aluno: { clienteAsaas: null },
      cobrancas: [],
      mensalidades: [{ id: "mensalidade-1" }],
    }
    mocks.db.contratoPixAutomatico.findFirst.mockResolvedValue(contrato)
    mocks.db.contratoPixAutomatico.updateMany.mockResolvedValue({ count: 1 })
    mocks.tx.contratoPixAutomatico.findUnique.mockResolvedValue({
      ...contrato,
      status: "CANCELANDO",
    })
    mocks.tx.contratoPixAutomatico.update.mockResolvedValue({
      ...contrato,
      status: "CANCELADO",
    })
    mocks.tx.cobrancaAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.tx.aluno.update.mockResolvedValue({ id: "aluno-1" })

    const resultado = await cancelarPixAutomatico({ alunoId: "aluno-1", autorId: "usuario-1" })

    expect(resultado).toEqual({ ok: true })
    expect(mocks.cancelarAutorizacaoPixAutomaticoAsaas).not.toHaveBeenCalled()
    expect(mocks.tx.contratoPixAutomatico.update).toHaveBeenCalledWith({
      where: { id: contrato.id },
      data: expect.objectContaining({ status: "CANCELADO" }),
    })
    expect(mocks.tx.aluno.updateMany).toHaveBeenCalledWith({
      where: {
        id: "aluno-1",
        contratosPixAutomatico: {
          none: {
            id: { not: contrato.id },
            status: { in: ["CRIANDO", "PENDENTE_AUTORIZACAO", "ATIVO", "CANCELANDO", "ERRO"] },
          },
        },
      },
      data: { tipoCobrancaPix: "MENSAL" },
    })
  })

  it("mantém o contrato bloqueado quando o Asaas não confirma o cancelamento", async () => {
    vi.clearAllMocks()
    const contrato = {
      id: "contrato-ativo",
      alunoId: "aluno-1",
      status: "ATIVO",
      atualizadoEm: atualizadaEm,
      criadoEm: atualizadaEm,
      asaasAuthorizationId: "auth-1",
      inicio: vencimento,
      fim: new Date("2027-02-10T15:00:00.000Z"),
      valor: 150,
      aluno: { clienteAsaas: { asaasCustomerId: "cus_1" } },
      cobrancas: [],
      mensalidades: [{ id: "mensalidade-1" }],
    }
    mocks.db.contratoPixAutomatico.findFirst.mockResolvedValue(contrato)
    mocks.db.contratoPixAutomatico.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 })
    mocks.obterAutorizacaoPixAutomaticoAsaas.mockRejectedValue(new Error("falha remota"))

    const resultado = await cancelarPixAutomatico({ alunoId: "aluno-1", autorId: "usuario-1" })

    expect(resultado).toEqual({ ok: false, motivo: "falha remota" })
    expect(mocks.tx.aluno.update).not.toHaveBeenCalled()
    expect(mocks.db.contratoPixAutomatico.updateMany).toHaveBeenLastCalledWith({
      where: { id: contrato.id, status: "CANCELANDO" },
      data: { status: "ERRO", ultimoErro: "falha remota" },
    })
  })
})
