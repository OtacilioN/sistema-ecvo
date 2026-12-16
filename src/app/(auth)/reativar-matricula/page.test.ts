import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  aluno: vi.fn(),
  mensalidade: vi.fn(),
  cobranca: vi.fn(),
  cadastroAvulso: vi.fn(),
  avulsaPronta: vi.fn(),
  pagamento: vi.fn((_props: Record<string, unknown>) => null),
  redirect: vi.fn(),
}))
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }))
vi.mock("@/lib/auth/dal", () => ({
  exigirAlunoTrancado: vi.fn(async () => ({
    alunoId: "aluno-1",
    usuario: { id: "usuario-1", nome: "Aluno" },
  })),
}))
vi.mock("@/lib/db", () => ({
  db: {
    aluno: { findUnique: mocks.aluno },
    cobrancaReativacaoAsaas: { findFirst: mocks.avulsaPronta },
  },
}))
vi.mock("@/app/actions/auth", () => ({ sair: vi.fn() }))
vi.mock("@/lib/services/aula-avulsa-compra.service", () => ({
  obterCadastroRecompraAulaAvulsa: mocks.cadastroAvulso,
}))
vi.mock("@/lib/services/matricula-trancada.service", () => ({
  prepararMensalidadeReativacao: mocks.mensalidade,
}))
vi.mock("@/lib/services/cobranca-reativacao.service", () => ({
  prepararCobrancaReativacaoAvulsa: mocks.cobranca,
}))
vi.mock("@/lib/services/asaas.service", () => ({ gerarCobrancaPixMensal: vi.fn() }))
vi.mock("./pagamento-reativacao", () => ({ PagamentoReativacao: mocks.pagamento }))

import Page from "./page"

beforeEach(() => {
  vi.clearAllMocks()
  mocks.cadastroAvulso.mockResolvedValue(null)
  mocks.avulsaPronta.mockResolvedValue(null)
  mocks.mensalidade.mockResolvedValue({ ok: false, exigeCobrancaAvulsa: true, motivo: "isenta" })
  mocks.cobranca.mockResolvedValue({ ok: false, motivo: "A cobrança está sendo conciliada." })
  mocks.redirect.mockImplementation((url) => {
    throw new Error(`REDIRECT:${url}`)
  })
})

describe("reativação durante a renderização", () => {
  it("redireciona quando a conciliação já ativou o aluno", async () => {
    mocks.aluno.mockResolvedValue({ status: "ATIVO" })
    await expect(Page()).rejects.toThrow("REDIRECT:/aluno")
    expect(mocks.cobranca).toHaveBeenCalledWith({ alunoId: "aluno-1", autorId: "usuario-1" })
  })
  it("exibe o estado normal quando o aluno continua trancado", async () => {
    mocks.aluno.mockResolvedValue({ status: "TRANCADO" })
    await expect(Page()).resolves.toBeTruthy()
    expect(mocks.redirect).not.toHaveBeenCalled()
  })

  it("oferece aulas ao avulso trancado sem gerar PIX mensal antecipadamente", async () => {
    mocks.aluno.mockResolvedValue({ status: "TRANCADO" })
    mocks.cadastroAvulso.mockResolvedValue({ modalidade: { id: "modalidade-1", nome: "Boxe" } })

    const pagina = renderToStaticMarkup(await Page())
    expect(pagina).toContain('href="/comprar-aula-avulsa"')
    expect(pagina).toContain('href="/reativar-matricula?opcao=mensalidade"')
    expect(mocks.avulsaPronta).not.toHaveBeenCalled()
    expect(mocks.mensalidade).not.toHaveBeenCalled()
    expect(mocks.cobranca).not.toHaveBeenCalled()
  })

  it("prepara o PIX mensal quando o avulso escolhe a mensalidade", async () => {
    mocks.aluno.mockResolvedValue({ status: "TRANCADO" })
    mocks.cadastroAvulso.mockResolvedValue({ modalidade: { id: "modalidade-1", nome: "Boxe" } })

    const pagina = renderToStaticMarkup(
      await Page({ searchParams: Promise.resolve({ opcao: "mensalidade" }) }),
    )
    expect(mocks.mensalidade).toHaveBeenCalledWith({ alunoId: "aluno-1", autorId: "usuario-1" })
    expect(pagina).toContain("Voltar às opções de reativação")
  })

  it("exibe o QR já emitido pela gestão sem preparar outra cobrança", async () => {
    const expiraEm = new Date(Date.now() + 60_000)
    mocks.aluno.mockResolvedValue({ status: "TRANCADO" })
    mocks.avulsaPronta.mockResolvedValue({
      id: "reat-1",
      planoId: "plano-1",
      planoNome: "1 modalidade",
      valor: 120,
      pixCopiaECola: "pix-ja-emitido",
      qrCodeExpiraEm: expiraEm,
      aluno: { plano: { id: "plano-1", ativo: true, valor: 100, valorBase: 120 } },
    })

    renderToStaticMarkup(await Page())
    expect(mocks.pagamento.mock.calls[0]?.[0]).toMatchObject({
      cobrancaReativacaoId: "reat-1",
      pixCopiaECola: "pix-ja-emitido",
      qrCodeDataUrl: expect.stringMatching(/^data:image\/png;base64,/),
      qrExpiraEmMs: expiraEm.getTime(),
    })
    expect(mocks.mensalidade).not.toHaveBeenCalled()
    expect(mocks.cobranca).not.toHaveBeenCalled()
  })
})
