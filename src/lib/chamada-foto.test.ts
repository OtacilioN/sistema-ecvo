import { describe, expect, it } from "vitest"
import { suggestPhotoMatches } from "@/lib/chamada-foto-correspondencias"

function face(first: number, second: number, third = 0) {
  const embedding = new Float32Array(128)
  embedding.set([first, second, third])
  return { embedding }
}

describe("correspondências da chamada por foto", () => {
  const ana = face(1, 0)
  const beto = face(0, 1)
  const references = new Map([
    ["ana", ana.embedding],
    ["beto", beto.embedding],
  ])

  it("sugere correspondências distintas e mantém rostos desconhecidos sem identificação", () => {
    expect(suggestPhotoMatches([beto, face(0, 0, 1), ana], references)).toEqual([
      { faceIndex: 0, memberId: "beto" },
      { faceIndex: 2, memberId: "ana" },
    ])
  })

  it("rejeita candidatos próximos entre si mesmo com similaridade alta", () => {
    expect(suggestPhotoMatches([face(Math.SQRT1_2, Math.SQRT1_2)], references)).toEqual([])
  })

  it("deixa um aluno sem sugestão quando mais de um rosto pode ser dele", () => {
    const ambiguous = face(0.73, Math.sqrt(1 - 0.73 ** 2))
    expect(suggestPhotoMatches([ana, ambiguous, beto], references)).toEqual([
      { faceIndex: 2, memberId: "beto" },
    ])
  })

  it("exige similaridade mínima mesmo com uma única referência cadastrada", () => {
    expect(suggestPhotoMatches([beto], new Map([["ana", ana.embedding]]))).toEqual([])
  })
})
