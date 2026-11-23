import { z } from "zod"
import { situacaoConversaoAulaAvulsa } from "@/lib/aula-avulsa"
import { obterUsuarioAtualApi } from "@/lib/auth/api"
import { db } from "@/lib/db"
import {
  ordemCobrancaPixMatricula,
  pixCobrancaMatriculaDisponivel,
  selecaoStatusCobrancaPix,
  versaoStatusPix,
} from "@/lib/financeiro/status-pix"

export const dynamic = "force-dynamic"

const token = z.string().min(1).max(128)
const versao = z.string().min(1).max(256)
const consultaSchema = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("matricula"), token, versao }),
  z.object({ tipo: z.literal("familia"), token, versao }),
  z.object({ tipo: z.literal("complemento"), versao }),
  z.object({ tipo: z.literal("reativacao"), qrExpiraEmMs: z.number().int().positive() }),
])

const ultimaCobranca = {
  orderBy: ordemCobrancaPixMatricula,
  take: 1,
  select: selecaoStatusCobrancaPix,
}

async function versaoMatricula(tokenAcompanhamento: string) {
  const solicitacao = await db.solicitacaoMatricula.findUnique({
    where: {
      tokenAcompanhamento,
      matriculaFamiliaId: null,
      planoId: { not: null },
      tipoPagamento: { in: ["MENSALISTA", "AULA_AVULSA"] },
    },
    select: { status: true, cobrancasAsaas: ultimaCobranca },
  })
  if (!solicitacao) return null
  const cobranca = solicitacao.cobrancasAsaas[0] ?? null
  return versaoStatusPix(
    solicitacao.status,
    cobranca,
    cobranca ? pixCobrancaMatriculaDisponivel(cobranca) : false,
  )
}

async function versaoFamilia(tokenAcompanhamento: string) {
  const familia = await db.matriculaFamilia.findUnique({
    where: { tokenAcompanhamento },
    select: {
      titularSolicitacaoId: true,
      titularSolicitacao: { select: { planoId: true, cobrancasAsaas: ultimaCobranca } },
      pessoas: { take: 5, select: { id: true, status: true } },
    },
  })
  if (
    !familia?.titularSolicitacao?.planoId ||
    familia.pessoas.length < 2 ||
    familia.pessoas.length > 4 ||
    !familia.pessoas.some((pessoa) => pessoa.id === familia.titularSolicitacaoId)
  ) {
    return null
  }
  const cobranca = familia.titularSolicitacao.cobrancasAsaas[0] ?? null
  return versaoStatusPix(
    familia.pessoas.every((pessoa) => pessoa.status === "APROVADA"),
    cobranca,
    cobranca ? pixCobrancaMatriculaDisponivel(cobranca) : false,
  )
}

async function versaoComplemento(alunoId: string) {
  const acesso = await db.acessoAulaAvulsa.findFirst({
    where: { alunoId },
    orderBy: { criadoEm: "desc" },
    select: {
      aula: { select: { inicio: true } },
      solicitacao: {
        select: {
          cobrancasAsaas: {
            where: { finalidade: "COMPLEMENTO_MENSALIDADE" },
            orderBy: { geracao: "desc" },
            take: 1,
            select: selecaoStatusCobrancaPix,
          },
        },
      },
    },
  })
  if (!acesso) return null
  const agora = new Date()
  const cobranca = acesso.solicitacao.cobrancasAsaas[0] ?? null
  return versaoStatusPix(
    situacaoConversaoAulaAvulsa({ inicioAula: acesso.aula.inicio, agora }),
    cobranca,
    cobranca ? pixCobrancaMatriculaDisponivel(cobranca, agora) : false,
  )
}

function responder(atualizar: boolean, status = 200) {
  return Response.json({ atualizar }, { status, headers: { "Cache-Control": "private, no-store" } })
}

export async function POST(request: Request) {
  const valida = consultaSchema.safeParse(await request.json().catch(() => null))
  if (!valida.success) return responder(false, 400)
  const consulta = valida.data
  if (consulta.tipo === "matricula" || consulta.tipo === "familia") {
    const atual =
      consulta.tipo === "matricula"
        ? await versaoMatricula(consulta.token)
        : await versaoFamilia(consulta.token)
    return responder(atual !== consulta.versao)
  }

  const usuario = await obterUsuarioAtualApi({ somenteLeitura: true })
  if (usuario?.papel !== "ALUNO") return responder(true, 401)
  const aluno = await db.aluno.findUnique({
    where: { usuarioId: usuario.id },
    select: { id: true, status: true, tipo: true },
  })
  if (consulta.tipo === "reativacao") {
    return responder(aluno?.status !== "TRANCADO" || consulta.qrExpiraEmMs <= Date.now())
  }
  if (aluno?.tipo !== "AVULSO" || (aluno.status !== "ATIVO" && aluno.status !== "INADIMPLENTE")) {
    return responder(true)
  }
  return responder((await versaoComplemento(aluno.id)) !== consulta.versao)
}
