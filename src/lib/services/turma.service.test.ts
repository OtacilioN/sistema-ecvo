import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  criarAula: vi.fn(),
  criarTurma: vi.fn(),
  encontrarTurma: vi.fn(),
  encontrarAula: vi.fn(),
  expirarAgenda: vi.fn(),
  transacao: vi.fn(),
  atualizarAula: vi.fn(),
  gerarAula: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: mocks.transacao,
    aula: { findUnique: mocks.encontrarAula, upsert: mocks.gerarAula },
    turma: { findUnique: mocks.encontrarTurma },
  },
}))
vi.mock("@/lib/services/agenda-lembretes-treino.service", () => ({
  invalidarAgendaLembretesTreino: mocks.expirarAgenda,
}))
vi.mock("@/lib/services/auditoria.service", () => ({ registrarLog: vi.fn() }))

import {
  cancelarAula,
  criarEvento,
  diasSemanaDaTurma,
  duracaoEntreHoras,
  gerarAulasFuturas,
  gerarOcorrencias,
  gerarOcorrenciasDaGrade,
  normalizarDiasSemana,
  parseHoraMin,
  validarDuracaoAula,
} from "./turma.service"

describe("invalidação da agenda de lembretes", () => {
  const inicio = new Date("2026-06-01T22:00:00Z")
  const fim = new Date("2026-06-01T23:00:00Z")
  const turma = { id: "turma", modalidadeId: "boxe", modalidade: { nome: "Boxe" } }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-01T21:00:00Z"))
    mocks.transacao.mockImplementation(async (executar) => {
      const resultado = await executar({
        turma: { create: mocks.criarTurma },
        aula: { create: mocks.criarAula, update: mocks.atualizarAula },
      })
      expect(mocks.expirarAgenda).not.toHaveBeenCalled()
      return resultado
    })
  })

  afterEach(() => vi.useRealTimers())

  it("invalida após a criação de uma aula avulsa", async () => {
    mocks.criarTurma.mockResolvedValue(turma)
    mocks.criarAula.mockResolvedValue({ id: "aula", inicio, fim, duracaoMin: 60 })
    const resultado = await criarEvento({
      modalidadeId: "boxe",
      autorId: "gestor",
      nome: "Treino extra",
      inicio,
      fim,
    })
    expect(resultado.ok).toBe(true)
    expect(mocks.expirarAgenda).toHaveBeenCalledOnce()
  })

  it("invalida após reativar uma aula cancelada", async () => {
    const aula = { id: "aula", turma, inicio, fim, cancelada: true }
    mocks.encontrarAula.mockResolvedValue(aula)
    mocks.atualizarAula.mockResolvedValue({ ...aula, cancelada: false })
    const resultado = await cancelarAula({
      aulaId: "aula",
      autorId: "gestor",
      justificativa: "Aula retomada",
      cancelada: false,
    })
    expect(resultado.ok).toBe(true)
    expect(mocks.expirarAgenda).toHaveBeenCalledOnce()
  })

  it("invalida quando uma geração falha após persistir a primeira ocorrência", async () => {
    mocks.encontrarTurma.mockResolvedValue({
      ...turma,
      ativa: true,
      modalidade: { ativa: true },
      diasSemana: [1, 2],
      horaInicio: "19:00",
      horaFim: "20:00",
    })
    mocks.gerarAula
      .mockResolvedValueOnce({ criadoEm: new Date() })
      .mockRejectedValueOnce(new Error("Falha de geração"))
    await expect(gerarAulasFuturas("turma", 1)).rejects.toThrow("Falha de geração")
    expect(mocks.gerarAula).toHaveBeenCalledTimes(2)
    expect(mocks.expirarAgenda).toHaveBeenCalledOnce()
  })
})

describe("parseHoraMin", () => {
  it("converte HH:mm", () => {
    expect(parseHoraMin("19:00")).toEqual({ horas: 19, minutos: 0 })
    expect(parseHoraMin("07:30")).toEqual({ horas: 7, minutos: 30 })
  })
  it("rejeita formato inválido", () => {
    expect(() => parseHoraMin("25:00")).toThrow()
    expect(() => parseHoraMin("abc")).toThrow()
  })
})

describe("duracaoEntreHoras", () => {
  it("calcula a duração em minutos", () => {
    expect(duracaoEntreHoras("19:00", "20:30")).toBe(90)
    expect(duracaoEntreHoras("07:00", "08:00")).toBe(60)
  })
  it("trata virada de meia-noite", () => {
    expect(duracaoEntreHoras("23:30", "00:30")).toBe(60)
  })
})

describe("gerarOcorrencias", () => {
  it("gera uma aula por semana no dia certo", () => {
    // 2026-06-01 é segunda-feira. Janela de ~3 semanas.
    const ocorrencias = gerarOcorrencias({
      diaSemana: 1, // segunda
      horaInicio: "19:00",
      horaFim: "20:30",
      de: new Date("2026-06-01T00:00:00Z"),
      ate: new Date("2026-06-21T23:59:59Z"),
    })
    expect(ocorrencias).toHaveLength(3) // 01, 08, 15 de junho (segundas)
    for (const oc of ocorrencias) {
      expect(oc.duracaoMin).toBe(90)
      // 19:00 em São Paulo (UTC-3) = 22:00 UTC
      expect(oc.inicio.getUTCHours()).toBe(22)
    }
  })

  it("retorna vazio quando não há o dia da semana na janela", () => {
    const ocorrencias = gerarOcorrencias({
      diaSemana: 0, // domingo
      horaInicio: "10:00",
      horaFim: "11:00",
      de: new Date("2026-06-01T00:00:00Z"), // segunda
      ate: new Date("2026-06-03T23:59:59Z"), // quarta
    })
    expect(ocorrencias).toHaveLength(0)
  })
})

describe("grade recorrente com múltiplos dias", () => {
  it("normaliza dias repetidos e inválidos", () => {
    expect(normalizarDiasSemana([5, 1, 3, 3, 8, -1])).toEqual([1, 3, 5])
  })

  it("usa diasSemana e mantém fallback para diaSemana antigo", () => {
    expect(diasSemanaDaTurma({ diasSemana: [1, 3, 5], diaSemana: 1 })).toEqual([1, 3, 5])
    expect(diasSemanaDaTurma({ diasSemana: [], diaSemana: 2 })).toEqual([2])
  })

  it("gera ocorrências em todos os dias da grade", () => {
    const ocorrencias = gerarOcorrenciasDaGrade({
      diasSemana: [1, 3, 5],
      horaInicio: "20:00",
      horaFim: "21:00",
      de: new Date("2026-06-01T00:00:00Z"),
      ate: new Date("2026-06-07T23:59:59Z"),
    })

    expect(ocorrencias).toHaveLength(3)
    expect(ocorrencias.map((oc) => oc.inicio.getUTCDay())).toEqual([1, 3, 5])
  })
})

describe("validarDuracaoAula", () => {
  it("calcula duração positiva de aula avulsa", () => {
    expect(
      validarDuracaoAula({
        inicio: new Date("2026-06-10T19:00:00Z"),
        fim: new Date("2026-06-10T20:30:00Z"),
      }),
    ).toEqual({ ok: true, duracaoMin: 90 })
  })

  it("rejeita fim anterior ao início e duração acima de 24h", () => {
    expect(
      validarDuracaoAula({
        inicio: new Date("2026-06-10T20:30:00Z"),
        fim: new Date("2026-06-10T19:00:00Z"),
      }),
    ).toMatchObject({ ok: false })

    expect(
      validarDuracaoAula({
        inicio: new Date("2026-06-10T19:00:00Z"),
        fim: new Date("2026-06-12T20:00:00Z"),
      }),
    ).toMatchObject({ ok: false })
  })
})
