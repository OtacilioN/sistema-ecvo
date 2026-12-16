import { beforeEach, describe, expect, it, vi } from "vitest"
import { versaoStatusPix } from "@/lib/financeiro/status-pix"
import { POST } from "./route"

const mocks = vi.hoisted(() => ({
  sessao: vi.fn(),
  matricula: vi.fn(),
  familia: vi.fn(),
  aluno: vi.fn(),
  acesso: vi.fn(),
}))

vi.mock("@/lib/auth/api", () => ({ obterUsuarioAtualApi: mocks.sessao }))
vi.mock("@/lib/services/pagamento-matricula.service", () => ({
  obterConversaoAulaAvulsa: mocks.acesso,
}))
vi.mock("@/lib/db", () => ({
  db: {
    solicitacaoMatricula: { findUnique: mocks.matricula },
    matriculaFamilia: { findUnique: mocks.familia },
    aluno: { findUnique: mocks.aluno },
  },
}))

function consultar(body: object) {
  return POST(
    new Request("http://localhost/api/pagamentos/status", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  )
}

function cobranca(status = "PENDENTE", qrCodeExpiraEm = new Date(Date.now() + 60_000)) {
  return {
    status,
    statusAsaas: "PENDING",
    pixCopiaECola: "PIX de teste",
    qrCodeExpiraEm,
    atualizadoEm: new Date("2026-11-23T03:00:00Z"),
  }
}

beforeEach(() => vi.resetAllMocks())

describe("consulta leve de status do Pix", () => {
  it("exige token nas matrículas e não consulta o banco para entradas inválidas", async () => {
    expect((await consultar({ tipo: "matricula", versao: "versao" })).status).toBe(400)
    expect(mocks.matricula).not.toHaveBeenCalled()
  })

  it("responde só se a matrícula individual mudou, com resposta privada e sem cache", async () => {
    const pendente = cobranca()
    const consulta = {
      tipo: "matricula",
      token: "token-individual",
      versao: versaoStatusPix("PENDENTE", pendente, true),
    }
    mocks.matricula.mockResolvedValueOnce({ status: "PENDENTE", cobrancasAsaas: [pendente] })
    mocks.matricula.mockResolvedValueOnce({
      status: "APROVADA",
      cobrancasAsaas: [cobranca("RECEBIDA")],
    })

    const resposta = await consultar(consulta)

    expect(resposta.headers.get("Cache-Control")).toBe("private, no-store")
    expect(await resposta.json()).toEqual({ atualizar: false })
    expect(await (await consultar(consulta)).json()).toEqual({ atualizar: true })
    expect(mocks.matricula.mock.calls[0][0].where).toMatchObject({
      tokenAcompanhamento: "token-individual",
      matriculaFamiliaId: null,
      planoId: { not: null },
    })
    expect(mocks.matricula.mock.calls[0][0].select.cobrancasAsaas.where).toEqual({
      acessoAulaAvulsaId: null,
    })
    expect(mocks.sessao).not.toHaveBeenCalled()
  })

  it("detecta a expiração do QR sem exigir uma atualização na cobrança", async () => {
    const expirada = cobranca("PENDENTE", new Date("2026-11-23T03:00:00Z"))
    mocks.matricula.mockResolvedValue({ status: "PENDENTE", cobrancasAsaas: [expirada] })

    const resposta = await consultar({
      tipo: "matricula",
      token: "token-individual",
      versao: versaoStatusPix("PENDENTE", expirada, true),
    })

    expect(await resposta.json()).toEqual({ atualizar: true })
  })

  it("detecta a aprovação da última pessoa quando o Pix da família já foi recebido", async () => {
    const recebida = cobranca("RECEBIDA")
    mocks.familia.mockResolvedValue({
      titularSolicitacaoId: "titular",
      titularSolicitacao: { planoId: "plano", cobrancasAsaas: [recebida] },
      pessoas: [
        { id: "titular", status: "APROVADA" },
        { id: "dependente", status: "APROVADA" },
      ],
    })

    const resposta = await consultar({
      tipo: "familia",
      token: "token-familia",
      versao: versaoStatusPix(false, recebida, false),
    })

    expect(await resposta.json()).toEqual({ atualizar: true })
    expect(mocks.familia.mock.calls[0][0].where).toEqual({ tokenAcompanhamento: "token-familia" })
  })

  it("protege as consultas de aluno mesmo quando a requisição informa outro aluno", async () => {
    mocks.sessao.mockResolvedValue({ id: "gestor", papel: "GESTOR" })
    const resposta = await consultar({
      tipo: "reativacao",
      alunoId: "outro-aluno",
      qrExpiraEmMs: Date.now() + 60_000,
    })
    expect(resposta.status).toBe(401)
    expect(mocks.aluno).not.toHaveBeenCalled()
  })

  it("consulta a reativação somente para a conta autenticada", async () => {
    const consulta = { tipo: "reativacao", qrExpiraEmMs: Date.now() + 60_000 }
    mocks.sessao.mockResolvedValue({ id: "usuario", papel: "ALUNO" })
    mocks.aluno
      .mockResolvedValueOnce({ id: "aluno", status: "TRANCADO" })
      .mockResolvedValueOnce({ id: "aluno", status: "ATIVO" })

    expect(await (await consultar(consulta)).json()).toEqual({ atualizar: false })
    expect(await (await consultar(consulta)).json()).toEqual({ atualizar: true })
    expect(mocks.sessao).toHaveBeenCalledWith({ somenteLeitura: true })
    expect(mocks.aluno.mock.calls[0][0].where).toEqual({ usuarioId: "usuario" })
  })

  it("recarrega o financeiro quando a conversão encerra o acesso avulso", async () => {
    mocks.sessao.mockResolvedValue({ id: "usuario", papel: "ALUNO" })
    mocks.aluno.mockResolvedValue({ id: "aluno", status: "ATIVO", tipo: "INTERNO" })

    const resposta = await consultar({ tipo: "complemento", versao: "versao anterior" })

    expect(await resposta.json()).toEqual({ atualizar: true })
    expect(mocks.acesso).not.toHaveBeenCalled()
  })
})
