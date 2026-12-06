import { afterEach, beforeEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }))
vi.mock("server-only", () => ({}))
vi.mock("next/headers", () => ({ cookies: async () => mocks }))

import { liberarRetomadaAposConflito, retomadaLiberadaAposConflito } from "./retomada-matricula"

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "segredo-teste")
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-05T12:00:00Z"))
  mocks.get.mockReset()
  mocks.set.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

it("rejeita acesso direto sem cookie ou com valor alterado", async () => {
  expect(await retomadaLiberadaAposConflito()).toBe(false)
  mocks.get.mockReturnValue({ value: "cookie-qualquer" })
  expect(await retomadaLiberadaAposConflito()).toBe(false)
})

it("libera temporariamente só a rota de retomada após o conflito", async () => {
  await liberarRetomadaAposConflito()
  const [nome, value, opcoes] = mocks.set.mock.calls[0]
  expect(opcoes).toMatchObject({ httpOnly: true, path: "/matricula/retomar", maxAge: 900 })
  mocks.get.mockReturnValue({ name: nome, value })
  expect(await retomadaLiberadaAposConflito()).toBe(true)
  vi.advanceTimersByTime(15 * 60 * 1000 + 1000)
  expect(await retomadaLiberadaAposConflito()).toBe(false)
})
