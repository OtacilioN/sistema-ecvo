import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  conectarTv: vi.fn(),
  tvAutorizada: vi.fn(),
  carregarPainelTv: vi.fn(),
  obterPlaylistTv: vi.fn(),
}))
vi.mock("@/lib/services/playlist-tv.service", () => mocks)
vi.mock("@/lib/services/pareamento-tv.service", () => mocks)
vi.mock("@/lib/services/painel-tv.service", () => mocks)

import { GET, POST } from "./route"

const url = "https://ecvo.test/api/tv"

describe("acesso exclusivo da TV", () => {
  beforeEach(() => vi.resetAllMocks())
  it("sincroniza apenas o controle em uma TV autorizada", async () => {
    const req = new NextRequest(`${url}?controle`, { headers: { cookie: "ecvo_tv=tv" } })
    expect((await GET(req)).status).toBe(401)
    expect(mocks.obterPlaylistTv).not.toHaveBeenCalled()
    mocks.tvAutorizada.mockResolvedValue(true)
    mocks.obterPlaylistTv.mockResolvedValue({ volume: 45 })
    const res = await GET(req)
    expect(res.headers.get("Cache-Control")).toContain("no-store")
    expect(await res.json()).toEqual({ playlist: { volume: 45 } })
    expect(mocks.carregarPainelTv).not.toHaveBeenCalled()
  })
  it("nem a sessão do usuário nem um token revogado dão acesso à lista", async () => {
    mocks.tvAutorizada.mockResolvedValue(false)
    for (const cookie of ["ecvo_sessao=usuario", "ecvo_tv=revogado"]) {
      const res = await GET(new NextRequest(url, { headers: { cookie } }))
      expect(res.status).toBe(401)
      expect(res.headers.get("Cache-Control")).toContain("no-store")
    }
    expect(mocks.carregarPainelTv).not.toHaveBeenCalled()
  })
  it("avalia o dispositivo em cada leitura e nunca armazena a resposta em cache", async () => {
    mocks.tvAutorizada.mockResolvedValue(true)
    mocks.carregarPainelTv.mockResolvedValue({ aulas: [] })
    mocks.obterPlaylistTv.mockResolvedValue(null)
    const res = await GET(new NextRequest(url, { headers: { cookie: "ecvo_tv=tv" } }))
    expect(mocks.tvAutorizada).toHaveBeenCalledWith("tv")
    expect(res.headers.get("Cache-Control")).toContain("no-store")
    expect(await res.json()).toEqual({ aulas: [], playlist: null })
  })
  it("recusa códigos malformados antes de acessar o serviço", async () => {
    const res = await POST(
      new NextRequest(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"codigo":"12"}',
      }),
    )
    expect(res.status).toBe(403)
    expect(mocks.conectarTv).not.toHaveBeenCalled()
  })
  it("pareia com cookie httpOnly restrito e sem retornar a credencial no JSON", async () => {
    mocks.conectarTv.mockResolvedValue("credencial")
    const res = await POST(
      new NextRequest(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"codigo":"00123456"}',
      }),
    )
    expect(mocks.conectarTv).toHaveBeenCalledWith("00123456")
    expect(res.headers.get("set-cookie")).toMatch(
      /ecvo_tv=credencial; Path=\/api\/tv;.*HttpOnly;.*SameSite=strict/i,
    )
    expect(await res.json()).toEqual({ ok: true })
  })
})
