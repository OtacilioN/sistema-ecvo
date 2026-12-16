import "server-only"
import {
  type CobrancaMatriculaAsaas,
  type FinalidadeCobrancaMatriculaAsaas,
  Prisma,
  type StatusCobrancaAsaas,
} from "@prisma/client"
import { alunoContaOperacionalmente } from "@/lib/alunos/status"
import {
  type CobrancaAsaas as CobrancaRemotaAsaas,
  criarClienteAsaas,
  criarCobrancaAsaas,
  erroApiAsaasTemCodigo,
  excluirCobrancaAsaas,
  listarClientesAsaas,
  listarCobrancasAsaas,
  obterCobrancaAsaas,
  obterQrCodePixAsaas,
  type QrCodePixAsaas,
} from "@/lib/asaas/client"
import { interpretarDataAsaas } from "@/lib/asaas/datas"
import {
  proximoStatusCobrancaAsaas,
  statusCobrancaMatriculaPorStatusAsaas,
} from "@/lib/asaas/estado"
import { faturaPixComplementoDisponivel, urlFaturaAsaas } from "@/lib/asaas/fatura"
import { mensagemErroAsaasSegura } from "@/lib/asaas/seguranca"
import {
  planoCompativelComAulaAvulsa,
  situacaoConversaoAulaAvulsa,
  VALOR_AULA_AVULSA,
  VALOR_COMPLEMENTO_AULA_AVULSA,
} from "@/lib/aula-avulsa"
import { db } from "@/lib/db"
import {
  ordemCobrancaPixMatricula,
  pixCobrancaMatriculaDisponivel,
  selecaoStatusCobrancaPix,
} from "@/lib/financeiro/status-pix"
import { calcularTaxaAsaas } from "@/lib/financeiro/taxa-asaas"
import { vencimentoDoPagamentoInicial } from "@/lib/financeiro/vencimento"
import {
  conciliarEstornoParcialPeloAsaas,
  estornarMensalidadePeloAsaas,
} from "@/lib/services/asaas.service"
import { registrarLog } from "@/lib/services/auditoria.service"
import {
  criarCobrancaRecompra,
  type PedidoRecompra,
  reservarPixRecompra,
} from "@/lib/services/aula-avulsa-compra.service"
import {
  calcularRepasseFinanceiro,
  montarRepasseSnapshotMensalidade,
  obterOuCriarMensalidadeNaTransacao,
} from "@/lib/services/financeiro.service"
import {
  aprovarMatricula,
  aprovarMatriculaFamilia,
  type NotificacaoMatriculaConcluida,
  notificarMatriculaAlunoAntigoPaga,
} from "@/lib/services/matricula.service"
import { criarNotificacao, enviarPushParaNotificacoes } from "@/lib/services/notificacao.service"
import {
  concluirRecompraAulaAvulsa,
  tratarEstornoRecompraAulaAvulsa,
} from "@/lib/services/recompra-aula-avulsa-recebimento.service"
import {
  MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
  payloadSplitAsaas,
  persistirSplitsRemotos,
  prepararSplitsPagamento,
} from "@/lib/services/split-asaas.service"
import {
  chaveCompetencia,
  dataCivilParaDate,
  formatarDataInput,
  inicioDaSemanaAcademia,
} from "@/lib/utils/datas"
import type { WebhookAsaas } from "@/lib/validations/asaas"

const TEMPO_RESERVA_MS = 2 * 60 * 1_000
const STATUS_SEM_PIX: StatusCobrancaAsaas[] = [
  "RECEBIDA",
  "CANCELANDO",
  "VENCIDA",
  "CANCELADA",
  "RECUSADA",
  "ESTORNADA",
  "ERRO",
]

function somenteDigitos(valor?: string | null) {
  return valor?.replace(/\D/g, "") || undefined
}

function dataAsaas(data: Date) {
  return formatarDataInput(data)
}

function referenciaCliente(solicitacaoId: string) {
  return `ecvo-matricula-${solicitacaoId}`
}

function referenciaCobranca(solicitacaoId: string, geracao = 1) {
  const base = `matricula:${solicitacaoId}`
  return geracao === 1 ? base : `${base}:tentativa:${geracao}`
}

function finalidadeInicial(tipoPagamento: "MENSALISTA" | "AULA_AVULSA") {
  return tipoPagamento === "AULA_AVULSA" ? "AULA_AVULSA" : "PRIMEIRA_MENSALIDADE"
}

function reservaEmAndamento(atualizadoEm: Date) {
  return Date.now() - atualizadoEm.getTime() < TEMPO_RESERVA_MS
}

export { pixCobrancaMatriculaDisponivel } from "@/lib/financeiro/status-pix"

function motivoStatusRemoto(status: CobrancaRemotaAsaas["status"]) {
  if (status === "CONFIRMED") return "Pagamento confirmado; aguardando o recebimento pelo Asaas."
  if (status === "OVERDUE") return "A cobrança PIX venceu e precisa ser reemitida."
  if (status === "DELETED") return "A cobrança PIX foi cancelada e precisa ser reemitida."
  if (status === "REFUNDED") return "O pagamento foi estornado; gere uma nova cobrança PIX."
  if (status === "PARTIALLY_REFUNDED") {
    return "O pagamento teve estorno parcial e requer conciliação manual."
  }
  if (status !== "PENDING" && status !== "RECEIVED") {
    return `A cobrança está no estado ${status} e requer conciliação.`
  }
  return null
}

export function obterPlanoPadraoMatricula() {
  return db.plano.findFirst({
    where: { padrao: true, ativo: true, periodicidade: "MENSAL" },
    select: { id: true, nome: true, valor: true, valorBase: true, periodicidade: true },
  })
}

export function obterPlanosMatriculaMensalista() {
  return db.plano.findMany({
    where: {
      quantidadeModalidadesMatricula: { not: null },
      familia: false,
      ativo: true,
      periodicidade: "MENSAL",
    },
    orderBy: { quantidadeModalidadesMatricula: "asc" },
    select: {
      id: true,
      nome: true,
      valor: true,
      valorBase: true,
      periodicidade: true,
      quantidadeModalidadesMatricula: true,
    },
  })
}

export function obterPlanoAlunoAntigo() {
  return db.plano.findFirst({
    where: { alunoAntigo: true, ativo: true, familia: false, periodicidade: "MENSAL" },
    select: { id: true, nome: true, valor: true, valorBase: true, periodicidade: true },
  })
}

export function obterPagamentoMatriculaPublico(tokenAcompanhamento: string) {
  return db.solicitacaoMatricula.findUnique({
    where: { tokenAcompanhamento },
    select: {
      id: true,
      tokenAcompanhamento: true,
      tipoPagamento: true,
      descontoAlunoAntigo: true,
      matriculaFamilia: { select: { tokenAcompanhamento: true } },
      status: true,
      criadoEm: true,
      aulaAvulsa: {
        select: {
          inicio: true,
          fim: true,
          turma: { select: { nome: true, local: true, modalidade: { select: { nome: true } } } },
        },
      },
      plano: { select: { nome: true, valor: true, valorBase: true, periodicidade: true } },
      cobrancasAsaas: {
        where: {
          acessoAulaAvulsaId: null,
          finalidade: { in: ["PRIMEIRA_MENSALIDADE", "AULA_AVULSA"] },
        },
        orderBy: ordemCobrancaPixMatricula,
        take: 1,
        select: {
          ...selecaoStatusCobrancaPix,
          valor: true,
          invoiceUrl: true,
          ultimoErro: true,
          recebidaEmAsaas: true,
        },
      },
    },
  })
}

async function reservarCobranca(tokenAcompanhamento: string, familiaId?: string) {
  return db.$transaction(async (tx) => {
    const identificada = await tx.solicitacaoMatricula.findUnique({
      where: { tokenAcompanhamento },
      select: { id: true },
    })
    if (!identificada) {
      return { ok: false as const, motivo: "Solicitação de matrícula não encontrada." }
    }
    await tx.$queryRaw`SELECT "id" FROM "SolicitacaoMatricula" WHERE "id" = ${identificada.id} FOR UPDATE`
    const solicitacao = await tx.solicitacaoMatricula.findUnique({
      where: { id: identificada.id },
      include: {
        plano: true,
        matriculaFamilia: {
          include: {
            pessoas: {
              include: {
                plano: true,
                modalidades: {
                  include: {
                    modalidade: {
                      include: {
                        turmas: {
                          where: { ativa: true, professorId: { not: null } },
                          include: { professor: { include: { usuario: true } } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        modalidadePrincipal: {
          select: {
            id: true,
            nome: true,
            valorRepasseProfessor: true,
            turmas: {
              where: { ativa: true, professorId: { not: null } },
              select: {
                professorId: true,
                professor: { select: { usuario: { select: { nome: true } } } },
              },
            },
          },
        },
        modalidades: {
          orderBy: { criadoEm: "asc" },
          select: {
            modalidade: {
              select: {
                id: true,
                nome: true,
                valorRepasseProfessor: true,
                turmas: {
                  where: { ativa: true, professorId: { not: null } },
                  select: {
                    professorId: true,
                    professor: { select: { usuario: { select: { nome: true } } } },
                  },
                },
              },
            },
          },
        },
      },
    })
    if (solicitacao?.status !== "PENDENTE") {
      return { ok: false as const, motivo: "Esta solicitação não aceita uma nova cobrança." }
    }
    if (solicitacao.tipoPagamento !== "MENSALISTA" && solicitacao.tipoPagamento !== "AULA_AVULSA") {
      return { ok: false as const, motivo: "Esta modalidade de matrícula não possui cobrança." }
    }
    const familia = solicitacao.matriculaFamilia
    if (
      familia &&
      (!familiaId || familiaId !== familia.id || familia.titularSolicitacaoId !== solicitacao.id)
    ) {
      return { ok: false as const, motivo: "Use o pagamento único da matrícula família." }
    }
    if (
      familia &&
      (familia.pessoas.length < 2 ||
        familia.pessoas.length > 4 ||
        familia.pessoas.some(
          (pessoa) =>
            pessoa.status !== "PENDENTE" ||
            pessoa.tipoPagamento !== "MENSALISTA" ||
            !pessoa.plano?.familia ||
            !pessoa.plano.ativo ||
            pessoa.plano.periodicidade !== "MENSAL" ||
            pessoa.plano.id !== solicitacao.planoId ||
            Number(pessoa.plano.valor) <= 0,
        ))
    ) {
      return {
        ok: false as const,
        motivo: "Os participantes da matrícula família estão inconsistentes.",
      }
    }
    if (!solicitacao.plano) {
      return { ok: false as const, motivo: "A solicitação não possui um plano vinculado." }
    }
    if (
      solicitacao.tipoPagamento === "AULA_AVULSA" &&
      !planoCompativelComAulaAvulsa(Number(solicitacao.plano.valor))
    ) {
      return { ok: false as const, motivo: "O plano mensal padrão não está em R$ 100,00." }
    }
    if (!solicitacao.cpf) {
      return { ok: false as const, motivo: "Informe um CPF válido para gerar o pagamento." }
    }
    const modalidadesRepasse =
      solicitacao.modalidades.length > 0
        ? solicitacao.modalidades
        : [{ modalidade: solicitacao.modalidadePrincipal }]
    const repasseSnapshot = familia
      ? familia.pessoas.flatMap((pessoa) => {
          const snapshot = montarRepasseSnapshotMensalidade({
            modalidadesPlano: pessoa.modalidades.map(({ modalidade }) => ({
              plataformaExterna: null,
              modalidade,
            })),
          })
          const repasse = calcularRepasseFinanceiro({
            valorRecebido: Number(solicitacao.plano!.valor),
            itens: snapshot.map((item, index) => ({
              ...item,
              professorId: item.professorId ?? `pendencia:${index}`,
            })),
          })
          return snapshot.map((item) => ({
            ...item,
            solicitacaoFamiliaId: pessoa.id,
            valorRepasseProfessorOriginal: item.valorRepasseProfessor ?? null,
            valorRepasseProfessor:
              repasse.professores
                .flatMap((professor) => professor.modalidades)
                .find((modalidade) => modalidade.modalidadeId === item.modalidadeId)?.valor ?? 0,
          }))
        })
      : solicitacao.tipoPagamento === "MENSALISTA"
        ? montarRepasseSnapshotMensalidade({
            modalidadesPlano: modalidadesRepasse.map(({ modalidade }) => ({
              plataformaExterna: null,
              modalidade,
            })),
          })
        : null

    const ultima = await tx.cobrancaMatriculaAsaas.findFirst({
      where: {
        solicitacaoId: solicitacao.id,
        acessoAulaAvulsaId: null,
        finalidade: finalidadeInicial(solicitacao.tipoPagamento),
      },
      orderBy: { geracao: "desc" },
    })
    if (ultima) {
      if (
        ultima.asaasPaymentId ||
        pixCobrancaMatriculaDisponivel(ultima) ||
        !["CRIANDO", "ERRO"].includes(ultima.status)
      ) {
        return { ok: true as const, proprietaria: false as const, solicitacao, cobranca: ultima }
      }
      if (ultima.status !== "ERRO" && reservaEmAndamento(ultima.atualizadoEm)) {
        return { ok: false as const, motivo: "O pagamento está sendo preparado." }
      }
      const snapshotPersistido = ultima.repasseSnapshot ?? repasseSnapshot
      const retomada = await tx.cobrancaMatriculaAsaas.update({
        where: { id: ultima.id },
        data: {
          status: "CRIANDO",
          ultimoErro: null,
          ativa: true,
          ...(ultima.repasseSnapshot
            ? {}
            : { repasseSnapshot: snapshotPersistido ?? Prisma.JsonNull }),
        },
      })
      const splits = await prepararSplitsPagamento(tx, {
        cobrancaMatriculaAsaasId: retomada.id,
        repasseSnapshot: snapshotPersistido,
        valorCobranca: retomada.valor,
        externalReferenceCobranca: retomada.externalReference,
      })
      return {
        ok: true as const,
        proprietaria: true as const,
        solicitacao,
        cobranca: { ...retomada, splits },
      }
    }

    const geracao = 1
    const hoje = dataCivilParaDate(formatarDataInput(new Date()))
    const cobranca = await tx.cobrancaMatriculaAsaas.create({
      data: {
        solicitacaoId: solicitacao.id,
        finalidade: finalidadeInicial(solicitacao.tipoPagamento),
        geracao,
        externalReference: referenciaCobranca(solicitacao.id, geracao),
        competencia: chaveCompetencia(),
        valor: familia
          ? solicitacao.plano.valor.mul(familia.pessoas.length)
          : solicitacao.tipoPagamento === "AULA_AVULSA"
            ? VALOR_AULA_AVULSA
            : solicitacao.plano.valor,
        repasseSnapshot: repasseSnapshot ?? Prisma.JsonNull,
        vencimentoAsaas: hoje,
      },
    })
    const splits = await prepararSplitsPagamento(tx, {
      cobrancaMatriculaAsaasId: cobranca.id,
      repasseSnapshot,
      valorCobranca: cobranca.valor,
      externalReferenceCobranca: cobranca.externalReference,
    })
    return {
      ok: true as const,
      proprietaria: true as const,
      solicitacao,
      cobranca: { ...cobranca, splits },
    }
  })
}

async function garantirClienteAsaas(params: {
  solicitacaoId: string
  nome: string
  email: string
  cpf: string
  telefone: string | null
}) {
  const externalReference = referenciaCliente(params.solicitacaoId)
  const encontrados = await listarClientesAsaas({ externalReference, limit: 2 })
  if (encontrados.data.length > 1) {
    throw new Error("Mais de um cliente Asaas corresponde à mesma matrícula.")
  }
  const existente = encontrados.data[0]
  if (existente) return existente
  return criarClienteAsaas({
    name: params.nome,
    cpfCnpj: params.cpf,
    email: params.email,
    mobilePhone: somenteDigitos(params.telefone),
    externalReference,
    notificationDisabled: true,
  })
}

async function criarOuRecuperarCobranca(params: {
  customerId: string
  externalReference: string
  valor: number
  vencimento: Date
  descricao: string
  split?: ReturnType<typeof payloadSplitAsaas>
}) {
  const encontradas = await listarCobrancasAsaas({
    externalReference: params.externalReference,
    limit: 2,
  })
  if (encontradas.data.length > 1) {
    throw new Error("Mais de uma cobrança Asaas corresponde à mesma matrícula.")
  }
  if (encontradas.data[0]) return encontradas.data[0]
  return criarCobrancaAsaas({
    customer: params.customerId,
    billingType: "PIX",
    value: params.valor,
    dueDate: dataAsaas(params.vencimento),
    description: params.descricao,
    externalReference: params.externalReference,
    split: params.split,
  })
}

async function registrarContingenciaSplit(params: { cobrancaId: string; splitIds: string[] }) {
  if (params.splitIds.length === 0) return
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "CobrancaMatriculaAsaas" WHERE "id" = ${params.cobrancaId} FOR UPDATE`
    const cobranca = await tx.cobrancaMatriculaAsaas.findUnique({
      where: { id: params.cobrancaId },
      select: { asaasPaymentId: true, status: true },
    })
    if (!cobranca || cobranca.asaasPaymentId || cobranca.status !== "CRIANDO") {
      throw new Error("A cobrança mudou durante a contingência do split; concilie antes de cobrar.")
    }
    const splits = await tx.splitPagamentoAsaas.findMany({
      where: { id: { in: params.splitIds } },
      select: { id: true, asaasSplitId: true, status: true, statusAsaas: true },
    })
    if (
      splits.length !== params.splitIds.length ||
      splits.some(
        (split) => split.status !== "PREPARADO" || split.asaasSplitId || split.statusAsaas,
      )
    ) {
      throw new Error("O split mudou durante a contingência; concilie antes de cobrar.")
    }
    const atualizados = await tx.splitPagamentoAsaas.updateMany({
      where: {
        id: { in: params.splitIds },
        status: "PREPARADO",
        asaasSplitId: null,
        statusAsaas: null,
      },
      data: {
        status: "RECUSADO",
        asaasSplitId: null,
        statusAsaas: null,
        motivo: MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
      },
    })
    if (atualizados.count !== params.splitIds.length) {
      throw new Error("Nem todos os splits foram reservados para a contingência.")
    }
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "CobrancaMatriculaAsaas",
        entidadeId: params.cobrancaId,
        valorAntigo: { splitAutomatico: "PREPARADO", quantidade: atualizados.count },
        valorNovo: {
          splitAutomatico: "RECUSADO",
          repasse: "CONCILIACAO_MANUAL",
          motivo: MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
        },
      },
      tx,
    )
  })
}

async function criarCobrancaComContingenciaSplit(
  params: Parameters<typeof criarOuRecuperarCobranca>[0],
  cobrancaId: string,
  splitIds: string[],
) {
  const encontradas = await listarCobrancasAsaas({
    externalReference: params.externalReference,
    limit: 2,
  })
  if (encontradas.data.length > 1) {
    throw new Error("Mais de uma cobrança Asaas corresponde à mesma matrícula.")
  }
  if (encontradas.data[0]) return encontradas.data[0]

  try {
    return await criarCobrancaAsaas({
      customer: params.customerId,
      billingType: "PIX",
      value: params.valor,
      dueDate: dataAsaas(params.vencimento),
      description: params.descricao,
      externalReference: params.externalReference,
      split: params.split,
    })
  } catch (erro) {
    if (
      !params.split?.length ||
      !erroApiAsaasTemCodigo(erro, "invalid_action") ||
      Reflect.get(Object(erro), "status") !== 400
    )
      throw erro

    // O POST pode ter sido concluído remotamente mesmo quando a resposta falha.
    // Reconciliar antes da contingência impede uma segunda cobrança para a mesma matrícula.
    const reconciliadas = await listarCobrancasAsaas({
      externalReference: params.externalReference,
      limit: 2,
    })
    if (reconciliadas.data.length > 1) {
      throw new Error("Mais de uma cobrança Asaas corresponde à mesma matrícula.")
    }
    if (reconciliadas.data[0]) return reconciliadas.data[0]

    await registrarContingenciaSplit({ cobrancaId, splitIds })
    return criarCobrancaAsaas({
      customer: params.customerId,
      billingType: "PIX",
      value: params.valor,
      dueDate: dataAsaas(params.vencimento),
      description: params.descricao,
      externalReference: params.externalReference,
    })
  }
}

async function persistirCobranca(
  id: string,
  customerId: string,
  remota: CobrancaRemotaAsaas,
  qrCodeInformado?: QrCodePixAsaas | null,
  revisao?: Pick<
    CobrancaMatriculaAsaas,
    "finalidade" | "status" | "ativa" | "atualizadoEm" | "asaasPaymentId" | "asaasCustomerId"
  >,
) {
  const status = statusCobrancaMatriculaPorStatusAsaas(remota.status)
  const qrCode =
    remota.status === "PENDING"
      ? qrCodeInformado === undefined
        ? await obterQrCodePixAsaas(remota.id)
        : qrCodeInformado
      : null
  const qrCodeExpiraEm = interpretarDataAsaas(qrCode?.expirationDate)
  const qrValido = Boolean(qrCode?.payload && qrCodeExpiraEm && qrCodeExpiraEm > new Date())
  const recebida = status === "RECEBIDA"
  const ultimoErro =
    remota.status === "PENDING" && !qrValido
      ? "O QR Code PIX retornado pelo Asaas está vencido ou inválido."
      : motivoStatusRemoto(remota.status)
  const persistencia = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "CobrancaMatriculaAsaas" WHERE "id" = ${id} FOR UPDATE`
    const anterior = await tx.cobrancaMatriculaAsaas.findUniqueOrThrow({ where: { id } })
    // Não reaplique uma leitura se um webhook, uma reemissão ou uma ação
    // manual alterou a cobrança enquanto o Asaas respondia.
    if (
      revisao &&
      (anterior.finalidade !== revisao.finalidade ||
        anterior.status !== revisao.status ||
        anterior.ativa !== revisao.ativa ||
        anterior.asaasPaymentId !== revisao.asaasPaymentId ||
        anterior.asaasCustomerId !== revisao.asaasCustomerId ||
        anterior.atualizadoEm.getTime() !== revisao.atualizadoEm.getTime())
    ) {
      return { cobranca: anterior, erroSplit: null }
    }
    if (anterior.finalidade === "AULA_AVULSA" && anterior.acessoAulaAvulsaId) {
      const divergencia = divergenciaWebhook(anterior, remota)
      if (divergencia) throw new Error(divergencia)
      if (remota.customer !== customerId || anterior.asaasCustomerId !== customerId) {
        throw new Error("Cliente da cobrança de aula avulsa divergente.")
      }
      const resultado = await sincronizarCobrancaRecompra(tx, anterior, {
        acessoId: anterior.acessoAulaAvulsaId,
        asaasPaymentId: remota.id,
        status,
        statusAsaas: remota.status,
        recebidaEm: interpretarDataAsaas(remota.paymentDate),
        pixCopiaECola: qrValido ? (qrCode?.payload ?? null) : null,
        qrCodeExpiraEm: qrValido ? qrCodeExpiraEm : null,
        invoiceUrl: remota.invoiceUrl ?? null,
        ultimoErro,
      })
      return { ...resultado, erroSplit: null }
    }
    if (
      anterior.finalidade === "COMPLEMENTO_MENSALIDADE" &&
      (anterior.mensalidadeId ||
        anterior.status === "ESTORNADA" ||
        anterior.estornoParcialPendenteEm)
    ) {
      return { cobranca: anterior, erroSplit: null }
    }
    const splits = await tx.splitPagamentoAsaas.findMany({
      where: { cobrancaMatriculaAsaasId: id },
      orderBy: { criadoEm: "asc" },
    })
    const solicitacaoFamilia = await tx.solicitacaoMatricula.findUnique({
      where: { id: anterior.solicitacaoId },
      select: { matriculaFamiliaId: true, status: true, descontoAlunoAntigo: true },
    })
    const pagamentoFamilia = Boolean(solicitacaoFamilia?.matriculaFamiliaId)
    const pagamentoInicial =
      anterior.finalidade === "PRIMEIRA_MENSALIDADE" || anterior.finalidade === "AULA_AVULSA"
    if (
      anterior.status === "RECEBIDA" &&
      !recebida &&
      !(pagamentoFamilia && ["REFUNDED", "PARTIALLY_REFUNDED"].includes(remota.status))
    ) {
      return { cobranca: anterior, erroSplit: null }
    }
    if (
      (pagamentoFamilia || pagamentoInicial) &&
      recebida &&
      (anterior.status === "ESTORNADA" || anterior.estornoParcialPendenteEm)
    ) {
      return { cobranca: anterior, erroSplit: null }
    }
    if (pagamentoFamilia || (pagamentoInicial && recebida)) {
      const divergencia = divergenciaWebhook(anterior, remota)
      if (divergencia) throw new Error(divergencia)
      if (remota.customer !== customerId)
        throw new Error("Cliente da cobrança de matrícula divergente.")
      if (recebida && !interpretarDataAsaas(remota.paymentDate))
        throw new Error("Data do recebimento da matrícula ausente ou inválida.")
    }
    // O webhook pode ter concluído a matrícula enquanto a consulta remota estava em voo.
    // A cobrança é relida sob o mesmo lock utilizado pelo processamento do webhook.
    if (pagamentoInicial && recebida && solicitacaoFamilia?.status === "APROVADA") {
      return { cobranca: anterior, erroSplit: null }
    }
    const converterComplemento = recebida && anterior.finalidade === "COMPLEMENTO_MENSALIDADE"
    if (
      anterior.finalidade === "COMPLEMENTO_MENSALIDADE" &&
      (recebida || remota.status === "PENDING")
    ) {
      const divergencia = divergenciaWebhook(anterior, remota)
      if (divergencia) throw new Error(divergencia)
      if (remota.customer !== customerId) {
        throw new Error("Cliente da cobrança de matrícula divergente.")
      }
      if (recebida && !interpretarDataAsaas(remota.paymentDate)) {
        throw new Error("Data do recebimento do complemento ausente ou inválida.")
      }
    }
    const recebidaEm = interpretarDataAsaas(remota.paymentDate) ?? new Date()
    const atualizada = await tx.cobrancaMatriculaAsaas.update({
      where: { id },
      data: {
        asaasCustomerId: customerId,
        asaasPaymentId: remota.id,
        status,
        taxaAsaas: recebida
          ? (anterior.taxaAsaas ?? calcularTaxaAsaas(Number(anterior.valor)))
          : undefined,
        ativa: !STATUS_SEM_PIX.includes(status),
        statusAsaas: remota.status,
        pixCopiaECola: qrValido ? qrCode?.payload : recebida ? anterior.pixCopiaECola : null,
        qrCodeExpiraEm: qrValido ? qrCodeExpiraEm : recebida ? anterior.qrCodeExpiraEm : null,
        invoiceUrl: remota.invoiceUrl ?? null,
        recebidaEmAsaas: recebida ? recebidaEm : undefined,
        ultimoErro,
        estornoParcialPendenteEm:
          pagamentoFamilia && remota.status === "PARTIALLY_REFUNDED" ? new Date() : undefined,
      },
    })
    const splitsDaContingencia = splits.filter(
      (split) => split.motivo === MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
    )
    if (splitsDaContingencia.length > 0 && (remota.split?.length ?? 0) > 0) {
      const motivo =
        "A cobrança emitida pela contingência retornou um split inesperado; concilie antes de cobrar."
      const comErro = await tx.cobrancaMatriculaAsaas.update({
        where: { id: atualizada.id },
        data: {
          status: "ERRO",
          ativa: false,
          pixCopiaECola: null,
          qrCodeExpiraEm: null,
          ultimoErro: motivo,
        },
      })
      await registrarLog(
        {
          autorId: null,
          acao: "PAGAMENTO",
          entidade: "CobrancaMatriculaAsaas",
          entidadeId: comErro.id,
          valorAntigo: { status: anterior.status, asaasPaymentId: anterior.asaasPaymentId },
          valorNovo: { status: comErro.status, asaasPaymentId: comErro.asaasPaymentId, motivo },
        },
        tx,
      )
      return { cobranca: comErro, erroSplit: motivo }
    }
    const resultadoSplit = await persistirSplitsRemotos(
      tx,
      splits.filter((split) => split.motivo !== MOTIVO_CONTINGENCIA_SPLIT_ASAAS),
      remota,
    )
    if (!resultadoSplit.ok) {
      const comErro = await tx.cobrancaMatriculaAsaas.update({
        where: { id: atualizada.id },
        data: {
          status: "ERRO",
          ativa: false,
          pixCopiaECola: null,
          qrCodeExpiraEm: null,
          ultimoErro: resultadoSplit.motivo,
        },
      })
      return { cobranca: comErro, erroSplit: resultadoSplit.motivo }
    }
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "CobrancaMatriculaAsaas",
        entidadeId: atualizada.id,
        valorAntigo: { status: anterior.status, asaasPaymentId: anterior.asaasPaymentId },
        valorNovo: { status: atualizada.status, asaasPaymentId: atualizada.asaasPaymentId },
      },
      tx,
    )
    if (converterComplemento) {
      await concluirConversaoAulaAvulsa(tx, {
        cobrancaId: id,
        recebidaEm,
        origem: "CONSULTA_ASAAS",
      })
      return {
        cobranca: await tx.cobrancaMatriculaAsaas.findUniqueOrThrow({ where: { id } }),
        erroSplit: null,
      }
    }
    let notificacoes: NotificacaoMatriculaConcluida[] = []
    if (recebida && pagamentoInicial) {
      if (pagamentoFamilia) {
        notificacoes = (await aprovarMatriculaFamilia(tx, id)) ?? []
      } else if (solicitacaoFamilia?.descontoAlunoAntigo) {
        if (anterior.status !== "RECEBIDA")
          notificacoes = await notificarMatriculaAlunoAntigoPaga(tx, anterior.solicitacaoId)
      } else {
        const aprovacao = await aprovarMatricula({
          solicitacaoId: anterior.solicitacaoId,
          autorId: null,
          agora: recebidaEm,
          origem: "AUTOMATICA",
          transacao: tx,
          enviarPush: false,
        })
        if (!aprovacao.ok) throw new Error(aprovacao.motivo)
        notificacoes = "notificacoes" in aprovacao ? (aprovacao.notificacoes ?? []) : []
      }
    }
    if (
      pagamentoFamilia &&
      (remota.status === "REFUNDED" || remota.status === "PARTIALLY_REFUNDED")
    )
      await tratarEstornoMatriculaFamilia(tx, id, {
        id: `consulta:${remota.id}:${remota.status}`,
        event: remota.status === "REFUNDED" ? "PAYMENT_REFUNDED" : "PAYMENT_PARTIALLY_REFUNDED",
        payment: remota,
      } as WebhookAsaas)
    return {
      cobranca:
        recebida && pagamentoInicial
          ? await tx.cobrancaMatriculaAsaas.findUniqueOrThrow({ where: { id } })
          : atualizada,
      erroSplit: null,
      notificacoes,
    }
  })
  if ("notificacoes" in persistencia && persistencia.notificacoes?.length)
    await enviarPushParaNotificacoes(persistencia.notificacoes)
  if (persistencia.erroSplit) throw new Error(persistencia.erroSplit)
  return persistencia.cobranca
}

// Recupera somente a confirmação de Pix já emitido. Não cria cliente,
// cobrança ou QR Code, nem altera o checkout quando o Asaas ainda não recebeu.
export async function reconciliarPagamentosAulasAvulsas(agora = new Date()) {
  const inicio = Date.now()
  const desde = new Date(agora.getTime() - 24 * 60 * 60_000)
  const cobrancas = await db.cobrancaMatriculaAsaas.findMany({
    where: {
      asaasPaymentId: { not: null },
      asaasCustomerId: { not: null },
      atualizadoEm: { lte: new Date(agora.getTime() - 2 * 60_000) },
      OR: [
        {
          finalidade: "AULA_AVULSA",
          status: "PENDENTE",
          ativa: true,
          OR: [
            {
              acessoAulaAvulsaId: null,
              solicitacao: {
                status: "PENDENTE",
                tipoPagamento: "AULA_AVULSA",
                aulaAvulsa: { fim: { gte: desde } },
              },
            },
            {
              acessoAulaAvulsa: {
                status: "PENDENTE_PAGAMENTO",
                aula: { fim: { gte: desde } },
              },
            },
          ],
        },
        {
          finalidade: "COMPLEMENTO_MENSALIDADE",
          status: { in: ["PENDENTE", "VENCIDA", "ERRO", "RECEBIDA"] },
          estornoParcialPendenteEm: null,
          mensalidadeId: null,
          vencimentoAsaas: { gte: desde },
          solicitacao: { status: "APROVADA", tipoPagamento: "AULA_AVULSA", alunoId: { not: null } },
        },
      ],
    },
    orderBy: [{ atualizadoEm: "asc" }, { id: "asc" }],
    take: 20,
    select: {
      id: true,
      finalidade: true,
      status: true,
      ativa: true,
      asaasPaymentId: true,
      asaasCustomerId: true,
      atualizadoEm: true,
    },
  })
  let analisadas = 0
  let recebidas = 0
  let falhas = 0
  for (const cobranca of cobrancas) {
    // Orçamento entre chamadas: a consulta em andamento usa o timeout do Asaas.
    if (Date.now() - inicio >= 25_000) break
    if (!cobranca.asaasPaymentId || !cobranca.asaasCustomerId) continue
    analisadas++
    try {
      const remota = await obterCobrancaAsaas(cobranca.asaasPaymentId)
      if (remota.status === "RECEIVED") {
        const atualizada = await persistirCobranca(
          cobranca.id,
          cobranca.asaasCustomerId,
          remota,
          null,
          cobranca,
        )
        if (
          atualizada.status === "RECEBIDA" &&
          (cobranca.finalidade === "AULA_AVULSA" || atualizada.mensalidadeId)
        )
          recebidas++
      }
    } catch (erro) {
      falhas++
      console.error("[pagamento-matricula] falha na conciliação de aula avulsa", {
        cobrancaId: cobranca.id,
        motivo: mensagemErroAsaasSegura(erro),
      })
    } finally {
      // Rotaciona tentativas ainda em análise, sem sobrescrever alterações concorrentes.
      await db.cobrancaMatriculaAsaas.updateMany({
        where: {
          id: cobranca.id,
          finalidade: cobranca.finalidade,
          status: cobranca.status,
          ativa: cobranca.ativa,
          asaasPaymentId: cobranca.asaasPaymentId,
          asaasCustomerId: cobranca.asaasCustomerId,
          atualizadoEm: cobranca.atualizadoEm,
        },
        data: { atualizadoEm: new Date() },
      })
    }
  }
  return { ok: falhas === 0, analisadas, recebidas, falhas }
}

async function gerarCobrancaMatriculaInterna(
  tokenAcompanhamento: string,
  opcoes: { verificar?: boolean; familiaId?: string } = {},
) {
  const reserva = await reservarCobranca(tokenAcompanhamento, opcoes.familiaId)
  if (!reserva.ok) return reserva
  if (!opcoes.verificar && pixCobrancaMatriculaDisponivel(reserva.cobranca)) {
    return { ok: true as const, cobranca: reserva.cobranca }
  }
  if (reserva.cobranca.status === "CANCELANDO") {
    return { ok: false as const, motivo: "A cobrança está sendo substituída." }
  }
  if (
    !reserva.cobranca.asaasPaymentId &&
    ["VENCIDA", "CANCELADA", "RECUSADA", "ESTORNADA"].includes(reserva.cobranca.status)
  ) {
    return { ok: false as const, motivo: "Esta cobrança precisa ser reemitida." }
  }
  if (
    opcoes.verificar &&
    reserva.cobranca.status !== "RECEBIDA" &&
    !reserva.proprietaria &&
    reserva.cobranca.asaasPaymentId &&
    Date.now() - reserva.cobranca.atualizadoEm.getTime() < 3_000
  ) {
    return { ok: false as const, motivo: "Aguarde alguns segundos antes de verificar novamente." }
  }

  try {
    const splits = await db.splitPagamentoAsaas.findMany({
      where: { cobrancaMatriculaAsaasId: reserva.cobranca.id },
      orderBy: { criadoEm: "asc" },
    })
    const cliente = await garantirClienteAsaas({
      solicitacaoId: reserva.solicitacao.id,
      nome: reserva.solicitacao.nome,
      email: reserva.solicitacao.email,
      cpf: reserva.solicitacao.cpf!,
      telefone: reserva.solicitacao.telefone,
    })
    const splitsEnviaveis = splits.filter(
      (split) => split.motivo !== MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
    )
    const remota = reserva.cobranca.asaasPaymentId
      ? await obterCobrancaAsaas(reserva.cobranca.asaasPaymentId)
      : await criarCobrancaComContingenciaSplit(
          {
            customerId: cliente.id,
            externalReference: reserva.cobranca.externalReference,
            valor: Number(reserva.cobranca.valor),
            vencimento: reserva.cobranca.vencimentoAsaas,
            descricao:
              reserva.cobranca.finalidade === "AULA_AVULSA"
                ? "Aula avulsa ECVO"
                : "Primeira mensalidade ECVO",
            split: payloadSplitAsaas(splitsEnviaveis),
          },
          reserva.cobranca.id,
          splitsEnviaveis.map((split) => split.id),
        )
    const cobranca = await persistirCobranca(reserva.cobranca.id, cliente.id, remota)
    return { ok: true as const, cobranca }
  } catch (erro) {
    const motivo = mensagemErroAsaasSegura(erro)
    console.error("[pagamento-matricula] falha na integração Asaas", {
      cobrancaId: reserva.cobranca.id,
      etapa: reserva.cobranca.asaasPaymentId ? "sincronizacao_pagamento" : "criacao_pagamento",
      motivo,
    })
    await db.cobrancaMatriculaAsaas.updateMany({
      where: {
        id: reserva.cobranca.id,
        status: { notIn: ["RECEBIDA", "ESTORNADA"] },
      },
      data: {
        status: "ERRO",
        ativa: false,
        pixCopiaECola: null,
        qrCodeExpiraEm: null,
        ultimoErro: motivo,
      },
    })
    return { ok: false as const, motivo }
  }
}

const STATUS_COMPLEMENTO_EM_ABERTO: StatusCobrancaAsaas[] = [
  "CRIANDO",
  "PENDENTE",
  "CANCELANDO",
  "VENCIDA",
  "ERRO",
]

async function identificarAcessoParaComplemento(
  cliente: Prisma.TransactionClient,
  alunoId: string,
  agora: Date,
) {
  const tentativa = await cliente.cobrancaMatriculaAsaas.findFirst({
    where: {
      finalidade: "COMPLEMENTO_MENSALIDADE",
      solicitacao: { alunoId },
      OR: [
        { status: { in: STATUS_COMPLEMENTO_EM_ABERTO } },
        {
          status: "CANCELADA",
          asaasPaymentId: { not: null },
          OR: [{ statusAsaas: null }, { statusAsaas: { not: "DELETED" } }],
        },
        { status: "RECEBIDA", mensalidadeId: null },
      ],
    },
    orderBy: { criadoEm: "desc" },
    select: {
      id: true,
      acessoAulaAvulsaId: true,
      solicitacao: { select: { aulaAvulsaId: true } },
    },
  })
  const destino = tentativa?.acessoAulaAvulsaId
    ? { id: tentativa.acessoAulaAvulsaId }
    : tentativa?.solicitacao?.aulaAvulsaId
      ? { aulaId: tentativa.solicitacao.aulaAvulsaId }
      : null
  if (destino) {
    const acesso = await cliente.acessoAulaAvulsa.findFirst({
      where: { alunoId, ...destino },
      select: { id: true },
    })
    return acesso ? { ...acesso, tentativaId: tentativa?.id } : null
  }

  const where = {
    alunoId,
    status: { in: ["ATIVO", "USADO"] },
    aula: { cancelada: false },
  } satisfies Prisma.AcessoAulaAvulsaWhereInput
  const vigente = await cliente.acessoAulaAvulsa.findFirst({
    where: { ...where, prazoConversao: { gt: agora } },
    orderBy: [{ prazoConversao: "asc" }, { aula: { inicio: "asc" } }, { id: "asc" }],
    select: { id: true },
  })
  const acesso =
    vigente ??
    (await cliente.acessoAulaAvulsa.findFirst({
      where,
      orderBy: [{ prazoConversao: "desc" }, { id: "asc" }],
      select: { id: true },
    }))
  return acesso ? { ...acesso, tentativaId: undefined } : null
}

function chaveCobrancasDoAcesso(acesso: {
  id: string
  aulaId: string
  solicitacaoId: string
  solicitacao: { aulaAvulsaId: string | null }
}) {
  return {
    solicitacaoId: acesso.solicitacaoId,
    acessoAulaAvulsaId: acesso.solicitacao.aulaAvulsaId === acesso.aulaId ? null : acesso.id,
  }
}

export async function obterConversaoAulaAvulsa(alunoId: string, agora = new Date()) {
  const identificado = await identificarAcessoParaComplemento(db, alunoId, agora)
  if (!identificado) return null
  const acesso = await db.acessoAulaAvulsa.findUnique({
    where: { id: identificado.id },
    include: {
      aula: {
        select: {
          inicio: true,
          fim: true,
          cancelada: true,
          turma: { select: { nome: true, local: true, modalidade: { select: { nome: true } } } },
        },
      },
      solicitacao: {
        select: {
          aulaAvulsaId: true,
          plano: { select: { nome: true, valor: true, ativo: true, periodicidade: true } },
        },
      },
    },
  })
  if (!acesso) return null
  const complemento = await db.cobrancaMatriculaAsaas.findFirst({
    where: identificado.tentativaId
      ? { id: identificado.tentativaId }
      : { ...chaveCobrancasDoAcesso(acesso), finalidade: "COMPLEMENTO_MENSALIDADE" },
    orderBy: ordemCobrancaPixMatricula,
  })
  const acessoLiberado = ["ATIVO", "USADO"].includes(acesso.status) && !acesso.aula.cancelada
  if (!acessoLiberado && !identificado.tentativaId) return null
  return {
    ...acesso,
    verificarAnterior: Boolean(
      identificado.tentativaId &&
        (!acessoLiberado ||
          acesso.prazoConversao <= agora ||
          complemento?.status === "VENCIDA" ||
          complemento?.status === "CANCELADA"),
    ),
    solicitacao: { ...acesso.solicitacao, cobrancasAsaas: complemento ? [complemento] : [] },
  }
}

async function reservarComplementoAulaAvulsa(alunoId: string, agora: Date, verificar = false) {
  return db.$transaction(async (tx) => {
    const acessoIdentificado = await identificarAcessoParaComplemento(tx, alunoId, agora)
    if (!acessoIdentificado) {
      return { ok: false as const, motivo: "Aula avulsa não encontrada para este aluno." }
    }
    await tx.$queryRaw`SELECT "id" FROM "AcessoAulaAvulsa" WHERE "id" = ${acessoIdentificado.id} FOR UPDATE`
    const acesso = await tx.acessoAulaAvulsa.findUnique({
      where: { id: acessoIdentificado.id },
      include: {
        aluno: {
          select: {
            id: true,
            usuario: { select: { id: true, nome: true, email: true } },
            cpf: true,
            telefone: true,
          },
        },
        aula: {
          select: {
            inicio: true,
            cancelada: true,
            turma: {
              select: {
                modalidade: {
                  select: {
                    id: true,
                    nome: true,
                    valorRepasseProfessor: true,
                    turmas: {
                      where: { ativa: true, professorId: { not: null } },
                      select: {
                        professorId: true,
                        professor: { select: { usuario: { select: { nome: true } } } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        solicitacao: { include: { plano: true } },
      },
    })
    if (!acesso) {
      return { ok: false as const, motivo: "Aula avulsa não encontrada para este aluno." }
    }
    await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${alunoId} FOR UPDATE`
    const [alunoAtual, isencaoPendente] = await Promise.all([
      tx.aluno.findUnique({
        where: { id: alunoId, usuario: { ativo: true } },
        select: { status: true, tipo: true, planoId: true },
      }),
      tx.operacaoIsencaoTrancamento.findFirst({
        where: { alunoId, status: { in: ["PENDENTE", "PROCESSANDO"] } },
        select: { id: true },
      }),
    ])
    if (!alunoAtual || !alunoContaOperacionalmente(alunoAtual.status) || isencaoPendente)
      return { ok: false as const, motivo: "A matrícula está trancada ou em processo de isenção." }
    if (alunoAtual.tipo !== "AVULSO" || alunoAtual.planoId) {
      return { ok: false as const, motivo: "O aluno já possui um plano mensal vinculado." }
    }
    const acessoAtual = await identificarAcessoParaComplemento(tx, alunoId, agora)
    if (acessoAtual?.id !== acesso.id) {
      return {
        ok: false as const,
        motivo: "A aula disponível para o crédito mudou. Atualize a página.",
      }
    }
    const situacao = situacaoConversaoAulaAvulsa({ inicioAula: acesso.aula.inicio, agora })
    const chaveAcesso = chaveCobrancasDoAcesso(acesso)
    const existente = await tx.cobrancaMatriculaAsaas.findFirst({
      where: acessoAtual.tentativaId
        ? { id: acessoAtual.tentativaId }
        : { ...chaveAcesso, finalidade: "COMPLEMENTO_MENSALIDADE" },
      orderBy: ordemCobrancaPixMatricula,
    })
    if (
      existente &&
      acessoAtual.tentativaId &&
      (situacao === "EXPIRADA" ||
        acesso.prazoConversao <= agora ||
        acesso.aula.cancelada ||
        !["ATIVO", "USADO"].includes(acesso.status) ||
        ["VENCIDA", "CANCELADA"].includes(existente.status))
    ) {
      return verificar
        ? { ok: true as const, acesso, cobranca: existente, verificarAnterior: true }
        : {
            ok: false as const,
            motivo: "Verifique o Pix anterior antes de gerar um novo complemento.",
          }
    }
    if (!["ATIVO", "USADO"].includes(acesso.status) || acesso.aula.cancelada) {
      return { ok: false as const, motivo: "Esta aula avulsa não está disponível para o crédito." }
    }
    if (situacao === "AGUARDANDO_SEMANA") {
      return {
        ok: false as const,
        motivo: "O complemento fica disponível a partir da segunda-feira da semana da aula.",
      }
    }
    if (situacao === "EXPIRADA" || agora.getTime() >= acesso.prazoConversao.getTime()) {
      return {
        ok: false as const,
        motivo: "O prazo para fechar a mensalidade por R$ 80,00 terminou.",
      }
    }
    if (
      !acesso.solicitacao.plano?.ativo ||
      acesso.solicitacao.plano.periodicidade !== "MENSAL" ||
      !planoCompativelComAulaAvulsa(Number(acesso.solicitacao.plano.valor))
    ) {
      return { ok: false as const, motivo: "O plano mensal de R$ 100,00 não está disponível." }
    }
    if (!acesso.aluno.cpf) {
      return { ok: false as const, motivo: "O CPF do aluno é necessário para gerar o PIX." }
    }

    if (existente && !["CANCELADA", "RECUSADA", "ESTORNADA"].includes(existente.status)) {
      if (!existente.asaasPaymentId && ["CRIANDO", "ERRO"].includes(existente.status)) {
        if (existente.status === "CRIANDO" && reservaEmAndamento(existente.atualizadoEm)) {
          return { ok: false as const, motivo: "O pagamento está sendo preparado." }
        }
        const repasseSnapshot =
          existente.repasseSnapshot ??
          montarRepasseSnapshotMensalidade({
            modalidadesPlano: [
              { plataformaExterna: null, modalidade: acesso.aula.turma.modalidade },
            ],
          })
        const retomada = await tx.cobrancaMatriculaAsaas.update({
          where: { id: existente.id },
          data: {
            status: "CRIANDO",
            ultimoErro: null,
            ativa: true,
            ...(existente.repasseSnapshot
              ? {}
              : { repasseSnapshot: repasseSnapshot as unknown as Prisma.InputJsonValue }),
          },
        })
        await prepararSplitsPagamento(tx, {
          cobrancaMatriculaAsaasId: retomada.id,
          repasseSnapshot,
          valorCobranca: retomada.valor,
          externalReferenceCobranca: retomada.externalReference,
        })
        return { ok: true as const, proprietaria: true as const, acesso, cobranca: retomada }
      }
      return { ok: true as const, proprietaria: false as const, acesso, cobranca: existente }
    }

    const competencia = chaveCompetencia(acesso.aula.inicio)
    const mensalidade = await tx.mensalidade.findUnique({
      where: { alunoId_competencia: { alunoId, competencia } },
      select: { id: true },
    })
    if (mensalidade) {
      return {
        ok: false as const,
        motivo: "Já existe uma mensalidade para esse mês. Procure a ECVO para usar o crédito.",
      }
    }
    const ultima = await tx.cobrancaMatriculaAsaas.findFirst({
      where: chaveAcesso,
      orderBy: { geracao: "desc" },
      select: { geracao: true },
    })
    const geracao = (ultima?.geracao ?? 0) + 1
    const repasseSnapshot = montarRepasseSnapshotMensalidade({
      modalidadesPlano: [{ plataformaExterna: null, modalidade: acesso.aula.turma.modalidade }],
    })
    const cobranca = await tx.cobrancaMatriculaAsaas.create({
      data: {
        ...chaveAcesso,
        finalidade: "COMPLEMENTO_MENSALIDADE",
        geracao,
        externalReference: chaveAcesso.acessoAulaAvulsaId
          ? `aula-avulsa:${chaveAcesso.acessoAulaAvulsaId}:complemento:${geracao}`
          : `matricula:${acesso.solicitacaoId}:complemento:${geracao}`,
        competencia,
        valor: acesso.valorComplemento,
        repasseSnapshot: repasseSnapshot as unknown as Prisma.InputJsonValue,
        vencimentoAsaas: new Date(acesso.prazoConversao.getTime() - 1),
      },
    })
    await prepararSplitsPagamento(tx, {
      cobrancaMatriculaAsaasId: cobranca.id,
      repasseSnapshot,
      valorCobranca: cobranca.valor,
      externalReferenceCobranca: cobranca.externalReference,
    })
    return { ok: true as const, proprietaria: true as const, acesso, cobranca }
  })
}

async function conferirComplementoAnterior(
  cobranca: CobrancaMatriculaAsaas,
  aluno: { cpf: string | null; telefone: string | null; usuario: { nome: string; email: string } },
) {
  const conciliar = {
    ok: false as const,
    motivo: "Procure a ECVO para conciliar o Pix anterior antes de gerar outro complemento.",
  }
  if (cobranca.status === "CRIANDO" && reservaEmAndamento(cobranca.atualizadoEm)) {
    return { ok: false as const, motivo: "O Pix anterior está sendo processado. Tente novamente." }
  }
  try {
    const pagamentos = cobranca.asaasPaymentId
      ? [await obterCobrancaAsaas(cobranca.asaasPaymentId)]
      : (await listarCobrancasAsaas({ externalReference: cobranca.externalReference, limit: 2 }))
          .data
    if (pagamentos.length !== 1) return conciliar
    const remota = pagamentos[0]
    if (!["RECEIVED", "DELETED", "REFUNDED"].includes(remota.status)) return conciliar

    const clienteId =
      cobranca.asaasCustomerId ??
      (aluno.cpf
        ? (
            await garantirClienteAsaas({
              solicitacaoId: cobranca.solicitacaoId,
              nome: aluno.usuario.nome,
              email: aluno.usuario.email,
              cpf: aluno.cpf,
              telefone: aluno.telefone,
            })
          ).id
        : null)
    if (!clienteId || remota.customer !== clienteId || divergenciaWebhook(cobranca, remota)) {
      return conciliar
    }
    if (remota.status === "RECEIVED" && !interpretarDataAsaas(remota.paymentDate)) return conciliar
    return { ok: true as const, cobranca: await persistirCobranca(cobranca.id, clienteId, remota) }
  } catch {
    return conciliar
  }
}

export async function gerarCobrancaComplementoAulaAvulsaAsaas(
  alunoId: string,
  opcoes: { verificar?: boolean; agora?: Date } = {},
) {
  const reserva = await reservarComplementoAulaAvulsa(
    alunoId,
    opcoes.agora ?? new Date(),
    opcoes.verificar,
  )
  if (!reserva.ok) return reserva
  if ("verificarAnterior" in reserva && reserva.verificarAnterior) {
    return conferirComplementoAnterior(reserva.cobranca, reserva.acesso.aluno)
  }
  if (
    (reserva.cobranca.status === "RECEBIDA" && reserva.cobranca.mensalidadeId) ||
    (!opcoes.verificar &&
      (pixCobrancaMatriculaDisponivel(reserva.cobranca) ||
        faturaPixComplementoDisponivel(reserva.cobranca, opcoes.agora)))
  ) {
    return { ok: true as const, cobranca: reserva.cobranca }
  }
  if (reserva.cobranca.status === "CANCELANDO") {
    return { ok: false as const, motivo: "A cobrança está sendo substituída." }
  }
  if (
    reserva.cobranca.asaasPaymentId &&
    ["VENCIDA", "CANCELADA", "RECUSADA", "ESTORNADA"].includes(reserva.cobranca.status)
  ) {
    return { ok: false as const, motivo: "A cobrança precisa ser reemitida." }
  }

  try {
    const splits = await db.splitPagamentoAsaas.findMany({
      where: { cobrancaMatriculaAsaasId: reserva.cobranca.id },
      orderBy: { criadoEm: "asc" },
    })
    const cliente = await garantirClienteAsaas({
      solicitacaoId: reserva.acesso.solicitacaoId,
      nome: reserva.acesso.aluno.usuario.nome,
      email: reserva.acesso.aluno.usuario.email,
      cpf: reserva.acesso.aluno.cpf!,
      telefone: reserva.acesso.aluno.telefone,
    })
    const splitsEnviaveis = splits.filter(
      (split) => split.motivo !== MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
    )
    const remota = reserva.cobranca.asaasPaymentId
      ? await obterCobrancaAsaas(reserva.cobranca.asaasPaymentId)
      : await criarCobrancaComContingenciaSplit(
          {
            customerId: cliente.id,
            externalReference: reserva.cobranca.externalReference,
            valor: VALOR_COMPLEMENTO_AULA_AVULSA,
            vencimento: reserva.cobranca.vencimentoAsaas,
            descricao: "Complemento da mensalidade ECVO",
            split: payloadSplitAsaas(splitsEnviaveis),
          },
          reserva.cobranca.id,
          splitsEnviaveis.map((split) => split.id),
        )
    const qrCode =
      remota.status === "PENDING"
        ? await obterQrCodePixAsaas(remota.id).catch((erro: unknown) => {
            if (!urlFaturaAsaas(remota.invoiceUrl)) throw erro
            return null
          })
        : null
    const cobranca = await persistirCobranca(reserva.cobranca.id, cliente.id, remota, qrCode)
    return { ok: true as const, cobranca }
  } catch (erro) {
    const motivo = mensagemErroAsaasSegura(erro)
    await db.cobrancaMatriculaAsaas.updateMany({
      where: { id: reserva.cobranca.id, status: { notIn: ["RECEBIDA", "ESTORNADA"] } },
      data: {
        status: "ERRO",
        ativa: false,
        pixCopiaECola: null,
        qrCodeExpiraEm: null,
        ultimoErro: motivo,
      },
    })
    return { ok: false as const, motivo }
  }
}

async function reservarReemissao(tokenAcompanhamento: string, familiaId?: string) {
  return db.$transaction(async (tx) => {
    const identificada = await tx.solicitacaoMatricula.findUnique({
      where: { tokenAcompanhamento },
      select: { id: true },
    })
    if (!identificada) {
      return { ok: false as const, motivo: "Solicitação de matrícula não encontrada." }
    }
    await tx.$queryRaw`SELECT "id" FROM "SolicitacaoMatricula" WHERE "id" = ${identificada.id} FOR UPDATE`
    const solicitacao = await tx.solicitacaoMatricula.findUnique({
      where: { id: identificada.id },
      include: { plano: true },
    })
    if (
      solicitacao?.status !== "PENDENTE" ||
      (solicitacao.tipoPagamento !== "MENSALISTA" && solicitacao.tipoPagamento !== "AULA_AVULSA")
    ) {
      return { ok: false as const, motivo: "Esta solicitação não aceita uma nova cobrança." }
    }
    if (solicitacao.matriculaFamiliaId && solicitacao.matriculaFamiliaId !== familiaId) {
      return { ok: false as const, motivo: "Use o pagamento único da matrícula família." }
    }
    if (!solicitacao.plano || !solicitacao.cpf) {
      return {
        ok: false as const,
        motivo: "Os dados financeiros da solicitação estão incompletos.",
      }
    }
    const cobranca = await tx.cobrancaMatriculaAsaas.findFirst({
      where: {
        solicitacaoId: solicitacao.id,
        acessoAulaAvulsaId: null,
        finalidade: finalidadeInicial(solicitacao.tipoPagamento),
      },
      orderBy: { geracao: "desc" },
    })
    if (!cobranca) return { ok: true as const, retomar: true as const, solicitacao }
    if (cobranca.status === "RECEBIDA") {
      return { ok: false as const, motivo: "O pagamento já foi recebido pelo Asaas." }
    }
    if (cobranca.statusAsaas === "CONFIRMED") {
      return {
        ok: false as const,
        motivo: "O pagamento já foi confirmado e aguarda recebimento pelo Asaas.",
      }
    }
    if (cobranca.statusAsaas === "PARTIALLY_REFUNDED") {
      return { ok: false as const, motivo: "O pagamento requer conciliação manual." }
    }
    if (!cobranca.asaasPaymentId) {
      return { ok: true as const, retomar: true as const, solicitacao }
    }
    if (cobranca.status === "CANCELANDO" && reservaEmAndamento(cobranca.atualizadoEm)) {
      return { ok: false as const, motivo: "A cobrança já está sendo substituída." }
    }
    const reservada = await tx.cobrancaMatriculaAsaas.update({
      where: { id: cobranca.id },
      data: { status: "CANCELANDO", ativa: false, ultimoErro: null },
    })
    return {
      ok: true as const,
      retomar: false as const,
      solicitacao,
      cobranca: reservada,
    }
  })
}

type EncerramentoCobrancaRemota = {
  status: Extract<StatusCobrancaAsaas, "CANCELADA" | "ESTORNADA">
  statusAsaas: "DELETED" | "REFUNDED"
  justificativa: string
}

async function criarNovaGeracaoAposEncerramento(params: {
  solicitacaoId: string
  cobrancaId: string
  asaasPaymentId: string
  encerramento: EncerramentoCobrancaRemota
}) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "SolicitacaoMatricula" WHERE "id" = ${params.solicitacaoId} FOR UPDATE`
    const solicitacao = await tx.solicitacaoMatricula.findUnique({
      where: { id: params.solicitacaoId },
      include: { plano: true },
    })
    if (solicitacao?.status !== "PENDENTE" || !solicitacao.plano) {
      return { ok: false as const, motivo: "Esta solicitação não aceita uma nova cobrança." }
    }
    const atual = await tx.cobrancaMatriculaAsaas.findUniqueOrThrow({
      where: { id: params.cobrancaId },
    })
    if (atual.status === "RECEBIDA") {
      return { ok: false as const, motivo: "O pagamento já foi recebido pelo Asaas." }
    }
    const ultima = await tx.cobrancaMatriculaAsaas.findFirst({
      where: { solicitacaoId: solicitacao.id, acessoAulaAvulsaId: null },
      orderBy: { geracao: "desc" },
    })
    if (ultima?.id !== atual.id) {
      return { ok: false as const, motivo: "A cobrança foi alterada por outra operação." }
    }
    await tx.cobrancaMatriculaAsaas.update({
      where: { id: atual.id },
      data: {
        status: params.encerramento.status,
        ativa: false,
        statusAsaas: params.encerramento.statusAsaas,
        pixCopiaECola: null,
        qrCodeExpiraEm: null,
        ultimoErro: null,
      },
    })
    const geracao = atual.geracao + 1
    const hoje = dataCivilParaDate(formatarDataInput(new Date()))
    const nova = await tx.cobrancaMatriculaAsaas.create({
      data: {
        solicitacaoId: solicitacao.id,
        finalidade: atual.finalidade,
        geracao,
        externalReference: referenciaCobranca(solicitacao.id, geracao),
        competencia: chaveCompetencia(),
        valor: atual.valor,
        repasseSnapshot: atual.repasseSnapshot ?? Prisma.JsonNull,
        vencimentoAsaas: hoje,
      },
    })
    await prepararSplitsPagamento(tx, {
      cobrancaMatriculaAsaasId: nova.id,
      repasseSnapshot: atual.repasseSnapshot,
      valorCobranca: nova.valor,
      externalReferenceCobranca: nova.externalReference,
    })
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "CobrancaMatriculaAsaas",
        entidadeId: atual.id,
        valorAntigo: { status: atual.status, ativa: atual.ativa },
        valorNovo: {
          status: params.encerramento.status,
          statusAsaas: params.encerramento.statusAsaas,
          ativa: false,
          substituidaPor: nova.id,
        },
        justificativa: params.encerramento.justificativa,
      },
      tx,
    )
    return { ok: true as const, cobranca: nova, solicitacao }
  })
}

async function registrarFalhaReemissao(params: {
  cobrancaId: string
  asaasPaymentId: string
  motivo: string
  encerramento: EncerramentoCobrancaRemota | null
}) {
  return db.$transaction(async (tx) => {
    const status = params.encerramento?.status ?? "ERRO"
    const atualizada = await tx.cobrancaMatriculaAsaas.updateMany({
      where: { id: params.cobrancaId, status: "CANCELANDO" },
      data: {
        status,
        ativa: false,
        statusAsaas: params.encerramento?.statusAsaas,
        pixCopiaECola: null,
        qrCodeExpiraEm: null,
        ultimoErro: params.motivo,
      },
    })
    if (atualizada.count === 0) return
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "CobrancaMatriculaAsaas",
        entidadeId: params.cobrancaId,
        valorAntigo: { status: "CANCELANDO", ativa: false },
        valorNovo: {
          status,
          statusAsaas: params.encerramento?.statusAsaas ?? null,
          ativa: false,
          erro: params.motivo,
        },
        justificativa: params.encerramento
          ? `Cobrança remota ${params.asaasPaymentId} encerrada, mas a reemissão local falhou.`
          : "Falha ao reemitir a cobrança PIX de matrícula.",
      },
      tx,
    )
  })
}

async function reemitirCobrancaMatriculaInterna(tokenAcompanhamento: string, familiaId?: string) {
  const reserva = await reservarReemissao(tokenAcompanhamento, familiaId)
  if (!reserva.ok) return reserva
  if (reserva.retomar) {
    return gerarCobrancaMatriculaInterna(tokenAcompanhamento, { verificar: true, familiaId })
  }

  const { cobranca, solicitacao } = reserva
  let encerramento: EncerramentoCobrancaRemota | null = null
  try {
    const remota = await obterCobrancaAsaas(cobranca.asaasPaymentId!)
    const divergencia = divergenciaWebhook(cobranca, {
      id: remota.id,
      customer: remota.customer,
      externalReference: remota.externalReference,
      billingType: remota.billingType,
      value: remota.value,
      dueDate: remota.dueDate,
      status: remota.status,
    })
    if (divergencia) throw new Error(divergencia)

    if (remota.status === "PENDING") {
      const qrCode = await obterQrCodePixAsaas(remota.id)
      const expiraEm = interpretarDataAsaas(qrCode.expirationDate)
      if (qrCode.payload && expiraEm && expiraEm > new Date()) {
        const sincronizada = await persistirCobranca(cobranca.id, remota.customer, remota, qrCode)
        return { ok: true as const, cobranca: sincronizada, reemitida: false as const }
      }
    } else if (!["OVERDUE", "DELETED", "REFUNDED"].includes(remota.status)) {
      const sincronizada = await persistirCobranca(cobranca.id, remota.customer, remota, null)
      const motivo = motivoStatusRemoto(remota.status)
      return sincronizada.status === "RECEBIDA"
        ? { ok: true as const, cobranca: sincronizada, reemitida: false as const }
        : { ok: false as const, motivo: motivo ?? "A cobrança requer conciliação manual." }
    }

    if (remota.status === "PENDING" || remota.status === "OVERDUE") {
      const excluida = await excluirCobrancaAsaas(remota.id)
      if (!excluida.deleted || excluida.id !== remota.id) {
        throw new Error("O Asaas não confirmou o cancelamento da cobrança anterior.")
      }
      encerramento = {
        status: "CANCELADA",
        statusAsaas: "DELETED",
        justificativa: `Cobrança remota ${remota.id} cancelada antes da reemissão.`,
      }
    } else if (remota.status === "DELETED") {
      encerramento = {
        status: "CANCELADA",
        statusAsaas: "DELETED",
        justificativa: `Cobrança remota ${remota.id} já estava cancelada antes da reemissão.`,
      }
    } else if (remota.status === "REFUNDED") {
      encerramento = {
        status: "ESTORNADA",
        statusAsaas: "REFUNDED",
        justificativa: `Cobrança remota ${remota.id} estava estornada antes da reemissão.`,
      }
    }

    if (!encerramento) throw new Error("A cobrança anterior não foi encerrada para reemissão.")
    const novaReserva = await criarNovaGeracaoAposEncerramento({
      solicitacaoId: solicitacao.id,
      cobrancaId: cobranca.id,
      asaasPaymentId: remota.id,
      encerramento,
    })
    if (!novaReserva.ok) throw new Error(novaReserva.motivo)
    const cliente = await garantirClienteAsaas({
      solicitacaoId: solicitacao.id,
      nome: solicitacao.nome,
      email: solicitacao.email,
      cpf: solicitacao.cpf!,
      telefone: solicitacao.telefone,
    })
    const novaRemota = await criarOuRecuperarCobranca({
      customerId: cliente.id,
      externalReference: novaReserva.cobranca.externalReference,
      valor: Number(novaReserva.cobranca.valor),
      vencimento: novaReserva.cobranca.vencimentoAsaas,
      descricao:
        novaReserva.cobranca.finalidade === "AULA_AVULSA"
          ? "Aula avulsa ECVO"
          : "Primeira mensalidade ECVO",
    })
    const nova = await persistirCobranca(novaReserva.cobranca.id, cliente.id, novaRemota)
    return { ok: true as const, cobranca: nova, reemitida: true as const }
  } catch (erro) {
    const motivo = mensagemErroAsaasSegura(erro)
    await registrarFalhaReemissao({
      cobrancaId: cobranca.id,
      asaasPaymentId: cobranca.asaasPaymentId!,
      motivo,
      encerramento,
    })
    return { ok: false as const, motivo }
  }
}

type CobrancaRecompra = Awaited<ReturnType<typeof criarCobrancaRecompra>>

async function substituirPixRecompra(cobranca: CobrancaRecompra, remota: CobrancaRemotaAsaas) {
  if (cobranca.status === "CANCELANDO" && reservaEmAndamento(cobranca.atualizadoEm)) {
    throw new Error("O Pix está sendo atualizado. Tente novamente em instantes.")
  }
  const reserva = await db.cobrancaMatriculaAsaas.updateMany({
    where: {
      id: cobranca.id,
      atualizadoEm: cobranca.atualizadoEm,
      status: { notIn: ["RECEBIDA", "ESTORNADA"] },
    },
    data: { status: "CANCELANDO", ativa: true, pixCopiaECola: null, qrCodeExpiraEm: null },
  })
  if (!reserva.count)
    throw new Error("A cobrança mudou de status. Verifique o pagamento novamente.")
  try {
    if (remota.status !== "DELETED") {
      const exclusao = await excluirCobrancaAsaas(remota.id)
      if (!exclusao.deleted || exclusao.id !== remota.id) {
        throw new Error("O Asaas não confirmou o cancelamento da cobrança anterior.")
      }
    }
    return await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "CobrancaMatriculaAsaas" WHERE "id" = ${cobranca.id} FOR UPDATE`
      const atual = await tx.cobrancaMatriculaAsaas.findUniqueOrThrow({
        where: { id: cobranca.id },
      })
      if (!atual.acessoAulaAvulsaId || !["CANCELANDO", "CANCELADA"].includes(atual.status)) {
        throw new Error("A cobrança mudou de status. Verifique o pagamento novamente.")
      }
      const jaSubstituida = await tx.cobrancaMatriculaAsaas.findFirst({
        where: { acessoAulaAvulsaId: atual.acessoAulaAvulsaId, geracao: { gt: atual.geracao } },
        select: { id: true },
      })
      if (jaSubstituida) throw new Error("Já existe outra cobrança para esta aula.")
      await tx.cobrancaMatriculaAsaas.update({
        where: { id: atual.id },
        data: { status: "CANCELADA", ativa: false, statusAsaas: "DELETED", ultimoErro: null },
      })
      const nova = await criarCobrancaRecompra(
        tx,
        { id: atual.acessoAulaAvulsaId, solicitacaoId: atual.solicitacaoId },
        atual.geracao + 1,
        remota.customer,
        new Date(),
      )
      await registrarLog(
        {
          autorId: null,
          acao: "PAGAMENTO",
          entidade: "CobrancaMatriculaAsaas",
          entidadeId: atual.id,
          valorNovo: { status: "CANCELADA", novaCobrancaId: nova.id },
        },
        tx,
      )
      return nova
    })
  } catch (erro) {
    await db.cobrancaMatriculaAsaas.updateMany({
      where: { id: cobranca.id, status: "CANCELANDO" },
      data: { status: "ERRO", ativa: false },
    })
    throw erro
  }
}

export async function gerarPixRecompraAulaAvulsa(pedido: PedidoRecompra) {
  const reserva = await reservarPixRecompra(pedido)
  if (!reserva.ok) return reserva
  let { cobranca } = reserva
  if (["RECEBIDA", "ESTORNADA"].includes(cobranca.status)) return { ok: true as const }
  if (!pedido.verificar && reserva.podeEmitir && pixCobrancaMatriculaDisponivel(cobranca)) {
    return { ok: true as const }
  }
  try {
    const { cadastro } = reserva
    let remota: CobrancaRemotaAsaas | undefined
    if (cobranca.asaasPaymentId) {
      remota = await obterCobrancaAsaas(cobranca.asaasPaymentId)
    } else if (reserva.existente) {
      // Uma resposta perdida pode esconder um pagamento criado com a mesma referência.
      const { data } = await listarCobrancasAsaas({
        externalReference: cobranca.externalReference,
        limit: 2,
      })
      if (data.length > 1) throw new Error("Há mais de um Pix para esta compra. Procure a equipe.")
      remota = data[0]
    }
    if (remota) {
      const divergencia = divergenciaWebhook(cobranca, remota)
      if (divergencia) throw new Error(divergencia)
      const anterior = await persistirCobranca(cobranca.id, remota.customer, remota)
      const podeSubstituir =
        ["DELETED", "OVERDUE"].includes(remota.status) ||
        (remota.status === "PENDING" && !pixCobrancaMatriculaDisponivel(anterior))
      if (
        pedido.verificar ||
        !reserva.podeEmitir ||
        !podeSubstituir ||
        ["RECEBIDA", "ESTORNADA"].includes(anterior.status) ||
        anterior.statusAsaas === "CONFIRMED" ||
        anterior.estornoParcialPendenteEm
      ) {
        return { ok: true as const }
      }
      cobranca = await substituirPixRecompra(anterior, remota)
    } else if (reserva.existente) {
      if (!reserva.podeEmitir || pedido.verificar) {
        return { ok: false as const, motivo: "Ainda não há pagamento disponível para verificar." }
      }
      if (cobranca.status === "CRIANDO" && reservaEmAndamento(cobranca.atualizadoEm)) {
        return {
          ok: false as const,
          motivo: "O Pix está sendo preparado. Tente novamente em instantes.",
        }
      }
      const retomada = await db.cobrancaMatriculaAsaas.updateMany({
        where: { id: cobranca.id, atualizadoEm: cobranca.atualizadoEm, asaasPaymentId: null },
        data: { status: "CRIANDO", ativa: true, ultimoErro: null },
      })
      if (!retomada.count) return { ok: false as const, motivo: "Verifique o Pix novamente." }
    }
    const customerId =
      cobranca.asaasCustomerId ??
      (await garantirClienteAsaas({ ...cadastro, solicitacaoId: cadastro.id, cpf: cadastro.cpf! }))
        .id
    // Persiste o cliente antes de criar a cobrança para validar webhooks imediatos.
    await db.cobrancaMatriculaAsaas.updateMany({
      where: { id: cobranca.id, asaasCustomerId: null },
      data: { asaasCustomerId: customerId },
    })
    const nova = await criarOuRecuperarCobranca({
      customerId,
      externalReference: cobranca.externalReference,
      valor: Number(cobranca.valor),
      vencimento: cobranca.vencimentoAsaas,
      descricao: "Aula avulsa ECVO",
    })
    const divergencia = divergenciaWebhook(cobranca, nova)
    if (divergencia) throw new Error(divergencia)
    await persistirCobranca(cobranca.id, customerId, nova)
    return { ok: true as const }
  } catch (erro) {
    const motivo = mensagemErroAsaasSegura(erro)
    console.error("[recompra-aula-avulsa] falha no Pix", { cobrancaId: cobranca.id, motivo })
    return { ok: false as const, motivo }
  }
}

function divergenciaWebhook(
  cobranca: {
    asaasPaymentId: string | null
    asaasCustomerId: string | null
    externalReference: string
    valor: Prisma.Decimal
    vencimentoAsaas: Date
  },
  pagamento: NonNullable<WebhookAsaas["payment"]>,
) {
  if (cobranca.asaasPaymentId && cobranca.asaasPaymentId !== pagamento.id) {
    return "Identificador da cobrança de matrícula divergente."
  }
  if (cobranca.externalReference !== pagamento.externalReference)
    return "Referência da cobrança de matrícula divergente."
  if (
    !pagamento.customer ||
    (cobranca.asaasCustomerId && cobranca.asaasCustomerId !== pagamento.customer)
  ) {
    return "Cliente da cobrança de matrícula divergente."
  }
  if (pagamento.billingType !== "PIX") return "Meio de pagamento da matrícula divergente."
  if (pagamento.value === undefined || Math.abs(pagamento.value - Number(cobranca.valor)) > 0.001) {
    return "Valor da cobrança de matrícula divergente."
  }
  if (!pagamento.dueDate || pagamento.dueDate !== dataAsaas(cobranca.vencimentoAsaas)) {
    return "Vencimento da cobrança de matrícula divergente."
  }
  return null
}

function statusMatriculaPorEvento(evento: string): StatusCobrancaAsaas | null {
  const mapa: Record<string, StatusCobrancaAsaas> = {
    PAYMENT_RECEIVED: "RECEBIDA",
    PAYMENT_CONFIRMED: "PENDENTE",
    PAYMENT_OVERDUE: "VENCIDA",
    PAYMENT_DELETED: "CANCELADA",
    PAYMENT_REFUNDED: "ESTORNADA",
    PAYMENT_PARTIALLY_REFUNDED: "ERRO",
  }
  return mapa[evento] ?? null
}

async function concluirConversaoAulaAvulsa(
  tx: Prisma.TransactionClient,
  params: {
    cobrancaId: string
    recebidaEm: Date
    origem?: "WEBHOOK_ASAAS" | "CONSULTA_ASAAS"
  },
) {
  const cobranca = await tx.cobrancaMatriculaAsaas.findUnique({
    where: { id: params.cobrancaId },
    include: {
      solicitacao: {
        select: {
          plano: true,
          alunoId: true,
          aulaAvulsaId: true,
        },
      },
    },
  })
  if (cobranca?.finalidade !== "COMPLEMENTO_MENSALIDADE") return
  const { alunoId, aulaAvulsaId, plano } = cobranca.solicitacao
  const destino = cobranca.acessoAulaAvulsaId
    ? { id: cobranca.acessoAulaAvulsaId }
    : alunoId && aulaAvulsaId
      ? { alunoId_aulaId: { alunoId, aulaId: aulaAvulsaId } }
      : null
  const acesso = destino
    ? await tx.acessoAulaAvulsa.findUnique({
        where: destino,
        include: {
          aluno: { select: { id: true, usuarioId: true } },
          aula: { select: { inicio: true, turma: { select: { modalidadeId: true } } } },
        },
      })
    : null
  if (
    !acesso ||
    !plano ||
    acesso.solicitacaoId !== cobranca.solicitacaoId ||
    acesso.alunoId !== alunoId
  ) {
    throw new Error("Dados da conversão da aula avulsa estão incompletos.")
  }
  const aluno = acesso.aluno

  await tx.$queryRaw`SELECT "id" FROM "AcessoAulaAvulsa" WHERE "id" = ${acesso.id} FOR UPDATE`
  await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${aluno.id} FOR UPDATE`
  const isencaoPendente = await tx.operacaoIsencaoTrancamento.findFirst({
    where: { alunoId: aluno.id, status: { in: ["PENDENTE", "PROCESSANDO"] } },
    select: { id: true },
  })
  if (isencaoPendente)
    throw new Error(
      "A isenção do trancamento está em andamento. A conversão será conciliada após sua conclusão.",
    )
  const [acessoAtual, alunoAtual] = await Promise.all([
    tx.acessoAulaAvulsa.findUnique({ where: { id: acesso.id }, select: { status: true } }),
    tx.aluno.findUnique({
      where: { id: aluno.id },
      select: { tipo: true, planoId: true, status: true },
    }),
  ])
  if (acessoAtual?.status === "CONVERTIDO") return
  if (!acessoAtual || !["ATIVO", "USADO"].includes(acessoAtual.status)) {
    throw new Error("O acesso avulso não está elegível para conversão.")
  }
  const inicioSemana = inicioDaSemanaAcademia(acesso.aula.inicio)
  if (
    params.recebidaEm.getTime() < inicioSemana.getTime() ||
    params.recebidaEm.getTime() >= acesso.prazoConversao.getTime()
  ) {
    throw new Error("O complemento foi recebido fora da semana elegível e requer conciliação.")
  }
  if (alunoAtual?.tipo !== "AVULSO" || alunoAtual.planoId || alunoAtual.status === "CANCELADO") {
    throw new Error("O aluno não está mais elegível para a conversão da aula avulsa.")
  }
  if (
    !plano.ativo ||
    plano.periodicidade !== "MENSAL" ||
    !planoCompativelComAulaAvulsa(Number(plano.valor)) ||
    Number(acesso.valorPlanoSnapshot) !== 100 ||
    Number(acesso.valorPago) !== VALOR_AULA_AVULSA ||
    Number(acesso.valorComplemento) !== VALOR_COMPLEMENTO_AULA_AVULSA
  ) {
    throw new Error(
      "Os valores ou o plano da conversão não correspondem ao acordo de R$ 20 + R$ 80.",
    )
  }

  const regraVencimento = vencimentoDoPagamentoInicial(params.recebidaEm)
  await tx.aluno.update({
    where: { id: aluno.id },
    data: {
      tipo: "MENSALISTA",
      planoId: plano.id,
      ...regraVencimento,
      ...(alunoAtual.status === "TRANCADO" ? { status: "ATIVO" as const } : {}),
    },
  })
  await tx.alunoPlanoModalidade.upsert({
    where: {
      alunoId_modalidadeId: { alunoId: aluno.id, modalidadeId: acesso.aula.turma.modalidadeId },
    },
    update: { plataformaExterna: null },
    create: {
      alunoId: aluno.id,
      modalidadeId: acesso.aula.turma.modalidadeId,
      plataformaExterna: null,
    },
  })

  const mensalidade = await obterOuCriarMensalidadeNaTransacao(tx, {
    alunoId: aluno.id,
    competencia: cobranca.competencia,
    notificarDisponibilidade: false,
  })
  if (!mensalidade.ok) throw new Error(mensalidade.motivo)
  if (!mensalidade.criada) {
    throw new Error("Já existe mensalidade para a competência da conversão.")
  }
  const mensalidadePaga = await tx.mensalidade.update({
    where: { id: mensalidade.mensalidade.id },
    data: {
      valor: acesso.valorPlanoSnapshot,
      status: "PAGA",
      pagoEm: params.recebidaEm,
      formaPagamento: "PIX_ASAAS_COMPLEMENTO_AULA_AVULSA",
      ...(cobranca.repasseSnapshot ? { repasseSnapshot: cobranca.repasseSnapshot } : {}),
      observacao:
        "Mensalidade de R$ 100,00 quitada com crédito da aula avulsa de R$ 20,00 e complemento Asaas de R$ 80,00.",
    },
  })
  const cobrancaCanonica = await tx.cobrancaAsaas.create({
    data: {
      mensalidadeId: mensalidadePaga.id,
      tipo: "PIX_MENSAL",
      status: "RECEBIDA",
      valorCobrado: acesso.valorComplemento,
      taxaAsaas: cobranca.taxaAsaas ?? calcularTaxaAsaas(Number(acesso.valorComplemento)),
      ativa: true,
      asaasPaymentId: cobranca.asaasPaymentId,
      externalReference: cobranca.externalReference,
      vencimentoAsaas: cobranca.vencimentoAsaas,
      statusAsaas: cobranca.statusAsaas,
      pixCopiaECola: cobranca.pixCopiaECola,
      qrCodeExpiraEm: cobranca.qrCodeExpiraEm,
      invoiceUrl: cobranca.invoiceUrl,
      ultimoEventoAsaas: cobranca.ultimoEventoAsaas,
      recebidaEmAsaas: params.recebidaEm,
    },
  })
  await tx.splitPagamentoAsaas.updateMany({
    where: { cobrancaMatriculaAsaasId: cobranca.id },
    data: { cobrancaMatriculaAsaasId: null, cobrancaAsaasId: cobrancaCanonica.id },
  })
  await tx.mensalidade.update({
    where: { id: mensalidadePaga.id },
    data: { cobrancaQuitacaoAsaasId: cobrancaCanonica.id },
  })
  await tx.cobrancaMatriculaAsaas.update({
    where: { id: cobranca.id },
    data: { mensalidadeId: mensalidadePaga.id, ativa: false },
  })
  await tx.acessoAulaAvulsa.update({
    where: { id: acesso.id },
    data: { status: "CONVERTIDO", convertidoEm: params.recebidaEm },
  })

  await registrarLog(
    {
      autorId: null,
      acao: "PLANO",
      entidade: "Aluno",
      entidadeId: aluno.id,
      valorAntigo: { tipo: "AVULSO", planoId: null },
      valorNovo: {
        tipo: "MENSALISTA",
        planoId: plano.id,
        ...regraVencimento,
        mensalidadeId: mensalidadePaga.id,
        valorMensalidade: Number(acesso.valorPlanoSnapshot),
        creditoAulaAvulsa: Number(acesso.valorPago),
        valorComplemento: Number(acesso.valorComplemento),
        asaasPaymentId: cobranca.asaasPaymentId,
      },
      justificativa:
        params.origem === "CONSULTA_ASAAS"
          ? "Conversão da aula avulsa confirmada por consulta ao Asaas."
          : "Conversão da aula avulsa confirmada pelo webhook Asaas.",
    },
    tx,
  )
  await criarNotificacao(tx, {
    usuarioId: aluno.usuarioId,
    tipo: "FINANCEIRO",
    titulo: "Mensalidade fechada",
    mensagem: "O complemento de R$ 80,00 foi confirmado. Seu plano mensal ECVO está ativo.",
  })
}

async function tratarEstornoAulaAvulsa(
  tx: Prisma.TransactionClient,
  params: { solicitacaoId: string; eventoId: string },
) {
  const identificado = await tx.acessoAulaAvulsa.findFirst({
    where: {
      solicitacaoId: params.solicitacaoId,
      aula: { solicitacaoMatriculas: { some: { id: params.solicitacaoId } } },
    },
    select: { id: true, aulaId: true, alunoId: true },
  })
  if (!identificado) return
  await tx.$queryRaw`SELECT "id" FROM "Aula" WHERE "id" = ${identificado.aulaId} FOR UPDATE`
  await tx.$queryRaw`SELECT "id" FROM "AcessoAulaAvulsa" WHERE "id" = ${identificado.id} FOR UPDATE`
  await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${identificado.alunoId} FOR UPDATE`
  const acesso = await tx.acessoAulaAvulsa.findUnique({
    where: { id: identificado.id },
    include: { aluno: { select: { id: true, usuarioId: true } } },
  })
  if (!acesso || acesso.status === "CANCELADO") return

  if (acesso.status === "CONVERTIDO") {
    await tx.aluno.update({ where: { id: acesso.alunoId }, data: { status: "INADIMPLENTE" } })
    await criarNotificacao(tx, {
      usuarioId: acesso.aluno.usuarioId,
      tipo: "FINANCEIRO",
      titulo: "Crédito da aula avulsa estornado",
      mensagem: "O estorno dos R$ 20,00 requer conciliação da mensalidade com a ECVO.",
    })
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "AcessoAulaAvulsa",
        entidadeId: acesso.id,
        valorAntigo: { status: acesso.status },
        valorNovo: { status: acesso.status, alunoStatus: "INADIMPLENTE" },
        justificativa: `Estorno Asaas ${params.eventoId} após conversão; conciliação manual necessária.`,
      },
      tx,
    )
    return
  }

  const consumido = acesso.status === "USADO" || Boolean(acesso.checkinId)
  await tx.acessoAulaAvulsa.update({
    where: { id: acesso.id },
    data: { status: "CANCELADO" },
  })
  if (!consumido) {
    await tx.comparecimento.updateMany({
      where: { alunoId: acesso.alunoId, aulaId: acesso.aulaId, status: "CONFIRMADO" },
      data: { status: "CANCELADO_GESTOR", canceladoEm: new Date() },
    })
  }
  const alterados = await tx.aluno.updateMany({
    where: {
      id: acesso.alunoId,
      tipo: "AVULSO",
      planoId: null,
      acessosAulaAvulsa: {
        none: {
          id: { not: acesso.id },
          status: { in: ["ATIVO", "USADO", "PENDENTE_PAGAMENTO"] },
          prazoConversao: { gt: new Date() },
        },
      },
    },
    data: { status: consumido ? "INADIMPLENTE" : "CANCELADO" },
  })
  await criarNotificacao(tx, {
    usuarioId: acesso.aluno.usuarioId,
    tipo: "FINANCEIRO",
    titulo: "Aula avulsa estornada",
    mensagem: consumido
      ? "O pagamento da aula avulsa utilizada foi estornado e requer regularização com a ECVO."
      : "O pagamento de R$ 20,00 foi estornado e o acesso à aula avulsa foi cancelado.",
  })
  await registrarLog(
    {
      autorId: null,
      acao: "PAGAMENTO",
      entidade: "AcessoAulaAvulsa",
      entidadeId: acesso.id,
      valorAntigo: { status: acesso.status },
      valorNovo: {
        status: "CANCELADO",
        ...(alterados.count ? { alunoStatus: consumido ? "INADIMPLENTE" : "CANCELADO" } : {}),
      },
      justificativa: `Estorno integral confirmado pelo evento Asaas ${params.eventoId}.`,
    },
    tx,
  )
}

async function sincronizarCobrancaRecompra(
  tx: Prisma.TransactionClient,
  anterior: CobrancaMatriculaAsaas,
  params: {
    acessoId: string
    asaasPaymentId: string
    status: StatusCobrancaAsaas
    statusAsaas: string | null
    recebidaEm: Date | null
    pixCopiaECola?: string | null
    qrCodeExpiraEm?: Date | null
    invoiceUrl?: string | null
    ultimoEventoAsaas?: string
    ultimoErro?: string | null
  },
) {
  const { status, statusAsaas } = params
  const recebida = status === "RECEBIDA"
  const estornoIntegral = status === "ESTORNADA"
  const estornoParcial = statusAsaas === "PARTIALLY_REFUNDED"
  if (
    anterior.status === "ESTORNADA" ||
    (anterior.estornoParcialPendenteEm && !estornoIntegral) ||
    (anterior.status === "RECEBIDA" && !estornoIntegral && !estornoParcial) ||
    (statusAsaas === "PENDING" &&
      (anterior.statusAsaas === "CONFIRMED" ||
        ["CANCELANDO", "CANCELADA"].includes(anterior.status)))
  ) {
    return { cobranca: anterior, notificacoes: [] }
  }
  if (recebida && !params.recebidaEm) {
    throw new Error("Data do recebimento da aula avulsa ausente ou inválida.")
  }
  const ativa = anterior.ativa && status === "PENDENTE"
  const pixDisponivel = ativa && statusAsaas === "PENDING"
  const cobranca = await tx.cobrancaMatriculaAsaas.update({
    where: { id: anterior.id },
    data: {
      status: estornoParcial && anterior.status === "RECEBIDA" ? "RECEBIDA" : status,
      statusAsaas,
      asaasPaymentId: params.asaasPaymentId,
      ativa,
      pixCopiaECola: pixDisponivel ? params.pixCopiaECola : null,
      qrCodeExpiraEm: pixDisponivel ? params.qrCodeExpiraEm : null,
      invoiceUrl: params.invoiceUrl,
      ultimoEventoAsaas: params.ultimoEventoAsaas,
      ultimoErro: estornoParcial
        ? "Estorno parcial recebido. Conciliação manual necessária."
        : (params.ultimoErro ?? null),
      estornoParcialPendenteEm: estornoParcial ? new Date() : estornoIntegral ? null : undefined,
      taxaAsaas: recebida
        ? (anterior.taxaAsaas ?? calcularTaxaAsaas(Number(anterior.valor)))
        : undefined,
      recebidaEmAsaas: recebida ? params.recebidaEm : undefined,
    },
  })
  if (anterior.status !== cobranca.status || estornoParcial) {
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "CobrancaMatriculaAsaas",
        entidadeId: cobranca.id,
        valorAntigo: { status: anterior.status },
        valorNovo: { status: cobranca.status, statusAsaas, acessoAulaAvulsaId: params.acessoId },
        justificativa:
          params.ultimoEventoAsaas ?? "Conferência de pagamento da aula avulsa no Asaas.",
      },
      tx,
    )
  }
  if (recebida && params.recebidaEm) {
    const notificacoes = await concluirRecompraAulaAvulsa(tx, {
      acessoId: params.acessoId,
      cobrancaId: cobranca.id,
      recebidaEm: params.recebidaEm,
    })
    return {
      cobranca: await tx.cobrancaMatriculaAsaas.findUniqueOrThrow({ where: { id: cobranca.id } }),
      notificacoes,
    }
  }
  const notificacoes =
    estornoIntegral || estornoParcial
      ? await tratarEstornoRecompraAulaAvulsa(tx, {
          acessoId: params.acessoId,
          cobrancaId: cobranca.id,
          parcial: estornoParcial,
        })
      : []
  return { cobranca, notificacoes }
}

export async function aplicarWebhookPagamentoMatricula(
  tx: Prisma.TransactionClient,
  cobranca: {
    id: string
    solicitacaoId: string
    acessoAulaAvulsaId?: string | null
    status: StatusCobrancaAsaas
    asaasPaymentId: string | null
    asaasCustomerId: string | null
    externalReference: string
    valor: Prisma.Decimal
    taxaAsaas?: Prisma.Decimal | null
    estornoParcialPendenteEm?: Date | null
    vencimentoAsaas: Date
    finalidade: FinalidadeCobrancaMatriculaAsaas
  },
  webhook: WebhookAsaas,
) {
  if (!webhook.payment) return { ok: true as const, duplicado: false as const }
  const divergencia = divergenciaWebhook(cobranca, webhook.payment)
  if (divergencia) return { ok: false as const, duplicado: false as const, motivo: divergencia }

  if (cobranca.finalidade === "AULA_AVULSA" && cobranca.acessoAulaAvulsaId) {
    if (cobranca.asaasCustomerId !== webhook.payment.customer) {
      return { ok: false as const, duplicado: false as const, motivo: "Cliente Asaas divergente." }
    }
    const status = statusMatriculaPorEvento(webhook.event)
    if (!status) return { ok: true as const, duplicado: false as const }
    const recebidaEm = interpretarDataAsaas(webhook.payment.paymentDate ?? webhook.dateCreated)
    if (status === "RECEBIDA" && !recebidaEm) {
      return {
        ok: false as const,
        duplicado: false as const,
        motivo: "Data do recebimento da aula avulsa ausente ou inválida.",
      }
    }
    const anterior = await tx.cobrancaMatriculaAsaas.findUniqueOrThrow({
      where: { id: cobranca.id },
    })
    const { notificacoes } = await sincronizarCobrancaRecompra(tx, anterior, {
      acessoId: cobranca.acessoAulaAvulsaId,
      asaasPaymentId: webhook.payment.id,
      status,
      statusAsaas: webhook.event.replace("PAYMENT_", ""),
      recebidaEm,
      ultimoEventoAsaas: webhook.event,
    })
    return { ok: true as const, duplicado: false as const, notificacoes }
  }

  // Uma cobrança encerrada localmente pode vencer no Asaas enquanto o encerramento remoto
  // ainda está pendente. O vencimento não deve desfazer a conciliação administrativa.
  if (cobranca.status === "CANCELADA" && webhook.event === "PAYMENT_OVERDUE") {
    await tx.cobrancaMatriculaAsaas.update({
      where: { id: cobranca.id },
      data: {
        statusAsaas: webhook.payment.status ?? "OVERDUE",
        ultimoEventoAsaas: webhook.event,
      },
    })
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "CobrancaMatriculaAsaas",
        entidadeId: cobranca.id,
        valorAntigo: { status: cobranca.status },
        valorNovo: { status: cobranca.status, statusAsaas: webhook.payment.status ?? "OVERDUE" },
        justificativa: `Vencimento remoto informado pelo evento Asaas ${webhook.id}; cobrança local cancelada preservada.`,
      },
      tx,
    )
    return { ok: true as const, duplicado: false as const }
  }

  const recebido = statusMatriculaPorEvento(webhook.event)
  const status = recebido ? proximoStatusCobrancaAsaas(cobranca.status, recebido) : cobranca.status
  const pagamentoRecebido = webhook.event === "PAYMENT_RECEIVED"
  const recebidaEmComplemento =
    pagamentoRecebido && cobranca.finalidade === "COMPLEMENTO_MENSALIDADE"
      ? interpretarDataAsaas(webhook.payment.paymentDate)
      : null
  if (
    pagamentoRecebido &&
    cobranca.finalidade === "COMPLEMENTO_MENSALIDADE" &&
    !recebidaEmComplemento
  )
    return {
      ok: false as const,
      duplicado: false as const,
      motivo: "Data do recebimento do complemento ausente ou inválida.",
    }
  const solicitacaoDoPagamento = await tx.solicitacaoMatricula.findUnique({
    where: { id: cobranca.solicitacaoId },
    select: { matriculaFamiliaId: true, status: true, descontoAlunoAntigo: true },
  })
  if (
    cobranca.finalidade === "AULA_AVULSA" &&
    cobranca.status === "RECEBIDA" &&
    solicitacaoDoPagamento?.status === "APROVADA" &&
    (pagamentoRecebido || webhook.event === "PAYMENT_CONFIRMED")
  ) {
    return { ok: true as const, duplicado: false as const }
  }
  if (
    solicitacaoDoPagamento?.matriculaFamiliaId &&
    (pagamentoRecebido || webhook.event === "PAYMENT_CONFIRMED") &&
    (cobranca.status === "ESTORNADA" || cobranca.estornoParcialPendenteEm)
  ) {
    return { ok: true as const, duplicado: false as const }
  }
  if (
    pagamentoRecebido &&
    solicitacaoDoPagamento?.matriculaFamiliaId &&
    !interpretarDataAsaas(webhook.payment.paymentDate ?? webhook.dateCreated)
  )
    return {
      ok: false as const,
      motivo: "Data do recebimento da matrícula família ausente ou inválida.",
      duplicado: false as const,
    }
  let notificacoes: NotificacaoMatriculaConcluida[] = []
  const pagamentoPriorizado = pagamentoRecebido || webhook.event === "PAYMENT_CONFIRMED"
  const outraAtiva = pagamentoPriorizado
    ? await tx.cobrancaMatriculaAsaas.findFirst({
        where: {
          solicitacaoId: cobranca.solicitacaoId,
          acessoAulaAvulsaId: cobranca.acessoAulaAvulsaId ?? null,
          id: { not: cobranca.id },
          ativa: true,
        },
        select: { id: true, status: true },
      })
    : null
  if (outraAtiva) {
    await tx.cobrancaMatriculaAsaas.update({
      where: { id: outraAtiva.id },
      data: {
        ativa: false,
        pixCopiaECola: null,
        qrCodeExpiraEm: null,
        ultimoErro: "Outra tentativa foi confirmada; concilie a cobrança remota substituída.",
      },
    })
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "CobrancaMatriculaAsaas",
        entidadeId: outraAtiva.id,
        valorAntigo: { ativa: true, status: outraAtiva.status },
        valorNovo: { ativa: false, status: outraAtiva.status },
        justificativa: `Outra tentativa foi priorizada pelo evento Asaas ${webhook.id}.`,
      },
      tx,
    )
  }
  await tx.cobrancaMatriculaAsaas.update({
    where: { id: cobranca.id },
    data: {
      status,
      asaasPaymentId: webhook.payment.id,
      asaasCustomerId: webhook.payment.customer,
      taxaAsaas: pagamentoRecebido
        ? (cobranca.taxaAsaas ?? calcularTaxaAsaas(Number(cobranca.valor)))
        : undefined,
      ativa:
        pagamentoRecebido && solicitacaoDoPagamento?.status === "APROVADA"
          ? false
          : pagamentoPriorizado || (!STATUS_SEM_PIX.includes(status) && !outraAtiva),
      statusAsaas: webhook.payment.status ?? null,
      pixCopiaECola: !pagamentoRecebido ? null : undefined,
      qrCodeExpiraEm: !pagamentoRecebido ? null : undefined,
      ultimoEventoAsaas: webhook.event,
      recebidaEmAsaas: pagamentoRecebido
        ? (interpretarDataAsaas(webhook.payment.paymentDate ?? webhook.dateCreated) ?? new Date())
        : undefined,
      estornoParcialPendenteEm:
        webhook.event === "PAYMENT_PARTIALLY_REFUNDED" ? new Date() : undefined,
      ultimoErro:
        webhook.event === "PAYMENT_PARTIALLY_REFUNDED"
          ? "Estorno parcial recebido; conciliação manual necessária."
          : null,
    },
  })
  if (
    pagamentoRecebido &&
    solicitacaoDoPagamento?.status !== "APROVADA" &&
    (cobranca.finalidade === "PRIMEIRA_MENSALIDADE" || cobranca.finalidade === "AULA_AVULSA")
  ) {
    const notificacoesFamilia = solicitacaoDoPagamento?.matriculaFamiliaId
      ? await aprovarMatriculaFamilia(tx, cobranca.id)
      : null
    if (notificacoesFamilia) {
      notificacoes = notificacoesFamilia
    } else if (solicitacaoDoPagamento?.descontoAlunoAntigo) {
      if (cobranca.status !== "RECEBIDA")
        notificacoes = await notificarMatriculaAlunoAntigoPaga(tx, cobranca.solicitacaoId)
    } else {
      const aprovacao = await aprovarMatricula({
        solicitacaoId: cobranca.solicitacaoId,
        autorId: null,
        agora:
          interpretarDataAsaas(webhook.payment.paymentDate ?? webhook.dateCreated) ?? new Date(),
        origem: "AUTOMATICA",
        transacao: tx,
        enviarPush: false,
      })
      if (!aprovacao.ok) throw new Error(aprovacao.motivo)
      notificacoes = "notificacoes" in aprovacao ? (aprovacao.notificacoes ?? []) : []
    }
  }
  if (recebidaEmComplemento) {
    await concluirConversaoAulaAvulsa(tx, {
      cobrancaId: cobranca.id,
      recebidaEm: recebidaEmComplemento,
    })
  }
  if (webhook.event === "PAYMENT_REFUNDED" && cobranca.finalidade === "AULA_AVULSA") {
    await tratarEstornoAulaAvulsa(tx, {
      solicitacaoId: cobranca.solicitacaoId,
      eventoId: webhook.id,
    })
  }
  if (webhook.event === "PAYMENT_REFUNDED" || webhook.event === "PAYMENT_PARTIALLY_REFUNDED")
    await tratarEstornoMatriculaFamilia(tx, cobranca.id, webhook)
  if (status !== cobranca.status) {
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "CobrancaMatriculaAsaas",
        entidadeId: cobranca.id,
        valorAntigo: { status: cobranca.status },
        valorNovo: { status, evento: webhook.event },
        justificativa: `Evento Asaas ${webhook.id}.`,
      },
      tx,
    )
  }
  return notificacoes.length > 0
    ? { ok: true as const, duplicado: false as const, notificacoes }
    : { ok: true as const, duplicado: false as const }
}

export function gerarCobrancaMatriculaAsaas(token: string, opcoes: { verificar?: boolean } = {}) {
  return gerarCobrancaMatriculaInterna(token, opcoes)
}

export function reemitirCobrancaMatriculaAsaas(token: string) {
  return reemitirCobrancaMatriculaInterna(token)
}

async function titularPagamentoFamilia(token: string) {
  const familia = await db.matriculaFamilia.findUnique({
    where: { tokenAcompanhamento: token },
    include: { titularSolicitacao: true },
  })
  if (!familia?.titularSolicitacao || familia.titularSolicitacao.matriculaFamiliaId !== familia.id)
    return null
  return familia
}

export async function gerarPagamentoMatriculaFamilia(
  token: string,
  opcoes: { verificar?: boolean } = {},
) {
  const familia = await titularPagamentoFamilia(token)
  if (!familia?.titularSolicitacao)
    return { ok: false as const, motivo: "Matrícula família não encontrada." }
  if (familia.titularSolicitacao.status === "APROVADA") {
    const cobranca = await db.cobrancaMatriculaAsaas.findFirst({
      where: { solicitacaoId: familia.titularSolicitacao.id, status: "RECEBIDA" },
      orderBy: { geracao: "desc" },
    })
    if (cobranca) {
      const atual =
        opcoes.verificar && cobranca.asaasPaymentId && cobranca.asaasCustomerId
          ? await persistirCobranca(
              cobranca.id,
              cobranca.asaasCustomerId,
              await obterCobrancaAsaas(cobranca.asaasPaymentId),
            )
          : cobranca
      if (
        atual.estornoParcialPendenteEm ||
        atual.statusAsaas === "PARTIALLY_REFUNDED" ||
        atual.status === "ESTORNADA"
      )
        return {
          ok: false as const,
          motivo: "O pagamento da matrícula família requer conciliação.",
        }
      return { ok: true as const, cobranca: atual }
    }
    return { ok: false as const, motivo: "O pagamento da matrícula família requer conciliação." }
  }
  return gerarCobrancaMatriculaInterna(familia.titularSolicitacao.tokenAcompanhamento, {
    ...opcoes,
    familiaId: familia.id,
  })
}

export async function reemitirPagamentoMatriculaFamilia(token: string) {
  const familia = await titularPagamentoFamilia(token)
  if (!familia?.titularSolicitacao)
    return { ok: false as const, motivo: "Matrícula família não encontrada." }
  return reemitirCobrancaMatriculaInterna(
    familia.titularSolicitacao.tokenAcompanhamento,
    familia.id,
  )
}

async function tratarEstornoMatriculaFamilia(
  tx: Prisma.TransactionClient,
  cobrancaId: string,
  webhook: WebhookAsaas,
) {
  const solicitacao = await tx.cobrancaMatriculaAsaas.findUnique({
    where: { id: cobrancaId },
    select: { solicitacao: { select: { matriculaFamiliaId: true } } },
  })
  if (!solicitacao?.solicitacao.matriculaFamiliaId) return
  const alocacoes = await tx.cobrancaAsaas.findMany({
    where: { cobrancaFamiliaId: cobrancaId },
    orderBy: { id: "asc" },
  })
  for (const alocacao of alocacoes) {
    await tx.$queryRaw`SELECT "id" FROM "Mensalidade" WHERE "id" = ${alocacao.mensalidadeId} FOR UPDATE`
    if (webhook.event === "PAYMENT_REFUNDED") {
      await tx.cobrancaAsaas.update({
        where: { id: alocacao.id },
        data: {
          status: "ESTORNADA",
          ativa: false,
          statusAsaas: "REFUNDED",
          ultimoEventoAsaas: webhook.event,
          estornoParcialPendenteEm: null,
        },
      })
      await estornarMensalidadePeloAsaas(tx, alocacao, webhook)
    } else {
      await tx.cobrancaAsaas.update({
        where: { id: alocacao.id },
        data: {
          ativa: false,
          statusAsaas: "PARTIALLY_REFUNDED",
          ultimoEventoAsaas: webhook.event,
          estornoParcialPendenteEm: new Date(),
          ultimoErro: "Estorno parcial do PIX família; conciliação manual necessária.",
        },
      })
      await conciliarEstornoParcialPeloAsaas(tx, alocacao, webhook)
    }
  }
}
