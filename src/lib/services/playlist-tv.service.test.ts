import { beforeEach, describe, expect, it, vi } from "vitest"

const { tx, exigirPapel } = vi.hoisted(() => ({
  tx: {
    playlistTv: { findUnique: vi.fn(), createMany: vi.fn(), updateManyAndReturn: vi.fn() },
    professor: { findFirst: vi.fn() },
    logAuditoria: { create: vi.fn() },
  },
  exigirPapel: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: { ...tx, $transaction: (fn: (d: typeof tx) => unknown) => fn(tx) },
}))
vi.mock("@/lib/auth/dal", () => ({ exigirPapel }))

import { acaoConsultarPlaylistTv, acaoControlarPlaylistTv } from "@/app/actions/playlist-tv"
import { controlarPlaylistTv } from "./playlist-tv.service"

const professor = { id: "prof", papel: "PROFESSOR" } as const
const gestor = { id: "gestor", papel: "GESTOR" } as const
const playlistId = "PL_ABC-def123456"
const playlist = {
  playlistId,
  sessao: "abc",
  versao: 1,
  tocando: true,
  volume: 50,
  repetir: true,
  pulos: 0,
  reproducao: 0,
}
const registro = { id: "global", ...playlist }

describe("controle da playlist da TV", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    exigirPapel.mockResolvedValue(professor)
    tx.professor.findFirst.mockResolvedValue({ id: "professor" })
    tx.playlistTv.findUnique.mockResolvedValue(registro)
    tx.playlistTv.updateManyAndReturn.mockResolvedValue([registro])
  })

  it("exige um dos dois papéis nas ações, inclusive na leitura", async () => {
    exigirPapel.mockRejectedValue(new Error("Acesso negado"))
    await expect(acaoConsultarPlaylistTv()).rejects.toThrow("Acesso negado")
    await expect(acaoControlarPlaylistTv({ tipo: "remover" }, 1)).rejects.toThrow("Acesso negado")
    expect(exigirPapel.mock.calls).toEqual([
      ["PROFESSOR", "GESTOR"],
      ["PROFESSOR", "GESTOR"],
    ])
    expect(tx.playlistTv.findUnique).not.toHaveBeenCalled()
    expect(tx.playlistTv.updateManyAndReturn).not.toHaveBeenCalled()
  })

  it("impede professor inativo, aluno e secretaria de escreverem", async () => {
    tx.professor.findFirst.mockResolvedValue(null)
    for (const papel of ["PROFESSOR", "ALUNO", "SECRETARIA"] as const) {
      await expect(controlarPlaylistTv({ id: "x", papel }, { tipo: "tocar" }, 1)).rejects.toThrow(
        "Acesso negado",
      )
    }
    expect(tx.playlistTv.updateManyAndReturn).not.toHaveBeenCalled()
  })

  it.each([
    "www.youtube.com/playlist?",
    "music.youtube.com/playlist?",
    "m.youtube.com/watch?v=abc&",
    "youtu.be/abc?",
  ])("aceita %s e descarta parâmetros de compartilhamento", async (host) => {
    const url = `https://${host}list=${playlistId}&si=sigilo`
    const resultado = await acaoControlarPlaylistTv({ tipo: "definir", url }, null)
    expect(resultado).toEqual({ playlist })
    expect(tx.playlistTv.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: "global", playlistId: null },
      data: {
        versao: { increment: 1 },
        sessao: expect.any(String),
        playlistId,
        tocando: true,
        pulos: 0,
        reproducao: 0,
      },
    })
    expect(tx.logAuditoria.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ autorId: professor.id, entidade: "PlaylistTv" }),
    })
    expect(JSON.stringify(tx.playlistTv.updateManyAndReturn.mock.calls)).not.toContain("sigilo")
    expect(JSON.stringify(tx.logAuditoria.create.mock.calls)).not.toContain(playlistId)
    expect(JSON.stringify(tx.logAuditoria.create.mock.calls)).not.toContain("sigilo")
  })

  it.each([
    "https://www.youtube.com/watch?v=abc",
    "https://youtube.com.invalido/playlist?list=PL123456789",
    "https://invalido@youtube.com/playlist?list=PL123456789",
    "https://youtube.com/playlist?list=PL123456789&list=PL123456789",
    "https://youtube.com/playlist?list=PL123456789%26teste",
    "javascript:alert(1)",
  ])("rejeita link inválido %s e preserva a playlist vigente", async (url) => {
    expect(await acaoControlarPlaylistTv({ tipo: "definir", url }, 1)).toEqual({
      playlist,
      erro: expect.stringContaining("link"),
    })
    expect(tx.playlistTv.updateManyAndReturn).not.toHaveBeenCalled()
    expect(tx.logAuditoria.create).not.toHaveBeenCalled()
  })

  it.each([
    [{ tipo: "proxima" }, { pulos: { increment: 1 } }],
    [{ tipo: "anterior" }, { pulos: { increment: -1 } }],
    [{ tipo: "tocar" }, { tocando: true, reproducao: { increment: 1 } }],
    [{ tipo: "pausar" }, { tocando: false, reproducao: { increment: 1 } }],
    [{ tipo: "volume", volume: 0 }, { volume: 0 }],
    [{ tipo: "volume", volume: 100 }, { volume: 100 }],
    [{ tipo: "repetir", repetir: false }, { repetir: false }],
  ])("gestor envia %o apenas na versão que viu", async (comando, campos) => {
    await controlarPlaylistTv(gestor, comando, 1)
    expect(tx.playlistTv.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: "global", versao: 1, playlistId: { not: null } },
      data: { ...campos, versao: { increment: 1 } },
    })
    expect(tx.logAuditoria.create).toHaveBeenCalledOnce()
  })

  it("refaz a leitura depois de conflito sem auditar operação rejeitada", async () => {
    tx.playlistTv.updateManyAndReturn.mockResolvedValue([])
    tx.playlistTv.findUnique.mockResolvedValue({ ...registro, versao: 2 })
    expect(await acaoControlarPlaylistTv({ tipo: "remover" }, 1)).toEqual({
      playlist: { ...playlist, versao: 2 },
      erro: expect.stringContaining("mudou"),
    })
    expect(tx.logAuditoria.create).not.toHaveBeenCalled()
  })

  it("remover conserva versão e oculta os controles", async () => {
    const removido = { ...registro, playlistId: null, versao: 2 }
    tx.playlistTv.updateManyAndReturn.mockResolvedValue([removido])
    tx.playlistTv.findUnique.mockResolvedValue(removido)
    expect(await acaoControlarPlaylistTv({ tipo: "remover" }, 1)).toEqual({ playlist: null })
    expect(await acaoConsultarPlaylistTv()).toBeNull()
    expect(tx.playlistTv.updateManyAndReturn.mock.calls[0][0].data).toMatchObject({
      playlistId: null,
      tocando: false,
      versao: { increment: 1 },
    })
  })

  it.each([-1, 101, 3.5, "75"])("rejeita volume %s", async (volume) => {
    await expect(controlarPlaylistTv(gestor, { tipo: "volume", volume }, 1)).rejects.toThrow()
    expect(tx.playlistTv.updateManyAndReturn).not.toHaveBeenCalled()
  })
})
