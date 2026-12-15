import { describe, expect, it } from "vitest"
import { DIMENSAO_VETOR_FACIAL, encontrarCorrespondenciasFaciais } from "@/lib/chamada-foto"

function vetor(...valores: number[]) {
  return [...valores, ...Array<number>(DIMENSAO_VETOR_FACIAL - valores.length).fill(0)]
}

describe("correspondências da chamada por foto", () => {
  const alice = { alunoId: "alice", vetor: vetor(0.7, 0.3) }
  const bruno = { alunoId: "bruno", vetor: vetor(0.3, 0.7) }

  it("sugere cada aluno apenas para um rosto e preserva a posição dos não reconhecidos", () => {
    expect(
      encontrarCorrespondenciasFaciais(
        [vetor(0.68, 0.31), null, vetor(0.31, 0.69)],
        [alice, bruno],
      ),
    ).toEqual([alice, null, bruno])
  })

  it("rejeita rosto distante e rosto com candidatos próximos entre si", () => {
    expect(
      encontrarCorrespondenciasFaciais([vetor(-0.5, -0.5), vetor(0.5, 0.49)], [alice, bruno]),
    ).toEqual([null, null])
  })

  it("deixa os dois rostos para revisão quando disputam a mesma identificação", () => {
    expect(
      encontrarCorrespondenciasFaciais([vetor(0.7, 0.31), vetor(0.71, 0.29)], [alice, bruno]),
    ).toEqual([null, null])
  })
})
