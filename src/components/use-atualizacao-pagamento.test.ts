import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { acompanharStatusPix } from "./use-atualizacao-pagamento"

describe("acompanhamento de status do Pix", () => {
  const consultar = vi.fn()
  const atualizar = vi.fn()
  let documento: EventTarget & { visibilityState: "visible" | "hidden" }
  let parar: (() => void) | undefined

  beforeEach(() => {
    vi.useFakeTimers()
    consultar.mockReset().mockImplementation(async () => Response.json({ atualizar: false }))
    atualizar.mockReset()
    documento = Object.assign(new EventTarget(), { visibilityState: "visible" as const })
    vi.stubGlobal("window", { setTimeout, clearTimeout })
    vi.stubGlobal("document", documento)
    vi.stubGlobal("fetch", consultar)
  })

  afterEach(() => {
    parar?.()
    parar = undefined
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function mudarVisibilidade(estado: typeof documento.visibilityState) {
    documento.visibilityState = estado
    documento.dispatchEvent(new Event("visibilitychange"))
  }

  it("aumenta o intervalo e encerra as consultas periódicas após cinco minutos", async () => {
    parar = acompanharStatusPix("consulta", atualizar)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(consultar).toHaveBeenCalledTimes(6)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(consultar).toHaveBeenCalledTimes(8)
    await vi.advanceTimersByTimeAsync(8 * 60_000)
    expect(consultar).toHaveBeenCalledTimes(11)
    expect(atualizar).not.toHaveBeenCalled()
  })

  it("cancela a leitura ao ocultar a aba e verifica uma vez ao voltar", async () => {
    let sinal: AbortSignal | undefined
    consultar.mockImplementationOnce((_url, opcoes: RequestInit) => {
      sinal = opcoes.signal ?? undefined
      return new Promise<Response>((_, rejeitar) => {
        sinal?.addEventListener("abort", () => rejeitar(sinal?.reason))
      })
    })
    parar = acompanharStatusPix("consulta", atualizar)
    await vi.advanceTimersByTimeAsync(10_000)
    mudarVisibilidade("hidden")

    expect(sinal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(6 * 60_000)
    expect(consultar).toHaveBeenCalledTimes(1)

    mudarVisibilidade("visible")
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    expect(consultar).toHaveBeenCalledTimes(2)
    expect(atualizar).not.toHaveBeenCalled()
  })

  it("recarrega uma vez quando o status muda e deixa de consultar", async () => {
    consultar.mockResolvedValueOnce(Response.json({ atualizar: true }))
    parar = acompanharStatusPix("consulta", atualizar)

    await vi.advanceTimersByTimeAsync(60_000)
    mudarVisibilidade("hidden")
    mudarVisibilidade("visible")
    await vi.advanceTimersByTimeAsync(60_000)

    expect(consultar).toHaveBeenCalledTimes(1)
    expect(atualizar).toHaveBeenCalledTimes(1)
  })
})
