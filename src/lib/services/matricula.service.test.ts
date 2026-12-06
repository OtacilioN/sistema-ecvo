import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    modalidade: { findMany: vi.fn() },
    aula: { findFirst: vi.fn(), findUnique: vi.fn() },
    plano: { findFirst: vi.fn() },
    solicitacaoMatricula: {
      create: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    usuario: { create: vi.fn(), findMany: vi.fn() },
    clienteAsaas: { create: vi.fn() },
    cobrancaAsaas: { create: vi.fn() },
    mensalidade: { update: vi.fn() },
    cobrancaMatriculaAsaas: { update: vi.fn(), findUnique: vi.fn() },
    matriculaFamilia: { findUnique: vi.fn() },
    splitPagamentoAsaas: { updateMany: vi.fn() },
    acessoAulaAvulsa: { create: vi.fn() },
    comparecimento: { findMany: vi.fn(), create: vi.fn() },
    checkin: { findMany: vi.fn() },
  }
  const db = {
    usuario: { findUnique: vi.fn() },
    aluno: { findUnique: vi.fn() },
    solicitacaoMatricula: { findMany: vi.fn(), findFirst: vi.fn() },
    $transaction: vi.fn(async (callback: (cliente: typeof tx) => unknown) => callback(tx)),
  }
  return {
    db,
    tx,
    gerarHashSenha: vi.fn(),
    registrarLog: vi.fn(),
    registrarMensalidadeInicialPagaAsaas: vi.fn(),
    criarNotificacao: vi.fn(),
    enviarPushParaNotificacoes: vi.fn(),
  }
})

vi.mock("@/lib/db", () => ({ db: mocks.db }))
vi.mock("@/lib/auth/senha", () => ({ gerarHashSenha: mocks.gerarHashSenha }))
vi.mock("@/lib/services/auditoria.service", () => ({ registrarLog: mocks.registrarLog }))
vi.mock("@/lib/services/financeiro.service", () => ({
  registrarMensalidadeInicialPagaAsaas: mocks.registrarMensalidadeInicialPagaAsaas,
}))
vi.mock("@/lib/services/notificacao.service", () => ({
  criarNotificacao: mocks.criarNotificacao,
  enviarPushParaNotificacoes: mocks.enviarPushParaNotificacoes,
}))

import {
  aprovarMatricula,
  aprovarMatriculaFamilia,
  listarMatriculasPendentes,
  rejeitarMatricula,
  solicitarMatricula,
} from "./matricula.service"

const dadosBase = {
  nome: "Aluno Parceiro",
  email: "aluno@exemplo.com",
  senha: "123456",
  confirmarSenha: "123456",
  cpf: "52998224725",
  telefone: null,
  dataNascimento: null,
  endereco: null,
  contatoEmergencia: null,
  restricoesMedicas: null,
  modalidadeIds: ["modalidade-1"],
  aceiteDados: "on" as const,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.db.usuario.findUnique.mockResolvedValue(null)
  mocks.db.aluno.findUnique.mockResolvedValue(null)
  mocks.db.solicitacaoMatricula.findFirst.mockResolvedValue(null)
  mocks.gerarHashSenha.mockResolvedValue("senha-hash")
  mocks.tx.modalidade.findMany.mockResolvedValue([{ id: "modalidade-1", nome: "Jiu-Jitsu" }])
  mocks.tx.solicitacaoMatricula.create.mockImplementation(({ data }) => ({
    id: "solicitacao-1",
    tokenAcompanhamento: "token-acompanhamento",
    ...data,
  }))
  mocks.tx.solicitacaoMatricula.updateMany.mockResolvedValue({ count: 1 })
  mocks.tx.comparecimento.findMany.mockResolvedValue([])
  mocks.tx.checkin.findMany.mockResolvedValue([])
  mocks.tx.usuario.create.mockResolvedValue({
    id: "usuario-1",
    aluno: { id: "aluno-1" },
  })
  mocks.tx.usuario.findMany.mockResolvedValue([{ id: "gestor-1" }, { id: "gestor-2" }])
  mocks.criarNotificacao.mockImplementation(async (_cliente, params) => ({
    id: `notificacao-${params.usuarioId}`,
    ...params,
  }))
})

describe("solicitarMatricula", () => {
  it("preserva o plano padrão e o fluxo financeiro para mensalista", async () => {
    mocks.tx.plano.findFirst.mockResolvedValue({
      id: "plano-padrao",
      nome: "Plano padrão",
      valor: 150,
      quantidadeModalidadesMatricula: 1,
    })

    const resultado = await solicitarMatricula({
      ...dadosBase,
      tipoPagamento: "MENSALISTA",
      beneficioAtivoDeclarado: false,
    })

    expect(resultado.ok).toBe(true)
    expect(mocks.tx.plano.findFirst).toHaveBeenCalledOnce()
    expect(mocks.tx.plano.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          alunoAntigo: false,
          quantidadeModalidadesMatricula: 1,
          familia: false,
          ativo: true,
          periodicidade: "MENSAL",
        },
      }),
    )
    expect(mocks.tx.solicitacaoMatricula.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tipoPagamento: "MENSALISTA",
        beneficioAtivoDeclarado: false,
        planoId: "plano-padrao",
      }),
    })
    expect(mocks.tx.usuario.findMany).not.toHaveBeenCalled()
    expect(mocks.criarNotificacao).not.toHaveBeenCalled()
    expect(mocks.enviarPushParaNotificacoes).toHaveBeenCalledWith([])
  })

  it("seleciona o plano pela quantidade e preserva seu valor dinâmico", async () => {
    mocks.tx.modalidade.findMany.mockResolvedValue([
      { id: "modalidade-1", nome: "Jiu-Jitsu" },
      { id: "modalidade-2", nome: "Boxe" },
      { id: "modalidade-3", nome: "Kickboxing" },
    ])
    mocks.tx.plano.findFirst.mockResolvedValue({
      id: "plano-tres",
      nome: "Plano livre de três",
      valor: 281.2,
      quantidadeModalidadesMatricula: 3,
    })

    const resultado = await solicitarMatricula({
      ...dadosBase,
      modalidadeIds: ["modalidade-1", "modalidade-2", "modalidade-3"],
      tipoPagamento: "MENSALISTA",
      beneficioAtivoDeclarado: false,
    })

    expect(resultado.ok).toBe(true)
    expect(mocks.tx.plano.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          alunoAntigo: false,
          quantidadeModalidadesMatricula: 3,
          familia: false,
          ativo: true,
          periodicidade: "MENSAL",
        },
      }),
    )
    expect(mocks.tx.solicitacaoMatricula.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        planoId: "plano-tres",
        modalidadePrincipalId: "modalidade-1",
        modalidades: {
          create: [
            { modalidadeId: "modalidade-1" },
            { modalidadeId: "modalidade-2" },
            { modalidadeId: "modalidade-3" },
          ],
        },
      }),
    })
    expect(mocks.registrarLog).toHaveBeenCalledWith(
      expect.objectContaining({
        valorNovo: expect.objectContaining({
          modalidadeIds: ["modalidade-1", "modalidade-2", "modalidade-3"],
          quantidadeModalidades: 3,
          planoId: "plano-tres",
          valorPlano: 281.2,
        }),
      }),
      mocks.tx,
    )
  })

  it("rejeita quando alguma modalidade não está ativa ou não existe", async () => {
    mocks.tx.modalidade.findMany.mockResolvedValue([{ id: "modalidade-1", nome: "Jiu-Jitsu" }])

    await expect(
      solicitarMatricula({
        ...dadosBase,
        modalidadeIds: ["modalidade-1", "modalidade-invalida"],
        tipoPagamento: "MENSALISTA",
        beneficioAtivoDeclarado: false,
      }),
    ).resolves.toEqual({
      ok: false,
      motivo: "Uma das modalidades selecionadas não está disponível.",
    })
    expect(mocks.tx.plano.findFirst).not.toHaveBeenCalled()
  })

  it.each([
    "WELLHUB",
    "TOTALPASS",
  ] as const)("cria solicitação %s sem consultar nem vincular plano interno", async (tipoPagamento) => {
    const resultado = await solicitarMatricula({
      ...dadosBase,
      tipoPagamento,
      beneficioAtivoDeclarado: true,
    })

    expect(resultado.ok).toBe(true)
    expect(mocks.tx.plano.findFirst).not.toHaveBeenCalled()
    expect(mocks.tx.solicitacaoMatricula.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tipoPagamento,
        beneficioAtivoDeclarado: true,
        planoId: null,
        comprovantePagamentoUrl: null,
      }),
    })
  })

  it("rejeita comprovante enviado diretamente para matrícula externa", async () => {
    const resultado = await solicitarMatricula({
      ...dadosBase,
      tipoPagamento: "WELLHUB",
      beneficioAtivoDeclarado: true,
      comprovante: {
        url: "privado/matricula.pdf",
        contentType: "application/pdf",
        nomeOriginal: "matricula.pdf",
      },
    })

    expect(resultado).toEqual({
      ok: false,
      motivo: "Este tipo de matrícula não recebe comprovante de pagamento.",
    })
    expect(mocks.db.usuario.findUnique).not.toHaveBeenCalled()
  })

  it("vincula a aula real e preserva o plano de R$ 100 como alvo da conversão", async () => {
    mocks.tx.aula.findFirst.mockResolvedValue({
      id: "aula-1",
      inicio: new Date("2026-09-05T12:00:00.000Z"),
      fim: new Date("2026-09-05T13:00:00.000Z"),
      turma: { nome: "Turma manhã", local: "Unidade Centro", capacidade: 20 },
    })
    mocks.tx.plano.findFirst.mockResolvedValue({
      id: "plano-padrao",
      nome: "Plano mensal",
      valor: 100,
    })

    const resultado = await solicitarMatricula({
      ...dadosBase,
      tipoPagamento: "AULA_AVULSA",
      aulaAvulsaId: "aula-1",
      beneficioAtivoDeclarado: false,
    })

    expect(resultado.ok).toBe(true)
    expect(mocks.tx.aula.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "aula-1",
          cancelada: false,
          turma: expect.objectContaining({ modalidadeId: "modalidade-1", ehEvento: false }),
        }),
      }),
    )
    expect(mocks.tx.solicitacaoMatricula.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tipoPagamento: "AULA_AVULSA",
        aulaAvulsaId: "aula-1",
        planoId: "plano-padrao",
      }),
    })
  })
})

describe("listarMatriculasPendentes", () => {
  it("lista externos e a oferta de alunos antigos paga para análise manual", () => {
    listarMatriculasPendentes()

    expect(mocks.db.solicitacaoMatricula.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: "PENDENTE",
          OR: [
            { tipoPagamento: { in: ["WELLHUB", "TOTALPASS"] }, beneficioAtivoDeclarado: true },
            {
              tipoPagamento: "MENSALISTA",
              descontoAlunoAntigo: true,
              cobrancasAsaas: { some: { status: "RECEBIDA", finalidade: "PRIMEIRA_MENSALIDADE" } },
            },
          ],
        },
      }),
    )
  })
})

describe("oferta para alunos antigos", () => {
  it("seleciona o plano especial persistido para uma modalidade", async () => {
    mocks.tx.plano.findFirst.mockResolvedValue({
      id: "especial",
      nome: "Alunos antigos",
      valor: 90,
      quantidadeModalidadesMatricula: null,
    })
    const resultado = await solicitarMatricula({
      ...dadosBase,
      tipoPagamento: "MENSALISTA",
      beneficioAtivoDeclarado: false,
      descontoAlunoAntigo: true,
    })
    expect(resultado.ok).toBe(true)
    expect(mocks.tx.plano.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ alunoAntigo: true, quantidadeModalidadesMatricula: null }),
      }),
    )
    expect(mocks.tx.solicitacaoMatricula.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ descontoAlunoAntigo: true, planoId: "especial" }),
    })
  })
  it("recusa múltiplas modalidades ou outro tipo de pagamento", async () => {
    for (const dados of [
      { tipoPagamento: "MENSALISTA" as const, modalidadeIds: ["a", "b"] },
      { tipoPagamento: "WELLHUB" as const, modalidadeIds: ["a"] },
    ]) {
      expect(
        (
          await solicitarMatricula({
            ...dadosBase,
            ...dados,
            beneficioAtivoDeclarado: false,
            descontoAlunoAntigo: true,
          })
        ).ok,
      ).toBe(false)
    }
    expect(mocks.tx.solicitacaoMatricula.create).not.toHaveBeenCalled()
  })
  it("aprova manualmente após bloquear e reler a cobrança recebida", async () => {
    const recebidaEmAsaas = new Date("2026-10-29T12:00:00Z")
    const cobranca = {
      id: "c",
      status: "RECEBIDA",
      finalidade: "PRIMEIRA_MENSALIDADE",
      competencia: "2026-10",
      valor: 90,
      recebidaEmAsaas,
      asaasPaymentId: "pay",
      asaasCustomerId: "cus",
      externalReference: "matricula:s",
      estornoParcialPendenteEm: null,
    }
    mocks.tx.solicitacaoMatricula.findUnique.mockResolvedValue({
      id: "s",
      nome: "Aluno",
      email: "a@example.com",
      status: "PENDENTE",
      senhaHash: "hash",
      tipoPagamento: "MENSALISTA",
      descontoAlunoAntigo: true,
      modalidadePrincipal: { id: "m", nome: "Boxe", ativa: true },
      modalidades: [],
      aulaAvulsa: null,
      plano: {
        id: "especial",
        ativo: true,
        periodicidade: "MENSAL",
        familia: false,
        alunoAntigo: true,
      },
      cobrancasAsaas: [cobranca],
    })
    mocks.tx.cobrancaMatriculaAsaas.findUnique.mockResolvedValue(cobranca)
    mocks.registrarMensalidadeInicialPagaAsaas.mockResolvedValue({
      ok: true,
      mensalidade: { id: "mens-1" },
    })
    mocks.tx.cobrancaAsaas.create.mockResolvedValue({ id: "ca" })
    expect(
      await aprovarMatricula({ solicitacaoId: "s", autorId: "gestor", origem: "MANUAL" }),
    ).toMatchObject({ ok: true })
    expect(mocks.tx.$queryRaw).toHaveBeenCalledOnce()
    expect(mocks.tx.cobrancaMatriculaAsaas.findUnique).toHaveBeenCalledWith({ where: { id: "c" } })
    expect(mocks.tx.usuario.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          aluno: {
            create: expect.objectContaining({
              planoId: "especial",
              diaVencimento: 1,
              vencimentoMesSeguinte: true,
            }),
          },
        }),
      }),
    )
  })
  it("recusa aprovação se cobrança foi estornada enquanto aguardava o lock", async () => {
    const cobranca = {
      id: "c",
      status: "RECEBIDA",
      finalidade: "PRIMEIRA_MENSALIDADE",
      recebidaEmAsaas: new Date(),
      asaasPaymentId: "pay",
      asaasCustomerId: "cus",
    }
    mocks.tx.solicitacaoMatricula.findUnique.mockResolvedValue({
      id: "s",
      status: "PENDENTE",
      senhaHash: "hash",
      tipoPagamento: "MENSALISTA",
      descontoAlunoAntigo: true,
      modalidadePrincipal: { id: "m", nome: "Boxe", ativa: true },
      modalidades: [],
      plano: {
        id: "especial",
        ativo: true,
        periodicidade: "MENSAL",
        familia: false,
        alunoAntigo: true,
      },
      cobrancasAsaas: [cobranca],
    })
    mocks.tx.cobrancaMatriculaAsaas.findUnique.mockResolvedValue({
      ...cobranca,
      status: "ESTORNADA",
    })
    expect(
      await aprovarMatricula({
        solicitacaoId: "s",
        autorId: "gestor",
        origem: "MANUAL",
        diaVencimento: 10,
      }),
    ).toMatchObject({ ok: false })
    expect(mocks.tx.usuario.create).not.toHaveBeenCalled()
  })
  it("recusa aprovação automática e manual sem pagamento confirmado", async () => {
    mocks.tx.solicitacaoMatricula.findUnique.mockResolvedValue({
      id: "s",
      status: "PENDENTE",
      senhaHash: "hash",
      tipoPagamento: "MENSALISTA",
      descontoAlunoAntigo: true,
      modalidadePrincipal: { id: "m", nome: "Boxe", ativa: true },
      modalidades: [],
      plano: {
        id: "especial",
        ativo: true,
        periodicidade: "MENSAL",
        familia: false,
        alunoAntigo: true,
      },
      cobrancasAsaas: [],
    })
    expect(
      await aprovarMatricula({ solicitacaoId: "s", autorId: null, origem: "AUTOMATICA" }),
    ).toMatchObject({ ok: false, motivo: expect.stringContaining("análise manual") })
    expect(
      await aprovarMatricula({
        solicitacaoId: "s",
        autorId: "gestor",
        origem: "MANUAL",
        diaVencimento: 10,
      }),
    ).toMatchObject({ ok: false, motivo: expect.stringContaining("não foi confirmada") })
    expect(mocks.tx.usuario.create).not.toHaveBeenCalled()
  })
})

describe("aprovarMatricula", () => {
  it("reverte a transação externa quando a aprovação automática não pode ser concluída", async () => {
    mocks.tx.solicitacaoMatricula.findUnique.mockResolvedValue({
      id: "solicitacao-1",
      status: "PENDENTE",
      senhaHash: "senha-hash",
      tipoPagamento: "MENSALISTA",
      beneficioAtivoDeclarado: false,
      modalidadePrincipal: { id: "modalidade-1", nome: "Jiu-Jitsu", ativa: false },
      modalidades: [{ modalidade: { id: "modalidade-1", nome: "Jiu-Jitsu", ativa: false } }],
      plano: null,
      cobrancasAsaas: [],
    })

    await expect(
      aprovarMatricula({
        solicitacaoId: "solicitacao-1",
        autorId: null,
        origem: "AUTOMATICA",
        transacao: mocks.tx as never,
      }),
    ).rejects.toThrow("Uma das modalidades solicitadas está inativa.")
    expect(mocks.tx.solicitacaoMatricula.updateMany).not.toHaveBeenCalled()
  })

  it("recusa aprovação manual de mensalista", async () => {
    mocks.tx.solicitacaoMatricula.findUnique.mockResolvedValue({
      id: "solicitacao-1",
      status: "PENDENTE",
      senhaHash: "senha-hash",
      tipoPagamento: "MENSALISTA",
      beneficioAtivoDeclarado: false,
      modalidadePrincipal: { id: "modalidade-1", nome: "Jiu-Jitsu", ativa: true },
      modalidades: [{ modalidade: { id: "modalidade-1", nome: "Jiu-Jitsu", ativa: true } }],
      plano: {
        id: "plano-padrao",
        ativo: true,
        periodicidade: "MENSAL",
        quantidadeModalidadesMatricula: 1,
      },
      cobrancasAsaas: [],
    })
    const resultado = await aprovarMatricula({
      solicitacaoId: "solicitacao-1",
      autorId: "gestor-1",
    })

    expect(resultado).toEqual({
      ok: false,
      motivo:
        "Matrículas mensalistas e aulas avulsas são aprovadas automaticamente após o pagamento recebido pelo Asaas.",
    })
    expect(mocks.tx.solicitacaoMatricula.updateMany).not.toHaveBeenCalled()
  })

  it.each([
    { dia: "07", diaVencimento: 7, vencimentoMesSeguinte: false },
    { dia: "28", diaVencimento: 28, vencimentoMesSeguinte: false },
    { dia: "29", diaVencimento: 1, vencimentoMesSeguinte: true },
    { dia: "30", diaVencimento: 1, vencimentoMesSeguinte: true },
    { dia: "31", diaVencimento: 1, vencimentoMesSeguinte: true },
  ])("aprova mensalista recebido no dia $dia preservando competência e valor", async ({
    dia,
    diaVencimento,
    vencimentoMesSeguinte,
  }) => {
    const modalidades = [
      { id: "modalidade-1", nome: "Jiu-Jitsu", ativa: true },
      { id: "modalidade-2", nome: "Boxe", ativa: true },
      { id: "modalidade-3", nome: "Kickboxing", ativa: true },
    ]
    const recebidaEmAsaas = new Date(`2026-10-${dia}T12:00:00.000Z`)
    mocks.tx.solicitacaoMatricula.findUnique.mockResolvedValue({
      id: "solicitacao-1",
      status: "PENDENTE",
      senhaHash: "senha-hash",
      nome: "Aluno Mensalista",
      email: "mensalista@exemplo.com",
      cpf: "52998224725",
      telefone: null,
      dataNascimento: null,
      endereco: null,
      contatoEmergencia: null,
      restricoesMedicas: null,
      tipoPagamento: "MENSALISTA",
      beneficioAtivoDeclarado: false,
      comprovantePagamentoUrl: null,
      modalidadePrincipal: modalidades[0],
      modalidades: modalidades.map((modalidade) => ({ modalidade })),
      aulaAvulsa: null,
      plano: {
        id: "plano-tres",
        ativo: true,
        periodicidade: "MENSAL",
        quantidadeModalidadesMatricula: 3,
      },
      cobrancasAsaas: [
        {
          id: "cobranca-matricula-1",
          status: "RECEBIDA",
          finalidade: "PRIMEIRA_MENSALIDADE",
          competencia: "2026-09",
          valor: 281.2,
          recebidaEmAsaas,
          asaasPaymentId: "pay-1",
          asaasCustomerId: "cus-1",
          externalReference: "matricula:solicitacao-1",
          vencimentoAsaas: new Date("2026-09-07T15:00:00.000Z"),
          statusAsaas: "RECEIVED",
          pixCopiaECola: "pix",
          qrCodeExpiraEm: new Date("2026-09-08T00:00:00.000Z"),
          invoiceUrl: "https://asaas.example/invoice",
          ultimoEventoAsaas: "PAYMENT_RECEIVED",
        },
      ],
    })
    mocks.registrarMensalidadeInicialPagaAsaas.mockResolvedValue({
      ok: true,
      mensalidade: { id: "mensalidade-1" },
    })
    mocks.tx.cobrancaAsaas.create.mockResolvedValue({ id: "cobranca-canonica-1" })

    const resultado = await aprovarMatricula({
      solicitacaoId: "solicitacao-1",
      diaVencimento: 10,
      autorId: null,
      agora: new Date(`2026-10-${dia}T13:00:00.000Z`),
      origem: "AUTOMATICA",
    })

    expect(resultado).toEqual({ ok: true, alunoId: "aluno-1" })
    expect(mocks.tx.usuario.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          aluno: {
            create: expect.objectContaining({
              planoId: "plano-tres",
              modalidades: {
                connect: modalidades.map((modalidade) => ({ id: modalidade.id })),
              },
              modalidadesPlano: {
                create: modalidades.map((modalidade) => ({
                  modalidadeId: modalidade.id,
                  plataformaExterna: null,
                })),
              },
            }),
          },
        }),
      }),
    )
    expect(mocks.tx.usuario.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          aluno: { create: expect.objectContaining({ diaVencimento, vencimentoMesSeguinte }) },
        }),
      }),
    )
    expect(mocks.registrarMensalidadeInicialPagaAsaas).toHaveBeenCalledWith(
      mocks.tx,
      expect.objectContaining({ valor: 281.2, pagoEm: recebidaEmAsaas, competencia: "2026-09" }),
    )
    expect(mocks.tx.solicitacaoMatricula.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ planoAprovadoId: "plano-tres" }) }),
    )
    expect(mocks.registrarLog).toHaveBeenCalledWith(
      expect.objectContaining({
        autorId: null,
        acao: "ALUNO_CRIADO",
        valorNovo: expect.objectContaining({
          modalidadeIds: ["modalidade-1", "modalidade-2", "modalidade-3"],
        }),
      }),
      mocks.tx,
    )
    expect(mocks.registrarLog).toHaveBeenCalledWith(
      expect.objectContaining({
        autorId: null,
        acao: "MATRICULA_APROVADA",
        valorNovo: expect.objectContaining({ origemAprovacao: "AUTOMATICA" }),
      }),
      mocks.tx,
    )
  })

  it.each([
    "WELLHUB",
    "TOTALPASS",
  ] as const)("aprova %s sem criar mensalidade ou registros Asaas", async (tipoPagamento) => {
    mocks.tx.solicitacaoMatricula.findUnique.mockResolvedValue({
      id: "solicitacao-1",
      status: "PENDENTE",
      senhaHash: "senha-hash",
      nome: "Aluno Parceiro",
      email: "aluno@exemplo.com",
      cpf: "52998224725",
      telefone: null,
      dataNascimento: null,
      endereco: null,
      contatoEmergencia: null,
      restricoesMedicas: null,
      tipoPagamento,
      beneficioAtivoDeclarado: true,
      comprovantePagamentoUrl: null,
      modalidadePrincipal: { id: "modalidade-1", nome: "Jiu-Jitsu", ativa: true },
      modalidades: [{ modalidade: { id: "modalidade-1", nome: "Jiu-Jitsu", ativa: true } }],
      plano: null,
      cobrancasAsaas: [],
    })

    const resultado = await aprovarMatricula({
      solicitacaoId: "solicitacao-1",
      autorId: "gestor-1",
    })

    expect(resultado).toEqual({ ok: true, alunoId: "aluno-1" })
    expect(mocks.tx.usuario.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          aluno: {
            create: expect.objectContaining({
              tipo: tipoPagamento,
              planoId: null,
              modalidadesPlano: {
                create: [
                  {
                    modalidadeId: "modalidade-1",
                    plataformaExterna: tipoPagamento,
                  },
                ],
              },
            }),
          },
        }),
      }),
    )
    expect(mocks.registrarMensalidadeInicialPagaAsaas).not.toHaveBeenCalled()
    expect(mocks.tx.clienteAsaas.create).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.create).not.toHaveBeenCalled()
    expect(mocks.tx.mensalidade.update).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaMatriculaAsaas.update).not.toHaveBeenCalled()
    expect(mocks.criarNotificacao).toHaveBeenCalledTimes(2)
    expect(mocks.criarNotificacao).toHaveBeenCalledWith(
      mocks.tx,
      {
        usuarioId: "gestor-1",
        tipo: "MATRICULA",
        titulo: "Matrícula aprovada",
        mensagem:
          "A matrícula de Aluno Parceiro em Jiu-Jitsu está concluída. O acesso ao sistema está liberado.",
      },
      { enviarPush: false },
    )
    expect(mocks.criarNotificacao).toHaveBeenCalledWith(
      mocks.tx,
      {
        usuarioId: "gestor-2",
        tipo: "MATRICULA",
        titulo: "Matrícula aprovada",
        mensagem:
          "A matrícula de Aluno Parceiro em Jiu-Jitsu está concluída. O acesso ao sistema está liberado.",
      },
      { enviarPush: false },
    )
    expect(mocks.enviarPushParaNotificacoes).toHaveBeenCalledWith([
      expect.objectContaining({ id: "notificacao-gestor-1", usuarioId: "gestor-1" }),
      expect.objectContaining({ id: "notificacao-gestor-2", usuarioId: "gestor-2" }),
    ])
  })

  it("aprova aula avulsa paga após seu término e preserva seu vínculo histórico", async () => {
    const inicio = new Date("2026-09-05T12:00:00.000Z")
    mocks.tx.solicitacaoMatricula.findUnique.mockResolvedValue({
      id: "solicitacao-1",
      status: "PENDENTE",
      senhaHash: "senha-hash",
      nome: "Aluno Avulso",
      email: "avulso@exemplo.com",
      cpf: "52998224725",
      telefone: null,
      dataNascimento: null,
      endereco: null,
      contatoEmergencia: null,
      restricoesMedicas: null,
      tipoPagamento: "AULA_AVULSA",
      beneficioAtivoDeclarado: false,
      modalidadePrincipal: { id: "modalidade-1", nome: "Jiu-Jitsu", ativa: true },
      modalidades: [{ modalidade: { id: "modalidade-1", nome: "Jiu-Jitsu", ativa: true } }],
      aulaAvulsa: {
        id: "aula-1",
        inicio,
        fim: new Date("2026-09-05T13:00:00.000Z"),
        cancelada: false,
        turma: { ativa: true, ehEvento: false, modalidadeId: "modalidade-1", capacidade: 20 },
      },
      plano: {
        id: "plano-padrao",
        ativo: true,
        periodicidade: "MENSAL",
        valor: 100,
        quantidadeModalidadesMatricula: 1,
      },
      cobrancasAsaas: [
        {
          id: "cobranca-1",
          status: "RECEBIDA",
          finalidade: "AULA_AVULSA",
          recebidaEmAsaas: new Date("2026-09-03T15:00:00.000Z"),
          asaasPaymentId: "pay-1",
          asaasCustomerId: "cus-1",
          valor: 20,
        },
      ],
    })
    mocks.tx.aula.findUnique.mockResolvedValue({
      inicio,
      fim: new Date("2026-09-05T13:00:00.000Z"),
      cancelada: false,
      turma: { ativa: true, ehEvento: false, modalidadeId: "modalidade-1", capacidade: 20 },
    })

    const resultado = await aprovarMatricula({
      solicitacaoId: "solicitacao-1",
      autorId: "gestor-1",
      agora: new Date("2026-09-05T14:00:00.000Z"),
      origem: "AUTOMATICA",
    })

    expect(resultado).toEqual({ ok: true, alunoId: "aluno-1" })
    expect(mocks.tx.usuario.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          aluno: {
            create: expect.objectContaining({ tipo: "AVULSO", planoId: null }),
          },
        }),
      }),
    )
    expect(mocks.tx.acessoAulaAvulsa.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        solicitacaoId: "solicitacao-1",
        alunoId: "aluno-1",
        aulaId: "aula-1",
        valorPago: 20,
        valorPlanoSnapshot: 100,
        valorComplemento: 80,
      }),
    })
    expect(mocks.tx.comparecimento.create).toHaveBeenCalledWith({
      data: { alunoId: "aluno-1", aulaId: "aula-1", status: "CONFIRMADO" },
    })
    expect(mocks.tx.comparecimento.findMany).not.toHaveBeenCalled()
    expect(mocks.tx.checkin.findMany).not.toHaveBeenCalled()
    expect(mocks.registrarMensalidadeInicialPagaAsaas).not.toHaveBeenCalled()
  })

  it("aprova aula avulsa paga sem aula vinculável", async () => {
    mocks.tx.solicitacaoMatricula.findUnique.mockResolvedValue({
      id: "solicitacao-1",
      status: "PENDENTE",
      senhaHash: "senha-hash",
      nome: "Aluno Avulso",
      email: "avulso@exemplo.com",
      cpf: "52998224725",
      telefone: null,
      dataNascimento: null,
      endereco: null,
      contatoEmergencia: null,
      restricoesMedicas: null,
      tipoPagamento: "AULA_AVULSA",
      beneficioAtivoDeclarado: false,
      modalidadePrincipal: { id: "modalidade-1", nome: "Jiu-Jitsu", ativa: true },
      modalidades: [{ modalidade: { id: "modalidade-1", nome: "Jiu-Jitsu", ativa: true } }],
      aulaAvulsa: null,
      plano: {
        id: "plano-padrao",
        ativo: true,
        periodicidade: "MENSAL",
        valor: 100,
        quantidadeModalidadesMatricula: 1,
      },
      cobrancasAsaas: [
        {
          id: "cobranca-1",
          status: "RECEBIDA",
          finalidade: "AULA_AVULSA",
          recebidaEmAsaas: new Date("2026-09-03T15:00:00.000Z"),
          asaasPaymentId: "pay-1",
          asaasCustomerId: "cus-1",
          valor: 20,
        },
      ],
    })

    const resultado = await aprovarMatricula({
      solicitacaoId: "solicitacao-1",
      autorId: "gestor-1",
      origem: "AUTOMATICA",
    })

    expect(resultado).toEqual({ ok: true, alunoId: "aluno-1" })
    expect(mocks.tx.usuario.create).toHaveBeenCalledOnce()
    expect(mocks.tx.acessoAulaAvulsa.create).not.toHaveBeenCalled()
    expect(mocks.tx.comparecimento.create).not.toHaveBeenCalled()
  })
})

describe("rejeitarMatricula", () => {
  it("rejeita solicitação externa pendente com justificativa e auditoria", async () => {
    mocks.tx.solicitacaoMatricula.findUnique.mockResolvedValue({
      id: "solicitacao-1",
      nome: "Aluno Parceiro",
      status: "PENDENTE",
      tipoPagamento: "WELLHUB",
      cobrancasAsaas: [],
    })

    const resultado = await rejeitarMatricula({
      solicitacaoId: "solicitacao-1",
      justificativa: "Pedido duplicado; aluna já possui matrícula ativa.",
      autorId: "gestor-1",
      agora: new Date("2026-09-02T12:00:00.000Z"),
    })

    expect(resultado).toEqual({ ok: true })
    expect(mocks.tx.solicitacaoMatricula.updateMany).toHaveBeenCalledWith({
      where: { id: "solicitacao-1", status: "PENDENTE" },
      data: expect.objectContaining({
        status: "REJEITADA",
        justificativa: "Pedido duplicado; aluna já possui matrícula ativa.",
        analisadoPorId: "gestor-1",
        senhaHash: null,
      }),
    })
    expect(mocks.registrarLog).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: "MATRICULA_REJEITADA",
        entidadeId: "solicitacao-1",
        justificativa: "Pedido duplicado; aluna já possui matrícula ativa.",
      }),
      mocks.tx,
    )
  })

  it("bloqueia rejeição de mensalista com pagamento confirmado", async () => {
    mocks.tx.solicitacaoMatricula.findUnique.mockResolvedValue({
      id: "solicitacao-1",
      nome: "Aluno Mensalista",
      status: "PENDENTE",
      tipoPagamento: "MENSALISTA",
      cobrancasAsaas: [{ id: "cobranca-1" }],
    })

    await expect(
      rejeitarMatricula({
        solicitacaoId: "solicitacao-1",
        justificativa: "Pedido duplicado; aluno já possui matrícula ativa.",
        autorId: "gestor-1",
      }),
    ).resolves.toEqual({
      ok: false,
      motivo:
        "Esta matrícula possui pagamento confirmado. Concilie o pagamento antes de rejeitar a solicitação.",
    })
    expect(mocks.tx.solicitacaoMatricula.updateMany).not.toHaveBeenCalled()
  })
})

describe("aprovação do pagamento único família", () => {
  function configurarFamilia(quantidade = 3) {
    const plano = {
      id: "plano-familia",
      familia: true,
      valor: 90,
      ativo: true,
      periodicidade: "MENSAL",
      quantidadeModalidadesMatricula: null,
    }
    const pessoas = Array.from({ length: quantidade }, (_, index) => ({
      id: `pessoa-${index}`,
      nome: `Pessoa ${index}`,
      email: `pessoa${index}@exemplo.com`,
      cpf: `cpf-${index}`,
      status: "PENDENTE",
      senhaHash: "hash",
      tipoPagamento: "MENSALISTA",
      matriculaFamiliaId: "familia",
      plano,
      modalidadePrincipal: { id: "jiu", nome: "Jiu-Jitsu", ativa: true },
      modalidades: [{ modalidade: { id: "jiu", nome: "Jiu-Jitsu", ativa: true } }],
      cobrancasAsaas: [],
    }))
    const familia = { id: "familia", titularSolicitacaoId: pessoas[0].id, pessoas }
    const cobranca = {
      id: "pagamento-familia",
      solicitacaoId: pessoas[0].id,
      valor: quantidade * 90,
      status: "RECEBIDA",
      finalidade: "PRIMEIRA_MENSALIDADE",
      taxaAsaas: 5.37,
      recebidaEmAsaas: new Date("2026-09-02T12:00:00Z"),
      asaasPaymentId: "pay-familia",
      asaasCustomerId: "cus-titular",
      competencia: "2026-09",
      externalReference: "matricula:pessoa-0",
      repasseSnapshot: pessoas.map((pessoa) => ({
        solicitacaoFamiliaId: pessoa.id,
        modalidadeId: "jiu",
        modalidadeNome: "Jiu-Jitsu",
        professorId: "professor",
        professorNome: "Professor",
        plataformaExterna: null,
        valorBase: 100,
        valorRepasseProfessor: 50,
        valorRepasseProfessorOriginal: 50,
      })),
      solicitacao: { matriculaFamilia: familia, planoId: plano.id },
    }
    mocks.tx.cobrancaMatriculaAsaas.findUnique.mockResolvedValue(cobranca)
    mocks.tx.matriculaFamilia.findUnique.mockImplementation(({ include }) =>
      include ? familia : { titularSolicitacaoId: pessoas[0].id, _count: { pessoas: quantidade } },
    )
    mocks.tx.solicitacaoMatricula.findUnique.mockImplementation(({ where }) =>
      pessoas.find((pessoa) => pessoa.id === where.id),
    )
    mocks.tx.usuario.create.mockImplementation(({ data }) => ({
      id: data.email,
      aluno: { id: `aluno-${data.email}` },
    }))
    mocks.registrarMensalidadeInicialPagaAsaas.mockImplementation((_tx, params) => ({
      ok: true,
      mensalidade: { id: `mensalidade-${params.alunoId}` },
    }))
    mocks.tx.cobrancaAsaas.create.mockImplementation(({ data }) => ({
      id: `alocacao-${data.mensalidadeId}`,
      ...data,
    }))
    return { pessoas, cobranca }
  }

  it("distribui PIX R$270 em três mensalidades R$90 e taxa exata sem duplicar cliente, pagamento remoto ou splits", async () => {
    configurarFamilia()
    const notificacoes = await aprovarMatriculaFamilia(mocks.tx as never, "pagamento-familia")
    expect(notificacoes).toHaveLength(6)
    expect(mocks.registrarMensalidadeInicialPagaAsaas).toHaveBeenCalledTimes(3)
    for (const chamada of mocks.registrarMensalidadeInicialPagaAsaas.mock.calls)
      expect(chamada[1].valor).toBe(90)
    const alocacoes = mocks.tx.cobrancaAsaas.create.mock.calls.map(([args]) => args.data)
    expect(alocacoes.map((a) => a.taxaAsaas)).toEqual([1.79, 1.79, 1.79])
    expect(
      alocacoes.every(
        (a) =>
          a.asaasPaymentId === null &&
          a.cobrancaFamiliaId === "pagamento-familia" &&
          a.valorCobrado === 90,
      ),
    ).toBe(true)
    expect(mocks.tx.clienteAsaas.create).toHaveBeenCalledTimes(1)
    expect(mocks.tx.splitPagamentoAsaas.updateMany).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaMatriculaAsaas.update).toHaveBeenCalledWith({
      where: { id: "pagamento-familia" },
      data: { ativa: false },
    })
  })

  it("preserva o valor congelado da cobrança após mudar o preço do plano", async () => {
    const { pessoas } = configurarFamilia(3)
    for (const pessoa of pessoas) pessoa.plano.valor = 120
    await aprovarMatriculaFamilia(mocks.tx as never, "pagamento-familia")
    expect(
      mocks.registrarMensalidadeInicialPagaAsaas.mock.calls.map((chamada) => chamada[1].valor),
    ).toEqual([90, 90, 90])
  })

  it("é idempotente após a aprovação de todos os participantes", async () => {
    const { pessoas } = configurarFamilia(2)
    for (const pessoa of pessoas) pessoa.status = "APROVADA"
    expect(await aprovarMatriculaFamilia(mocks.tx as never, "pagamento-familia")).toEqual([])
    expect(mocks.tx.usuario.create).not.toHaveBeenCalled()
    expect(mocks.tx.cobrancaAsaas.create).not.toHaveBeenCalled()
  })

  it("impede aprovação individual e total divergente", async () => {
    const { cobranca } = configurarFamilia(2)
    expect(
      await aprovarMatricula({ solicitacaoId: "pessoa-0", autorId: null, origem: "AUTOMATICA" }),
    ).toEqual({ ok: false, motivo: "A matrícula família depende da confirmação do PIX do grupo." })
    cobranca.valor = 180.01
    await expect(aprovarMatriculaFamilia(mocks.tx as never, "pagamento-familia")).rejects.toThrow(
      "dados inconsistentes",
    )
    expect(mocks.tx.usuario.create).not.toHaveBeenCalled()
  })

  it("não cria nenhum aluno se um participante está rejeitado", async () => {
    const { pessoas } = configurarFamilia(2)
    pessoas[1].status = "REJEITADA"
    await expect(aprovarMatriculaFamilia(mocks.tx as never, "pagamento-familia")).rejects.toThrow(
      "participantes",
    )
    expect(mocks.tx.usuario.create).not.toHaveBeenCalled()
  })
})

it.each([
  "email",
  "cpf de aluno",
  "pedido",
] as const)("oferece retomada para conflito de %s sem cadastrar outra pessoa", async (conflito) => {
  if (conflito === "email") mocks.db.usuario.findUnique.mockResolvedValueOnce({ id: "conta" })
  if (conflito === "cpf de aluno") mocks.db.aluno.findUnique.mockResolvedValueOnce({ id: "aluno" })
  if (conflito === "pedido")
    mocks.db.solicitacaoMatricula.findFirst.mockResolvedValueOnce({ id: "pedido" })
  const resultado = await solicitarMatricula({
    ...dadosBase,
    tipoPagamento: "WELLHUB",
    beneficioAtivoDeclarado: true,
  })
  expect(resultado).toMatchObject({ ok: false, retomar: true })
  expect(mocks.db.solicitacaoMatricula.findFirst).toHaveBeenCalledWith({
    where: { OR: [{ email: dadosBase.email }, { cpf: dadosBase.cpf }] },
    select: { id: true },
  })
  expect(mocks.tx.solicitacaoMatricula.create).not.toHaveBeenCalled()
})
