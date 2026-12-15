import { z } from "zod"
import { MAX_PESSOAS_CHAMADA_FOTO } from "@/lib/chamada-foto"

const id = z.string().min(1).max(64)

export const aulaChamadaFotoSchema = id

export const consultarChamadaFotoSchema = z
  .object({
    aulaId: id,
    alunoIds: z.array(id).min(1).max(MAX_PESSOAS_CHAMADA_FOTO),
  })
  .strict()

export const buscarAlunoChamadaFotoSchema = z.object({
  aulaId: id,
  busca: z.string().trim().min(2).max(120),
})

export const registrarChamadaFotoSchema = z
  .object({
    aulaId: id,
    selecoes: z
      .array(z.object({ alunoId: id, identificadoPorFoto: z.boolean().optional() }).strict())
      .min(1)
      .max(MAX_PESSOAS_CHAMADA_FOTO),
  })
  .strict()
