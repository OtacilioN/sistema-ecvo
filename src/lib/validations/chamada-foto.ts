import { z } from "zod"
import { DIMENSAO_VETOR_FACIAL, MAX_PESSOAS_CHAMADA_FOTO } from "@/lib/chamada-foto"

const id = z.string().min(1).max(64)

export const vetorFacialSchema = z
  .array(z.number().min(-4).max(4))
  .length(DIMENSAO_VETOR_FACIAL)
  .refine((vetor) => vetor.some((valor) => valor !== 0))

export const analisarChamadaFotoSchema = z.object({
  aulaId: id,
  vetores: z.array(vetorFacialSchema.nullable()).min(1).max(MAX_PESSOAS_CHAMADA_FOTO),
})

export const buscarAlunoChamadaFotoSchema = z.object({
  aulaId: id,
  busca: z.string().trim().min(2).max(120),
})

export const registrarChamadaFotoSchema = z.object({
  aulaId: id,
  selecoes: z
    .array(z.object({ alunoId: id, referenciaId: id.optional() }))
    .min(1)
    .max(MAX_PESSOAS_CHAMADA_FOTO),
})
