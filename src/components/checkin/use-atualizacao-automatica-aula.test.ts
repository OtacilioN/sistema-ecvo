import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { obterJanelaAtualizacaoAula } from "@/lib/janela-atualizacao-aula"
import { agendarAtualizacaoAula } from "./use-atualizacao-automatica-aula"

const inicio = new Date("2026-11-23T18:00:00-03:00")
const fim = new Date("2026-11-23T19:00:00-03:00")
const aula = { inicio, fim, cancelada: false }
const janela = obterJanelaAtualizacaoAula(aula)!

describe("atualização automática da aula", () => {
  let documento: EventTarget & { visibilityState: "visible" | "hidden" }
  let cancelar: ReturnType<typeof agendarAtualizacaoAula>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-11-23T17:00:00-03:00"))
    documento = Object.assign(new EventTarget(), { visibilityState: "visible" as const })
    vi.stubGlobal("window", { setTimeout, clearTimeout })
    vi.stubGlobal("document", documento)
  })

  afterEach(() => {
    cancelar?.()
    cancelar = undefined
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function mudarVisibilidade(visibilityState: typeof documento.visibilityState) {
    documento.visibilityState = visibilityState
    documento.dispatchEvent(new Event("visibilitychange"))
  }

  it("espera pela janela de check-in e atualiza de 30 em 30 segundos", () => {
    const atualizar = vi.fn()
    cancelar = agendarAtualizacaoAula(janela, atualizar)

    vi.advanceTimersByTime(29 * 60_000 + 59_999)
    expect(atualizar).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(atualizar).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(29_999)
    expect(atualizar).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(atualizar).toHaveBeenCalledTimes(2)
  })

  it("pausa o timer na aba oculta, consulta ao voltar e limpa o agendamento ao desmontar", () => {
    vi.setSystemTime(inicio)
    const atualizar = vi.fn()
    cancelar = agendarAtualizacaoAula(janela, atualizar)
    mudarVisibilidade("hidden")

    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(2 * 60_000)
    expect(atualizar).not.toHaveBeenCalled()
    mudarVisibilidade("visible")
    expect(atualizar).toHaveBeenCalledTimes(1)

    cancelar?.()
    mudarVisibilidade("hidden")
    mudarVisibilidade("visible")
    vi.advanceTimersByTime(60_000)
    expect(atualizar).toHaveBeenCalledTimes(1)
  })

  it.each([10_000, 30_000])("faz uma última leitura no encerramento e para (%i ms)", (restante) => {
    vi.setSystemTime(fim.getTime() - restante)
    const atualizar = vi.fn()
    cancelar = agendarAtualizacaoAula(janela, atualizar)

    vi.advanceTimersByTime(restante)
    expect(atualizar).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1_000)
    expect(atualizar).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60 * 60_000)
    mudarVisibilidade("hidden")
    mudarVisibilidade("visible")
    expect(atualizar).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("não reabre uma aula cujo encerramento passou com a aba oculta", () => {
    vi.setSystemTime(fim.getTime() - 10_000)
    mudarVisibilidade("hidden")
    const atualizar = vi.fn()
    cancelar = agendarAtualizacaoAula(janela, atualizar)

    vi.advanceTimersByTime(12_000)
    mudarVisibilidade("visible")
    expect(vi.getTimerCount()).toBe(0)
    expect(atualizar).not.toHaveBeenCalled()
  })

  it("não agenda quando a página já abre depois do encerramento", () => {
    vi.setSystemTime(fim)
    const atualizar = vi.fn()

    expect(agendarAtualizacaoAula(janela, atualizar)).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
    expect(atualizar).not.toHaveBeenCalled()
  })

  it("não cria janela para aulas canceladas ou inexistentes", () => {
    expect(obterJanelaAtualizacaoAula({ ...aula, cancelada: true })).toBeNull()
    expect(obterJanelaAtualizacaoAula(null)).toBeNull()
  })
})
