import { describe, expect, it } from "vitest"
import {
  calcularOfensivas,
  modalidadeOfensivaEfetiva,
  montarRankingOfensivas,
  type PresencaOfensiva,
} from "./ofensiva.service"

const modalidade = "kickboxing"

function presenca(alunoId: string, dia: string, modalidadeId = modalidade): PresencaOfensiva {
  return { alunoId, modalidadeId, dia }
}

describe("calcularOfensivas", () => {
  it("conta dias corridos inclusivos na sequência segunda, quarta, sexta e segunda", () => {
    const dias = ["2026-09-07", "2026-09-09", "2026-09-11", "2026-09-14"]
    const resultadosParciais = dias.map(
      (_, indice) =>
        calcularOfensivas(
          dias.slice(0, indice + 1).map((dia) => presenca("ana", dia)),
          dias[indice],
        )[0],
    )

    expect(resultadosParciais.map((item) => item.diasAtuais)).toEqual([1, 3, 5, 8])
    expect(resultadosParciais.at(-1)).toMatchObject({
      inicioAtual: "2026-09-07",
      ultimoTreino: "2026-09-14",
      maximoDias: 8,
    })
  })

  it("inicia o ranking em 31/08/2026 e ignora todo o histórico anterior", () => {
    const [resultado] = calcularOfensivas(
      [presenca("ana", "2026-08-01"), presenca("ana", "2026-08-30"), presenca("ana", "2026-08-31")],
      "2026-08-31",
    )

    expect(resultado).toMatchObject({
      diasAtuais: 1,
      maximoDias: 1,
      inicioAtual: "2026-08-31",
      ultimoTreino: "2026-08-31",
    })
  })

  it("não cria estado para quem só fez check-in antes do início do ranking", () => {
    const resultado = calcularOfensivas(
      [presenca("ana", "2026-08-29"), presenca("ana", "2026-08-30")],
      "2026-08-31",
    )

    expect(resultado).toEqual([])
  })

  it("quebra depois de uma falta em dia ativo e preserva o recorde alcançado", () => {
    const resultado = calcularOfensivas(
      [presenca("ana", "2026-09-07"), presenca("ana", "2026-09-09"), presenca("bia", "2026-09-11")],
      "2026-09-12",
    ).find((item) => item.alunoId === "ana")

    expect(resultado).toMatchObject({
      diasAtuais: 0,
      maximoDias: 3,
      inicioAtual: null,
      ultimoTreino: "2026-09-09",
    })
  })

  it("não quebra quando ninguém fez check-in na modalidade", () => {
    const [resultado] = calcularOfensivas(
      [presenca("ana", "2026-09-07"), presenca("ana", "2026-09-11")],
      "2026-09-11",
    )

    expect(resultado).toMatchObject({ diasAtuais: 5, maximoDias: 5 })
  })

  it("conta no máximo uma vez por aluno e modalidade no mesmo dia", () => {
    const [resultado] = calcularOfensivas(
      [presenca("ana", "2026-09-07"), presenca("ana", "2026-09-07"), presenca("ana", "2026-09-09")],
      "2026-09-09",
    )

    expect(resultado).toMatchObject({ diasAtuais: 3, maximoDias: 3 })
  })

  it.each([
    "kickboxing",
    "jiu-jitsu",
  ])("protege a falta no feriado de 20/11/2026 em %s mesmo com outros alunos treinando", (modalidadeId) => {
    const resultado = calcularOfensivas(
      [presenca("ana", "2026-11-18", modalidadeId), presenca("bia", "2026-11-20", modalidadeId)],
      "2026-11-21",
    ).find((item) => item.alunoId === "ana")

    expect(resultado).toMatchObject({
      diasAtuais: 1,
      maximoDias: 1,
      inicioAtual: "2026-11-18",
      ultimoTreino: "2026-11-18",
    })
  })

  it("mantém a sequência ao voltar a treinar depois do feriado protegido", () => {
    const resultado = calcularOfensivas(
      [presenca("ana", "2026-11-18"), presenca("bia", "2026-11-20"), presenca("ana", "2026-11-23")],
      "2026-12-01",
    ).find((item) => item.alunoId === "ana")

    expect(resultado).toMatchObject({
      diasAtuais: 6,
      maximoDias: 6,
      inicioAtual: "2026-11-18",
      ultimoTreino: "2026-11-23",
    })
  })

  it("conta normalmente a presença de quem treina no feriado protegido", () => {
    const [resultado] = calcularOfensivas(
      [presenca("ana", "2026-11-18"), presenca("ana", "2026-11-20")],
      "2026-11-21",
    )

    expect(resultado).toMatchObject({
      diasAtuais: 3,
      maximoDias: 3,
      inicioAtual: "2026-11-18",
      ultimoTreino: "2026-11-20",
    })
  })

  it.each([
    "2026-11-19",
    "2026-11-23",
    "2027-11-20",
  ])("continua quebrando a sequência por falta no dia ativo não protegido %s", (diaFalta) => {
    const resultado = calcularOfensivas(
      [presenca("ana", "2026-11-18"), presenca("bia", "2026-11-20"), presenca("bia", diaFalta)],
      "2027-11-21",
    ).find((item) => item.alunoId === "ana")

    expect(resultado).toMatchObject({ diasAtuais: 0, maximoDias: 1, inicioAtual: null })
  })

  it("não recupera no feriado uma sequência já quebrada por falta anterior", () => {
    const resultado = calcularOfensivas(
      [presenca("ana", "2026-11-16"), presenca("bia", "2026-11-18"), presenca("ana", "2026-11-20")],
      "2026-11-21",
    ).find((item) => item.alunoId === "ana")

    expect(resultado).toMatchObject({
      diasAtuais: 1,
      maximoDias: 1,
      inicioAtual: "2026-11-20",
      ultimoTreino: "2026-11-20",
    })
  })

  it("não quebra a ofensiva de quem ainda pode treinar mais tarde no dia atual", () => {
    const resultadoHoje = calcularOfensivas(
      [presenca("ana", "2026-09-07"), presenca("bia", "2026-09-09")],
      "2026-09-09",
    ).find((item) => item.alunoId === "ana")
    const resultadoAmanha = calcularOfensivas(
      [presenca("ana", "2026-09-07"), presenca("bia", "2026-09-09")],
      "2026-09-10",
    ).find((item) => item.alunoId === "ana")

    expect(resultadoHoje?.diasAtuais).toBe(1)
    expect(resultadoAmanha?.diasAtuais).toBe(0)
  })

  it("mantém ofensivas independentes por modalidade", () => {
    const resultados = calcularOfensivas(
      [
        presenca("ana", "2026-09-07", "kickboxing"),
        presenca("ana", "2026-09-09", "kickboxing"),
        presenca("ana", "2026-09-08", "jiu-jitsu"),
      ],
      "2026-09-09",
    )

    expect(resultados.find((item) => item.modalidadeId === "kickboxing")?.diasAtuais).toBe(3)
    expect(resultados.find((item) => item.modalidadeId === "jiu-jitsu")?.diasAtuais).toBe(1)
  })

  it("recalcula segmentos quando uma presença retroativa é adicionada ou removida", () => {
    const semQuarta = calcularOfensivas(
      [presenca("ana", "2026-09-07"), presenca("bia", "2026-09-09"), presenca("ana", "2026-09-11")],
      "2026-09-12",
    ).find((item) => item.alunoId === "ana")
    const comQuarta = calcularOfensivas(
      [
        presenca("ana", "2026-09-07"),
        presenca("ana", "2026-09-09"),
        presenca("bia", "2026-09-09"),
        presenca("ana", "2026-09-11"),
      ],
      "2026-09-12",
    ).find((item) => item.alunoId === "ana")

    expect(semQuarta).toMatchObject({ diasAtuais: 1, maximoDias: 1 })
    expect(comQuarta).toMatchObject({ diasAtuais: 5, maximoDias: 5 })
  })

  it("calcula corretamente através de mudança de mês e ano", () => {
    const [resultado] = calcularOfensivas(
      [presenca("ana", "2026-12-31"), presenca("ana", "2027-01-02")],
      "2027-01-02",
    )

    expect(resultado.diasAtuais).toBe(3)
  })
})

describe("modalidadeOfensivaEfetiva", () => {
  it("prioriza a exceção de ofensiva sem alterar o crédito histórico de horas", () => {
    expect(
      modalidadeOfensivaEfetiva({
        modalidadeOfensivaId: "kickboxing",
        movimentos: [{ modalidadeId: "muay-thai-oyama" }],
      }),
    ).toBe("kickboxing")
  })

  it("usa a modalidade do crédito quando não há exceção", () => {
    expect(
      modalidadeOfensivaEfetiva({
        modalidadeOfensivaId: null,
        movimentos: [{ modalidadeId: "muay-thai-oyama" }],
      }),
    ).toBe("muay-thai-oyama")
  })
})

describe("montarRankingOfensivas", () => {
  const alunos = [
    {
      id: "ana",
      nome: "Ana Beatriz Silva",
      modalidades: [
        { id: "kickboxing", nome: "Kickboxing", graduacaoNome: "Amarela" },
        { id: "jiu-jitsu", nome: "Jiu-jitsu", graduacaoNome: "Faixa azul" },
      ],
    },
    {
      id: "bia",
      nome: "Beatriz Souza",
      modalidades: [{ id: "kickboxing", nome: "Kickboxing", graduacaoNome: "Laranja" }],
    },
    {
      id: "caio",
      nome: "Caio Lima",
      modalidades: [{ id: "jiu-jitsu", nome: "Jiu-jitsu", graduacaoNome: null }],
    },
  ]
  const estados = [
    {
      alunoId: "ana",
      modalidadeId: "kickboxing",
      diasAtuais: 5,
      maximoDias: 8,
      inicioAtual: "2026-08-24",
      ultimoTreino: "2026-08-28",
    },
    {
      alunoId: "ana",
      modalidadeId: "jiu-jitsu",
      diasAtuais: 2,
      maximoDias: 10,
      inicioAtual: "2026-08-27",
      ultimoTreino: "2026-08-28",
    },
    {
      alunoId: "bia",
      modalidadeId: "kickboxing",
      diasAtuais: 5,
      maximoDias: 8,
      inicioAtual: "2026-08-24",
      ultimoTreino: "2026-08-28",
    },
  ]

  it("usa a maior ofensiva histórica por aluno no ranking geral", () => {
    const ranking = montarRankingOfensivas({ alunos, estados })

    expect(ranking.map((linha) => [linha.alunoId, linha.posicao, linha.maximoDias])).toEqual([
      ["ana", 1, 10],
      ["bia", 2, 8],
      ["caio", 3, 0],
    ])
    expect(ranking[0]).toMatchObject({
      nome: "Ana S.",
      modalidadeNome: "Jiu-jitsu",
      graduacaoNome: "Faixa azul",
      diasAtuais: 2,
    })
  })

  it("mantém no topo quem quebrou uma ofensiva histórica maior", () => {
    const ranking = montarRankingOfensivas({
      alunos: alunos.slice(0, 2),
      estados: [
        { ...estados[0], diasAtuais: 5, maximoDias: 50 },
        { ...estados[2], diasAtuais: 30, maximoDias: 30 },
      ],
    })

    expect(ranking.map((linha) => [linha.alunoId, linha.maximoDias, linha.diasAtuais])).toEqual([
      ["ana", 50, 5],
      ["bia", 30, 30],
    ])
  })

  it("compartilha posição quando o recorde histórico é igual", () => {
    const ranking = montarRankingOfensivas({
      alunos: alunos.slice(0, 2),
      estados: [
        { ...estados[0], diasAtuais: 1, maximoDias: 50 },
        { ...estados[2], diasAtuais: 20, maximoDias: 50 },
      ],
    })

    expect(ranking.map((linha) => [linha.alunoId, linha.posicao])).toEqual([
      ["bia", 1],
      ["ana", 1],
    ])
  })

  it("inclui somente alunos vinculados no ranking por modalidade", () => {
    const ranking = montarRankingOfensivas({ alunos, estados, modalidadeId: "kickboxing" })

    expect(ranking.map((linha) => linha.alunoId)).toEqual(["ana", "bia"])
  })
})

describe("exclusão do Kickboxing Infantil da classificação", () => {
  const infantil = { id: "infantil", nome: " Kickboxing INFANTIL ", graduacaoNome: null }
  const adulto = { id: "adulto", nome: "Boxe e Kickboxing", graduacaoNome: null }
  const alunos = [
    { id: "crianca", nome: "Aluno Infantil", modalidades: [infantil] },
    { id: "misto", nome: "Aluno Misto", modalidades: [infantil, adulto] },
    { id: "adulto", nome: "Aluno Adulto", modalidades: [adulto] },
  ]

  it("remove matrículas no infantil antes de atribuir posições, inclusive em outras modalidades", () => {
    const estados = calcularOfensivas(
      [
        presenca("crianca", "2026-12-01", infantil.id),
        presenca("crianca", "2026-12-04", infantil.id),
        presenca("misto", "2026-12-01", adulto.id),
        presenca("misto", "2026-12-04", adulto.id),
        presenca("adulto", "2026-12-04", adulto.id),
      ],
      "2026-12-04",
    )
    const esperado = [{ alunoId: "adulto", posicao: 1, maximoDias: 1 }]

    expect(montarRankingOfensivas({ alunos, estados })).toMatchObject(esperado)
    expect(montarRankingOfensivas({ alunos, estados, modalidadeId: adulto.id })).toMatchObject(
      esperado,
    )
    expect(montarRankingOfensivas({ alunos, estados, modalidadeId: infantil.id })).toEqual([])
    expect(estados).toEqual(
      expect.arrayContaining([expect.objectContaining({ alunoId: "crianca", maximoDias: 4 })]),
    )
  })
})
