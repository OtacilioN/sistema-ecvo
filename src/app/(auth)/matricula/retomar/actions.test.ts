import { afterEach, expect, it, vi } from "vitest"

const { solicitar, liberada } = vi.hoisted(() => ({ solicitar: vi.fn(), liberada: vi.fn() }))
vi.mock("@/lib/auth/retomada-matricula", () => ({ retomadaLiberadaAposConflito: liberada }))
vi.mock("@/lib/services/retomada-matricula.service", () => ({
  solicitarRetomadaMatricula: solicitar,
}))

import { acaoSolicitarRetomada } from "./actions"

afterEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
})

it("aceita somente e-mail válido e normalizado", async () => {
  liberada.mockResolvedValue(true)
  const dados = new FormData()
  expect(await acaoSolicitarRetomada(undefined, dados)).toEqual({
    erro: "Informe um e-mail válido.",
  })
  expect(solicitar).not.toHaveBeenCalled()
  dados.set("email", "  ALUNA@EXAMPLE.COM  ")
  expect(await acaoSolicitarRetomada(undefined, dados)).toEqual({ solicitado: true })
  expect(solicitar).toHaveBeenCalledWith("aluna@example.com")
})

it("não divulga se a tentativa encontrou um cadastro ou falhou ao enviar", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  liberada.mockResolvedValue(true)
  const dados = new FormData()
  dados.set("email", "aluna@example.com")
  solicitar.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("falha simulada"))
  const ausente = await acaoSolicitarRetomada(undefined, dados)
  const falha = await acaoSolicitarRetomada(undefined, dados)
  expect(ausente).toEqual({ solicitado: true })
  expect(falha).toEqual(ausente)
})

it("não solicita e-mail sem ter recebido o aviso de duplicidade", async () => {
  liberada.mockResolvedValue(false)
  const dados = new FormData()
  dados.set("email", "aluna@example.com")
  expect(await acaoSolicitarRetomada(undefined, dados)).toMatchObject({
    erro: expect.stringContaining("cadastro existente"),
  })
  expect(solicitar).not.toHaveBeenCalled()
})
