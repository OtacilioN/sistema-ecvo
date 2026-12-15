import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  usuario: vi.fn(),
  aluno: vi.fn(),
  pedido: vi.fn(),
  senha: vi.fn(),
  criarSessao: vi.fn(),
  trancar: vi.fn(),
  trancarInadimplentes: vi.fn(),
}))
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
}))
vi.mock("@/lib/auth/dal", () => ({
  HOME_POR_PAPEL: {
    ALUNO: "/aluno",
    GESTOR: "/gestao",
    PROFESSOR: "/professor",
    SECRETARIA: "/gestao",
  },
  ROTA_REATIVACAO_MATRICULA: "/reativar-matricula",
  exigirPapel: vi.fn(),
  getUsuarioAtual: vi.fn(),
}))
vi.mock("@/lib/auth/senha", () => ({ verificarSenha: mocks.senha }))
vi.mock("@/lib/auth/session", () => ({ criarSessao: mocks.criarSessao, destruirSessao: vi.fn() }))
vi.mock("@/lib/services/usuario.service", () => ({
  alterarSenhaPropria: vi.fn(),
  atualizarFotoUsuario: vi.fn(),
  redefinirSenhaUsuario: vi.fn(),
}))
vi.mock("@/lib/services/matricula-trancada.service", () => ({
  trancarAvulsosExpirados: mocks.trancar,
}))
vi.mock("@/lib/services/trancamento-inadimplencia.service", () => ({
  trancarAlunosInadimplentes: mocks.trancarInadimplentes,
}))
vi.mock("@/lib/db", () => ({
  db: {
    usuario: { findUnique: mocks.usuario },
    aluno: { findUnique: mocks.aluno },
    solicitacaoMatricula: { findFirst: mocks.pedido },
  },
}))

import { credenciaisDeMatriculaAguardandoProfessor } from "@/lib/auth/matricula-pendente"
import { entrar } from "./auth"

const usuario = {
  id: "usuario-1",
  ativo: true,
  papel: "ALUNO",
  nome: "Aluno",
  senhaHash: "hash",
  aluno: { id: "aluno-1", status: "ATIVO" },
}
const dados = () => {
  const form = new FormData()
  form.set("email", "aluno@example.com")
  form.set("senha", "senha-teste")
  return form
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.usuario.mockImplementation(async () => ({ ...usuario, aluno: { ...usuario.aluno } }))
  mocks.aluno.mockResolvedValue({ status: "TRANCADO" })
  mocks.pedido.mockResolvedValue(null)
  mocks.senha.mockResolvedValue(true)
  mocks.trancar.mockResolvedValue({ trancados: 1 })
  mocks.trancarInadimplentes.mockResolvedValue({ trancados: 0 })
})

describe("login de aluno avulso vencido", () => {
  it("autentica, sincroniza o vencimento e encaminha ao pagamento sem abrir a área normal", async () => {
    await expect(entrar(undefined, dados())).rejects.toThrow("redirect:/reativar-matricula")
    expect(mocks.trancar).toHaveBeenCalledWith({ alunoId: "aluno-1" })
    expect(mocks.criarSessao).toHaveBeenCalledWith({
      sub: usuario.id,
      papel: "ALUNO",
      nome: usuario.nome,
    })
  })
  it("senha incorreta não tranca conta nem cria sessão", async () => {
    mocks.senha.mockResolvedValue(false)
    expect(await entrar(undefined, dados())).toEqual({ erro: "E-mail ou senha incorretos." })
    expect(mocks.trancar).not.toHaveBeenCalled()
    expect(mocks.trancarInadimplentes).not.toHaveBeenCalled()
    expect(mocks.criarSessao).not.toHaveBeenCalled()
  })
  it("tranca por inadimplência após validar a senha e encaminha à reativação", async () => {
    mocks.aluno.mockResolvedValue({ status: "ATIVO" })
    mocks.trancarInadimplentes.mockImplementation(async () => {
      mocks.aluno.mockResolvedValue({ status: "TRANCADO" })
      return { trancados: 1 }
    })

    await expect(entrar(undefined, dados())).rejects.toThrow("redirect:/reativar-matricula")
    expect(mocks.trancarInadimplentes).toHaveBeenCalledWith({ alunoId: "aluno-1" })
    expect(mocks.senha.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.trancarInadimplentes.mock.invocationCallOrder[0],
    )
    expect(mocks.criarSessao).toHaveBeenCalledOnce()
  })
  it("não executa trancamento por inadimplência no login do professor", async () => {
    mocks.usuario.mockResolvedValue({ ...usuario, papel: "PROFESSOR", aluno: null })

    await expect(entrar(undefined, dados())).rejects.toThrow("redirect:/professor")
    expect(mocks.trancarInadimplentes).not.toHaveBeenCalled()
    expect(mocks.aluno).not.toHaveBeenCalled()
  })
  it("aluno operacional continua entrando normalmente", async () => {
    mocks.aluno.mockResolvedValue({ status: "ATIVO" })
    await expect(entrar(undefined, dados())).rejects.toThrow("redirect:/aluno")
  })
  it("aluno cancelado permanece bloqueado sem acesso à reativação", async () => {
    mocks.usuario.mockResolvedValue({ ...usuario, aluno: { id: "aluno-1", status: "CANCELADO" } })
    expect(await entrar(undefined, dados())).toEqual({
      erro: "Matrícula cancelada. Procure a gestão.",
    })
    expect(mocks.criarSessao).not.toHaveBeenCalled()
    expect(mocks.trancarInadimplentes).not.toHaveBeenCalled()
  })
})

describe("login vindo da chamada por QR", () => {
  it.each([
    "GESTOR",
    "PROFESSOR",
  ])("leva %s à chamada por foto da aula selecionada", async (papel) => {
    mocks.usuario.mockResolvedValue({ ...usuario, papel, aluno: null })
    const form = dados()
    form.set("aulaChamadaFoto", "aula-selecionada")

    await expect(entrar(undefined, form)).rejects.toThrow(
      "redirect:/gestao/checkin?aulaId=aula-selecionada#chamada-por-foto",
    )
    expect(mocks.criarSessao).toHaveBeenCalledOnce()
  })

  it("encaminha a Secretaria para a área de gestão", async () => {
    mocks.usuario.mockResolvedValue({ ...usuario, papel: "SECRETARIA", aluno: null })
    const form = dados()
    form.set("aulaChamadaFoto", "aula-selecionada")

    await expect(entrar(undefined, form)).rejects.toThrow(/^redirect:\/gestao$/)
  })
})

describe("login de matrícula Wellhub ou TotalPass pendente", () => {
  beforeEach(() => {
    mocks.usuario.mockResolvedValue(null)
  })

  it("informa aprovação pendente com a senha do cadastro, sem criar sessão", async () => {
    mocks.pedido.mockResolvedValue({ senhaHash: "hash-do-pedido" })
    expect(await entrar(undefined, dados())).toEqual({
      aviso: "Sua conta já foi criada e está aguardando a aprovação do professor.",
    })
    expect(mocks.pedido).toHaveBeenCalledWith({
      where: {
        email: "aluno@example.com",
        status: "PENDENTE",
        tipoPagamento: { in: ["WELLHUB", "TOTALPASS"] },
        alunoId: null,
      },
      select: { senhaHash: true },
    })
    expect(mocks.senha).toHaveBeenCalledWith("senha-teste", "hash-do-pedido")
    expect(mocks.criarSessao).not.toHaveBeenCalled()
  })

  it("não revela pendência se a senha estiver errada", async () => {
    mocks.pedido.mockResolvedValue({ senhaHash: "hash-do-pedido" })
    mocks.senha.mockResolvedValue(false)
    expect(await entrar(undefined, dados())).toEqual({ erro: "E-mail ou senha incorretos." })
    expect(mocks.criarSessao).not.toHaveBeenCalled()
  })

  it("mantém a mensagem genérica quando não há um pedido elegível", async () => {
    expect(await entrar(undefined, dados())).toEqual({ erro: "E-mail ou senha incorretos." })
    expect(mocks.senha).toHaveBeenCalledOnce()
    expect(mocks.criarSessao).not.toHaveBeenCalled()
  })

  it("não substitui o comportamento de uma conta já criada e inativa", async () => {
    mocks.usuario.mockResolvedValue({ ...usuario, ativo: false })
    expect(await entrar(undefined, dados())).toEqual({ erro: "E-mail ou senha incorretos." })
    expect(mocks.pedido).not.toHaveBeenCalled()
    expect(mocks.criarSessao).not.toHaveBeenCalled()
  })
})

it("na nova tentativa de cadastro, não revela pendência se CPF e e-mail não correspondem", async () => {
  mocks.pedido.mockResolvedValue(null)
  expect(
    await credenciaisDeMatriculaAguardandoProfessor({
      email: "aluno@example.com",
      cpf: "52998224725",
      senha: "senha-teste",
    }),
  ).toBe(false)
  expect(mocks.pedido).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ email: "aluno@example.com", cpf: "52998224725" }),
    }),
  )
})
