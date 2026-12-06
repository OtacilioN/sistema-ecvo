"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { exigirPapel } from "@/lib/auth/dal"
import { credenciaisDeMatriculaAguardandoProfessor } from "@/lib/auth/matricula-pendente"
import { liberarRetomadaAposConflito } from "@/lib/auth/retomada-matricula"
import {
  assinaturaArquivoComprovanteValida,
  validarComprovanteMatricula,
} from "@/lib/comprovantes-matricula"
import { MENSAGEM_MATRICULA_AGUARDANDO_PROFESSOR } from "@/lib/matricula-mensagens"
import {
  aprovarMatricula,
  rejeitarMatricula,
  solicitarMatricula,
} from "@/lib/services/matricula.service"
import { solicitarMatriculaFamilia } from "@/lib/services/matricula-familia.service"
import {
  gerarCobrancaMatriculaAsaas,
  gerarPagamentoMatriculaFamilia,
  reemitirCobrancaMatriculaAsaas,
  reemitirPagamentoMatriculaFamilia,
} from "@/lib/services/pagamento-matricula.service"
import {
  excluirComprovanteMatriculaSeExistir,
  salvarComprovanteMatricula,
} from "@/lib/storage/blob-comprovantes-matricula"
import {
  aprovacaoMatriculaSchema,
  rejeicaoMatriculaSchema,
  solicitacaoMatriculaSchema,
} from "@/lib/validations/matricula"

export type EstadoMatricula = { erro?: string; ok?: boolean; retomar?: boolean } | undefined

function primeiroErro(issues: { message: string }[]) {
  return issues[0]?.message ?? "Revise os dados informados."
}

export async function acaoSolicitarMatriculaFamilia(
  _: EstadoMatricula,
  formData: FormData,
): Promise<EstadoMatricula> {
  const quantidade = Number(formData.get("quantidadePessoas"))
  if (!Number.isInteger(quantidade) || quantidade < 2 || quantidade > 4) {
    return { erro: "O plano família exige de 2 a 4 pessoas." }
  }
  const pessoas = Array.from({ length: quantidade }, (_, indice) => {
    const campo = (nome: string) => formData.get(`pessoas.${indice}.${nome}`)
    return {
      nome: campo("nome"),
      email: campo("email"),
      senha: campo("senha"),
      confirmarSenha: campo("confirmarSenha"),
      cpf: campo("cpf"),
      telefone: campo("telefone"),
      dataNascimento: campo("dataNascimento"),
      endereco: campo("endereco"),
      contatoEmergencia: campo("contatoEmergencia"),
      restricoesMedicas: campo("restricoesMedicas"),
      modalidadeIds: formData.getAll(`pessoas.${indice}.modalidadeIds`),
      tipoPagamento: "MENSALISTA",
      beneficioAtivoDeclarado: false,
      aceiteDados: formData.get("aceiteDados"),
    }
  })
  let resultado: Awaited<ReturnType<typeof solicitarMatriculaFamilia>>
  try {
    resultado = await solicitarMatriculaFamilia({ pessoas })
  } catch {
    return { erro: "Não foi possível enviar a matrícula família. Tente novamente em instantes." }
  }
  if (!resultado.ok) {
    const retomar = "retomar" in resultado && resultado.retomar === true
    if (retomar) await liberarRetomadaAposConflito()
    return { erro: resultado.motivo, retomar }
  }
  const token = resultado.matriculaFamilia.tokenAcompanhamento
  await gerarPagamentoMatriculaFamilia(token)
  redirect(`/matricula/familia/pagamento/${token}`)
}

export async function acaoGerarPagamentoMatriculaFamilia(formData: FormData) {
  const token = formData.get("token")
  if (typeof token !== "string" || token.length < 10) return
  await gerarPagamentoMatriculaFamilia(token, { verificar: true })
  revalidatePath(`/matricula/familia/pagamento/${token}`)
}

export async function acaoReemitirPagamentoMatriculaFamilia(formData: FormData) {
  const token = formData.get("token")
  if (typeof token !== "string" || token.length < 10) return
  await reemitirPagamentoMatriculaFamilia(token)
  revalidatePath(`/matricula/familia/pagamento/${token}`)
}

export async function acaoSolicitarMatricula(
  _: EstadoMatricula,
  formData: FormData,
): Promise<EstadoMatricula> {
  const cupom = formData.get("cupom")
  if (cupom !== null && cupom !== "alunos-antigos") {
    return { erro: "Cupom de matrícula inválido." }
  }
  const parsed = solicitacaoMatriculaSchema.safeParse({
    nome: formData.get("nome"),
    email: formData.get("email"),
    senha: formData.get("senha"),
    confirmarSenha: formData.get("confirmarSenha"),
    cpf: formData.get("cpf"),
    telefone: formData.get("telefone"),
    dataNascimento: formData.get("dataNascimento"),
    endereco: formData.get("endereco"),
    contatoEmergencia: formData.get("contatoEmergencia"),
    restricoesMedicas: formData.get("restricoesMedicas"),
    modalidadeIds: formData.getAll("modalidadeIds"),
    tipoPagamento: formData.get("tipoPagamento"),
    aulaAvulsaId: formData.get("aulaAvulsaId"),
    beneficioAtivoDeclarado: formData.get("beneficioAtivoDeclarado"),
    aceiteDados: formData.get("aceiteDados"),
  })
  if (!parsed.success) return { erro: primeiroErro(parsed.error.issues) }
  if (
    cupom &&
    (parsed.data.tipoPagamento !== "MENSALISTA" || parsed.data.modalidadeIds.length !== 1)
  ) {
    return { erro: "Este desconto é válido para uma modalidade na matrícula mensalista." }
  }

  const valorArquivo =
    parsed.data.tipoPagamento === "MENSALISTA" ? formData.get("comprovante") : null
  const arquivo = valorArquivo instanceof File && valorArquivo.size > 0 ? valorArquivo : null
  const arquivoValido = validarComprovanteMatricula(arquivo)
  if (!arquivoValido.ok) return { erro: arquivoValido.motivo }
  if (arquivo && !(await assinaturaArquivoComprovanteValida(arquivo))) {
    return { erro: "O conteúdo do arquivo não corresponde ao formato informado." }
  }

  let comprovanteUrl: string | null = null
  let resultado: Awaited<ReturnType<typeof solicitarMatricula>>

  try {
    const comprovante = arquivo ? await salvarComprovanteMatricula(arquivo) : null
    comprovanteUrl = comprovante?.url ?? null
    resultado = await solicitarMatricula({
      ...parsed.data,
      descontoAlunoAntigo: cupom === "alunos-antigos",
      comprovante:
        arquivo && comprovante
          ? {
              url: comprovante.url,
              contentType: arquivo.type,
              nomeOriginal: arquivo.name,
            }
          : null,
    })
  } catch {
    await excluirComprovanteMatriculaSeExistir(comprovanteUrl)
    return { erro: "Não foi possível enviar sua matrícula. Tente novamente em instantes." }
  }

  if (!resultado.ok) {
    await excluirComprovanteMatriculaSeExistir(comprovanteUrl)
    const retomar = "retomar" in resultado && resultado.retomar === true
    if (!retomar) return { erro: resultado.motivo }
    await liberarRetomadaAposConflito()
    const aguardaProfessor = await credenciaisDeMatriculaAguardandoProfessor(parsed.data)
    return {
      erro: aguardaProfessor ? MENSAGEM_MATRICULA_AGUARDANDO_PROFESSOR : resultado.motivo,
      retomar: true,
    }
  }

  if (parsed.data.tipoPagamento === "MENSALISTA" || parsed.data.tipoPagamento === "AULA_AVULSA") {
    await gerarCobrancaMatriculaAsaas(resultado.solicitacao.tokenAcompanhamento)
    redirect(`/matricula/pagamento/${resultado.solicitacao.tokenAcompanhamento}`)
  }
  redirect(`/matricula/enviada?tipoPagamento=${parsed.data.tipoPagamento.toLowerCase()}`)
}

export async function acaoGerarPagamentoMatricula(formData: FormData) {
  const token = formData.get("token")
  if (typeof token !== "string" || token.length < 10) return
  await gerarCobrancaMatriculaAsaas(token, { verificar: true })
  revalidatePath(`/matricula/pagamento/${token}`)
}

export async function acaoReemitirPagamentoMatricula(formData: FormData) {
  const token = formData.get("token")
  if (typeof token !== "string" || token.length < 10) return
  await reemitirCobrancaMatriculaAsaas(token)
  revalidatePath(`/matricula/pagamento/${token}`)
}

export async function acaoAprovarMatricula(
  _: EstadoMatricula,
  formData: FormData,
): Promise<EstadoMatricula> {
  const gestor = await exigirPapel("GESTOR")
  const parsed = aprovacaoMatriculaSchema.safeParse({
    solicitacaoId: formData.get("solicitacaoId"),
    diaVencimento: formData.get("diaVencimento") ?? undefined,
  })
  if (!parsed.success) return { erro: primeiroErro(parsed.error.issues) }

  const resultado = await aprovarMatricula({ ...parsed.data, autorId: gestor.id })
  if (!resultado.ok) return { erro: resultado.motivo }

  revalidatePath("/gestao/matriculas-pendentes")
  revalidatePath("/gestao/alunos")
  revalidatePath("/gestao/financeiro")
  revalidatePath("/gestao/auditoria")
  return { ok: true }
}

export async function acaoRejeitarMatricula(
  _: EstadoMatricula,
  formData: FormData,
): Promise<EstadoMatricula> {
  const gestor = await exigirPapel("GESTOR")
  const parsed = rejeicaoMatriculaSchema.safeParse({
    solicitacaoId: formData.get("solicitacaoId"),
    justificativa: formData.get("justificativa"),
  })
  if (!parsed.success) return { erro: primeiroErro(parsed.error.issues) }

  const resultado = await rejeitarMatricula({ ...parsed.data, autorId: gestor.id })
  if (!resultado.ok) return { erro: resultado.motivo }

  revalidatePath("/gestao/matriculas-pendentes")
  revalidatePath("/gestao/auditoria")
  return { ok: true }
}
