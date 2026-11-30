import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  exigirPapel: vi.fn(),
  emitir: vi.fn(),
  revalidar: vi.fn(),
}))

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidar }))
vi.mock("@/lib/auth/dal", () => ({ exigirPapel: mocks.exigirPapel }))
vi.mock("@/lib/services/pix-reativacao.service", () => ({ emitirPixReativacao: mocks.emitir }))

import { acaoEmitirPixReativacaoGestao } from "./pix-reativacao-gestao"

function formulario(alunoId = "aluno-1") {
  const dados = new FormData()
  dados.set("alunoId", alunoId)
  dados.set("autorId", "gestor-forjado")
  return dados
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-11-30T20:00:00.000Z"))
  mocks.exigirPapel.mockResolvedValue({ id: "gestor-da-sessao" })
  mocks.emitir.mockResolvedValue({
    ok: true,
    valor: 120,
    pixCopiaECola: "payload-asaas",
    qrCodeExpiraEm: new Date("2026-11-30T21:00:00.000Z"),
  })
})

afterEach(() => vi.useRealTimers())

describe("emissão do PIX de reativação pela gestão", () => {
  it("usa o gestor autenticado e confirma o QR disponível sem expor o código na resposta", async () => {
    const resultado = await acaoEmitirPixReativacaoGestao(undefined, formulario())

    expect(mocks.exigirPapel).toHaveBeenCalledWith("GESTOR")
    expect(mocks.emitir).toHaveBeenCalledWith({ alunoId: "aluno-1", autorId: "gestor-da-sessao" })
    expect(resultado).toEqual({
      pix: { valor: expect.stringMatching(/^R\$\s120,00$/), validade: "30/11/2026 às 18:00" },
    })
    expect(mocks.revalidar).toHaveBeenCalledWith("/reativar-matricula")
  })

  it.each([
    { pixCopiaECola: null, qrCodeExpiraEm: new Date("2026-11-30T21:00:00.000Z") },
    { pixCopiaECola: "payload-asaas", qrCodeExpiraEm: null },
    { pixCopiaECola: "payload-asaas", qrCodeExpiraEm: new Date("2026-11-30T20:00:00.000Z") },
  ])("só informa disponibilidade com código válido: %j", async (campos) => {
    mocks.emitir.mockResolvedValueOnce({ ok: true, valor: 120, ...campos })

    expect(await acaoEmitirPixReativacaoGestao(undefined, formulario())).toEqual({
      erro: "O QR Code ainda não está disponível. Tente novamente em instantes.",
    })
    expect(mocks.revalidar).not.toHaveBeenCalled()
  })

  it("mostra a falha do serviço sem indicar disponibilidade", async () => {
    mocks.emitir.mockResolvedValueOnce({ ok: false, motivo: "A matrícula não está trancada." })

    expect(await acaoEmitirPixReativacaoGestao(undefined, formulario())).toEqual({
      erro: "A matrícula não está trancada.",
    })
    expect(mocks.revalidar).not.toHaveBeenCalled()
  })

  it("rejeita um aluno vazio antes de emitir", async () => {
    expect(await acaoEmitirPixReativacaoGestao(undefined, formulario(" "))).toEqual({
      erro: "Aluno inválido.",
    })
    expect(mocks.emitir).not.toHaveBeenCalled()
  })

  it("impede emissão quando a DAL nega acesso", async () => {
    mocks.exigirPapel.mockRejectedValueOnce(new Error("Acesso negado"))

    await expect(acaoEmitirPixReativacaoGestao(undefined, formulario())).rejects.toThrow(
      "Acesso negado",
    )
    expect(mocks.emitir).not.toHaveBeenCalled()
  })
})
