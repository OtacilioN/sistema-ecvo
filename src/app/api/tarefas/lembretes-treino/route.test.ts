import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const cache = new Map<number, number[]>()
  return {
    agenda: vi.fn(),
    cache,
    expirar: vi.fn(() => cache.clear()),
    historico: vi.fn(async ({ executar }: { executar: () => Promise<unknown> }) => ({
      status: "CONCLUIDA" as const,
      resultado: await executar(),
      execucaoId: "teste",
    })),
    lembretes: vi.fn(),
  }
})

vi.mock("next/cache", () => ({
  revalidateTag: mocks.expirar,
  unstable_cache: (carregar: (periodo: number) => Promise<number[]>) => async (periodo: number) => {
    const salvo = mocks.cache.get(periodo)
    if (salvo) return salvo
    const inicios = await carregar(periodo)
    mocks.cache.set(periodo, inicios)
    return inicios
  },
}))
vi.mock("@/lib/db", () => ({ db: { aula: { findMany: mocks.agenda } } }))
vi.mock("@/lib/services/notificacao.service", () => ({ gerarLembretesTreino: mocks.lembretes }))
vi.mock("@/lib/services/tarefa-agendada.service", () => ({
  executarTarefaAgendada: mocks.historico,
}))

import { invalidarAgendaLembretesTreino } from "@/lib/services/agenda-lembretes-treino.service"
import { GET } from "./route"

function disparar(horario: string, autorizado = true) {
  vi.setSystemTime(new Date(horario))
  return GET(
    new Request("https://ecvo.test/api/tarefas/lembretes-treino", {
      headers: autorizado ? { authorization: "Bearer segredo-teste" } : {},
    }),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.stubEnv("CRON_SECRET", "segredo-teste")
  mocks.cache.clear()
  mocks.agenda.mockResolvedValue([])
  mocks.lembretes.mockResolvedValue({ ok: true, total: 0 })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe("lembretes de treino agendados", () => {
  it("autoriza o disparo antes de consultar a agenda ou registrar execução", async () => {
    const resposta = await disparar("2026-11-24T02:15:00Z", false)
    expect(resposta.status).toBe(401)
    expect(mocks.agenda).not.toHaveBeenCalled()
    expect(mocks.historico).not.toHaveBeenCalled()
  })

  it("registra a verificação às :15 e poupa o banco nos outros disparos sem aulas", async () => {
    expect((await disparar("2026-11-24T02:15:05Z")).status).toBe(200)
    for (const hora of ["02:30", "02:45", "03:00"]) {
      const resposta = await disparar(`2026-11-24T${hora}:00Z`)
      expect(await resposta.json()).toMatchObject({ ok: true, ignorada: true })
    }
    expect(mocks.agenda).toHaveBeenCalledOnce()
    expect(mocks.historico).toHaveBeenCalledOnce()
    expect(mocks.lembretes).toHaveBeenCalledOnce()

    expect((await disparar("2026-11-24T03:18:00Z")).status).toBe(200)
    expect(mocks.agenda).toHaveBeenCalledTimes(2)
    expect(mocks.lembretes).toHaveBeenCalledTimes(2)
  })

  it("usa a aula da agenda na faixa de antecedência e recupera até o início, mesmo na virada UTC", async () => {
    const inicio = new Date("2026-11-24T00:43:00Z")
    mocks.agenda.mockResolvedValue([{ inicio }])

    await disparar("2026-11-23T23:15:00Z")
    expect(mocks.agenda).toHaveBeenCalledWith({
      where: {
        cancelada: false,
        inicio: {
          gte: new Date("2026-11-23T23:15:00Z"),
          lt: new Date("2026-11-24T01:30:00Z"),
        },
      },
      select: { inicio: true },
    })

    for (const horario of ["2026-11-23T23:30:00Z", "2026-11-24T00:30:00Z"]) {
      await disparar(horario)
      expect(mocks.lembretes).toHaveBeenLastCalledWith(undefined, { agora: new Date(horario) })
    }
    expect(mocks.lembretes).toHaveBeenCalledTimes(3)
    const resposta = await disparar("2026-11-24T00:45:00Z")
    expect(await resposta.json()).toMatchObject({ ignorada: true })
  })

  it("lê novamente no próximo disparo quando uma alteração invalida a agenda vazia", async () => {
    await disparar("2026-11-24T02:15:00Z")
    mocks.agenda.mockResolvedValue([{ inicio: new Date("2026-11-24T02:55:00Z") }])
    invalidarAgendaLembretesTreino()
    expect(mocks.expirar).toHaveBeenCalledWith("agenda-lembretes-treino", { expire: 0 })

    const resposta = await disparar("2026-11-24T02:30:00Z")
    expect(await resposta.json()).toMatchObject({ ok: true, execucaoId: "teste" })
    expect(mocks.agenda).toHaveBeenCalledTimes(2)
    expect(mocks.lembretes).toHaveBeenCalledTimes(2)
  })

  it("executa o fluxo regular quando a consulta da agenda falha", async () => {
    mocks.agenda.mockRejectedValueOnce(new Error("Agenda indisponível"))
    const resposta = await disparar("2026-11-24T02:30:00Z")
    expect(await resposta.json()).toMatchObject({ ok: true, execucaoId: "teste" })
    expect(mocks.lembretes).toHaveBeenCalledOnce()
  })
})
