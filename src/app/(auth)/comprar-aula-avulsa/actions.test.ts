import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  exigirAluno: vi.fn(),
  gerarPix: vi.fn(),
  redirect: vi.fn(),
  revalidatePath: vi.fn(),
}))

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }))
vi.mock("@/lib/auth/dal", () => ({
  exigirAlunoParaCompraAvulsa: mocks.exigirAluno,
}))
vi.mock("@/lib/services/pagamento-matricula.service", () => ({
  gerarPixRecompraAulaAvulsa: mocks.gerarPix,
}))

import { acaoPagamentoCompraAvulsa } from "./actions"

function dadosCompra(operacao: string) {
  const dados = new FormData()
  dados.set("operacao", operacao)
  dados.set("aulaId", "aula-1")
  dados.set("alunoId", "outro-aluno")
  return dados
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.exigirAluno.mockResolvedValue({
    alunoId: "aluno-logado",
    usuario: { id: "usuario-logado" },
    status: "TRANCADO",
  })
  mocks.gerarPix.mockResolvedValue({ ok: true })
  mocks.redirect.mockImplementation((url) => {
    throw new Error(`REDIRECT:${url}`)
  })
})

describe("pagamento de outra aula avulsa", () => {
  it("interrompe a tentativa se a sessão não tem acesso à compra", async () => {
    mocks.exigirAluno.mockRejectedValue(new Error("REDIRECT:/login"))
    await expect(acaoPagamentoCompraAvulsa(undefined, dadosCompra("gerar"))).rejects.toThrow(
      "REDIRECT:/login",
    )
    expect(mocks.gerarPix).not.toHaveBeenCalled()
  })

  it("gera o Pix para o aluno autenticado, mesmo com a matrícula trancada", async () => {
    await expect(acaoPagamentoCompraAvulsa(undefined, dadosCompra("gerar"))).rejects.toThrow(
      "REDIRECT:/comprar-aula-avulsa?compra=aula-1",
    )
    expect(mocks.gerarPix).toHaveBeenCalledWith({
      alunoId: "aluno-logado",
      aulaId: "aula-1",
      autorId: "usuario-logado",
      verificar: false,
    })
  })

  it("consulta o pagamento pela compra do aluno e atualiza a página", async () => {
    await expect(acaoPagamentoCompraAvulsa(undefined, dadosCompra("verificar"))).resolves.toEqual({
      mensagem: "Situação do pagamento atualizada.",
    })
    expect(mocks.gerarPix).toHaveBeenCalledWith(expect.objectContaining({ verificar: true }))
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/comprar-aula-avulsa")
    expect(mocks.redirect).not.toHaveBeenCalled()
  })

  it("devolve o motivo quando a operação falha", async () => {
    mocks.gerarPix.mockResolvedValue({ ok: false, motivo: "Esta aula está lotada." })
    await expect(acaoPagamentoCompraAvulsa(undefined, dadosCompra("gerar"))).resolves.toEqual({
      erro: "Esta aula está lotada.",
    })
    expect(mocks.redirect).not.toHaveBeenCalled()
  })

  it("recusa operações fora do checkout sem chamar o Asaas", async () => {
    await expect(acaoPagamentoCompraAvulsa(undefined, dadosCompra("outro"))).resolves.toEqual({
      erro: "Selecione uma aula para continuar.",
    })
    expect(mocks.gerarPix).not.toHaveBeenCalled()
  })
})
