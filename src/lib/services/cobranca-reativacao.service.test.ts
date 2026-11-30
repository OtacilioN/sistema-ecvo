import { beforeEach, describe, expect, it, vi } from "vitest"
import { MOTIVO_CONTINGENCIA_SPLIT_ASAAS } from "@/lib/services/split-asaas.service"
import { formatarDataInput } from "@/lib/utils/datas"

const mocks = vi.hoisted(() => ({
  db: {
    cobrancaReativacaoAsaas: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      updateManyAndReturn: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  obter: vi.fn(),
  excluir: vi.fn(),
  listar: vi.fn(),
  criar: vi.fn(),
  qr: vi.fn(),
  garantir: vi.fn(),
  processarWebhook: vi.fn(),
  splits: vi.fn(),
  log: vi.fn(),
}))
vi.mock("@/lib/db", () => ({ db: mocks.db }))
vi.mock("@/lib/asaas/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/asaas/client")>()),
  obterCobrancaAsaas: mocks.obter,
  excluirCobrancaAsaas: mocks.excluir,
  criarCobrancaAsaas: mocks.criar,
  listarCobrancasAsaas: mocks.listar,
  obterQrCodePixAsaas: mocks.qr,
}))
vi.mock("@/lib/services/asaas.service", () => ({
  garantirClienteAsaas: mocks.garantir,
  processarWebhookAsaas: mocks.processarWebhook,
}))
vi.mock("@/lib/services/split-asaas.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/split-asaas.service")>()),
  persistirSplitsRemotos: mocks.splits,
  prepararSplitsPagamento: vi.fn().mockResolvedValue([]),
}))
vi.mock("@/lib/services/auditoria.service", () => ({ registrarLog: mocks.log }))
vi.mock("@/lib/services/elegibilidade-reativacao.service", () => ({
  isencaoAtualDoTrancamento: vi.fn().mockResolvedValue(true),
}))

import {
  aplicarPagamentoCobrancaReativacao,
  cancelarCobrancaReativacaoAvulsa,
  prepararCobrancaReativacaoAvulsa,
  reconciliarCobrancasReativacao,
} from "./cobranca-reativacao.service"

const cobranca = {
  id: "reat-1",
  alunoId: "aluno-1",
  planoId: "plano-1",
  competencia: "2026-11",
  valor: 90,
  asaasPaymentId: "pay-1",
  asaasCustomerId: "cus-1",
  externalReference: "ecvo-reativacao:reat-1",
  vencimentoAsaas: new Date("2026-11-04T12:00:00Z"),
  status: "PENDENTE",
  ativa: true,
  splits: [],
  atualizadoEm: new Date("2026-11-04T12:00:00Z"),
}
const pagamento = {
  id: "pay-1",
  customer: "cus-1",
  billingType: "PIX",
  externalReference: "ecvo-reativacao:reat-1",
  dueDate: "2026-11-04",
  value: 90,
  status: "RECEIVED",
  paymentDate: "2026-11-04",
}
const splitPreparado = {
  id: "split-1",
  walletIdSnapshot: "wallet-professor",
  valorFixoSnapshot: 60,
  externalReference: `${cobranca.externalReference}:split:1`,
  status: "PREPARADO",
  motivo: null as string | null,
}
const splitRemoto = {
  id: "split-asaas-1",
  walletId: splitPreparado.walletIdSnapshot,
  fixedValue: splitPreparado.valorFixoSnapshot,
  externalReference: splitPreparado.externalReference,
  status: "AWAITING_CREDIT",
}
const splitManual = {
  ...splitPreparado,
  status: "RECUSADO",
  motivo: MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
}
const recusaSplit = Object.assign(
  new Error("A requisição ao Asaas falhou com status 400 (invalid_action)."),
  { name: "ErroApiAsaas", status: 400, codes: ["invalid_action"] },
)
function prepararTx() {
  return {
    $queryRaw: vi.fn(),
    cobrancaReativacaoAsaas: {
      findFirst: vi.fn().mockResolvedValue({ id: cobranca.id }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(cobranca),
      update: vi.fn(),
    },
    aluno: {
      findUnique: vi.fn().mockResolvedValue({ status: "TRANCADO", planoId: "plano-1" }),
      update: vi.fn(),
    },
    operacaoIsencaoTrancamento: { findFirst: vi.fn().mockResolvedValue(null) },
    usuario: { findMany: vi.fn().mockResolvedValue([{ id: "gestor-1" }]) },
    notificacao: { createMany: vi.fn() },
  }
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.splits.mockResolvedValue({ ok: true })
})

describe("reconciliação automática de reativação", () => {
  it("consulta cobrança pendente em lote limitado e aplica período de espera", async () => {
    mocks.db.cobrancaReativacaoAsaas.findMany.mockResolvedValue([
      {
        id: "reat-1",
        alunoId: "aluno-1",
        status: "PENDENTE",
        asaasPaymentId: "pay-1",
        operacaoPendente: null,
      },
    ])
    mocks.db.cobrancaReativacaoAsaas.findFirst.mockResolvedValue({ asaasPaymentId: "pay-1" })
    mocks.db.cobrancaReativacaoAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.obter.mockResolvedValue({ ...pagamento, status: "PENDING" })
    const resultado = await reconciliarCobrancasReativacao({ limite: 100 })
    expect(resultado).toEqual({ processadas: 1, concluidas: 1, falhas: 0 })
    expect(mocks.db.cobrancaReativacaoAsaas.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 25 }),
    )
    expect(mocks.db.cobrancaReativacaoAsaas.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { atualizadoEm: expect.any(Date) } }),
    )
  })
})

describe("baixa da cobrança de reativação separada", () => {
  it("não libera acesso em confirmação sem recebimento", async () => {
    const tx = prepararTx()
    const resultado = await aplicarPagamentoCobrancaReativacao(tx as never, {
      id: "e-1",
      event: "PAYMENT_CONFIRMED",
      payment: pagamento,
    })
    expect(resultado).toEqual({ ok: true })
    expect(tx.aluno.update).not.toHaveBeenCalled()
  })
  it("recebe pagamento válido sem alterar mensalidade isenta", async () => {
    const tx = prepararTx()
    const resultado = await aplicarPagamentoCobrancaReativacao(tx as never, {
      id: "e-2",
      event: "PAYMENT_RECEIVED",
      payment: pagamento,
    })
    expect(resultado).toEqual({ ok: true })
    expect(tx.aluno.update).toHaveBeenCalledWith({
      where: { id: "aluno-1" },
      data: { status: "ATIVO" },
    })
    expect(tx.cobrancaReativacaoAsaas.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "RECEBIDA", ativa: false }),
      }),
    )
    expect(mocks.log).toHaveBeenCalledTimes(2)
  })
  it("reativa após receber o Pix em contingência e preserva o repasse manual", async () => {
    const tx = prepararTx()
    tx.cobrancaReativacaoAsaas.findUniqueOrThrow.mockResolvedValue({
      ...cobranca,
      splits: [splitManual],
    })
    expect(
      await aplicarPagamentoCobrancaReativacao(tx as never, {
        id: "e-contingencia",
        event: "PAYMENT_RECEIVED",
        payment: pagamento,
      }),
    ).toEqual({ ok: true })
    expect(mocks.splits).toHaveBeenCalledWith(tx, [], expect.anything())
    expect(tx.aluno.update).toHaveBeenCalledWith({
      where: { id: cobranca.alunoId },
      data: { status: "ATIVO" },
    })
  })
  it("exige conciliação se o Asaas informar split para cobrança em contingência", async () => {
    const tx = prepararTx()
    tx.cobrancaReativacaoAsaas.findUniqueOrThrow.mockResolvedValue({
      ...cobranca,
      splits: [splitManual],
    })
    expect(
      await aplicarPagamentoCobrancaReativacao(tx as never, {
        id: "e-split-inesperado",
        event: "PAYMENT_RECEIVED",
        payment: { ...pagamento, split: [splitRemoto] },
      }),
    ).toMatchObject({ ok: false, motivo: expect.stringContaining("contingência") })
    expect(mocks.splits).not.toHaveBeenCalled()
    expect(tx.aluno.update).not.toHaveBeenCalled()
  })
  it("não libera se houver divergência no valor", async () => {
    const tx = prepararTx()
    const resultado = await aplicarPagamentoCobrancaReativacao(tx as never, {
      id: "e-3",
      event: "PAYMENT_RECEIVED",
      payment: { ...pagamento, value: 80 },
    })
    expect(resultado).toMatchObject({ ok: false })
    expect(tx.aluno.update).not.toHaveBeenCalled()
  })
  it("não libera enquanto isenção está pendente", async () => {
    const tx = prepararTx()
    tx.operacaoIsencaoTrancamento.findFirst.mockResolvedValue({ id: "op-1" })
    const resultado = await aplicarPagamentoCobrancaReativacao(tx as never, {
      id: "e-4",
      event: "PAYMENT_RECEIVED",
      payment: pagamento,
    })
    expect(resultado).toMatchObject({ ok: false })
    expect(tx.aluno.update).not.toHaveBeenCalled()
  })
  it("registra recebimento e alerta se a matrícula mudou antes do pagamento", async () => {
    const tx = prepararTx()
    tx.aluno.findUnique.mockResolvedValue({ status: "ATIVO", planoId: "plano-1" })
    const resultado = await aplicarPagamentoCobrancaReativacao(tx as never, {
      id: "e-mudou",
      event: "PAYMENT_RECEIVED",
      payment: pagamento,
    })
    expect(resultado).toEqual({ ok: true })
    expect(tx.cobrancaReativacaoAsaas.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "RECEBIDA", ultimoErro: expect.any(String) }),
      }),
    )
    expect(tx.aluno.update).not.toHaveBeenCalled()
    expect(tx.notificacao.createMany).toHaveBeenCalled()
  })
  it("estorno parcial gera pendência e alerta sem excluir histórico", async () => {
    const tx = prepararTx()
    tx.cobrancaReativacaoAsaas.findUniqueOrThrow.mockResolvedValue({
      ...cobranca,
      status: "RECEBIDA",
      ativa: false,
    })
    const resultado = await aplicarPagamentoCobrancaReativacao(tx as never, {
      id: "e-5",
      event: "PAYMENT_PARTIALLY_REFUNDED",
      payment: { ...pagamento, refundedValue: 10 },
    })
    expect(resultado).toEqual({ ok: true })
    expect(tx.cobrancaReativacaoAsaas.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ estornoParcialPendenteEm: expect.any(Date) }),
      }),
    )
    expect(tx.notificacao.createMany).toHaveBeenCalled()
  })
  it("estorno total preserva evidência de recebimento, marca estornada e alerta gestão", async () => {
    const tx = prepararTx()
    tx.cobrancaReativacaoAsaas.findUniqueOrThrow.mockResolvedValue({
      ...cobranca,
      status: "RECEBIDA",
      ativa: false,
    })
    const resultado = await aplicarPagamentoCobrancaReativacao(tx as never, {
      id: "e-estorno",
      event: "PAYMENT_REFUNDED",
      payment: { ...pagamento, refundedValue: 90 },
    })
    expect(resultado).toEqual({ ok: true })
    expect(tx.cobrancaReativacaoAsaas.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "ESTORNADA",
          ativa: false,
          ultimoErro: expect.any(String),
        }),
      }),
    )
    expect(tx.aluno.update).not.toHaveBeenCalled()
    expect(tx.notificacao.createMany).toHaveBeenCalled()
    expect(mocks.log).toHaveBeenCalled()
  })
})

describe("cancelamento da cobrança de reativação", () => {
  it("permite alteração sem chamada remota quando não há cobrança ativa", async () => {
    mocks.db.cobrancaReativacaoAsaas.findFirst.mockResolvedValue(null)
    expect(
      await cancelarCobrancaReativacaoAvulsa({ alunoId: "aluno-1", autorId: "gestor" }),
    ).toEqual({ ok: true, cancelada: false })
    expect(mocks.obter).not.toHaveBeenCalled()
  })
  it("confirma cancelamento remoto antes de finalizar localmente", async () => {
    const tx = prepararTx()
    tx.cobrancaReativacaoAsaas.findUniqueOrThrow.mockResolvedValue({
      ...cobranca,
      status: "CANCELANDO",
    })
    mocks.db.cobrancaReativacaoAsaas.findFirst.mockResolvedValue(cobranca)
    mocks.db.cobrancaReativacaoAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.db.$transaction.mockImplementation(async (fn) => fn(tx))
    mocks.obter.mockResolvedValue({ ...pagamento, status: "PENDING" })
    mocks.excluir.mockResolvedValue({ id: "pay-1", deleted: true })
    expect(
      await cancelarCobrancaReativacaoAvulsa({ alunoId: "aluno-1", autorId: "gestor" }),
    ).toEqual({ ok: true, cancelada: true })
    expect(mocks.excluir).toHaveBeenCalledWith("pay-1")
    expect(tx.cobrancaReativacaoAsaas.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "CANCELADA", ativa: false }),
      }),
    )
  })
  it("retoma cancelamento já concluído remotamente sem excluir outra vez", async () => {
    const tx = prepararTx()
    tx.cobrancaReativacaoAsaas.findUniqueOrThrow.mockResolvedValue({
      ...cobranca,
      status: "CANCELANDO",
    })
    mocks.db.cobrancaReativacaoAsaas.findFirst.mockResolvedValue({ ...cobranca, status: "ERRO" })
    mocks.db.cobrancaReativacaoAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.db.$transaction.mockImplementation(async (fn) => fn(tx))
    mocks.obter.mockResolvedValue({ ...pagamento, status: "DELETED" })
    expect(
      await cancelarCobrancaReativacaoAvulsa({ alunoId: "aluno-1", autorId: "gestor" }),
    ).toEqual({ ok: true, cancelada: true })
    expect(mocks.excluir).not.toHaveBeenCalled()
  })
  it("recupera referência quando emissão não gravou o id remoto", async () => {
    const tx = prepararTx()
    tx.cobrancaReativacaoAsaas.findUniqueOrThrow.mockResolvedValue({
      ...cobranca,
      asaasPaymentId: null,
      status: "CANCELANDO",
    })
    mocks.db.cobrancaReativacaoAsaas.findFirst.mockResolvedValue({
      ...cobranca,
      asaasPaymentId: null,
      status: "ERRO",
    })
    mocks.db.cobrancaReativacaoAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.db.$transaction.mockImplementation(async (fn) => fn(tx))
    mocks.listar.mockResolvedValue({ data: [{ ...pagamento, status: "DELETED" }] })
    expect(
      await cancelarCobrancaReativacaoAvulsa({ alunoId: "aluno-1", autorId: "gestor" }),
    ).toEqual({ ok: true, cancelada: true })
    expect(tx.cobrancaReativacaoAsaas.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ asaasPaymentId: "pay-1" }) }),
    )
  })
  it("bloqueia mudança se a cobrança foi recebida durante cancelamento", async () => {
    mocks.db.cobrancaReativacaoAsaas.findFirst.mockResolvedValue(cobranca)
    mocks.db.cobrancaReativacaoAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.obter.mockResolvedValue(pagamento)
    mocks.processarWebhook.mockResolvedValue({ ok: true })
    const resultado = await cancelarCobrancaReativacaoAvulsa({
      alunoId: "aluno-1",
      autorId: "gestor",
    })
    expect(resultado).toMatchObject({ ok: false })
    expect(mocks.processarWebhook).toHaveBeenCalled()
    expect(mocks.excluir).not.toHaveBeenCalled()
  })
  it("não libera alteração sem confirmação de exclusão do provedor", async () => {
    mocks.db.cobrancaReativacaoAsaas.findFirst.mockResolvedValue(cobranca)
    mocks.db.cobrancaReativacaoAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.obter.mockResolvedValue({ ...pagamento, status: "PENDING" })
    mocks.excluir.mockResolvedValue({ id: "pay-1", deleted: false })
    const resultado = await cancelarCobrancaReativacaoAvulsa({
      alunoId: "aluno-1",
      autorId: "gestor",
    })
    expect(resultado).toMatchObject({ ok: false })
    expect(mocks.db.$transaction).not.toHaveBeenCalled()
  })
})

describe("recuperação de emissão da reativação", () => {
  const reservaEmissao = {
    ...cobranca,
    splits: [] as Array<typeof splitPreparado>,
    status: "ERRO",
    operacaoPendente: "PREPARAR_EMISSAO",
    asaasPaymentId: null,
    ultimoErro: null as string | null,
  }
  const preparar = () => prepararCobrancaReativacaoAvulsa({ alunoId: "aluno-1", autorId: "gestor" })

  function retomarEmissao(reserva = reservaEmissao) {
    const tx = {
      $queryRaw: vi.fn(),
      aluno: {
        findUnique: vi.fn().mockResolvedValue({
          id: "aluno-1",
          status: "TRANCADO",
          plano: { id: "plano-1", nome: "Plano", ativo: true, periodicidade: "MENSAL", valor: 90 },
          modalidadesPlano: [{ plataformaExterna: null }],
        }),
      },
      mensalidade: {
        findUnique: vi.fn().mockResolvedValue({
          id: "mens-1",
          alunoId: "aluno-1",
          status: "ISENTA",
          atualizadoEm: new Date(),
        }),
      },
      operacaoIsencaoTrancamento: { findFirst: vi.fn().mockResolvedValue(null) },
      cobrancaReativacaoAsaas: {
        findFirst: vi.fn().mockResolvedValue(reserva),
        findUniqueOrThrow: vi.fn().mockResolvedValue({ ...reserva, status: "CRIANDO" }),
        update: vi.fn().mockImplementation(({ data }) => ({ ...reserva, ...data })),
        updateManyAndReturn: vi
          .fn()
          .mockImplementation(({ data }) => [{ ...data, atualizadoEm: reserva.atualizadoEm }]),
      },
      splitPagamentoAsaas: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    }
    mocks.garantir.mockResolvedValue({ ok: true, customerId: "cus-1" })
    mocks.db.$transaction.mockImplementation(async (fn) => fn(tx))
    mocks.db.cobrancaReativacaoAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.db.cobrancaReativacaoAsaas.updateManyAndReturn.mockResolvedValue([
      { atualizadoEm: new Date() },
    ])
    return tx
  }

  it("reserva o valor base e não reaproveita cobrança antiga com desconto", async () => {
    const tx = {
      $queryRaw: vi.fn(),
      aluno: {
        findUnique: vi.fn().mockResolvedValue({
          id: "aluno-1",
          status: "TRANCADO",
          plano: {
            id: "plano-1",
            nome: "Plano",
            ativo: true,
            periodicidade: "MENSAL",
            valor: 100,
            valorBase: 120,
          },
          modalidadesPlano: [
            {
              plataformaExterna: null,
              modalidade: { id: "modalidade-1", nome: "Modalidade", turmas: [] },
            },
          ],
        }),
      },
      mensalidade: {
        findUnique: vi.fn().mockResolvedValue({
          id: "mens-1",
          alunoId: "aluno-1",
          status: "ISENTA",
          atualizadoEm: new Date(),
        }),
      },
      operacaoIsencaoTrancamento: { findFirst: vi.fn().mockResolvedValue(null) },
      cobrancaReativacaoAsaas: {
        findFirst: vi.fn().mockResolvedValue({ ...cobranca, valor: 100 }),
        create: vi.fn().mockImplementation(({ data }) => ({ ...data, atualizadoEm: new Date() })),
      },
    }
    mocks.garantir.mockResolvedValue({ ok: true, customerId: "cus-1" })
    mocks.db.$transaction.mockImplementation(async (fn) => fn(tx))
    expect(
      await prepararCobrancaReativacaoAvulsa({ alunoId: "aluno-1", autorId: "gestor" }),
    ).toMatchObject({ ok: false, motivo: expect.stringContaining("conciliação") })
    expect(tx.cobrancaReativacaoAsaas.create).not.toHaveBeenCalled()

    tx.cobrancaReativacaoAsaas.findFirst.mockResolvedValue(null)
    mocks.listar.mockResolvedValue({ data: [] })
    mocks.criar.mockRejectedValue(new Error("indisponível"))
    mocks.db.cobrancaReativacaoAsaas.updateMany.mockResolvedValue({ count: 1 })
    mocks.db.cobrancaReativacaoAsaas.updateManyAndReturn.mockResolvedValue([
      { atualizadoEm: new Date() },
    ])
    await preparar()
    expect(tx.cobrancaReativacaoAsaas.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ valor: 120, operacaoPendente: "PREPARAR_EMISSAO" }),
    })
  })

  it("preserva a falha original e não emite após POST incerto e busca vazia", async () => {
    retomarEmissao({
      ...reservaEmissao,
      operacaoPendente: "EMITIR",
      ultimoErro: "Não foi possível comunicar com o Asaas.",
    })
    mocks.listar.mockResolvedValue({ data: [] })
    expect(await preparar()).toMatchObject({
      ok: false,
      motivo: expect.stringContaining("incerto"),
    })
    expect(mocks.criar).not.toHaveBeenCalled()
    expect(mocks.db.cobrancaReativacaoAsaas.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: "CRIANDO", operacaoPendente: "EMITIR" }),
      data: {
        status: "ERRO",
        operacaoPendente: "EMITIR",
        ultimoErro: "Não foi possível comunicar com o Asaas.",
      },
    })
  })

  it("retoma com a mesma referência quando a falha anterior ocorreu antes do envio", async () => {
    retomarEmissao()
    mocks.listar
      .mockRejectedValueOnce(new Error("Falha na consulta"))
      .mockResolvedValue({ data: [] })
    mocks.criar.mockRejectedValue(new Error("Falha no envio"))
    expect(await preparar()).toEqual({ ok: false, motivo: "Falha na consulta" })
    expect(mocks.criar).not.toHaveBeenCalled()
    expect(mocks.db.cobrancaReativacaoAsaas.updateMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({ operacaoPendente: "PREPARAR_EMISSAO" }),
      data: {
        status: "ERRO",
        operacaoPendente: "PREPARAR_EMISSAO",
        ultimoErro: "Falha na consulta",
      },
    })
    expect(await preparar()).toEqual({ ok: false, motivo: "Falha no envio" })
    expect(mocks.criar).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ externalReference: cobranca.externalReference }),
    )
    expect(mocks.db.cobrancaReativacaoAsaas.updateMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({ operacaoPendente: "EMITIR" }),
      data: { status: "ERRO", operacaoPendente: "EMITIR", ultimoErro: "Falha no envio" },
    })
  })

  it("mantém a recusa definitiva disponível para uma tentativa manual", async () => {
    retomarEmissao()
    mocks.listar.mockResolvedValue({ data: [] })
    mocks.criar.mockRejectedValue(recusaSplit)
    expect(await preparar()).toMatchObject({ ok: false, motivo: expect.stringContaining("400") })
    expect(mocks.db.cobrancaReativacaoAsaas.updateMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({ operacaoPendente: "EMITIR" }),
      data: {
        status: "RECUSADA",
        operacaoPendente: "PREPARAR_EMISSAO",
        ultimoErro: expect.stringContaining("invalid_action"),
      },
    })
  })

  it("emite sem split após recusa e busca vazia, com repasse manual registrado antes do POST", async () => {
    const reserva = { ...reservaEmissao, splits: [splitPreparado] }
    const tx = retomarEmissao(reserva)
    tx.cobrancaReativacaoAsaas.findUniqueOrThrow.mockResolvedValue({
      ...reserva,
      status: "CRIANDO",
      operacaoPendente: "EMITIR",
      splits: [splitManual],
    })
    mocks.listar.mockResolvedValue({ data: [] })
    mocks.criar.mockRejectedValueOnce(recusaSplit).mockImplementationOnce(async (dados) => {
      expect(tx.splitPagamentoAsaas.updateMany).toHaveBeenCalledOnce()
      expect(mocks.log).toHaveBeenCalledOnce()
      return { ...pagamento, dueDate: dados.dueDate, status: "PENDING" }
    })
    mocks.qr.mockResolvedValue({
      payload: "pix-contingencia",
      expirationDate: "2026-11-05 12:00:00",
    })

    expect(await preparar()).toMatchObject({
      ok: true,
      cobranca: { asaasPaymentId: pagamento.id, pixCopiaECola: "pix-contingencia" },
    })
    expect(mocks.listar).toHaveBeenCalledTimes(2)
    expect(mocks.criar).toHaveBeenCalledTimes(2)
    expect(mocks.criar).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        externalReference: cobranca.externalReference,
        split: [
          expect.objectContaining({ walletId: splitPreparado.walletIdSnapshot, fixedValue: 60 }),
        ],
      }),
    )
    expect(mocks.criar).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        externalReference: cobranca.externalReference,
        split: undefined,
      }),
    )
    expect(tx.splitPagamentoAsaas.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: [splitPreparado.id] },
        cobrancaReativacaoAsaasId: cobranca.id,
        status: "PREPARADO",
        asaasSplitId: null,
        statusAsaas: null,
      },
      data: { status: "RECUSADO", motivo: MOTIVO_CONTINGENCIA_SPLIT_ASAAS },
    })
    expect(mocks.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entidade: "CobrancaReativacaoAsaas",
        entidadeId: cobranca.id,
        valorNovo: expect.objectContaining({ repasse: "CONCILIACAO_MANUAL" }),
      }),
      tx,
    )
    expect(mocks.splits).toHaveBeenCalledWith(tx, [], expect.anything())
  })

  it.each([
    { nome: "com split", remoto: [splitRemoto], local: [splitPreparado] },
    { nome: "sem split", remoto: undefined, local: [splitManual] },
  ])("recupera o Pix $nome encontrado após a recusa sem emitir novamente", async (caso) => {
    const reserva = { ...reservaEmissao, splits: [splitPreparado] }
    const tx = retomarEmissao(reserva)
    const atualizadoEm = new Date()
    mocks.db.cobrancaReativacaoAsaas.updateManyAndReturn.mockResolvedValue([{ atualizadoEm }])
    tx.cobrancaReativacaoAsaas.findUniqueOrThrow.mockResolvedValue({
      ...reserva,
      status: "CRIANDO",
      operacaoPendente: "EMITIR",
      atualizadoEm: caso.remoto ? atualizadoEm : reserva.atualizadoEm,
      splits: caso.local,
    })
    mocks.listar.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [pagamento] })
    mocks.criar.mockRejectedValueOnce(recusaSplit)
    mocks.obter.mockResolvedValue({
      ...pagamento,
      status: "PENDING",
      dueDate: formatarDataInput(new Date()),
      split: caso.remoto,
    })
    mocks.qr.mockResolvedValue({ payload: "pix-recuperado", expirationDate: "2026-11-05 12:00:00" })

    expect(await preparar()).toMatchObject({
      ok: true,
      cobranca: { pixCopiaECola: "pix-recuperado" },
    })
    expect(mocks.criar).toHaveBeenCalledOnce()
    expect(tx.splitPagamentoAsaas.updateMany).toHaveBeenCalledTimes(caso.remoto ? 0 : 1)
    expect(mocks.splits).toHaveBeenCalledWith(
      tx,
      caso.remoto ? [splitPreparado] : [],
      expect.anything(),
    )
  })

  it("não emite sem split se a reserva mudou durante a conciliação da recusa", async () => {
    const tx = retomarEmissao({ ...reservaEmissao, splits: [splitPreparado] })
    tx.cobrancaReativacaoAsaas.updateManyAndReturn
      .mockImplementationOnce(({ data }) => [
        { ...data, atualizadoEm: reservaEmissao.atualizadoEm },
      ])
      .mockResolvedValueOnce([])
    mocks.listar.mockResolvedValue({ data: [] })
    mocks.criar.mockRejectedValueOnce(recusaSplit)

    expect(await preparar()).toMatchObject({ ok: false, motivo: expect.stringContaining("mudou") })
    expect(mocks.criar).toHaveBeenCalledOnce()
    expect(tx.splitPagamentoAsaas.updateMany).not.toHaveBeenCalled()
  })

  it("mantém incerta uma emissão em contingência que perdeu a resposta do POST", async () => {
    const reserva = { ...reservaEmissao, splits: [splitPreparado] }
    retomarEmissao(reserva)
    mocks.listar.mockResolvedValue({ data: [] })
    mocks.criar
      .mockRejectedValueOnce(recusaSplit)
      .mockRejectedValueOnce(new Error("Timeout no Asaas"))

    expect(await preparar()).toEqual({ ok: false, motivo: "Timeout no Asaas" })
    expect(mocks.db.cobrancaReativacaoAsaas.updateMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({ operacaoPendente: "EMITIR" }),
      data: { status: "ERRO", operacaoPendente: "EMITIR", ultimoErro: "Timeout no Asaas" },
    })
    retomarEmissao({
      ...reserva,
      splits: [splitManual],
      operacaoPendente: "EMITIR",
      ultimoErro: "Timeout no Asaas",
    })
    expect(await preparar()).toMatchObject({
      ok: false,
      motivo: expect.stringContaining("incerto"),
    })
    expect(mocks.criar).toHaveBeenCalledTimes(2)
    expect(mocks.db.cobrancaReativacaoAsaas.updateMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({ operacaoPendente: "EMITIR" }),
      data: { status: "ERRO", operacaoPendente: "EMITIR", ultimoErro: "Timeout no Asaas" },
    })
  })

  it("conserva o ID validado pelo Asaas quando a obtenção do QR falha", async () => {
    retomarEmissao({ ...reservaEmissao, operacaoPendente: "EMITIR" })
    mocks.listar.mockResolvedValue({ data: [pagamento] })
    mocks.obter.mockResolvedValue({ ...pagamento, status: "PENDING" })
    mocks.qr.mockRejectedValueOnce(new Error("QR indisponível"))

    expect(await preparar()).toEqual({ ok: false, motivo: "QR indisponível" })
    expect(mocks.criar).not.toHaveBeenCalled()
    expect(mocks.db.cobrancaReativacaoAsaas.updateMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({ operacaoPendente: "EMITIR" }),
      data: {
        status: "ERRO",
        operacaoPendente: "EMITIR",
        ultimoErro: "QR indisponível",
        asaasPaymentId: pagamento.id,
        statusAsaas: "PENDING",
      },
    })
  })

  it("não emite se a reserva mudou durante a consulta ao Asaas", async () => {
    retomarEmissao()
    mocks.listar.mockResolvedValue({ data: [] })
    mocks.db.cobrancaReativacaoAsaas.updateManyAndReturn.mockResolvedValue([])
    expect(await preparar()).toMatchObject({ ok: false, motivo: expect.stringContaining("mudou") })
    expect(mocks.criar).not.toHaveBeenCalled()
  })

  it("publica o PIX existente quando o Asaas encontra a cobrança pela referência", async () => {
    const tx = retomarEmissao({ ...reservaEmissao, operacaoPendente: "EMITIR" })
    mocks.listar.mockResolvedValue({ data: [{ id: pagamento.id }] })
    mocks.obter.mockResolvedValue({ ...pagamento, status: "PENDING" })
    mocks.qr.mockResolvedValue({ payload: "pix-existente", expirationDate: "2026-11-05 12:00:00" })

    expect(await preparar()).toMatchObject({
      ok: true,
      cobranca: {
        status: "PENDENTE",
        asaasPaymentId: pagamento.id,
        pixCopiaECola: "pix-existente",
      },
    })
    expect(mocks.criar).not.toHaveBeenCalled()
    expect(tx.cobrancaReativacaoAsaas.update).toHaveBeenLastCalledWith({
      where: { id: cobranca.id },
      data: expect.objectContaining({ operacaoPendente: null, ultimoErro: null }),
    })
  })
})
