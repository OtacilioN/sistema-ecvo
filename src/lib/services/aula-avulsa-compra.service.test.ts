import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { reservarPixRecompra } from "./aula-avulsa-compra.service"

const { tx, registrarLog } = vi.hoisted(() => ({
  tx: {
    $queryRaw: vi.fn(),
    aluno: { findFirst: vi.fn() },
    aula: { findFirst: vi.fn() },
    acessoAulaAvulsa: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
    checkin: { findFirst: vi.fn(), findMany: vi.fn() },
    comparecimento: { findMany: vi.fn() },
    cobrancaMatriculaAsaas: { findFirst: vi.fn(), create: vi.fn() },
  },
  registrarLog: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: { $transaction: (executar: (db: typeof tx) => unknown) => executar(tx) },
}))
vi.mock("@/lib/services/auditoria.service", () => ({ registrarLog }))

const pedido = { alunoId: "aluno", aulaId: "aula-2", autorId: "usuario" }
const solicitacao = {
  id: "solicitacao",
  cpf: "00000000000",
  modalidadePrincipal: { id: "jiu", nome: "Jiu-jitsu" },
  plano: { ativo: true, periodicidade: "MENSAL", valor: 100 },
}
const aula = {
  id: pedido.aulaId,
  inicio: new Date("2026-12-17T21:00:00Z"),
  turma: { capacidade: 5 },
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ now: new Date("2026-12-16T16:00:00Z") })
  tx.aluno.findFirst.mockResolvedValue({ solicitacaoMatricula: solicitacao })
  tx.acessoAulaAvulsa.findUnique.mockResolvedValue(null)
  tx.acessoAulaAvulsa.findFirst.mockResolvedValue(null)
  tx.checkin.findFirst.mockResolvedValue(null)
  tx.aula.findFirst.mockResolvedValue(aula)
  tx.comparecimento.findMany.mockResolvedValue([])
  tx.checkin.findMany.mockResolvedValue([])
  tx.acessoAulaAvulsa.create.mockResolvedValue({ id: "acesso-2", solicitacaoId: solicitacao.id })
  tx.cobrancaMatriculaAsaas.findFirst.mockResolvedValue({ asaasCustomerId: "cus_original" })
  tx.cobrancaMatriculaAsaas.create.mockResolvedValue({ id: "cobranca-2" })
})

afterEach(() => vi.useRealTimers())

describe("reserva de recompra avulsa", () => {
  it("cobra a próxima aula na conta existente e aguarda o Pix antes de conceder acesso", async () => {
    expect(await reservarPixRecompra(pedido)).toMatchObject({ ok: true })
    expect(tx.acessoAulaAvulsa.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        alunoId: pedido.alunoId,
        aulaId: pedido.aulaId,
        solicitacaoId: solicitacao.id,
        status: "PENDENTE_PAGAMENTO",
      }),
      select: expect.anything(),
    })
    expect(tx.cobrancaMatriculaAsaas.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        acessoAulaAvulsaId: "acesso-2",
        asaasCustomerId: "cus_original",
        valor: 20,
      }),
    })
    expect(registrarLog).toHaveBeenCalledOnce()
  })

  it("retoma o mesmo Pix se o aluno tenta gerar novamente para a mesma aula", async () => {
    tx.acessoAulaAvulsa.findUnique.mockResolvedValue({
      status: "PENDENTE_PAGAMENTO",
      aula: {
        inicio: aula.inicio,
        cancelada: false,
        turma: { ativa: true, modalidadeId: "jiu", modalidade: { ativa: true } },
      },
      cobrancasAsaas: [{ id: "pix-original" }],
    })
    expect(await reservarPixRecompra(pedido)).toMatchObject({
      ok: true,
      existente: true,
      cobranca: { id: "pix-original" },
    })
    expect(tx.cobrancaMatriculaAsaas.create).not.toHaveBeenCalled()
  })

  it("barra uma compra concorrente no mesmo dia da modalidade", async () => {
    tx.acessoAulaAvulsa.findFirst.mockResolvedValue({ id: "outra-aula-do-dia" })
    expect(await reservarPixRecompra(pedido)).toMatchObject({
      ok: false,
      motivo: expect.stringContaining("nesse dia"),
    })
    expect(tx.acessoAulaAvulsa.create).not.toHaveBeenCalled()
  })

  it("nunca cria uma cobrança ao verificar uma aula sem compra", async () => {
    expect(await reservarPixRecompra({ ...pedido, verificar: true })).toMatchObject({ ok: false })
    expect(tx.cobrancaMatriculaAsaas.create).not.toHaveBeenCalled()
  })
})
