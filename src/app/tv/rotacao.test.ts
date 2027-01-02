import { describe, expect, it } from "vitest"
import { quadroAtual, tempoAteConsulta } from "./rotacao"

const aula = {
  modalidade: "Boxe",
  turma: null,
  inicio: 0,
  fim: 30_000,
  nomes: Array.from({ length: 25 }, (_, i) => `Aluno ${i}`),
}
const proxima = { modalidade: "Jiu-Jitsu", turma: null, inicio: 33_000, fim: 60_000 }
const dados = {
  agora: 0,
  fusoMinutos: -180,
  aulas: [aula],
  proxima,
  avisos: [
    { texto: "Treino no sábado", expiraEm: 25_000 },
    { texto: "Leve o kimono", expiraEm: 50_000 },
  ],
}

describe("TV sempre ligada", () => {
  it("percorre todos os nomes sem mudar o total e volta ao começo", () => {
    const paginas = [0, 10, 20].map((t) => quadroAtual(dados, 0, t))
    expect(paginas.flatMap((p) => p.nomes)).toEqual(aula.nomes)
    expect(paginas.every((p) => p.aula.nomes.length === 25)).toBe(true)
    expect(quadroAtual(dados, 0, 30).pagina).toBe(1)
  })
  it("intercala turmas simultâneas sem misturar alunos ou perder páginas", () => {
    const duas = { ...dados, aulas: [aula, { ...aula, nomes: ["Bia"] }] }
    expect(quadroAtual(duas, 0, 0).nomes[0]).toBe("Aluno 0")
    expect(quadroAtual(duas, 0, 10).nomes).toEqual(["Bia"])
    expect(quadroAtual(duas, 0, 20).nomes[0]).toBe("Aluno 12")
    expect(quadroAtual(duas, 0, 30).nomes).toEqual(["Bia"])
  })
  it("tira nomes e avisos vencidos até sem nova resposta do servidor", () => {
    expect(quadroAtual(dados, 0, 0).aviso).toBe("Treino no sábado")
    expect(quadroAtual(dados, 15_000, 15).aviso).toBe("Leve o kimono")
    expect(quadroAtual(dados, 30_000, 30)).toMatchObject({
      nomes: [],
      total: 0,
      proxima,
      aviso: "Leve o kimono",
    })
    expect(quadroAtual(dados, 50_000, 50)).toMatchObject({
      nomes: [],
      proxima: null,
      aviso: undefined,
    })
  })
  it("antecipa a consulta para o início e o fim da aula", () => {
    expect(tempoAteConsulta(dados)).toBe(10_000)
    expect(tempoAteConsulta({ ...dados, agora: 28_000 })).toBe(2_000)
    expect(tempoAteConsulta({ ...dados, agora: 30_000, aulas: [] })).toBe(3_000)
  })
})
