import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const tx = { $queryRaw: vi.fn(), mensalidade: { findFirst: vi.fn() } }
  return {
    gestor: vi.fn(),
    emitir: vi.fn(),
    consultar: vi.fn(),
    registrarLog: vi.fn(),
    tx,
    db: {
      mensalidade: { findFirst: vi.fn() },
      $transaction: vi.fn((fn: (cliente: typeof tx) => unknown) => fn(tx)),
    },
  }
})

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/lib/auth/dal", () => ({ exigirPapel: mocks.gestor }))
vi.mock("@/lib/db", () => ({ db: mocks.db }))
vi.mock("@/lib/services/asaas.service", () => ({ gerarCobrancaPixMensal: mocks.emitir }))
vi.mock("@/lib/asaas/client", () => ({ obterCobrancaAsaas: mocks.consultar }))
vi.mock("@/lib/services/auditoria.service", () => ({ registrarLog: mocks.registrarLog }))

import { acaoGerarLinkPixGestao } from "./pix-mensal-gestao"

const vencimento = new Date("2026-10-15T12:00:00Z")
const mensalidade = {
  alunoId: "aluno",
  competencia: "2026-10",
  status: "EM_ABERTO",
  vencimento,
  valorBase: 150,
  valorComDesconto: 125,
  valor: 125,
}
const cobranca = {
  id: "cobranca",
  ativa: true,
  tipo: "PIX_MENSAL",
  status: "PENDENTE",
  mensalidadeId: "mensalidade",
  asaasPaymentId: "pay_123",
  vencimentoAsaas: vencimento,
  valorCobrado: 125,
  externalReference: "mensalidade:mensalidade",
  geracao: 1,
}
const remota = {
  id: "pay_123",
  customer: "cus_aluno",
  externalReference: cobranca.externalReference,
  status: "PENDING",
  value: 125,
  billingType: "PIX",
  dueDate: "2026-10-15",
  invoiceUrl: "https://www.asaas.com/i/fatura-teste",
}
function executar(campos: Record<string, string> = {}) {
  const form = new FormData()
  for (const [chave, valor] of Object.entries({
    mensalidadeId: "mensalidade",
    competencia: "2026-10",
    vencimento: "2026-10-15",
    valorCentavos: "12500",
    alunoId: "outro-aluno",
    autorId: "outro-gestor",
    ...campos,
  }))
    form.set(chave, valor)
  return acaoGerarLinkPixGestao(undefined, form)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-10-15T23:00:00Z"))
  vi.stubEnv("ASAAS_ENVIRONMENT", "production")
  mocks.gestor.mockResolvedValue({ id: "gestor" })
  mocks.db.mensalidade.findFirst.mockResolvedValue(mensalidade)
  mocks.tx.mensalidade.findFirst.mockResolvedValue(mensalidade)
  mocks.emitir.mockResolvedValue({ ok: true, cobranca })
  mocks.consultar.mockResolvedValue(remota)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe("link de pagamento mensal pela gestão", () => {
  it("usa o aluno da mensalidade e o autor da sessão, confirma a fatura e audita sem guardar a URL no log", async () => {
    expect(await executar()).toEqual({
      pix: {
        url: remota.invoiceUrl,
        valor: expect.stringMatching(/^R\$\s125,00$/),
        vencimento: "15/10/2026",
      },
    })
    expect(mocks.gestor).toHaveBeenCalledWith("GESTOR")
    expect(mocks.emitir).toHaveBeenCalledWith({
      alunoId: "aluno",
      autorId: "gestor",
      mensalidadeId: "mensalidade",
      confirmacaoGestor: { competencia: "2026-10", vencimento: "2026-10-15", valorCentavos: 12500 },
    })
    expect(mocks.consultar).toHaveBeenCalledWith(cobranca.asaasPaymentId)
    expect(mocks.tx.mensalidade.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          alunoId: "aluno",
          aluno: expect.objectContaining({ clienteAsaas: { asaasCustomerId: "cus_aluno" } }),
          cobrancasAsaas: expect.objectContaining({
            some: expect.objectContaining({
              asaasPaymentId: "pay_123",
              ativa: true,
              status: "PENDENTE",
            }),
          }),
        }),
      }),
    )
    expect(mocks.registrarLog).toHaveBeenCalledWith(
      expect.objectContaining({
        autorId: "gestor",
        entidadeId: cobranca.id,
        acao: "PAGAMENTO",
      }),
      mocks.tx,
    )
    expect(JSON.stringify(mocks.registrarLog.mock.calls[0][0])).not.toContain(remota.invoiceUrl)
  })

  it("nega acesso antes de consultar a mensalidade quando a DAL rejeita o papel", async () => {
    mocks.gestor.mockRejectedValueOnce(new Error("sem acesso"))
    await expect(executar()).rejects.toThrow("sem acesso")
    expect(mocks.db.mensalidade.findFirst).not.toHaveBeenCalled()
    expect(mocks.emitir).not.toHaveBeenCalled()
  })

  it.each<Record<string, string>>([
    { mensalidadeId: " " },
    { competencia: "2026-15" },
    { valorCentavos: "0" },
    { valorCentavos: "9000" },
    { vencimento: "2026-10-16" },
    { competencia: "2026-11" },
  ])("não emite com dados incorretos ou desatualizados %j", async (campos) => {
    expect((await executar(campos))?.erro).toBeTruthy()
    expect(mocks.emitir).not.toHaveBeenCalled()
  })

  it("bloqueia a confirmação antiga se o desconto venceu", async () => {
    vi.setSystemTime(new Date("2026-10-16T03:00:00Z"))
    expect((await executar())?.erro).toBeTruthy()
    expect(mocks.emitir).not.toHaveBeenCalled()
  })

  it("exige situação cobrável, sem quitação, Pix automático, matrícula ou reativação", async () => {
    mocks.db.mensalidade.findFirst.mockResolvedValueOnce(null)
    expect((await executar())?.erro).toBeTruthy()
    expect(mocks.db.mensalidade.findFirst.mock.calls[0][0].where).toMatchObject({
      status: { in: ["EM_ABERTO", "VENCIDA"] },
      pagoEm: null,
      cobrancaQuitacaoAsaasId: null,
      contratoPixAutomaticoId: null,
      reativacaoMatricula: false,
      cobrancaMatriculaAsaas: null,
      aluno: { tipoCobrancaPix: "MENSAL", status: { in: ["ATIVO", "INADIMPLENTE"] } },
    })
    expect(mocks.emitir).not.toHaveBeenCalled()
  })

  it.each([
    { ativa: false },
    { status: "CANCELADA" },
    { tipo: "PIX_AUTOMATICO_INICIAL" },
    { valorCobrado: 130 },
    { externalReference: "matricula:123" },
    { cobrancaFamiliaId: "familia" },
  ])("não reutiliza uma cobrança incompatível %j", async (patch) => {
    mocks.emitir.mockResolvedValueOnce({ ok: true, cobranca: { ...cobranca, ...patch } })
    expect((await executar())?.erro).toBeTruthy()
    expect(mocks.consultar).not.toHaveBeenCalled()
  })

  it.each([
    { deleted: true },
    { status: "RECEIVED" },
    { status: "OVERDUE" },
    { externalReference: "mensalidade:outra" },
    { id: "pay_outro" },
    { value: 120 },
    { billingType: "BOLETO" },
    { dueDate: "2026-10-14" },
    { customer: null },
    { invoiceUrl: null },
    { invoiceUrl: "https://sandbox.asaas.com/i/teste" },
    { invoiceUrl: "https://www.asaas.com.exemplo.net/i/123" },
  ])("omite fatura remota inválida ou divergente %j", async (patch) => {
    mocks.consultar.mockResolvedValueOnce({ ...remota, ...patch })
    expect(await executar()).toEqual({ erro: expect.any(String) })
    expect(mocks.registrarLog).not.toHaveBeenCalled()
  })

  it("falha fechada se a cobrança mudou durante a consulta ao provedor", async () => {
    mocks.tx.mensalidade.findFirst.mockResolvedValueOnce(null)
    expect(await executar()).toEqual({ erro: expect.any(String) })
    expect(mocks.registrarLog).not.toHaveBeenCalled()
  })

  it("não expõe a resposta de erro do provedor nem entrega link sem revalidação", async () => {
    mocks.consultar.mockRejectedValueOnce(new Error("erro interno"))
    const resultado = await executar()
    expect(resultado?.erro).toBeTruthy()
    expect(resultado?.erro).not.toContain("erro interno")
    expect(resultado?.pix).toBeUndefined()
    expect(mocks.registrarLog).not.toHaveBeenCalled()
  })
})
