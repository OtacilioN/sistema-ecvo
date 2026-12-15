import "server-only"
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto"
import { alunoContaOperacionalmente } from "@/lib/alunos/status"
import { MODELO_CHAMADA_FOTO, VERSAO_CONSENTIMENTO_CHAMADA_FOTO } from "@/lib/chamada-foto"
import { db } from "@/lib/db"
import { registrarLog } from "@/lib/services/auditoria.service"
import { menorDeIdade } from "@/lib/termo-responsabilidade"
import { vetorFacialSchema } from "@/lib/validations/chamada-foto"

function chaveChamadaFoto() {
  const chave = Buffer.from(process.env.CHAMADA_FOTO_CHAVE ?? "", "base64")
  return chave.length === 32 ? chave : null
}

export function chamadaFotoHabilitada() {
  return Boolean(chaveChamadaFoto())
}

export function adultoChamadaFoto(dataNascimento: Date | null) {
  return Boolean(dataNascimento && !menorDeIdade(dataNascimento))
}

function dadosAutenticados(alunoId: string) {
  return Buffer.from(`${alunoId}:${MODELO_CHAMADA_FOTO}:${VERSAO_CONSENTIMENTO_CHAMADA_FOTO}`)
}

export function abrirReferenciaChamadaFoto(referencia: { alunoId: string; vetorCifrado: string }) {
  try {
    const chave = chaveChamadaFoto()
    if (!chave) return null
    const envelope = Buffer.from(referencia.vetorCifrado, "base64")
    const decifrador = createDecipheriv("aes-256-gcm", chave, envelope.subarray(0, 12))
    decifrador.setAAD(dadosAutenticados(referencia.alunoId))
    decifrador.setAuthTag(envelope.subarray(12, 28))
    const texto = Buffer.concat([decifrador.update(envelope.subarray(28)), decifrador.final()])
    const vetor = vetorFacialSchema.safeParse(JSON.parse(texto.toString("utf8")))
    return vetor.success ? vetor.data : null
  } catch {
    return null
  }
}

export async function consultarParticipacaoChamadaFoto(usuarioId: string) {
  const aluno = await db.aluno.findUnique({
    where: { usuarioId },
    select: {
      status: true,
      dataNascimento: true,
      usuario: { select: { dataNascimento: true } },
      referenciaChamadaFoto: { select: { id: true } },
    },
  })
  return {
    temReferencia: Boolean(aluno?.referenciaChamadaFoto),
    podeCadastrar: Boolean(
      aluno &&
        chamadaFotoHabilitada() &&
        alunoContaOperacionalmente(aluno.status) &&
        adultoChamadaFoto(aluno.dataNascimento ?? aluno.usuario.dataNascimento),
    ),
  }
}

export async function autorizarReferenciaChamadaFoto(usuarioId: string, vetor: number[]) {
  const chave = chaveChamadaFoto()
  if (!chave) return { erro: "O piloto de chamada por foto está indisponível." }

  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "usuarioId" = ${usuarioId} FOR UPDATE`
    const aluno = await tx.aluno.findUnique({
      where: { usuarioId },
      select: {
        id: true,
        status: true,
        dataNascimento: true,
        usuario: { select: { dataNascimento: true } },
      },
    })
    if (
      !aluno ||
      !alunoContaOperacionalmente(aluno.status) ||
      !adultoChamadaFoto(aluno.dataNascimento ?? aluno.usuario.dataNascimento)
    ) {
      return {
        erro: "O piloto está disponível para alunos adultos com data de nascimento cadastrada e matrícula ativa.",
      }
    }

    const iv = randomBytes(12)
    const cifrador = createCipheriv("aes-256-gcm", chave, iv)
    cifrador.setAAD(dadosAutenticados(aluno.id))
    const corpo = Buffer.concat([cifrador.update(JSON.stringify(vetor), "utf8"), cifrador.final()])
    const dados = {
      id: randomUUID(),
      modelo: MODELO_CHAMADA_FOTO,
      versaoConsentimento: VERSAO_CONSENTIMENTO_CHAMADA_FOTO,
      autorizadoEm: new Date(),
      vetorCifrado: Buffer.concat([iv, cifrador.getAuthTag(), corpo]).toString("base64"),
    }
    await tx.referenciaChamadaFoto.upsert({
      where: { alunoId: aluno.id },
      create: { alunoId: aluno.id, ...dados },
      update: dados,
    })
    await registrarLog(
      {
        autorId: usuarioId,
        acao: "CONFIGURACAO",
        entidade: "ReferenciaChamadaFoto",
        entidadeId: aluno.id,
        valorNovo: { autorizado: true, versaoConsentimento: dados.versaoConsentimento },
      },
      tx,
    )
    return { ok: true as const }
  })
}

export async function revogarReferenciaChamadaFoto(usuarioId: string) {
  return db.$transaction(async (tx) => {
    const [aluno] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT "id" FROM "Aluno" WHERE "usuarioId" = ${usuarioId} FOR UPDATE`
    if (!aluno) return { erro: "Cadastro de aluno não localizado." }
    const removidas = await tx.referenciaChamadaFoto.deleteMany({ where: { alunoId: aluno.id } })
    if (removidas.count) {
      await registrarLog(
        {
          autorId: usuarioId,
          acao: "CONFIGURACAO",
          entidade: "ReferenciaChamadaFoto",
          entidadeId: aluno.id,
          valorNovo: { autorizado: false },
        },
        tx,
      )
    }
    return { ok: true as const }
  })
}
