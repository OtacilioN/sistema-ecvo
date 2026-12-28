"use server"

import { revalidatePath } from "next/cache"
import { exigirPapel } from "@/lib/auth/dal"
import { desconectarTv, gerarCodigoTv } from "@/lib/services/pareamento-tv.service"

export async function gerarCodigoTvAction() {
  const gestor = await exigirPapel("GESTOR")
  const resultado = await gerarCodigoTv(gestor.id)
  revalidatePath("/gestao/tv")
  return resultado
}

export async function desconectarTvAction() {
  const gestor = await exigirPapel("GESTOR")
  await desconectarTv(gestor.id)
  revalidatePath("/gestao/tv")
}
