"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { alunoComMatriculaCancelada } from "@/lib/alunos/status"
import { ROTA_CHAMADA } from "@/lib/auth/chamada-rapida"
import {
  exigirPapel,
  getUsuarioAtual,
  HOME_POR_PAPEL,
  ROTA_REATIVACAO_MATRICULA,
} from "@/lib/auth/dal"
import { credenciaisDeMatriculaAguardandoProfessor } from "@/lib/auth/matricula-pendente"
import { verificarSenha } from "@/lib/auth/senha"
import { criarSessao, destruirSessao } from "@/lib/auth/session"
import { ID_PAINEL_CHAMADA_FOTO } from "@/lib/chamada-foto"
import { db } from "@/lib/db"
import { MENSAGEM_MATRICULA_AGUARDANDO_PROFESSOR } from "@/lib/matricula-mensagens"
import { trancarAvulsosExpirados } from "@/lib/services/matricula-trancada.service"
import { trancarAlunosInadimplentes } from "@/lib/services/trancamento-inadimplencia.service"
import {
  alterarSenhaPropria,
  atualizarFotoUsuario,
  redefinirSenhaUsuario,
} from "@/lib/services/usuario.service"
import {
  alterarMinhaSenhaSchema,
  atualizarFotoUsuarioSchema,
  atualizarMinhaFotoSchema,
  loginSchema,
  redefinirSenhaUsuarioSchema,
} from "@/lib/validations/auth"

import { aulaChamadaFotoSchema } from "@/lib/validations/chamada-foto"

export type EstadoLogin = { erro?: string; aviso?: string } | undefined
export type EstadoSenha = { erro?: string; ok?: boolean } | undefined
export type EstadoFoto = { erro?: string; ok?: boolean } | undefined

function primeiroErro(issues: { message: string }[]): string {
  return issues[0]?.message ?? "Dados inválidos."
}

export async function entrar(_anterior: EstadoLogin, formData: FormData): Promise<EstadoLogin> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    senha: formData.get("senha"),
  })
  if (!parsed.success) return { erro: "Informe e-mail e senha válidos." }

  const { email, senha } = parsed.data
  const usuario = await db.usuario.findUnique({
    where: { email },
    include: { aluno: { select: { id: true, status: true } } },
  })

  // Mensagem genérica para não revelar se o e-mail existe (segurança).
  const credenciaisInvalidas = { erro: "E-mail ou senha incorretos." }
  if (!usuario) {
    return (await credenciaisDeMatriculaAguardandoProfessor({ email, senha }))
      ? { aviso: MENSAGEM_MATRICULA_AGUARDANDO_PROFESSOR }
      : credenciaisInvalidas
  }
  if (!usuario.ativo) return credenciaisInvalidas

  const ok = await verificarSenha(senha, usuario.senhaHash)
  if (!ok) return credenciaisInvalidas

  if (
    usuario.papel === "ALUNO" &&
    usuario.aluno &&
    alunoComMatriculaCancelada(usuario.aluno.status)
  ) {
    return { erro: "Matrícula cancelada. Procure a gestão." }
  }

  if (usuario.papel === "ALUNO" && usuario.aluno) {
    await trancarAvulsosExpirados({ alunoId: usuario.aluno.id })
    await trancarAlunosInadimplentes({ alunoId: usuario.aluno.id })
    const aluno = await db.aluno.findUnique({
      where: { id: usuario.aluno.id },
      select: { status: true },
    })
    if (!aluno || alunoComMatriculaCancelada(aluno.status)) {
      return { erro: "Matrícula cancelada. Procure a gestão." }
    }
    usuario.aluno.status = aluno.status
  }
  await criarSessao({
    sub: usuario.id,
    papel: usuario.papel,
    nome: usuario.nome,
    versao: usuario.sessaoVersao,
  })
  if (usuario.papel === "ALUNO" && usuario.aluno?.status === "TRANCADO") {
    redirect(ROTA_REATIVACAO_MATRICULA)
  }
  const aulaChamadaFoto = aulaChamadaFotoSchema.safeParse(formData.get("aulaChamadaFoto"))
  if (aulaChamadaFoto.success && (usuario.papel === "GESTOR" || usuario.papel === "PROFESSOR")) {
    redirect(
      `${ROTA_CHAMADA}?aulaId=${encodeURIComponent(aulaChamadaFoto.data)}#${ID_PAINEL_CHAMADA_FOTO}`,
    )
  }
  redirect(HOME_POR_PAPEL[usuario.papel])
}

export async function sair() {
  await destruirSessao()
  redirect("/login")
}

export async function acaoAlterarMinhaSenha(
  _: EstadoSenha,
  formData: FormData,
): Promise<EstadoSenha> {
  const usuario = await getUsuarioAtual()
  const parsed = alterarMinhaSenhaSchema.safeParse({
    senhaAtual: formData.get("senhaAtual"),
    novaSenha: formData.get("novaSenha"),
    confirmarSenha: formData.get("confirmarSenha"),
  })
  if (!parsed.success) return { erro: primeiroErro(parsed.error.issues) }

  const resultado = await alterarSenhaPropria({
    usuarioId: usuario.id,
    senhaAtual: parsed.data.senhaAtual,
    novaSenha: parsed.data.novaSenha,
  })
  if (!resultado.ok) return { erro: resultado.motivo }

  revalidatePath("/gestao/auditoria")
  return { ok: true }
}

export async function acaoRedefinirSenhaUsuario(
  _: EstadoSenha,
  formData: FormData,
): Promise<EstadoSenha> {
  const gestor = await exigirPapel("GESTOR")
  const parsed = redefinirSenhaUsuarioSchema.safeParse({
    usuarioId: formData.get("usuarioId"),
    novaSenha: formData.get("novaSenha"),
    confirmarSenha: formData.get("confirmarSenha"),
  })
  if (!parsed.success) return { erro: primeiroErro(parsed.error.issues) }

  const resultado = await redefinirSenhaUsuario({
    usuarioId: parsed.data.usuarioId,
    novaSenha: parsed.data.novaSenha,
    autorId: gestor.id,
  })
  if (!resultado.ok) return { erro: resultado.motivo }

  revalidatePath("/gestao/usuarios")
  revalidatePath("/gestao/gestores")
  revalidatePath("/gestao/auditoria")
  return { ok: true }
}

export async function acaoAtualizarMinhaFoto(
  _: EstadoFoto,
  formData: FormData,
): Promise<EstadoFoto> {
  const usuario = await getUsuarioAtual()
  const parsed = atualizarMinhaFotoSchema.safeParse({
    fotoUrl: formData.get("fotoUrl"),
  })
  if (!parsed.success) return { erro: primeiroErro(parsed.error.issues) }

  const resultado = await atualizarFotoUsuario({
    usuarioId: usuario.id,
    fotoUrl: parsed.data.fotoUrl,
    autorId: usuario.id,
  })
  if (!resultado.ok) return { erro: resultado.motivo }

  revalidarFotoUsuario(usuario.papel)
  return { ok: true }
}

export async function acaoAtualizarFotoUsuario(
  _: EstadoFoto,
  formData: FormData,
): Promise<EstadoFoto> {
  const gestor = await exigirPapel("GESTOR")
  const parsed = atualizarFotoUsuarioSchema.safeParse({
    usuarioId: formData.get("usuarioId"),
    fotoUrl: formData.get("fotoUrl"),
  })
  if (!parsed.success) return { erro: primeiroErro(parsed.error.issues) }

  const resultado = await atualizarFotoUsuario({
    usuarioId: parsed.data.usuarioId,
    fotoUrl: parsed.data.fotoUrl,
    autorId: gestor.id,
  })
  if (!resultado.ok) return { erro: resultado.motivo }

  revalidarFotoUsuario()
  return { ok: true }
}

function revalidarFotoUsuario(papel?: "GESTOR" | "SECRETARIA" | "PROFESSOR" | "ALUNO") {
  revalidatePath("/gestao/auditoria")
  revalidatePath("/gestao/usuarios")
  revalidatePath("/gestao/gestores")

  if (!papel || papel === "GESTOR" || papel === "SECRETARIA") revalidatePath("/gestao/perfil")
  if (!papel || papel === "PROFESSOR") {
    revalidatePath("/professor/perfil")
    revalidatePath("/gestao/professores")
  }
  if (!papel || papel === "ALUNO") {
    revalidatePath("/aluno/perfil")
    revalidatePath("/gestao/alunos")
  }
}
