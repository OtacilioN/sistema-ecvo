import { SignJWT } from "jose"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/db", () => ({ db: { solicitacaoMatricula: { findUnique } } }))

import {
  consultarRetomadaMatricula,
  solicitarRetomadaMatricula,
} from "./retomada-matricula.service"

const AGORA = new Date("2026-12-08T14:01:00Z")
const EMAIL = "aluna@example.com"
const PEDIDO = {
  id: "pedido-teste",
  email: EMAIL,
  status: "PENDENTE",
  tipoPagamento: "MENSALISTA",
  tokenAcompanhamento: "pagamento-teste",
  matriculaFamiliaId: null,
  titularDaFamilia: null,
}

function emailEnviado(indice = 0) {
  return JSON.parse(String(vi.mocked(fetch).mock.calls[indice][1]?.body))
}

async function tokenEnviado() {
  await solicitarRetomadaMatricula(EMAIL, AGORA)
  const link = String(emailEnviado().text).trim().split("\n").at(-1)!
  return new URL(link).searchParams.get("token")!
}

beforeEach(() => {
  findUnique.mockReset().mockResolvedValue(PEDIDO)
  vi.stubEnv("SESSION_SECRET", "segredo-apenas-dos-testes")
  vi.stubEnv("RESEND_API_KEY", "chave-ficticia")
  vi.stubEnv("EMAIL_REMETENTE", "contato@example.com")
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://ecvo.example.com")
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("retomada de matrícula por e-mail", () => {
  it("retoma o pagamento existente sem emitir cobrança nem expor seu token no e-mail", async () => {
    const token = await tokenEnviado()
    expect(emailEnviado().to).toEqual([EMAIL])
    expect(emailEnviado().text).not.toContain(PEDIDO.tokenAcompanhamento)
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { email: EMAIL } }))
    expect(await consultarRetomadaMatricula(token, AGORA)).toEqual({
      status: "PIX",
      caminho: "/matricula/pagamento/pagamento-teste",
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("envia o mesmo conteúdo e chave de idempotência no mesmo intervalo", async () => {
    await tokenEnviado()
    await solicitarRetomadaMatricula(EMAIL, new Date(AGORA.getTime() + 60000))
    expect(emailEnviado(0)).toEqual(emailEnviado(1))
    const chamadas = vi.mocked(fetch).mock.calls
    expect(chamadas[0][1]?.headers).toEqual(chamadas[1][1]?.headers)
    expect(chamadas[0][1]?.headers).toMatchObject({
      "Idempotency-Key": expect.stringContaining("ecvo-retomada-"),
    })
  })

  it("rejeita link expirado, adulterado ou assinado para o token de sessão sem consultar o banco", async () => {
    const token = await tokenEnviado()
    const outro = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(PEDIDO.id)
      .setExpirationTime(Math.floor(AGORA.getTime() / 1000) + 3600)
      .sign(new TextEncoder().encode("segredo-apenas-dos-testes"))
    findUnique.mockClear()
    expect(
      await consultarRetomadaMatricula(token, new Date(AGORA.getTime() + 76 * 60000)),
    ).toBeNull()
    expect(await consultarRetomadaMatricula(token.slice(0, -2), AGORA)).toBeNull()
    expect(await consultarRetomadaMatricula(outro, AGORA)).toBeNull()
    expect(findUnique).not.toHaveBeenCalled()
  })

  it.each([
    null,
    { ...PEDIDO, status: "APROVADA" },
    { ...PEDIDO, status: "REJEITADA" },
    { ...PEDIDO, matriculaFamiliaId: "familia-teste" },
  ])("não envia e-mail para pedido inelegível", async (pedido) => {
    findUnique.mockResolvedValue(pedido)
    await solicitarRetomadaMatricula(EMAIL, AGORA)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("limita o acesso ao PIX da família ao titular", async () => {
    findUnique.mockResolvedValue({
      ...PEDIDO,
      matriculaFamiliaId: "familia-teste",
      titularDaFamilia: { tokenAcompanhamento: "token-familia" },
    })
    const token = await tokenEnviado()
    expect(await consultarRetomadaMatricula(token, AGORA)).toEqual({
      status: "PIX",
      caminho: "/matricula/familia/pagamento/token-familia",
    })
    findUnique.mockResolvedValue({ ...PEDIDO, matriculaFamiliaId: "familia-teste" })
    expect(await consultarRetomadaMatricula(token, AGORA)).toBeNull()
  })

  it("mostra análise de benefício, sem oferecer PIX", async () => {
    const token = await tokenEnviado()
    findUnique.mockResolvedValue({ ...PEDIDO, tipoPagamento: "WELLHUB" })
    expect(await consultarRetomadaMatricula(token, AGORA)).toEqual({ status: "EM_ANALISE" })
  })

  it("não encaminha ao PIX de uma aula que já passou ou foi cancelada", async () => {
    const token = await tokenEnviado()
    findUnique.mockResolvedValue({
      ...PEDIDO,
      tipoPagamento: "AULA_AVULSA",
      aulaAvulsa: { inicio: AGORA, cancelada: false },
    })
    expect(await consultarRetomadaMatricula(token, AGORA)).toEqual({ status: "AULA_INDISPONIVEL" })
    findUnique.mockResolvedValue({
      ...PEDIDO,
      tipoPagamento: "AULA_AVULSA",
      aulaAvulsa: { inicio: new Date(AGORA.getTime() + 60000), cancelada: true },
    })
    expect(await consultarRetomadaMatricula(token, AGORA)).toEqual({ status: "AULA_INDISPONIVEL" })
    findUnique.mockResolvedValue({
      ...PEDIDO,
      tipoPagamento: "AULA_AVULSA",
      aulaAvulsa: { inicio: new Date(AGORA.getTime() + 60000), cancelada: false },
    })
    expect(await consultarRetomadaMatricula(token, AGORA)).toMatchObject({ status: "PIX" })
  })
})
