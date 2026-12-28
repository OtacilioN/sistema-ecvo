"use server"

import { revalidatePath } from "next/cache"
import { ZodError } from "zod"
import { exigirPapel } from "@/lib/auth/dal"
import { retirarAvisoTv, salvarAvisoTv } from "@/lib/services/avisos-tv.service"

function atualizarAvisos() {
  revalidatePath("/gestao/tv")
  revalidatePath("/professor/tv")
  revalidatePath("/gestao/auditoria")
}

export async function acaoSalvarAvisoTv(_: string, dados: FormData) {
  const usuario = await exigirPapel("PROFESSOR", "GESTOR")
  try {
    await salvarAvisoTv(usuario, { texto: dados.get("texto"), validade: dados.get("validade") })
  } catch (erro) {
    return erro instanceof ZodError
      ? "Escreva um aviso de até 140 caracteres e escolha a duração."
      : "Não foi possível publicar o aviso. Tente novamente."
  }
  atualizarAvisos()
  return ""
}

export async function acaoRetirarAvisoTv(_: string, dados: FormData) {
  const usuario = await exigirPapel("PROFESSOR", "GESTOR")
  try {
    const retirado = await retirarAvisoTv(usuario, {
      id: dados.get("id"),
      atualizadoEm: dados.get("atualizadoEm"),
    })
    if (!retirado) return "Este aviso não está mais disponível nessa versão. Atualize a página."
  } catch {
    return "Não foi possível retirar o aviso. Tente novamente."
  }
  atualizarAvisos()
  return ""
}
