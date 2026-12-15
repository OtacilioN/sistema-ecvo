"use server"

import { revalidatePath } from "next/cache"
import { exigirPapel, sessaoOpcional } from "@/lib/auth/dal"
import { ROTA_PARTICIPACAO_CHAMADA_FOTO } from "@/lib/chamada-foto"
import {
  buscarAlunoChamadaFoto,
  consultarChamadaFoto,
  listarCandidatosReferenciaChamadaFoto,
  registrarChamadaFoto,
} from "@/lib/services/chamada-foto.service"
import { revogarReferenciaChamadaFoto } from "@/lib/services/referencia-chamada-foto.service"
import {
  aulaChamadaFotoSchema,
  buscarAlunoChamadaFotoSchema,
  consultarChamadaFotoSchema,
  registrarChamadaFotoSchema,
} from "@/lib/validations/chamada-foto"

export async function acaoListarCandidatosReferenciaChamadaFoto(aulaId: string) {
  const usuario = await exigirPapel("PROFESSOR", "GESTOR")
  const entrada = aulaChamadaFotoSchema.safeParse(aulaId)
  if (!entrada.success) return { erro: "Selecione uma aula válida." }
  return listarCandidatosReferenciaChamadaFoto(entrada.data, usuario)
}

export async function acaoConsultarChamadaFoto(dados: unknown) {
  const usuario = await exigirPapel("PROFESSOR", "GESTOR")
  const entrada = consultarChamadaFotoSchema.safeParse(dados)
  if (!entrada.success) return { erro: "Não foi possível consultar os alunos da foto." }
  return consultarChamadaFoto(entrada.data.aulaId, usuario, entrada.data.alunoIds)
}

export async function acaoBuscarAlunoChamadaFoto(dados: unknown) {
  const usuario = await exigirPapel("PROFESSOR", "GESTOR")
  const entrada = buscarAlunoChamadaFotoSchema.safeParse(dados)
  if (!entrada.success) return { erro: "Digite pelo menos duas letras do nome." }
  return buscarAlunoChamadaFoto(entrada.data.aulaId, usuario, entrada.data.busca)
}

export async function acaoRegistrarChamadaFoto(dados: unknown) {
  const usuario = await exigirPapel("PROFESSOR", "GESTOR")
  const entrada = registrarChamadaFotoSchema.safeParse(dados)
  if (!entrada.success) return { erro: "Selecione as pessoas que aparecem na foto." }
  const { aulaId, selecoes } = entrada.data
  const resultado = await registrarChamadaFoto(aulaId, usuario, selecoes)
  if (resultado.resultados?.some((pessoa) => pessoa.status === "REGISTRADO")) {
    revalidatePath(`/professor/aula/${aulaId}`)
    revalidatePath(`/gestao/turmas/aula/${aulaId}`)
    revalidatePath("/gestao/checkin")
    revalidatePath("/gestao/auditoria")
    revalidatePath("/aluno", "layout")
  }
  return resultado
}

export async function acaoRevogarReferenciaChamadaFoto() {
  const sessao = await sessaoOpcional()
  if (sessao?.papel !== "ALUNO")
    return { erro: "Entre na sua conta de aluno para retirar a autorização." }
  const resultado = await revogarReferenciaChamadaFoto(sessao.sub)
  if (!resultado.erro) {
    revalidatePath(ROTA_PARTICIPACAO_CHAMADA_FOTO)
    revalidatePath("/aluno/perfil")
    revalidatePath("/reativar-matricula")
  }
  return resultado
}
