import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    aluno: { findUnique: vi.fn() },
    contratoPixAutomatico: { findFirst: vi.fn() },
    mensalidade: { findUnique: vi.fn(), create: vi.fn() },
  }
  return {
    tx,
    db: {
      aluno: { findMany: vi.fn() },
      $transaction: vi.fn(async (executar: (cliente: typeof tx) => unknown) => executar(tx)),
    },
    criarNotificacao: vi.fn(),
    registrarLog: vi.fn(),
  }
})
vi.mock("@/lib/db", () => ({ db: mocks.db }))
vi.mock("@/lib/services/notificacao.service", () => ({
  criarNotificacao: mocks.criarNotificacao,
}))

vi.mock("@/lib/services/auditoria.service", () => ({ registrarLog: mocks.registrarLog }))

import { gerarMensalidadesParaLembrete, prepararMensalidadeAntecipada } from "./financeiro.service"

function aluno(
  params: { dia?: number; seguinte?: boolean; familia?: boolean; externa?: boolean } = {},
) {
  return {
    id: "aluno-1",
    usuarioId: "usuario-1",
    status: "ATIVO",
    tipoCobrancaPix: "MENSAL",
    diaVencimento: params.dia ?? 1,
    vencimentoMesSeguinte: params.seguinte ?? false,
    plano: {
      id: "plano-1",
      ativo: true,
      periodicidade: "MENSAL",
      valor: 100,
      valorBase: 120,
      familia: params.familia ?? false,
    },
    modalidadesPlano: [
      {
        plataformaExterna: params.externa ? "TOTALPASS" : null,
        modalidade: {
          id: "modalidade-1",
          nome: "Jiu-Jitsu",
          valorRepasseProfessor: 50,
          turmas: [],
        },
      },
    ],
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.db.aluno.findMany.mockResolvedValue([aluno()])
  mocks.tx.$queryRaw.mockResolvedValue([])
  mocks.tx.aluno.findUnique.mockResolvedValue(aluno())
  mocks.tx.contratoPixAutomatico.findFirst.mockResolvedValue(null)
  mocks.tx.mensalidade.findUnique.mockResolvedValue(null)
  mocks.tx.mensalidade.create.mockImplementation(({ data }) => ({ id: "mensalidade-1", ...data }))
  mocks.criarNotificacao.mockResolvedValue({ id: "notificacao-1" })
})

describe("antecipação de mensalidade para o aviso de cinco dias", () => {
  it.each([
    { agora: "2026-11-26T11:00:00Z", competencia: "2026-12", vencimento: "2026-12-01" },
    { agora: "2026-12-28T01:00:00Z", competencia: "2027-01", vencimento: "2027-01-01" },
  ])("antecipa somente o vencimento D+5 na virada para $competencia", async ({
    agora,
    competencia,
    vencimento,
  }) => {
    expect(await gerarMensalidadesParaLembrete({ agora: new Date(agora) })).toEqual({
      criadas: 1,
      existentes: 0,
      puladas: [],
    })
    expect(mocks.tx.mensalidade.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        competencia,
        vencimento: new Date(`${vencimento}T12:00:00Z`),
      }),
    })
    expect(mocks.db.aluno.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ["ATIVO", "INADIMPLENTE"] },
          usuario: { ativo: true },
          vencimentoMesSeguinte: false,
        }),
      }),
    )
  })

  it("deixa a competência atual para a geração recorrente", async () => {
    expect(
      await gerarMensalidadesParaLembrete({ agora: new Date("2026-11-15T11:00:00Z") }),
    ).toEqual({
      criadas: 0,
      existentes: 0,
      puladas: [],
    })
    expect(mocks.db.aluno.findMany).not.toHaveBeenCalled()
    expect(mocks.db.$transaction).not.toHaveBeenCalled()
  })

  it("não antecipa outros vencimentos nem competência que vence no mês seguinte", async () => {
    mocks.db.aluno.findMany.mockResolvedValue([
      aluno({ dia: 2 }),
      aluno({ dia: 5 }),
      aluno({ dia: 10 }),
      aluno({ seguinte: true }),
    ])
    expect(
      await gerarMensalidadesParaLembrete({ agora: new Date("2026-11-26T11:00:00Z") }),
    ).toEqual({
      criadas: 0,
      existentes: 0,
      puladas: [],
    })
    expect(mocks.db.$transaction).not.toHaveBeenCalled()
  })

  it("reutiliza a mensalidade já existente sem gerar nova notificação", async () => {
    mocks.tx.mensalidade.findUnique.mockResolvedValue({ id: "mensalidade-existente" })
    expect(
      await gerarMensalidadesParaLembrete({ agora: new Date("2026-11-26T11:00:00Z") }),
    ).toEqual({
      criadas: 0,
      existentes: 1,
      puladas: [],
    })
    expect(mocks.tx.mensalidade.create).not.toHaveBeenCalled()
    expect(mocks.criarNotificacao).not.toHaveBeenCalled()
  })

  it("preserva o valor e vínculo de mensalidade familiar pela regra existente", async () => {
    mocks.tx.aluno.findUnique.mockResolvedValue(aluno({ familia: true }))
    await gerarMensalidadesParaLembrete({ agora: new Date("2026-11-26T11:00:00Z") })
    expect(mocks.tx.mensalidade.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        alunoId: "aluno-1",
        planoId: "plano-1",
        valor: 100,
        valorBase: 120,
        valorComDesconto: 100,
      }),
    })
  })

  it("não cria mensalidade para vínculo exclusivamente externo", async () => {
    mocks.tx.aluno.findUnique.mockResolvedValue(aluno({ externa: true }))
    const resultado = await gerarMensalidadesParaLembrete({
      agora: new Date("2026-11-26T11:00:00Z"),
    })
    expect(resultado.criadas).toBe(0)
    expect(resultado.puladas).toEqual([expect.objectContaining({ alunoId: "aluno-1" })])
    expect(mocks.tx.mensalidade.create).not.toHaveBeenCalled()
  })

  it("revalida matrícula operacional antes de criar a mensalidade", async () => {
    mocks.tx.aluno.findUnique.mockResolvedValue({ status: "TRANCADO" })
    const resultado = await gerarMensalidadesParaLembrete({
      agora: new Date("2026-11-26T11:00:00Z"),
    })
    expect(resultado.criadas).toBe(0)
    expect(resultado.puladas).toEqual([expect.objectContaining({ alunoId: "aluno-1" })])
    expect(mocks.tx.mensalidade.create).not.toHaveBeenCalled()
  })
})

describe("adiantamento pelo aluno", () => {
  const params = {
    alunoId: "aluno-1",
    autorId: "usuario-1",
    agora: new Date("2026-12-04T11:00:00Z"),
  }

  it.each([
    "2026-12",
    "2027-01",
    "2027-02",
  ])("prepara %s com valor e vencimento da competência", async (competencia) => {
    const resultado = await prepararMensalidadeAntecipada({ ...params, competencia })
    expect(resultado).toMatchObject({ ok: true, criada: true })
    expect(mocks.tx.mensalidade.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        alunoId: params.alunoId,
        competencia,
        vencimento: new Date(`${competencia}-01T12:00:00Z`),
        valorBase: 120,
        valorComDesconto: 100,
      }),
    })
    expect(mocks.registrarLog).toHaveBeenCalledWith(
      expect.objectContaining({ autorId: params.autorId, entidade: "Mensalidade" }),
      mocks.tx,
    )
    expect(mocks.criarNotificacao).not.toHaveBeenCalled()
  })

  it.each([
    "2026-11",
    "2027-03",
    "2027-1",
    "",
  ])("rejeita %s antes de acessar o banco", async (competencia) => {
    expect(await prepararMensalidadeAntecipada({ ...params, competencia })).toMatchObject({
      ok: false,
    })
    expect(mocks.db.$transaction).not.toHaveBeenCalled()
  })

  it("respeita a competência local na virada do ano", async () => {
    expect(
      await prepararMensalidadeAntecipada({
        ...params,
        agora: new Date("2027-01-01T02:59:59Z"),
        competencia: "2027-03",
      }),
    ).toMatchObject({ ok: false })
  })

  it("reutiliza a mensalidade canônica e seu valor registrado", async () => {
    const existente = { id: "mensalidade-existente", valor: 95, status: "EM_ABERTO" }
    mocks.tx.mensalidade.findUnique.mockResolvedValue(existente)
    expect(
      await prepararMensalidadeAntecipada({ ...params, competencia: "2027-01" }),
    ).toMatchObject({
      ok: true,
      criada: false,
      mensalidade: existente,
    })
    expect(mocks.tx.mensalidade.create).not.toHaveBeenCalled()
  })

  it("bloqueia Pix Automático mesmo se a preferência ainda disser mensal", async () => {
    mocks.tx.contratoPixAutomatico.findFirst.mockResolvedValue({ id: "contrato" })
    expect(
      await prepararMensalidadeAntecipada({ ...params, competencia: "2027-01" }),
    ).toMatchObject({
      ok: false,
      motivo: expect.stringContaining("Pix Automático"),
    })
    expect(mocks.tx.contratoPixAutomatico.findFirst).toHaveBeenCalledWith({
      where: {
        alunoId: params.alunoId,
        status: { in: ["CRIANDO", "PENDENTE_AUTORIZACAO", "ATIVO", "CANCELANDO"] },
      },
      select: { id: true },
    })
    expect(mocks.tx.mensalidade.create).not.toHaveBeenCalled()
  })

  it("não interfere na cobrança familiar", async () => {
    mocks.tx.aluno.findUnique.mockResolvedValue(aluno({ familia: true }))
    expect(
      await prepararMensalidadeAntecipada({ ...params, competencia: "2027-01" }),
    ).toMatchObject({ ok: false })
    expect(mocks.tx.mensalidade.create).not.toHaveBeenCalled()
  })
})
