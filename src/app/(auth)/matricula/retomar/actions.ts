"use server"

import { z } from "zod"
import { solicitarRetomadaMatricula } from "@/lib/services/retomada-matricula.service"

export type EstadoRetomada = { solicitado?: boolean; erro?: string } | undefined

export async function acaoSolicitarRetomada(
  _: EstadoRetomada,
  formData: FormData,
): Promise<EstadoRetomada> {
  const email = z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email())
    .safeParse(formData.get("email"))
  if (!email.success) return { erro: "Informe um e-mail válido." }
  try {
    await solicitarRetomadaMatricula(email.data)
  } catch {
    // A resposta pública não deve confirmar se o e-mail tem um pedido.
    console.error("[retomada-matricula] não foi possível enviar o link")
  }
  return { solicitado: true }
}
