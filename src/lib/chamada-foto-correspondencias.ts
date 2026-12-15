// Pilot defaults. Tune with labeled captures from the intended setting before wider use.
const minimumSimilarity = 0.5
const minimumLead = 0.08
const embeddingSize = 128

type PhotoFaceMatch = { faceIndex: number; memberId: string }

export function suggestPhotoMatches(
  faces: readonly { embedding: Float32Array }[],
  references: ReadonlyMap<string, Float32Array>,
): PhotoFaceMatch[] {
  const matches: PhotoFaceMatch[] = []
  const countsByMember = new Map<string, number>()

  for (const [faceIndex, { embedding }] of faces.entries()) {
    if (embedding.length !== embeddingSize) continue
    let bestMemberId: string | undefined
    let bestScore = -Infinity
    let nextScore = -Infinity

    for (const [memberId, reference] of references) {
      if (reference.length !== embeddingSize) continue
      // The engine normalizes both vectors, so the dot product is cosine similarity.
      let score = 0
      for (let index = 0; index < embeddingSize; index++)
        score += embedding[index] * reference[index]
      if (!Number.isFinite(score)) continue
      if (score > bestScore) {
        nextScore = bestScore
        bestScore = score
        bestMemberId = memberId
      } else {
        nextScore = Math.max(nextScore, score)
      }
    }

    if (bestMemberId === undefined || bestScore < minimumSimilarity) continue
    countsByMember.set(bestMemberId, (countsByMember.get(bestMemberId) ?? 0) + 1)
    if (bestScore - nextScore >= minimumLead) matches.push({ faceIndex, memberId: bestMemberId })
  }

  return matches.filter(({ memberId }) => countsByMember.get(memberId) === 1)
}
