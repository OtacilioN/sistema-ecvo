export const MODELO_CHAMADA_FOTO = "face-api-1.7.15"
export const VERSAO_CONSENTIMENTO_CHAMADA_FOTO = "1"
export const DIMENSAO_VETOR_FACIAL = 128
export const MAX_PESSOAS_CHAMADA_FOTO = 60
export const ROTA_PARTICIPACAO_CHAMADA_FOTO = "/participacao-chamada-foto"

export type AlunoChamadaFoto = { alunoId: string; nome: string }

export type SugestaoChamadaFoto = AlunoChamadaFoto & {
  referenciaId: string
  jaTinhaCheckin: boolean
  inadimplente: boolean
}

export type SelecaoChamadaFoto = { alunoId: string; referenciaId?: string }

export type ResultadoChamadaFoto = {
  alunoId: string
  status: "JA_REGISTRADO" | "REGISTRADO" | "INADIMPLENTE" | "SEM_MATRICULA" | "BLOQUEADO"
  inadimplente?: boolean
  motivo?: string
}

export function encontrarCorrespondenciasFaciais<T extends { vetor: number[] }>(
  rostos: (number[] | null)[],
  referencias: T[],
): (T | null)[] {
  const correspondencias = rostos.map((rosto) => {
    if (!rosto) return null
    let melhor: T | null = null
    let menorDistancia = Number.POSITIVE_INFINITY
    let segundaDistancia = Number.POSITIVE_INFINITY
    for (const referencia of referencias) {
      const distancia = Math.sqrt(
        rosto.reduce((soma, valor, indice) => soma + (valor - referencia.vetor[indice]) ** 2, 0),
      )
      if (distancia < menorDistancia) {
        segundaDistancia = menorDistancia
        menorDistancia = distancia
        melhor = referencia
      } else if (distancia < segundaDistancia) {
        segundaDistancia = distancia
      }
    }
    // Limiar conservador e margem para casos com duas referências parecidas.
    return menorDistancia <= 0.45 && segundaDistancia - menorDistancia >= 0.08 ? melhor : null
  })

  const contagem = new Map<T, number>()
  for (const referencia of correspondencias) {
    if (referencia) contagem.set(referencia, (contagem.get(referencia) ?? 0) + 1)
  }
  return correspondencias.map((referencia) =>
    referencia && contagem.get(referencia) === 1 ? referencia : null,
  )
}
