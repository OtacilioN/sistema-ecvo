import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  tx: {
    avisoTv: { upsert: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
    logAuditoria: { create: vi.fn() },
  },
  exigirPapel: vi.fn(),
  revalidatePath: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: { ...mocks.tx, $transaction: (fn: (tx: typeof mocks.tx) => unknown) => fn(mocks.tx) },
}))
vi.mock("@/lib/auth/dal", () => ({ exigirPapel: mocks.exigirPapel }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }))

import { acaoRetirarAvisoTv, acaoSalvarAvisoTv } from "@/app/actions/avisos-tv"
import { listarAvisosTv, retirarAvisoTv, salvarAvisoTv } from "./avisos-tv.service"

const professor = { id: "prof", papel: "PROFESSOR" } as const
const gestor = { id: "gestor", papel: "GESTOR" } as const
const agora = new Date("2026-12-29T01:00:00Z")
const versao = { id: "aviso", atualizadoEm: agora.toISOString() }
const { tx } = mocks

describe("avisos da TV", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(agora)
    mocks.exigirPapel.mockResolvedValue(professor)
    tx.avisoTv.upsert.mockResolvedValue({ id: versao.id })
  })
  afterEach(() => vi.useRealTimers())

  it("consulta apenas texto e vencimento de avisos ativos e de autores autorizados", async () => {
    await listarAvisosTv(agora)
    expect(tx.avisoTv.findMany).toHaveBeenCalledWith({
      where: {
        expiraEm: { gt: agora },
        autor: {
          ativo: true,
          OR: [{ papel: "GESTOR" }, { papel: "PROFESSOR", professor: { ativo: true } }],
        },
      },
      orderBy: [{ atualizadoEm: "desc" }, { id: "asc" }],
      select: { texto: true, expiraEm: true },
    })
  })

  it("publica ou substitui só o aviso do autor da sessão até a meia-noite da academia", async () => {
    const form = new FormData()
    form.set("autorId", gestor.id)
    form.set("texto", "  Traga   seu\nkimono.  ")
    form.set("validade", "hoje")
    expect(await acaoSalvarAvisoTv("", form)).toBe("")
    const dados = { texto: "Traga seu kimono.", expiraEm: new Date("2026-12-29T03:00:00Z") }
    expect(tx.avisoTv.upsert).toHaveBeenCalledWith({
      where: { autorId: professor.id },
      create: { autorId: professor.id, ...dados },
      update: dados,
      select: { id: true },
    })
    expect(tx.logAuditoria.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        autorId: professor.id,
        entidadeId: versao.id,
        valorNovo: { operacao: "PUBLICAR", expiraEm: dados.expiraEm.toISOString() },
      }),
    })
    expect(JSON.stringify(tx.logAuditoria.create.mock.calls)).not.toContain("kimono")
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/professor/tv")
  })

  it("permite 140 caracteres por 7 dias", async () => {
    await salvarAvisoTv(gestor, { texto: "a".repeat(140), validade: "semana" })
    expect(tx.avisoTv.upsert.mock.calls[0][0].update.expiraEm).toEqual(
      new Date("2027-01-05T01:00:00Z"),
    )
  })

  it.each([
    ["   ", "hoje"],
    ["a".repeat(141), "hoje"],
    ["Mensagem", "sempre"],
  ])("rejeita publicação inválida", async (texto, validade) => {
    await expect(salvarAvisoTv(professor, { texto, validade })).rejects.toThrow()
    expect(tx.avisoTv.upsert).not.toHaveBeenCalled()
  })

  it("impede professor de remover outro aviso mesmo com papel informado no formulário", async () => {
    tx.avisoTv.deleteMany.mockResolvedValue({ count: 0 })
    const form = new FormData()
    form.set("papel", gestor.papel)
    form.set("id", versao.id)
    form.set("atualizadoEm", versao.atualizadoEm)
    expect(await acaoRetirarAvisoTv("", form)).not.toBe("")
    expect(tx.avisoTv.deleteMany).toHaveBeenCalledWith({
      where: { ...versao, autorId: professor.id },
    })
    expect(tx.logAuditoria.create).not.toHaveBeenCalled()
  })

  it("permite ao gestor retirar qualquer aviso na versão exibida e audita a retirada", async () => {
    tx.avisoTv.deleteMany.mockResolvedValue({ count: 1 })
    expect(await retirarAvisoTv(gestor, versao)).toBe(true)
    expect(tx.avisoTv.deleteMany).toHaveBeenCalledWith({ where: versao })
    expect(tx.logAuditoria.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        autorId: gestor.id,
        entidadeId: versao.id,
        valorNovo: { operacao: "RETIRAR" },
      }),
    })
  })

  it.each([
    acaoSalvarAvisoTv,
    acaoRetirarAvisoTv,
  ])("exige sessão autorizada antes de tratar dados", async (acao) => {
    mocks.exigirPapel.mockRejectedValue(new Error("Acesso negado"))
    await expect(acao("", new FormData())).rejects.toThrow("Acesso negado")
    expect(mocks.exigirPapel).toHaveBeenCalledWith("PROFESSOR", "GESTOR")
  })
})
