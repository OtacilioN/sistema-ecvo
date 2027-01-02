import { describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ atuais: vi.fn(), proxima: vi.fn(), avisos: vi.fn() }))
vi.mock("@/lib/db", () => ({ db: { aula: { findMany: mocks.atuais, findFirst: mocks.proxima } } }))
vi.mock("./avisos-tv.service", () => ({ listarAvisosTv: mocks.avisos }))

import { carregarPainelTv } from "./painel-tv.service"

describe("consulta da TV", () => {
  it("carrega só check-ins válidos durante a aula e não revela sobrenomes, IDs nem a lista futura", async () => {
    const agora = new Date("2026-12-29T02:59Z")
    const aula = {
      inicio: agora,
      fim: new Date("2026-12-29T03:59Z"),
      turma: { nome: null, modalidade: { nome: "Boxe" } },
    }
    const checkins = ["Zeca Almeida", "Ana de Souza", "Ana Santos", "José"].map((nome) => ({
      aluno: { usuario: { nome } },
    }))
    mocks.atuais.mockResolvedValue([{ ...aula, id: "privado", checkins }])
    mocks.proxima.mockResolvedValue({ ...aula, checkins })
    mocks.avisos.mockResolvedValue([{ texto: "Aviso", autorId: "privado", expiraEm: aula.fim }])
    const painel = await carregarPainelTv(agora)
    expect(painel.fusoMinutos).toBe(-180)
    const consulta = mocks.atuais.mock.calls[0][0]
    expect(consulta.where).toEqual({
      cancelada: false,
      turma: { ativa: true, modalidade: { ativa: true } },
      inicio: { lte: agora },
      fim: { gt: agora },
    })
    expect(consulta.select.checkins).toEqual({
      where: { status: "VALIDO" },
      select: { aluno: { select: { usuario: { select: { nome: true } } } } },
    })
    expect(mocks.proxima.mock.calls[0][0].select.checkins).toBeUndefined()
    expect(painel.aulas[0].nomes).toEqual(["Ana S.", "Ana S.", "José", "Zeca A."])
    expect(painel.proxima).not.toHaveProperty("nomes")
    expect(JSON.stringify(painel)).not.toMatch(/privado|Souza|Almeida|Santos/)
  })
})
