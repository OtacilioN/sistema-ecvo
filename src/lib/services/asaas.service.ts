import "server-only"
import {
  type ContratoPixAutomatico,
  type Mensalidade,
  Prisma,
  type StatusCobrancaAsaas,
  type StatusContratoPixAutomatico,
  type TipoCobrancaAsaas,
  type TipoCobrancaPix,
} from "@prisma/client"
import {
  competenciasDoCicloPixAutomatico,
  estaNaJanelaDeCriacaoPixAutomatico,
  somarMesesCompetencia,
  type TotalCiclosPixAutomatico,
  tipoPixAutomaticoDoContrato,
  totalCiclosPixAutomatico,
} from "@/lib/asaas/ciclos"
import {
  type AutorizacaoPixAutomaticoAsaas,
  type CobrancaAsaas as CobrancaRemotaAsaas,
  cancelarAutorizacaoPixAutomaticoAsaas,
  criarAutorizacaoPixAutomaticoAsaas,
  criarClienteAsaas,
  criarCobrancaAsaas,
  erroApiAsaasTemCodigo,
  excluirCobrancaAsaas,
  listarAutorizacoesPixAutomaticoAsaas,
  listarClientesAsaas,
  listarCobrancasAsaas,
  obterAutorizacaoPixAutomaticoAsaas,
  obterCobrancaAsaas,
  obterQrCodePixAsaas,
} from "@/lib/asaas/client"
import { interpretarDataAsaas } from "@/lib/asaas/datas"
import {
  eventoPagamentoParaStatusAsaas,
  proximoStatusCobrancaAsaas,
  proximoStatusContratoPixAutomatico,
} from "@/lib/asaas/estado"
import { mensagemErroAsaasSegura } from "@/lib/asaas/seguranca"
import { db } from "@/lib/db"
import { resumoAdimplencia } from "@/lib/financeiro/adimplencia"
import {
  MOTIVO_ANTECIPACAO_PIX_AUTOMATICO,
  STATUS_PIX_AUTOMATICO_EM_ANDAMENTO,
} from "@/lib/financeiro/antecipacao"
import {
  type ConfirmacaoPixGestao,
  confirmaPixGestao,
  correspondeAoPixMensal,
  filtroPixGestao,
  MENSALIDADE_INDISPONIVEL,
  urlPixMensalGestao,
} from "@/lib/financeiro/pix-mensal-gestao"
import { calcularTaxaAsaas } from "@/lib/financeiro/taxa-asaas"
import { registrarLog } from "@/lib/services/auditoria.service"
import { aplicarPagamentoCobrancaReativacao } from "@/lib/services/cobranca-reativacao.service"
import { aplicarStatusContaAsaasDoWebhook } from "@/lib/services/conta-asaas-professor.service"
import {
  gerarMensalidade,
  prepararMensalidadeAntecipada,
  sincronizarStatusFinanceiroAluno,
  sincronizarValorMensalidadeAdimplencia,
  statusMensalidadeEfetivo,
} from "@/lib/services/financeiro.service"
import { efetivarReativacaoMatricula } from "@/lib/services/matricula-trancada.service"
import { enviarPushParaNotificacoes } from "@/lib/services/notificacao.service"
import { aplicarWebhookPagamentoMatricula } from "@/lib/services/pagamento-matricula.service"
import {
  MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
  payloadSplitAsaas,
  persistirSplitsRemotos,
  prepararSplitsPagamento,
  reconciliarSplitsWebhook,
} from "@/lib/services/split-asaas.service"
import { chaveCompetencia, dataCivilParaDate, formatarDataInput } from "@/lib/utils/datas"
import { cpfValido } from "@/lib/utils/formato"
import {
  idAutorizacaoDoWebhook,
  idPagamentoInstrucaoDoWebhook,
  type WebhookAsaas,
} from "@/lib/validations/asaas"

const EXPIRACAO_QR_AUTORIZACAO_SEGUNDOS = 86_400
const TEMPO_RESERVA_OPERACAO_MS = 2 * 60 * 1_000
const STATUS_MENSALIDADE_COBRAVEL = ["EM_ABERTO", "VENCIDA"] as const
const STATUS_COBRANCA_TERMINAL = ["RECEBIDA", "CANCELADA", "ESTORNADA"] as const
const ERRO_COBRANCA_AUSENTE_ASAAS = "A intenção local não possui cobrança correspondente no Asaas."
const ERRO_SPLIT_INESPERADO_CONTINGENCIA =
  "A cobrança emitida pela contingência retornou um split inesperado; concilie antes de cobrar."

class ErroEscolhaPagamento extends Error {}

function erroPrismaUnicidade(erro: unknown) {
  return typeof erro === "object" && erro !== null && "code" in erro && erro.code === "P2002"
}

function reservaAindaEmAndamento(atualizadoEm: Date, agora = new Date()) {
  return agora.getTime() - atualizadoEm.getTime() < TEMPO_RESERVA_OPERACAO_MS
}

function somenteDigitos(valor?: string | null) {
  return valor?.replace(/\D/g, "") || undefined
}

function dataAsaas(data: Date) {
  return data.toISOString().slice(0, 10)
}

function vencimentoAceitoPeloAsaas(vencimento: Date, hoje = new Date()) {
  const dataHoje = formatarDataInput(hoje)
  return formatarDataInput(vencimento) < dataHoje ? dataCivilParaDate(dataHoje) : vencimento
}

function cobrancaRemotaContinuaAtiva(status: CobrancaRemotaAsaas["status"]) {
  return !["REFUNDED", "PARTIALLY_REFUNDED", "DELETED"].includes(status)
}

function qrCodeAindaValido(
  cobranca: {
    pixCopiaECola?: string | null
    qrCodeExpiraEm?: Date | null
    status?: StatusCobrancaAsaas
  },
  agora = new Date(),
) {
  return Boolean(
    (!cobranca.status || !STATUS_COBRANCA_TERMINAL.includes(cobranca.status as never)) &&
      cobranca.pixCopiaECola &&
      cobranca.qrCodeExpiraEm &&
      cobranca.qrCodeExpiraEm.getTime() > agora.getTime(),
  )
}

async function bloquearMensalidades(tx: Prisma.TransactionClient, ids: string[]) {
  if (ids.length === 0) return
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "Mensalidade" WHERE "id" IN (${Prisma.join(
      [...ids].sort(),
    )}) ORDER BY "id" FOR UPDATE`,
  )
}

// Usa a mesma ordem de locks do trancamento: mensalidades primeiro, aluno depois.
async function isencaoPendenteParaCobranca(tx: Prisma.TransactionClient, alunoId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${alunoId} FOR UPDATE`
  return Boolean(
    await tx.operacaoIsencaoTrancamento.findFirst({
      where: { alunoId, status: { in: ["PENDENTE", "PROCESSANDO"] } },
      select: { id: true },
    }),
  )
}

async function voltarAlunoParaPixMensalAposContrato(
  tx: Prisma.TransactionClient,
  contrato: { id: string; alunoId: string },
) {
  // Um evento atrasado do contrato anterior não pode alterar o modo de um novo contrato.
  await tx.aluno.updateMany({
    where: {
      id: contrato.alunoId,
      contratosPixAutomatico: {
        none: {
          id: { not: contrato.id },
          status: { in: ["CRIANDO", "PENDENTE_AUTORIZACAO", "ATIVO", "CANCELANDO", "ERRO"] },
        },
      },
    },
    data: { tipoCobrancaPix: "MENSAL" },
  })
}

function referenciaCliente(alunoId: string) {
  return `ecvo-aluno-${alunoId}`
}

function referenciaMensalidade(mensalidadeId: string) {
  return `mensalidade:${mensalidadeId}`
}

function referenciaCiclo(contratoId: string, numeroCiclo: number) {
  return `pixauto:${contratoId}:${numeroCiclo}`
}

function referenciaPagamentoEcvo(referencia?: string | null) {
  return Boolean(
    referencia &&
      (referencia.startsWith("mensalidade:") ||
        referencia.startsWith("pixauto:") ||
        referencia.startsWith("pixauto-fallback:") ||
        referencia.startsWith("ecvo-reativacao:") ||
        referencia.startsWith("aula-avulsa:") ||
        referencia.startsWith("matricula:")),
  )
}

function descricaoMensalidade(competencia: string) {
  return `Mensalidade ECVO ${competencia}`
}

async function obterPagador(alunoId: string) {
  const aluno = await db.aluno.findUnique({
    where: { id: alunoId },
    select: {
      id: true,
      cpf: true,
      telefone: true,
      usuario: { select: { nome: true, email: true } },
      responsavel: true,
      clienteAsaas: true,
    },
  })
  if (!aluno) return { ok: false as const, motivo: "Aluno não encontrado." }

  const responsavel = aluno.responsavel?.responsavelFinanceiro ? aluno.responsavel : null
  const tipoPagador = responsavel ? ("RESPONSAVEL" as const) : ("ALUNO" as const)
  const cpfCnpj = somenteDigitos(responsavel ? responsavel.cpf : aluno.cpf)
  if (!cpfCnpj || !cpfValido(cpfCnpj)) {
    return {
      ok: false as const,
      motivo: responsavel
        ? "Informe um CPF válido para o responsável financeiro."
        : "Informe um CPF válido para o aluno.",
    }
  }

  return {
    ok: true as const,
    aluno,
    tipoPagador,
    dados: {
      name: responsavel?.nome ?? aluno.usuario.nome,
      cpfCnpj,
      email: responsavel?.email ?? aluno.usuario.email,
      mobilePhone: somenteDigitos(responsavel?.telefone ?? aluno.telefone),
      externalReference: referenciaCliente(aluno.id),
      notificationDisabled: true,
    },
  }
}

export async function garantirClienteAsaas(alunoId: string, autorId: string | null = null) {
  const pagador = await obterPagador(alunoId)
  if (!pagador.ok) return pagador
  if (pagador.aluno.clienteAsaas?.asaasCustomerId) {
    return { ok: true as const, customerId: pagador.aluno.clienteAsaas.asaasCustomerId }
  }

  let reserva = pagador.aluno.clienteAsaas
  let reservadaNestaChamada = false
  if (!reserva) {
    try {
      reserva = await db.clienteAsaas.create({
        data: { alunoId, asaasCustomerId: null, tipoPagador: pagador.tipoPagador },
      })
      reservadaNestaChamada = true
    } catch (erro) {
      if (!erroPrismaUnicidade(erro)) throw erro
      reserva = await db.clienteAsaas.findUnique({ where: { alunoId } })
    }
  }

  if (!reserva) return { ok: false as const, motivo: "Não foi possível reservar o cliente Asaas." }
  if (reserva.asaasCustomerId) {
    return { ok: true as const, customerId: reserva.asaasCustomerId }
  }
  if (!reservadaNestaChamada) {
    if (!reserva.ultimoErro && reservaAindaEmAndamento(reserva.atualizadoEm)) {
      return { ok: false as const, motivo: "O cadastro do pagador está sendo processado." }
    }
    const retomada = await db.clienteAsaas.updateMany({
      where: { id: reserva.id, asaasCustomerId: null, atualizadoEm: reserva.atualizadoEm },
      data: { tipoPagador: pagador.tipoPagador, ultimoErro: null },
    })
    if (retomada.count === 0) {
      return { ok: false as const, motivo: "O cadastro do pagador está sendo processado." }
    }
  }

  try {
    const encontrados = await listarClientesAsaas({
      externalReference: pagador.dados.externalReference,
      limit: 2,
    })
    if (encontrados.data.length > 1) {
      throw new Error("Mais de um cliente Asaas corresponde ao mesmo aluno; concilie manualmente.")
    }
    const remoto = encontrados.data[0] ?? (await criarClienteAsaas(pagador.dados))
    const cliente = await db.$transaction(async (tx) => {
      const atualizado = await tx.clienteAsaas.update({
        where: { id: reserva.id },
        data: {
          asaasCustomerId: remoto.id,
          tipoPagador: pagador.tipoPagador,
          ultimoErro: null,
        },
      })
      await registrarLog(
        {
          autorId,
          acao: "PAGAMENTO",
          entidade: "ClienteAsaas",
          entidadeId: atualizado.id,
          valorAntigo: { asaasCustomerId: null },
          valorNovo: {
            asaasCustomerId: atualizado.asaasCustomerId,
            tipoPagador: atualizado.tipoPagador,
          },
        },
        tx,
      )
      return atualizado
    })
    return { ok: true as const, customerId: cliente.asaasCustomerId! }
  } catch (erro) {
    await db.clienteAsaas.update({
      where: { id: reserva.id },
      data: { ultimoErro: mensagemErroAsaasSegura(erro) },
    })
    throw erro
  }
}

type DadosIntencaoCobranca = {
  mensalidadeId: string
  contratoPixAutomaticoId?: string | null
  tipo: "PIX_MENSAL" | "PIX_AUTOMATICO_INICIAL" | "PIX_AUTOMATICO_RECORRENTE"
  externalReference: string
  vencimentoAsaas: Date
  permitirNovaTentativaTerminal?: boolean
  antecipacao?: boolean
  confirmacaoGestor?: ConfirmacaoPixGestao
  agora?: Date
}

async function reservarIntencaoCobranca(dados: DadosIntencaoCobranca) {
  return db.$transaction(async (tx) => {
    await bloquearMensalidades(tx, [dados.mensalidadeId])
    const mensalidade = await sincronizarValorMensalidadeAdimplencia(
      tx,
      dados.mensalidadeId,
      dados.agora,
    )
    if (!mensalidade || !STATUS_MENSALIDADE_COBRAVEL.includes(mensalidade.status as never)) {
      return { ok: false as const, motivo: "Esta mensalidade não aceita uma nova cobrança." }
    }
    // O Pix Automático também reserva seus ciclos sob o lock da mensalidade.
    if (
      dados.antecipacao &&
      (await tx.contratoPixAutomatico.findFirst({
        where: {
          alunoId: mensalidade.alunoId,
          status: { in: [...STATUS_PIX_AUTOMATICO_EM_ANDAMENTO] },
        },
        select: { id: true },
      }))
    ) {
      return { ok: false as const, motivo: MOTIVO_ANTECIPACAO_PIX_AUTOMATICO }
    }
    if (await isencaoPendenteParaCobranca(tx, mensalidade.alunoId)) {
      return {
        ok: false as const,
        motivo: "A isenção da matrícula trancada está em processamento.",
      }
    }

    // Revalida a confirmação do gestor sob os locks da mensalidade e do aluno.
    if (
      dados.confirmacaoGestor &&
      (!confirmaPixGestao(mensalidade, dados.confirmacaoGestor) ||
        !(await tx.mensalidade.findFirst({
          where: { id: mensalidade.id, ...filtroPixGestao },
          select: { id: true },
        })) ||
        (await tx.cobrancaMatriculaAsaas.findFirst({
          where: {
            solicitacao: { alunoId: mensalidade.alunoId },
            competencia: mensalidade.competencia,
            finalidade: { not: "AULA_AVULSA" },
            ativa: true,
          },
          select: { id: true },
        })))
    ) {
      return { ok: false as const, motivo: MENSALIDADE_INDISPONIVEL }
    }

    const ultima = await tx.cobrancaAsaas.findFirst({
      where: { mensalidadeId: dados.mensalidadeId },
      orderBy: { geracao: "desc" },
      include: { splits: { orderBy: { criadoEm: "asc" } } },
    })
    const existenteBase = await tx.cobrancaAsaas.findUnique({
      where: { externalReference: dados.externalReference },
      include: { splits: { orderBy: { criadoEm: "asc" } } },
    })
    const ultimaCompativel =
      ultima &&
      ultima.mensalidadeId === dados.mensalidadeId &&
      ultima.tipo === dados.tipo &&
      (ultima.contratoPixAutomaticoId ?? null) === (dados.contratoPixAutomaticoId ?? null) &&
      (ultima.externalReference === dados.externalReference ||
        ultima.externalReference.startsWith(`${dados.externalReference}:tentativa:`))
        ? ultima
        : null
    const existente = ultimaCompativel ?? existenteBase
    if (existente) {
      if (ultima?.ativa && ultima.id !== existente.id) {
        return { ok: false as const, motivo: "Outra forma de pagamento já foi selecionada." }
      }
      const mesmaIntencao =
        existente.mensalidadeId === dados.mensalidadeId &&
        existente.tipo === dados.tipo &&
        (existente.contratoPixAutomaticoId ?? null) === (dados.contratoPixAutomaticoId ?? null)
      if (!mesmaIntencao) {
        return { ok: false as const, motivo: "Outra forma de pagamento já foi selecionada." }
      }

      const podeGerarNovamente =
        dados.permitirNovaTentativaTerminal &&
        (["CANCELADA", "ESTORNADA"].includes(existente.status) ||
          (existente.tipo === "PIX_MENSAL" && existente.status === "RECUSADA"))
      if (!podeGerarNovamente) {
        if (existente.asaasPaymentId) {
          if (
            Math.abs(
              Number(existente.valorCobrado ?? mensalidade.valor) - Number(mensalidade.valor),
            ) > 0.001
          ) {
            return {
              ok: false as const,
              motivo: "O valor da cobrança mudou. Atualize o Pix antes de pagar.",
            }
          }
          return { ok: true as const, proprietaria: false as const, intencao: existente }
        }
        if (existente.status !== "ERRO" && reservaAindaEmAndamento(existente.atualizadoEm)) {
          return { ok: false as const, motivo: "A cobrança já está sendo processada." }
        }
        const intencao = await tx.cobrancaAsaas.update({
          where: { id: existente.id },
          data: {
            ativa: true,
            status: "CRIANDO",
            valorCobrado: mensalidade.valor,
            vencimentoAsaas: dados.vencimentoAsaas,
            ultimoErro: null,
          },
        })
        const splits = await prepararSplitsPagamento(tx, {
          cobrancaAsaasId: intencao.id,
          repasseSnapshot: mensalidade.repasseSnapshot,
          valorCobranca: mensalidade.valor,
          externalReferenceCobranca: intencao.externalReference,
        })
        return { ok: true as const, proprietaria: true as const, intencao: { ...intencao, splits } }
      }
      await tx.cobrancaAsaas.update({
        where: { id: existente.id },
        data: { ativa: false },
      })
    } else if (ultima?.ativa) {
      return { ok: false as const, motivo: "Outra forma de pagamento já foi selecionada." }
    }

    const geracao = (ultima?.geracao ?? 0) + 1
    const externalReference = existenteBase
      ? `${dados.externalReference}:tentativa:${geracao}`
      : dados.externalReference
    const intencao = await tx.cobrancaAsaas.create({
      data: {
        mensalidadeId: dados.mensalidadeId,
        contratoPixAutomaticoId: dados.contratoPixAutomaticoId,
        tipo: dados.tipo,
        externalReference,
        valorCobrado: mensalidade.valor,
        vencimentoAsaas: dados.vencimentoAsaas,
        geracao,
      },
    })
    const splits = await prepararSplitsPagamento(tx, {
      cobrancaAsaasId: intencao.id,
      repasseSnapshot: mensalidade.repasseSnapshot,
      valorCobranca: mensalidade.valor,
      externalReferenceCobranca: intencao.externalReference,
    })
    return { ok: true as const, proprietaria: true as const, intencao: { ...intencao, splits } }
  })
}

async function registrarContingenciaSplitMensalidade(params: {
  cobrancaId: string
  mensalidadeId: string
  tipo: TipoCobrancaAsaas
  externalReference: string
  splitIds: string[]
  autorId: string | null
}) {
  if (params.splitIds.length === 0) {
    throw new Error("A contingência sem split requer ao menos um repasse preparado.")
  }
  return db.$transaction(async (tx) => {
    await bloquearMensalidades(tx, [params.mensalidadeId])
    const cobranca = await tx.cobrancaAsaas.findUnique({
      where: { id: params.cobrancaId },
      select: {
        ativa: true,
        asaasPaymentId: true,
        externalReference: true,
        mensalidadeId: true,
        status: true,
        tipo: true,
      },
    })
    if (
      !cobranca?.ativa ||
      cobranca.asaasPaymentId ||
      cobranca.status !== "CRIANDO" ||
      cobranca.mensalidadeId !== params.mensalidadeId ||
      cobranca.tipo !== params.tipo ||
      cobranca.externalReference !== params.externalReference
    ) {
      throw new Error("A cobrança mudou durante a contingência do split; concilie antes de cobrar.")
    }
    const splits = await tx.splitPagamentoAsaas.findMany({
      where: { id: { in: params.splitIds }, cobrancaAsaasId: params.cobrancaId },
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
        cobrancaAsaasId: params.cobrancaId,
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
    const reservaRenovada = await tx.cobrancaAsaas.update({
      where: { id: params.cobrancaId },
      data: { ultimoErro: null },
      select: { atualizadoEm: true },
    })
    await registrarLog(
      {
        autorId: params.autorId,
        acao: "PAGAMENTO",
        entidade: "CobrancaAsaas",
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
    return reservaRenovada.atualizadoEm
  })
}

async function registrarFalhaCriacaoCobranca(params: {
  cobrancaId: string
  mensalidadeId: string
  atualizadoEm: Date
  ultimoErroAnterior?: string | null
  motivo: string
  autorId: string | null
}) {
  await db.$transaction(async (tx) => {
    await bloquearMensalidades(tx, [params.mensalidadeId])
    const resultado = await tx.cobrancaAsaas.updateMany({
      where: {
        id: params.cobrancaId,
        mensalidadeId: params.mensalidadeId,
        status: "CRIANDO",
        asaasPaymentId: null,
        atualizadoEm: params.atualizadoEm,
      },
      data: { status: "ERRO", ultimoErro: params.motivo },
    })
    if (resultado.count === 0) return
    await registrarLog(
      {
        autorId: params.autorId,
        acao: "PAGAMENTO",
        entidade: "CobrancaAsaas",
        entidadeId: params.cobrancaId,
        valorAntigo: { status: "CRIANDO", ultimoErro: params.ultimoErroAnterior ?? null },
        valorNovo: { status: "ERRO", ultimoErro: params.motivo },
        justificativa: "Falha ao materializar a cobrança remota após a reserva local.",
      },
      tx,
    )
  })
}

async function criarOuRecuperarCobrancaRemota(params: {
  cobrancaId: string
  mensalidadeId: string
  tipo: TipoCobrancaAsaas
  splitIds: string[]
  autorId?: string | null
  customerId: string
  externalReference: string
  value: number
  dueDate: Date
  description: string
  pixAutomaticAuthorizationId?: string
  split?: ReturnType<typeof payloadSplitAsaas>
}) {
  const encontradas = await listarCobrancasAsaas({
    externalReference: params.externalReference,
    limit: 2,
  })
  if (encontradas.data.length > 1) {
    throw new Error("Mais de uma cobrança Asaas usa a mesma referência; concilie manualmente.")
  }
  if (encontradas.data[0]) return obterCobrancaAsaas(encontradas.data[0].id)

  try {
    return await criarCobrancaAsaas({
      customer: params.customerId,
      billingType: "PIX",
      value: params.value,
      dueDate: dataAsaas(params.dueDate),
      description: params.description,
      externalReference: params.externalReference,
      pixAutomaticAuthorizationId: params.pixAutomaticAuthorizationId,
      split: params.split,
    })
  } catch (erro) {
    if (
      !params.split?.length ||
      !erroApiAsaasTemCodigo(erro, "invalid_action") ||
      Reflect.get(Object(erro), "status") !== 400
    ) {
      throw erro
    }

    // O POST pode ter sido concluído remotamente mesmo quando a resposta falha.
    // Reconciliar antes da contingência impede uma segunda cobrança da mesma mensalidade.
    const reconciliadas = await listarCobrancasAsaas({
      externalReference: params.externalReference,
      limit: 2,
    })
    if (reconciliadas.data.length > 1) {
      throw new Error("Mais de uma cobrança Asaas usa a mesma referência; concilie manualmente.")
    }
    const reconciliada = reconciliadas.data[0]
      ? await obterCobrancaAsaas(reconciliadas.data[0].id)
      : undefined
    if (reconciliada?.split?.length) return reconciliada

    const atualizadoEm = await registrarContingenciaSplitMensalidade({
      cobrancaId: params.cobrancaId,
      mensalidadeId: params.mensalidadeId,
      tipo: params.tipo,
      externalReference: params.externalReference,
      splitIds: params.splitIds,
      autorId: params.autorId ?? null,
    })
    if (reconciliada) return reconciliada

    try {
      return await criarCobrancaAsaas({
        customer: params.customerId,
        billingType: "PIX",
        value: params.value,
        dueDate: dataAsaas(params.dueDate),
        description: params.description,
        externalReference: params.externalReference,
        pixAutomaticAuthorizationId: params.pixAutomaticAuthorizationId,
      })
    } catch (erroContingencia) {
      await registrarFalhaCriacaoCobranca({
        cobrancaId: params.cobrancaId,
        mensalidadeId: params.mensalidadeId,
        atualizadoEm,
        motivo: mensagemErroAsaasSegura(erroContingencia),
        autorId: params.autorId ?? null,
      })
      throw erroContingencia
    }
  }
}

async function persistirCobrancaRemota(
  cobrancaId: string,
  remota: CobrancaRemotaAsaas,
  incluirQrCode: boolean | "opcional",
  autorId: string | null = null,
) {
  const qrCode = incluirQrCode
    ? await obterQrCodePixAsaas(remota.id).catch((erro: unknown) => {
        if (incluirQrCode !== "opcional") throw erro
        return null
      })
    : null
  const persistencia = await db.$transaction(async (tx) => {
    const referencia = await tx.cobrancaAsaas.findUniqueOrThrow({
      where: { id: cobrancaId },
      select: { mensalidadeId: true },
    })
    await bloquearMensalidades(tx, [referencia.mensalidadeId])
    const anterior = await tx.cobrancaAsaas.findUniqueOrThrow({
      where: { id: cobrancaId },
      include: { splits: { orderBy: { criadoEm: "asc" } } },
    })
    const outraAtiva =
      cobrancaRemotaContinuaAtiva(remota.status) && !anterior.ativa
        ? await tx.cobrancaAsaas.findFirst({
            where: {
              mensalidadeId: anterior.mensalidadeId,
              id: { not: anterior.id },
              ativa: true,
            },
            select: { id: true },
          })
        : null
    const splitsLocais = anterior.splits ?? []
    const splitsDaContingencia = splitsLocais.filter(
      (split) => split.motivo === MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
    )
    if (splitsDaContingencia.length > 0 && (remota.split?.length ?? 0) > 0) {
      const motivo = ERRO_SPLIT_INESPERADO_CONTINGENCIA
      const comErro = await tx.cobrancaAsaas.update({
        where: { id: anterior.id },
        data: {
          asaasPaymentId: remota.id,
          status: "ERRO",
          ativa: false,
          statusAsaas: remota.status,
          invoiceUrl: remota.invoiceUrl ?? null,
          pixCopiaECola: null,
          qrCodeExpiraEm: null,
          ultimoErro: motivo,
        },
      })
      await registrarLog(
        {
          autorId,
          acao: "PAGAMENTO",
          entidade: "CobrancaAsaas",
          entidadeId: comErro.id,
          valorAntigo: { status: anterior.status, asaasPaymentId: anterior.asaasPaymentId },
          valorNovo: { status: comErro.status, asaasPaymentId: comErro.asaasPaymentId, motivo },
        },
        tx,
      )
      return { cobranca: comErro, erroSplit: motivo }
    }
    const cobranca = await tx.cobrancaAsaas.update({
      where: { id: cobrancaId },
      data: {
        asaasPaymentId: remota.id,
        status: remota.status === "RECEIVED" ? "RECEBIDA" : "PENDENTE",
        taxaAsaas:
          remota.status === "RECEIVED"
            ? (anterior.taxaAsaas ??
              calcularTaxaAsaas(Number(anterior.valorCobrado ?? remota.value)))
            : undefined,
        ativa: cobrancaRemotaContinuaAtiva(remota.status) && !outraAtiva,
        recebidaEmAsaas:
          remota.status === "RECEIVED"
            ? (interpretarDataAsaas(remota.paymentDate) ?? new Date())
            : undefined,
        statusAsaas: remota.status,
        invoiceUrl: remota.invoiceUrl ?? null,
        pixCopiaECola: qrCode?.payload ?? null,
        qrCodeExpiraEm: interpretarDataAsaas(qrCode?.expirationDate),
        ultimoErro: null,
      },
    })
    const resultadoSplit = await persistirSplitsRemotos(
      tx,
      splitsLocais.filter((split) => split.motivo !== MOTIVO_CONTINGENCIA_SPLIT_ASAAS),
      remota,
    )
    if (!resultadoSplit.ok) {
      const comErro = await tx.cobrancaAsaas.update({
        where: { id: cobranca.id },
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
    if (anterior.asaasPaymentId !== cobranca.asaasPaymentId) {
      await registrarLog(
        {
          autorId,
          acao: "PAGAMENTO",
          entidade: "CobrancaAsaas",
          entidadeId: cobranca.id,
          valorAntigo: { status: anterior.status, asaasPaymentId: anterior.asaasPaymentId },
          valorNovo: {
            status: cobranca.status,
            asaasPaymentId: cobranca.asaasPaymentId,
            tipo: cobranca.tipo,
          },
        },
        tx,
      )
    }
    return { cobranca, erroSplit: null }
  })
  if (persistencia.erroSplit) throw new Error(persistencia.erroSplit)
  const cobranca = persistencia.cobranca

  const evento = eventoPagamentoParaStatusAsaas(remota.status)
  if (evento) {
    const resultado = await aplicarWebhookAsaas({
      id: `state:${remota.id}:${remota.status}`,
      event: evento,
      payment: {
        id: remota.id,
        customer: remota.customer,
        billingType: remota.billingType,
        externalReference: remota.externalReference,
        status: remota.status,
        value: remota.value,
        refundedValue: remota.refundedValue,
        dueDate: remota.dueDate,
        paymentDate: remota.paymentDate,
        conciliationIdentifier: remota.conciliationIdentifier,
        pixAutomaticAuthorizationId: remota.pixAutomaticAuthorizationId,
        split: remota.split,
      },
    })
    if (!resultado.ok) throw new Error(resultado.motivo)
  }
  return cobranca
}

async function cancelarCobrancaComValorAntigo(
  mensalidade: Pick<
    Mensalidade,
    "valor" | "valorBase" | "valorComDesconto" | "vencimento" | "status"
  >,
  cobranca: { id: string; valorCobrado: Prisma.Decimal | null; ativa: boolean },
  autorId: string | null,
  agora = new Date(),
) {
  if (mensalidade.valorBase == null || mensalidade.valorComDesconto == null) {
    return { ok: true as const, cancelada: false }
  }
  const resumo = resumoAdimplencia(mensalidade, agora)
  const valorCobrado = Number(cobranca.valorCobrado ?? mensalidade.valor)
  if (
    !cobranca.ativa ||
    !resumo.temDesconto ||
    Math.abs(valorCobrado - resumo.valorAtual) <= 0.001
  ) {
    return { ok: true as const, cancelada: false }
  }
  const cancelamento = await cancelarCobrancaAsaasOperacional(
    { cobrancaId: cobranca.id, autorId },
    {
      permitirVinculadaAoPixAutomatico: true,
      justificativa: "Cobrança substituída após a perda do desconto de adimplência.",
    },
  )
  if (!cancelamento.ok) return cancelamento
  return { ok: true as const, cancelada: true }
}

/** Invalida o Pix antigo no provedor antes de permitir outra cobrança pelo preço vigente. */
export async function sincronizarCobrancasDescontoAdimplencia(agora = new Date()) {
  const cobrancas = await db.cobrancaAsaas.findMany({
    where: {
      ativa: true,
      tipo: { not: "PIX_AUTOMATICO_INICIAL" },
      mensalidade: {
        status: { in: ["EM_ABERTO", "VENCIDA"] },
        valorBase: { not: null },
        valorComDesconto: { not: null },
      },
    },
    include: { mensalidade: true },
  })
  let canceladas = 0
  const falhas: Array<{ cobrancaId: string; motivo: string }> = []
  for (const cobranca of cobrancas) {
    try {
      const resultado = await cancelarCobrancaComValorAntigo(
        cobranca.mensalidade,
        cobranca,
        null,
        agora,
      )
      if (!resultado.ok) {
        falhas.push({ cobrancaId: cobranca.id, motivo: resultado.motivo })
        continue
      }
      await db.$transaction((tx) =>
        sincronizarValorMensalidadeAdimplencia(tx, cobranca.mensalidadeId, agora),
      )
      if (resultado.cancelada) canceladas++
    } catch (erro) {
      falhas.push({ cobrancaId: cobranca.id, motivo: mensagemErroAsaasSegura(erro) })
    }
  }
  return { ok: falhas.length === 0, analisadas: cobrancas.length, canceladas, falhas }
}

export async function gerarPixMensalidadeAntecipada(params: {
  alunoId: string
  competencia: string
  autorId: string
}) {
  const resultado = await prepararMensalidadeAntecipada(params)
  if (!resultado.ok) return resultado
  return gerarCobrancaPixMensal({
    ...params,
    mensalidadeId: resultado.mensalidade.id,
    antecipacao: true,
  })
}

export async function gerarCobrancaPixMensal(params: {
  alunoId: string
  mensalidadeId: string
  autorId: string | null
  antecipacao?: boolean
  confirmacaoGestor?: ConfirmacaoPixGestao
}) {
  const consulta = {
    where: {
      id: params.mensalidadeId,
      alunoId: params.alunoId,
    },
    include: {
      aluno: { select: { tipoCobrancaPix: true } },
      cobrancasAsaas: { orderBy: { geracao: "desc" }, take: 1 },
      contratoPixAutomatico: { select: { status: true, totalCiclos: true } },
    },
  } satisfies Prisma.MensalidadeFindFirstArgs
  let mensalidade = await db.mensalidade.findFirst(consulta)
  if (!mensalidade) return { ok: false as const, motivo: "Mensalidade não encontrada." }
  if (["PAGA", "ISENTA", "CANCELADA"].includes(mensalidade.status)) {
    return { ok: false as const, motivo: "Esta mensalidade não aceita uma nova cobrança." }
  }
  if (
    mensalidade.contratoPixAutomatico &&
    mensalidade.numeroCicloPix &&
    mensalidade.numeroCicloPix > mensalidade.contratoPixAutomatico.totalCiclos
  ) {
    return {
      ok: false as const,
      motivo: "Mensalidade fora do prazo contratado para o Pix Automático.",
    }
  }
  if (
    params.antecipacao &&
    (mensalidade.aluno.tipoCobrancaPix !== "MENSAL" ||
      (mensalidade.contratoPixAutomatico &&
        STATUS_PIX_AUTOMATICO_EM_ANDAMENTO.some(
          (status) => status === mensalidade?.contratoPixAutomatico?.status,
        )))
  ) {
    return { ok: false as const, motivo: MOTIVO_ANTECIPACAO_PIX_AUTOMATICO }
  }
  let cobrancaAtual = mensalidade.cobrancasAsaas[0] ?? null
  // O link do gestor nunca cancela outra cobrança ou entra no fluxo de contingência automática.
  if (params.confirmacaoGestor && mensalidade.aluno.tipoCobrancaPix !== "MENSAL") {
    return { ok: false as const, motivo: MENSALIDADE_INDISPONIVEL }
  }
  if (
    !params.confirmacaoGestor &&
    cobrancaAtual &&
    cobrancaAtual.tipo !== "PIX_AUTOMATICO_INICIAL"
  ) {
    const atualizacao = await cancelarCobrancaComValorAntigo(
      mensalidade,
      cobrancaAtual,
      params.autorId,
    )
    if (!atualizacao.ok) return atualizacao
    if (atualizacao.cancelada) {
      mensalidade = await db.mensalidade.findFirst(consulta)
      if (!mensalidade || !STATUS_MENSALIDADE_COBRAVEL.includes(mensalidade.status as never)) {
        return { ok: false as const, motivo: "Esta mensalidade não aceita uma nova cobrança." }
      }
      cobrancaAtual = mensalidade.cobrancasAsaas[0] ?? null
    }
  }
  const fallbackAutomatico = Boolean(
    mensalidade.aluno.tipoCobrancaPix !== "MENSAL" &&
      ["PIX_AUTOMATICO_RECORRENTE", "PIX_AUTOMATICO_FALLBACK"].includes(
        cobrancaAtual?.tipo ?? "",
      ) &&
      cobrancaAtual?.asaasPaymentId &&
      (["RECUSADA", "CANCELADA", "VENCIDA"].includes(cobrancaAtual.status) ||
        cobrancaAtual.pixCopiaECola),
  )
  if (
    mensalidade.aluno.tipoCobrancaPix !== "MENSAL" &&
    !fallbackAutomatico &&
    !mensalidade.reativacaoMatricula
  ) {
    return { ok: false as const, motivo: "Esta mensalidade pertence ao PIX Automático." }
  }
  const criarFallback = fallbackAutomatico && cobrancaAtual?.ativa === false
  if (fallbackAutomatico && !criarFallback && cobrancaAtual?.asaasPaymentId) {
    try {
      if (qrCodeAindaValido({ ...cobrancaAtual, status: undefined })) {
        return { ok: true as const, cobranca: cobrancaAtual }
      }
      const remota = await obterCobrancaAsaas(cobrancaAtual.asaasPaymentId)
      const cobranca = await persistirCobrancaRemota(cobrancaAtual.id, remota, true, params.autorId)
      return { ok: true as const, cobranca }
    } catch (erro) {
      const motivo = mensagemErroAsaasSegura(erro)
      await db.cobrancaAsaas.update({
        where: { id: cobrancaAtual.id },
        data: { ultimoErro: motivo },
      })
      return { ok: false as const, motivo }
    }
  }
  const contratoTerminal =
    mensalidade.contratoPixAutomatico &&
    ["CONCLUIDO", "CANCELADO", "RECUSADO", "EXPIRADO", "ERRO"].includes(
      mensalidade.contratoPixAutomatico.status,
    )
  if (mensalidade.contratoPixAutomaticoId && !contratoTerminal && !criarFallback) {
    return { ok: false as const, motivo: "Mensalidade vinculada ao PIX Automático." }
  }

  const pagador = await obterPagador(params.alunoId)
  if (!pagador.ok) return pagador

  const externalReference = referenciaMensalidade(mensalidade.id)
  const vencimentoAsaas = vencimentoAceitoPeloAsaas(mensalidade.vencimento)
  const reserva =
    criarFallback && mensalidade.contratoPixAutomaticoId && mensalidade.numeroCicloPix
      ? await reservarFallbackAutomatico({
          mensalidadeId: mensalidade.id,
          contratoId: mensalidade.contratoPixAutomaticoId,
          numeroCiclo: mensalidade.numeroCicloPix,
          vencimentoAsaas,
        })
      : await reservarIntencaoCobranca({
          mensalidadeId: mensalidade.id,
          tipo: "PIX_MENSAL",
          externalReference,
          vencimentoAsaas,
          permitirNovaTentativaTerminal: true,
          antecipacao: params.antecipacao,
          confirmacaoGestor: params.confirmacaoGestor,
        })
  if (!reserva.ok) return reserva
  const intencao = reserva.intencao

  if (!reserva.proprietaria && qrCodeAindaValido(intencao)) {
    return { ok: true as const, cobranca: intencao }
  }

  if (!reserva.proprietaria && intencao.asaasPaymentId) {
    const retomada = await db.cobrancaAsaas.updateMany({
      where: { id: intencao.id, atualizadoEm: intencao.atualizadoEm },
      data: { ultimoErro: null },
    })
    if (retomada.count === 0) {
      return { ok: false as const, motivo: "O QR Code está sendo atualizado." }
    }
  }

  try {
    const cliente = await garantirClienteAsaas(params.alunoId, params.autorId)
    if (!cliente.ok) {
      if (reserva.proprietaria) {
        try {
          await db.$transaction(async (tx) => {
            const resultado = await tx.cobrancaAsaas.updateMany({
              where: {
                id: intencao.id,
                status: "CRIANDO",
                asaasPaymentId: null,
                atualizadoEm: intencao.atualizadoEm,
              },
              data: { status: "ERRO", ultimoErro: cliente.motivo },
            })
            if (resultado.count > 0) {
              await registrarLog(
                {
                  autorId: params.autorId,
                  acao: "PAGAMENTO",
                  entidade: "CobrancaAsaas",
                  entidadeId: intencao.id,
                  valorAntigo: { status: "CRIANDO", ultimoErro: intencao.ultimoErro },
                  valorNovo: { status: "ERRO", ultimoErro: cliente.motivo },
                  justificativa: "Falha no cadastro do pagador após a reserva da cobrança.",
                },
                tx,
              )
            }
          })
        } catch (erro) {
          return { ok: false as const, motivo: mensagemErroAsaasSegura(erro) }
        }
      }
      return cliente
    }
    const splitsEnviaveis = (intencao.splits ?? []).filter(
      (split) => split.motivo !== MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
    )
    const remota = intencao.asaasPaymentId
      ? await obterCobrancaAsaas(intencao.asaasPaymentId)
      : await criarOuRecuperarCobrancaRemota({
          cobrancaId: intencao.id,
          mensalidadeId: mensalidade.id,
          tipo: intencao.tipo,
          splitIds: splitsEnviaveis.map((split) => split.id),
          autorId: params.autorId,
          customerId: cliente.customerId,
          externalReference: intencao.externalReference,
          value: Number(intencao.valorCobrado ?? mensalidade.valor),
          dueDate: intencao.vencimentoAsaas ?? vencimentoAsaas,
          description: descricaoMensalidade(mensalidade.competencia),
          split: payloadSplitAsaas(splitsEnviaveis),
        })
    // Uma referência existente pode recuperar uma cobrança anterior. Confira a identidade
    // antes de tornar o QR disponível no portal do aluno.
    if (
      params.confirmacaoGestor &&
      (remota.customer !== cliente.customerId ||
        !correspondeAoPixMensal(remota, {
          id: intencao.asaasPaymentId,
          referencia: intencao.externalReference,
          vencimento: intencao.vencimentoAsaas ?? vencimentoAsaas,
          valorCentavos: params.confirmacaoGestor.valorCentavos,
        }))
    )
      throw new Error("A cobrança no Asaas diverge da mensalidade. Confira a conciliação.")
    const incluirQr = !params.confirmacaoGestor
      ? true
      : urlPixMensalGestao(remota)
        ? "opcional"
        : remota.status === "PENDING"
    const cobranca = await persistirCobrancaRemota(intencao.id, remota, incluirQr, params.autorId)
    return { ok: true as const, cobranca }
  } catch (erro) {
    const motivo = mensagemErroAsaasSegura(erro)
    await registrarFalhaCriacaoCobranca({
      cobrancaId: intencao.id,
      mensalidadeId: mensalidade.id,
      atualizadoEm: intencao.atualizadoEm,
      ultimoErroAnterior: intencao.ultimoErro,
      motivo,
      autorId: params.autorId,
    })
    return { ok: false as const, motivo }
  }
}

async function competenciaInicialDisponivel(alunoId: string) {
  const atual = chaveCompetencia()
  const mensalidade = await db.mensalidade.findUnique({
    where: { alunoId_competencia: { alunoId, competencia: atual } },
    select: { status: true },
  })
  return mensalidade && ["PAGA", "ISENTA", "CANCELADA"].includes(mensalidade.status)
    ? somarMesesCompetencia(atual, 1)
    : atual
}

async function prepararContratoPixAutomatico(params: {
  alunoId: string
  autorId: string
  tipoCobrancaPix: TipoCobrancaPix
}) {
  const totalCiclos = totalCiclosPixAutomatico(params.tipoCobrancaPix)
  const aluno = await db.aluno.findUnique({
    where: { id: params.alunoId },
    include: { plano: true },
  })
  if (!aluno?.plano) {
    return { ok: false as const, motivo: "Vincule um plano mensal ao aluno antes de habilitar." }
  }
  if (aluno.plano.periodicidade !== "MENSAL") {
    return { ok: false as const, motivo: "O Pix Automático exige um plano mensal." }
  }
  if (Number(aluno.plano.valor) <= 0) {
    return {
      ok: false as const,
      motivo: "O Pix Automático exige um plano com valor maior que zero.",
    }
  }
  const contratoAberto = await db.contratoPixAutomatico.findFirst({
    where: {
      alunoId: aluno.id,
      status: { in: ["CRIANDO", "PENDENTE_AUTORIZACAO", "ATIVO", "CANCELANDO"] },
    },
    select: { id: true, status: true, atualizadoEm: true },
  })
  if (contratoAberto) {
    if (
      contratoAberto.status !== "CRIANDO" ||
      reservaAindaEmAndamento(contratoAberto.atualizadoEm)
    ) {
      return { ok: false as const, motivo: "O aluno já possui um ciclo de PIX Automático." }
    }
    const liberado = await db.contratoPixAutomatico.updateMany({
      where: {
        id: contratoAberto.id,
        status: "CRIANDO",
        atualizadoEm: contratoAberto.atualizadoEm,
      },
      data: {
        status: "ERRO",
        ultimoErro: "Operação anterior interrompida antes de criar a autorização.",
      },
    })
    if (liberado.count === 0) {
      return { ok: false as const, motivo: "O aluno já possui um ciclo de PIX Automático." }
    }
  }

  const competenciaInicial = await competenciaInicialDisponivel(aluno.id)
  const competencias = competenciasDoCicloPixAutomatico(competenciaInicial, totalCiclos)
  const mensalidades: Mensalidade[] = []
  for (const competencia of competencias) {
    const resultado = await gerarMensalidade({
      alunoId: aluno.id,
      competencia,
      autorId: params.autorId,
    })
    if (!resultado.ok) return resultado
    if (["PAGA", "ISENTA", "CANCELADA"].includes(resultado.mensalidade.status)) {
      return {
        ok: false as const,
        motivo: `A competência ${competencia} já está finalizada e não pode compor o ciclo automático.`,
      }
    }
    mensalidades.push(resultado.mensalidade)
  }
  const inicial = mensalidades[0]
  const valorInicial =
    inicial.valorBase != null && inicial.valorComDesconto != null
      ? resumoAdimplencia(inicial).valorAtual
      : Number(inicial.valor)
  if (valorInicial !== Number(aluno.plano.valor)) {
    return {
      ok: false as const,
      motivo: "Regularize a mensalidade pelo valor vigente antes de habilitar o Pix Automático.",
    }
  }

  const contratoRetomavel = await db.contratoPixAutomatico.findFirst({
    where: {
      alunoId: aluno.id,
      status: "ERRO",
      totalCiclos,
      mensalidades: {
        some: { id: mensalidades[0].id },
        every: { id: { in: mensalidades.map((mensalidade) => mensalidade.id) } },
      },
    },
    orderBy: { atualizadoEm: "desc" },
  })
  const contratosAnteriores = [
    ...new Set(
      mensalidades
        .map((m) => m.contratoPixAutomaticoId)
        .filter((id): id is string => Boolean(id && id !== contratoRetomavel?.id)),
    ),
  ]
  if (contratosAnteriores.length > 0) {
    const pendentes = await db.contratoPixAutomatico.findMany({
      where: {
        id: { in: contratosAnteriores },
        status: { notIn: ["CANCELADO", "RECUSADO", "EXPIRADO", "CONCLUIDO"] },
      },
      select: { id: true },
    })
    if (pendentes.length > 0) {
      return {
        ok: false as const,
        motivo:
          "Cancele ou concilie o Pix Automático anterior antes de alterar o prazo contratado.",
      }
    }
  }
  const cobrancaExistente = await db.cobrancaAsaas.findFirst({
    where: {
      mensalidadeId: { in: mensalidades.map((mensalidade) => mensalidade.id) },
      ativa: true,
    },
    select: {
      id: true,
      contratoPixAutomaticoId: true,
      tipo: true,
      status: true,
      contratoPixAutomatico: { select: { status: true } },
    },
  })
  if (
    cobrancaExistente &&
    (!contratoRetomavel ||
      cobrancaExistente.contratoPixAutomaticoId !== contratoRetomavel.id ||
      cobrancaExistente.tipo !== "PIX_AUTOMATICO_INICIAL")
  ) {
    return {
      ok: false as const,
      motivo: "Uma das mensalidades do ciclo já possui cobrança emitida no Asaas.",
    }
  }

  const inicio = new Date()
  const fim = new Date(mensalidades[totalCiclos - 1].vencimento)
  fim.setUTCDate(fim.getUTCDate() + 1)

  try {
    const contrato = await db.$transaction(async (tx) => {
      const mensalidadeIds = mensalidades.map((mensalidade) => mensalidade.id)
      await bloquearMensalidades(tx, mensalidadeIds)
      if (await isencaoPendenteParaCobranca(tx, params.alunoId)) {
        throw new ErroEscolhaPagamento("A isenção da matrícula trancada está em processamento.")
      }
      const mensalidadesAtuais = await tx.mensalidade.findMany({
        where: { id: { in: mensalidadeIds } },
        select: {
          id: true,
          status: true,
          contratoPixAutomatico: { select: { id: true, status: true } },
        },
      })
      if (
        mensalidadesAtuais.length !== mensalidadeIds.length ||
        mensalidadesAtuais.some(
          (mensalidade) => !STATUS_MENSALIDADE_COBRAVEL.includes(mensalidade.status as never),
        )
      ) {
        throw new ErroEscolhaPagamento(
          "Uma das mensalidades do ciclo não aceita uma nova cobrança.",
        )
      }
      if (
        mensalidadesAtuais.some(
          (m) =>
            m.contratoPixAutomatico &&
            m.contratoPixAutomatico.id !== contratoRetomavel?.id &&
            !["CANCELADO", "RECUSADO", "EXPIRADO", "CONCLUIDO"].includes(
              m.contratoPixAutomatico.status,
            ),
        )
      ) {
        throw new ErroEscolhaPagamento(
          "Cancele ou concilie o Pix Automático anterior antes de alterar o prazo contratado.",
        )
      }
      const cobrancaAtiva = await tx.cobrancaAsaas.findFirst({
        where: { mensalidadeId: { in: mensalidadeIds }, ativa: true },
      })
      if (
        cobrancaAtiva &&
        (!contratoRetomavel ||
          cobrancaAtiva.contratoPixAutomaticoId !== contratoRetomavel.id ||
          cobrancaAtiva.tipo !== "PIX_AUTOMATICO_INICIAL")
      ) {
        throw new ErroEscolhaPagamento("Outra forma de pagamento já foi selecionada.")
      }

      let salvo: ContratoPixAutomatico
      if (contratoRetomavel) {
        const retomado = await tx.contratoPixAutomatico.updateMany({
          where: {
            id: contratoRetomavel.id,
            status: "ERRO",
            atualizadoEm: contratoRetomavel.atualizadoEm,
            totalCiclos,
          },
          data: {
            asaasAuthorizationId: null,
            asaasConciliationId: null,
            status: "CRIANDO",
            inicio,
            fim,
            valor: aluno.plano!.valor,
            totalCiclos,
            pixCopiaECola: null,
            qrCodeExpiraEm: null,
            ultimoErro: null,
          },
        })
        if (retomado.count === 0) {
          throw new ErroEscolhaPagamento(
            "O ciclo de PIX Automático foi alterado por outra operação.",
          )
        }
        salvo = await tx.contratoPixAutomatico.findUniqueOrThrow({
          where: { id: contratoRetomavel.id },
        })
      } else {
        salvo = await tx.contratoPixAutomatico.create({
          data: {
            alunoId: aluno.id,
            inicio,
            fim,
            valor: aluno.plano!.valor,
            totalCiclos,
          },
        })
      }

      for (const [indice, mensalidade] of mensalidades.entries()) {
        await tx.mensalidade.update({
          where: { id: mensalidade.id },
          data: { contratoPixAutomaticoId: salvo.id, numeroCicloPix: indice + 1 },
        })
      }

      const primeira = mensalidades[0]
      const ultimaCobranca = await tx.cobrancaAsaas.findFirst({
        where: { mensalidadeId: primeira.id },
        orderBy: { geracao: "desc" },
      })
      const intencaoInicial = cobrancaAtiva
        ? await tx.cobrancaAsaas.update({
            where: { id: cobrancaAtiva.id },
            data: {
              status: "CRIANDO",
              ultimoErro: null,
              vencimentoAsaas: primeira.vencimento,
              valorCobrado: primeira.valor,
            },
          })
        : await tx.cobrancaAsaas.create({
            data: {
              mensalidadeId: primeira.id,
              contratoPixAutomaticoId: salvo.id,
              tipo: "PIX_AUTOMATICO_INICIAL",
              externalReference: referenciaCiclo(salvo.id, 1),
              vencimentoAsaas: primeira.vencimento,
              valorCobrado: primeira.valor,
              geracao: (ultimaCobranca?.geracao ?? 0) + 1,
            },
          })
      const podeReaproveitarIntencao =
        intencaoInicial.tipo === "PIX_AUTOMATICO_INICIAL" &&
        intencaoInicial.contratoPixAutomaticoId === salvo.id
      if (!podeReaproveitarIntencao) {
        throw new ErroEscolhaPagamento("Outra forma de pagamento já foi selecionada.")
      }
      return salvo
    })
    return { ok: true as const, aluno, contrato, mensalidades }
  } catch (erro) {
    if (erro instanceof ErroEscolhaPagamento) {
      return { ok: false as const, motivo: erro.message }
    }
    if (erroPrismaUnicidade(erro)) {
      return { ok: false as const, motivo: "Outra forma de pagamento já foi selecionada." }
    }
    throw erro
  }
}

async function criarOuRecuperarAutorizacao(params: {
  contratoId: string
  customerId: string
  inicio: Date
  fim: Date
  valor: number
  totalCiclos: TotalCiclosPixAutomatico
}) {
  const contractId = `ecvo-${params.contratoId}`.slice(0, 35)
  const encontradas = await listarAutorizacoesPixAutomaticoAsaas({
    customerId: params.customerId,
    limit: 100,
  })
  const existente = encontradas.data.find((item) => item.contractId === contractId)
  if (existente) {
    if (
      existente.customerId !== params.customerId ||
      existente.frequency !== "MONTHLY" ||
      existente.paymentCreationMode !== "MANUAL" ||
      existente.retryPolicy !== "NOT_ALLOWED" ||
      Number(existente.value) !== params.valor ||
      existente.startDate !== dataAsaas(params.inicio) ||
      existente.finishDate !== dataAsaas(params.fim)
    ) {
      throw new Error("A autorização Asaas existente diverge do prazo ou valor do contrato.")
    }
    return existente
  }

  return criarAutorizacaoPixAutomaticoAsaas({
    frequency: "MONTHLY",
    contractId,
    startDate: dataAsaas(params.inicio),
    finishDate: dataAsaas(params.fim),
    value: params.valor,
    description: `Mensalidades ECVO por ${params.totalCiclos} meses`,
    customerId: params.customerId,
    paymentCreationMode: "MANUAL",
    retryPolicy: "NOT_ALLOWED",
    immediateQrCode: {
      ...(process.env.ASAAS_PIX_KEY ? { pixKey: process.env.ASAAS_PIX_KEY } : {}),
      expirationSeconds: EXPIRACAO_QR_AUTORIZACAO_SEGUNDOS,
      originalValue: params.valor,
      description: `Mensalidade 1 de ${params.totalCiclos}`,
    },
  })
}

export async function configurarTipoCobrancaPix(params: {
  alunoId: string
  tipoCobrancaPix: TipoCobrancaPix
  autorId: string
}) {
  if (params.tipoCobrancaPix === "MENSAL") {
    const aluno = await db.aluno.findUnique({
      where: { id: params.alunoId },
      include: {
        contratosPixAutomatico: {
          where: {
            status: { in: ["CRIANDO", "PENDENTE_AUTORIZACAO", "ATIVO", "CANCELANDO", "ERRO"] },
          },
          take: 1,
        },
      },
    })
    if (!aluno) return { ok: false as const, motivo: "Aluno não encontrado." }
    if (aluno.contratosPixAutomatico.length > 0) {
      return cancelarPixAutomatico({ alunoId: aluno.id, autorId: params.autorId })
    }
    await db.$transaction(async (tx) => {
      await tx.aluno.update({ where: { id: aluno.id }, data: { tipoCobrancaPix: "MENSAL" } })
      await registrarLog(
        {
          autorId: params.autorId,
          acao: "PAGAMENTO",
          entidade: "Aluno",
          entidadeId: aluno.id,
          valorAntigo: { tipoCobrancaPix: aluno.tipoCobrancaPix },
          valorNovo: { tipoCobrancaPix: "MENSAL" },
        },
        tx,
      )
    })
    return { ok: true as const }
  }

  try {
    await reconciliarAutorizacaoExpiradaDoAluno(params.alunoId)
  } catch (erro) {
    return { ok: false as const, motivo: mensagemErroAsaasSegura(erro) }
  }
  const preparado = await prepararContratoPixAutomatico(params)
  if (!preparado.ok) return preparado

  try {
    const cliente = await garantirClienteAsaas(params.alunoId, params.autorId)
    if (!cliente.ok) {
      await db.contratoPixAutomatico.updateMany({
        where: { id: preparado.contrato.id, status: "CRIANDO" },
        data: { status: "ERRO", ultimoErro: cliente.motivo },
      })
      return cliente
    }
    const autorizacao = await criarOuRecuperarAutorizacao({
      contratoId: preparado.contrato.id,
      customerId: cliente.customerId,
      inicio: preparado.contrato.inicio,
      fim: preparado.contrato.fim,
      valor: Number(preparado.contrato.valor),
      totalCiclos: totalCiclosPixAutomatico(params.tipoCobrancaPix),
    })
    const primeira = preparado.mensalidades[0]
    const resultado = await db.$transaction(async (tx) => {
      const contrato = await tx.contratoPixAutomatico.update({
        where: { id: preparado.contrato.id },
        data: {
          asaasAuthorizationId: autorizacao.id,
          asaasConciliationId: autorizacao.immediateQrCode.conciliationIdentifier,
          status: statusContrato(autorizacao),
          pixCopiaECola: autorizacao.payload ?? null,
          qrCodeExpiraEm: interpretarDataAsaas(autorizacao.immediateQrCode.expirationDate),
          ultimoErro: null,
        },
      })
      await tx.cobrancaAsaas.updateMany({
        where: {
          mensalidadeId: primeira.id,
          contratoPixAutomaticoId: contrato.id,
          tipo: "PIX_AUTOMATICO_INICIAL",
          ativa: true,
        },
        data: {
          status: "PENDENTE",
          pixCopiaECola: autorizacao.payload ?? null,
          qrCodeExpiraEm: interpretarDataAsaas(autorizacao.immediateQrCode.expirationDate),
          ultimoErro: null,
        },
      })
      await tx.aluno.update({
        where: { id: params.alunoId },
        data: { tipoCobrancaPix: tipoPixAutomaticoDoContrato(contrato.totalCiclos) },
      })
      await registrarLog(
        {
          autorId: params.autorId,
          acao: "PAGAMENTO",
          entidade: "ContratoPixAutomatico",
          entidadeId: contrato.id,
          valorNovo: {
            alunoId: params.alunoId,
            tipoCobrancaPix: tipoPixAutomaticoDoContrato(contrato.totalCiclos),
            totalCiclos: contrato.totalCiclos,
            valorMensal: Number(contrato.valor),
            inicio: contrato.inicio.toISOString(),
            fim: contrato.fim.toISOString(),
          },
        },
        tx,
      )
      return contrato
    })
    return { ok: true as const, contrato: resultado }
  } catch (erro) {
    const motivo = mensagemErroAsaasSegura(erro)
    await db.$transaction([
      db.contratoPixAutomatico.update({
        where: { id: preparado.contrato.id },
        data: { status: "ERRO", ultimoErro: motivo },
      }),
      db.cobrancaAsaas.updateMany({
        where: {
          mensalidadeId: preparado.mensalidades[0].id,
          contratoPixAutomaticoId: preparado.contrato.id,
          ativa: true,
        },
        data: { status: "ERRO", ultimoErro: motivo },
      }),
    ])
    return { ok: false as const, motivo }
  }
}

function statusContrato(autorizacao: AutorizacaoPixAutomaticoAsaas): StatusContratoPixAutomatico {
  const mapa: Record<AutorizacaoPixAutomaticoAsaas["status"], StatusContratoPixAutomatico> = {
    CREATED: "PENDENTE_AUTORIZACAO",
    ACTIVE: "ATIVO",
    CANCELLED: "CANCELADO",
    REFUSED: "RECUSADO",
    EXPIRED: "EXPIRADO",
  }
  return mapa[autorizacao.status]
}

const EVENTO_AUTORIZACAO_POR_STATUS: Record<AutorizacaoPixAutomaticoAsaas["status"], string> = {
  CREATED: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CREATED",
  ACTIVE: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED",
  CANCELLED: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED",
  REFUSED: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_REFUSED",
  EXPIRED: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_EXPIRED",
}

async function reconciliarAutorizacaoExpiradaDoAluno(alunoId: string, agora = new Date()) {
  const contrato = await db.contratoPixAutomatico.findFirst({
    where: {
      alunoId,
      status: "PENDENTE_AUTORIZACAO",
      asaasAuthorizationId: { not: null },
      qrCodeExpiraEm: { lte: agora },
    },
    include: { aluno: { include: { clienteAsaas: true } } },
    orderBy: { atualizadoEm: "desc" },
  })
  const customerId = contrato?.aluno.clienteAsaas?.asaasCustomerId
  if (!contrato?.asaasAuthorizationId || !customerId) return

  const remota = (await listarAutorizacoesPixAutomaticoAsaas({ customerId, limit: 100 })).data.find(
    (item) => item.id === contrato.asaasAuthorizationId,
  )
  if (!remota) return
  await aplicarWebhookAsaas({
    id: `reconcile:${remota.id}:${remota.status}`,
    event: EVENTO_AUTORIZACAO_POR_STATUS[remota.status],
    authorization: { id: remota.id },
  })
}

async function reservarFallbackAutomatico(params: {
  mensalidadeId: string
  contratoId: string
  numeroCiclo: number
  vencimentoAsaas: Date
  agora?: Date
}) {
  return db.$transaction(async (tx) => {
    await bloquearMensalidades(tx, [params.mensalidadeId])
    const mensalidade = await sincronizarValorMensalidadeAdimplencia(
      tx,
      params.mensalidadeId,
      params.agora,
    )
    if (!mensalidade || !STATUS_MENSALIDADE_COBRAVEL.includes(mensalidade.status as never)) {
      return { ok: false as const, motivo: "Esta mensalidade não aceita uma nova cobrança." }
    }
    if (await isencaoPendenteParaCobranca(tx, mensalidade.alunoId)) {
      return {
        ok: false as const,
        motivo: "A isenção da matrícula trancada está em processamento.",
      }
    }

    const ultima = await tx.cobrancaAsaas.findFirst({
      where: { mensalidadeId: params.mensalidadeId },
      orderBy: { geracao: "desc" },
      include: { splits: { orderBy: { criadoEm: "asc" } } },
    })
    if (ultima?.ativa && ultima.tipo === "PIX_AUTOMATICO_FALLBACK") {
      if (ultima.asaasPaymentId) {
        if (
          Math.abs(Number(ultima.valorCobrado ?? mensalidade.valor) - Number(mensalidade.valor)) >
          0.001
        ) {
          return {
            ok: false as const,
            motivo: "O valor da cobrança mudou. Atualize o Pix antes de pagar.",
          }
        }
        return { ok: true as const, proprietaria: false as const, intencao: ultima }
      }
      if (ultima.status !== "ERRO" && reservaAindaEmAndamento(ultima.atualizadoEm)) {
        return { ok: false as const, motivo: "A cobrança de contingência está em processamento." }
      }
      const intencao = await tx.cobrancaAsaas.update({
        where: { id: ultima.id },
        data: { status: "CRIANDO", valorCobrado: mensalidade.valor, ultimoErro: null },
      })
      const splits = await prepararSplitsPagamento(tx, {
        cobrancaAsaasId: intencao.id,
        repasseSnapshot: mensalidade.repasseSnapshot,
        valorCobranca: mensalidade.valor,
        externalReferenceCobranca: intencao.externalReference,
      })
      return { ok: true as const, proprietaria: true as const, intencao: { ...intencao, splits } }
    }
    if (ultima?.ativa && ultima.asaasPaymentId) {
      return { ok: false as const, motivo: "O ciclo já possui uma cobrança remota ativa." }
    }
    if (ultima?.ativa) {
      await tx.cobrancaAsaas.update({
        where: { id: ultima.id },
        data: {
          ativa: false,
          status: "ERRO",
          ultimoErro: "Janela do PIX Automático perdida; substituída por PIX de contingência.",
        },
      })
    }

    const geracao = (ultima?.geracao ?? 0) + 1
    const intencao = await tx.cobrancaAsaas.create({
      data: {
        mensalidadeId: params.mensalidadeId,
        contratoPixAutomaticoId: params.contratoId,
        tipo: "PIX_AUTOMATICO_FALLBACK",
        externalReference: `pixauto-fallback:${params.contratoId}:${params.numeroCiclo}:${geracao}`,
        valorCobrado: mensalidade.valor,
        vencimentoAsaas: params.vencimentoAsaas,
        geracao,
      },
    })
    const splits = await prepararSplitsPagamento(tx, {
      cobrancaAsaasId: intencao.id,
      repasseSnapshot: mensalidade.repasseSnapshot,
      valorCobranca: mensalidade.valor,
      externalReferenceCobranca: intencao.externalReference,
    })
    return { ok: true as const, proprietaria: true as const, intencao: { ...intencao, splits } }
  })
}

async function notificarFallbackAutomatico(mensalidadeId: string) {
  await db.$transaction(async (tx) => {
    const mensalidade = await tx.mensalidade.findUnique({
      where: { id: mensalidadeId },
      select: { competencia: true, aluno: { select: { usuarioId: true } } },
    })
    if (!mensalidade) return
    await tx.notificacao.create({
      data: {
        usuarioId: mensalidade.aluno.usuarioId,
        tipo: "FINANCEIRO",
        titulo: "Mensalidade disponível para pagar",
        mensagem: `${mensalidade.competencia}: o débito automático não pôde ser agendado a tempo. Pague a cobrança de contingência via PIX; os próximos ciclos continuam automáticos.`,
      },
    })
    const gestores = await tx.usuario.findMany({
      where: { papel: "GESTOR", ativo: true },
      select: { id: true },
    })
    if (gestores.length > 0) {
      await tx.notificacao.createMany({
        data: gestores.map((gestor) => ({
          usuarioId: gestor.id,
          tipo: "FINANCEIRO" as const,
          titulo: "Fallback do PIX Automático",
          mensagem: `${mensalidade.competencia}: foi emitido um PIX de contingência porque a janela automática foi perdida.`,
        })),
      })
    }
  })
}

export async function processarCobrancasPixAutomaticoPendentes(hoje = new Date()) {
  const mensalidades = await db.mensalidade.findMany({
    where: {
      numeroCicloPix: { gte: 2, lte: 6 },
      vencimento: { lte: new Date(hoje.getTime() + 14 * 86_400_000) },
      contratoPixAutomatico: {
        status: "ATIVO",
        asaasAuthorizationId: { not: null },
        totalCiclos: { in: [3, 6] },
      },
      status: { in: ["EM_ABERTO", "VENCIDA"] },
    },
    include: {
      cobrancasAsaas: { orderBy: { geracao: "desc" }, take: 1 },
      contratoPixAutomatico: { include: { aluno: { include: { clienteAsaas: true } } } },
    },
    orderBy: { vencimento: "asc" },
  })

  let criadas = 0
  const falhas: Array<{ mensalidadeId: string; motivo: string }> = []
  for (const mensalidade of mensalidades) {
    const contrato = mensalidade.contratoPixAutomatico
    const customerId = contrato?.aluno.clienteAsaas?.asaasCustomerId
    const authorizationId = contrato?.asaasAuthorizationId
    const numero = mensalidade.numeroCicloPix
    if (!contrato || !customerId || !authorizationId || !numero) {
      falhas.push({
        mensalidadeId: mensalidade.id,
        motivo: "Ciclo automático sem contrato, cliente ou autorização materializados.",
      })
      continue
    }
    const totalCiclos = contrato.totalCiclos
    if (![3, 6].includes(totalCiclos) || numero < 2 || numero > totalCiclos) {
      falhas.push({
        mensalidadeId: mensalidade.id,
        motivo: "Número da mensalidade fora do prazo contratado para o Pix Automático.",
      })
      continue
    }

    let intencaoParaFalha: {
      id: string
      mensalidadeId: string
      atualizadoEm: Date
      ultimoErro?: string | null
    } | null = null
    try {
      const cobrancaAtual = mensalidade.cobrancasAsaas[0] ?? null
      if (cobrancaAtual?.ativa && cobrancaAtual.asaasPaymentId) continue

      const dentroDaJanela = estaNaJanelaDeCriacaoPixAutomatico(mensalidade.vencimento, hoje)
      if (!dentroDaJanela && cobrancaAtual?.ativa && !cobrancaAtual.asaasPaymentId) {
        const encontradas = await listarCobrancasAsaas({
          externalReference: cobrancaAtual.externalReference,
          limit: 2,
        })
        if (encontradas.data.length > 1) {
          throw new Error(
            "Mais de uma cobrança Asaas usa a mesma referência; concilie manualmente.",
          )
        }
        if (encontradas.data[0]) {
          await persistirCobrancaRemota(cobrancaAtual.id, encontradas.data[0], false)
          criadas++
          continue
        }
      }

      const vencimentoFallback =
        mensalidade.vencimento.getTime() > hoje.getTime()
          ? mensalidade.vencimento
          : dataCivilParaDate(dataAsaas(hoje))
      const reserva = dentroDaJanela
        ? await reservarIntencaoCobranca({
            mensalidadeId: mensalidade.id,
            contratoPixAutomaticoId: contrato.id,
            tipo: "PIX_AUTOMATICO_RECORRENTE",
            externalReference: referenciaCiclo(contrato.id, numero),
            vencimentoAsaas: mensalidade.vencimento,
            agora: hoje,
          })
        : await reservarFallbackAutomatico({
            mensalidadeId: mensalidade.id,
            contratoId: contrato.id,
            numeroCiclo: numero,
            vencimentoAsaas: vencimentoFallback,
            agora: hoje,
          })
      if (!reserva.ok) {
        falhas.push({ mensalidadeId: mensalidade.id, motivo: reserva.motivo })
        continue
      }
      const intencao = reserva.intencao
      intencaoParaFalha = {
        id: intencao.id,
        mensalidadeId: mensalidade.id,
        atualizadoEm: intencao.atualizadoEm,
        ultimoErro: intencao.ultimoErro,
      }
      if (intencao.asaasPaymentId) continue

      const splitsEnviaveis = (intencao.splits ?? []).filter(
        (split) => split.motivo !== MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
      )
      const remota = await criarOuRecuperarCobrancaRemota({
        cobrancaId: intencao.id,
        mensalidadeId: mensalidade.id,
        tipo: intencao.tipo,
        splitIds: splitsEnviaveis.map((split) => split.id),
        autorId: null,
        customerId,
        externalReference: intencao.externalReference,
        value: Number(intencao.valorCobrado ?? mensalidade.valor),
        dueDate: intencao.vencimentoAsaas ?? mensalidade.vencimento,
        description: dentroDaJanela
          ? `Mensalidade ${numero} de ${totalCiclos}`
          : `Mensalidade ${numero} de ${totalCiclos} — contingência`,
        pixAutomaticAuthorizationId: dentroDaJanela ? authorizationId : undefined,
        split: payloadSplitAsaas(splitsEnviaveis),
      })
      await persistirCobrancaRemota(intencao.id, remota, !dentroDaJanela)
      if (!dentroDaJanela && reserva.proprietaria) {
        await notificarFallbackAutomatico(mensalidade.id)
      }
      criadas++
    } catch (erro) {
      const motivo = mensagemErroAsaasSegura(erro)
      if (intencaoParaFalha) {
        await registrarFalhaCriacaoCobranca({
          cobrancaId: intencaoParaFalha.id,
          mensalidadeId: intencaoParaFalha.mensalidadeId,
          atualizadoEm: intencaoParaFalha.atualizadoEm,
          ultimoErroAnterior: intencaoParaFalha.ultimoErro,
          motivo,
          autorId: null,
        })
      }
      falhas.push({ mensalidadeId: mensalidade.id, motivo })
    }
  }

  return { ok: falhas.length === 0, analisadas: mensalidades.length, criadas, falhas }
}

type OpcoesReconciliacaoAsaas = {
  somenteRecuperacao?: boolean
  agora?: Date
  /** Limite por tipo: cobranças e autorizações são lotes independentes. */
  limite?: number
  /** Orçamento entre itens; uma chamada em andamento mantém o timeout do cliente Asaas. */
  orcamentoMs?: number
}

export async function reconciliarPendenciasAsaas(opcoes: OpcoesReconciliacaoAsaas = {}) {
  const somenteRecuperacao = opcoes.somenteRecuperacao === true
  const agora = opcoes.agora ?? new Date()
  const inicio = Date.now()
  const limitePadrao = somenteRecuperacao ? 25 : 100
  const limite = Number.isFinite(opcoes.limite)
    ? Math.max(1, Math.min(100, Math.trunc(opcoes.limite as number)))
    : limitePadrao
  const orcamentoMs = Number.isFinite(opcoes.orcamentoMs)
    ? Math.max(1_000, Math.min(180_000, opcoes.orcamentoMs as number))
    : somenteRecuperacao
      ? 90_000
      : Number.POSITIVE_INFINITY
  // A recuperação frequente respeita a reserva de criação (2 min) e não consulta
  // novamente um item recém-alterado por uma ação ou webhook.
  const corteRecuperacao = new Date(agora.getTime() - 15 * 60 * 1_000)
  const cortePendentes = new Date(agora.getTime() - 6 * 60 * 60 * 1_000)
  const pendencias: Prisma.CobrancaAsaasWhereInput[] = [
    {
      status: {
        in: somenteRecuperacao
          ? ["CRIANDO", "CANCELANDO", "ERRO"]
          : ["CRIANDO", "PENDENTE", "CANCELANDO", "VENCIDA", "ERRO"],
      },
      ...(somenteRecuperacao ? { atualizadoEm: { lte: corteRecuperacao } } : {}),
    },
    {
      status: "RECEBIDA",
      mensalidade: { status: { in: ["EM_ABERTO", "VENCIDA"] } },
      ...(somenteRecuperacao ? { atualizadoEm: { lte: corteRecuperacao } } : {}),
    },
  ]
  if (somenteRecuperacao) {
    // Uma revisão espaçada das cobranças normais também recupera webhooks perdidos,
    // sem consultar todas as pendências a cada hora nem criar outra cobrança.
    pendencias.push({
      status: { in: ["PENDENTE", "VENCIDA"] },
      ativa: true,
      asaasPaymentId: { not: null },
      atualizadoEm: { lte: cortePendentes },
    })
  }
  let interrompidaPorTempo = false
  let pagamentosAnalisados = 0
  let autorizacoesAnalisadas = 0
  const orcamentoEsgotado = (limiteMs = orcamentoMs) => Date.now() - inicio >= limiteMs
  const cobrancas = await db.cobrancaAsaas.findMany({
    where: {
      AND: [
        { OR: pendencias },
        {
          OR: [{ tipo: { not: "PIX_AUTOMATICO_INICIAL" } }, { asaasPaymentId: { not: null } }],
        },
        { OR: [{ ativa: true }, { asaasPaymentId: { not: null } }] },
      ],
    },
    orderBy: { atualizadoEm: "asc" },
    take: limite,
  })
  let pagamentosAtualizados = 0
  const falhasPagamentos: Array<{ cobrancaId: string; motivo: string }> = []
  for (const cobranca of cobrancas) {
    // Reservar parte do orçamento para autorizações evita que um lote de cobranças
    // indisponíveis impeça indefinidamente a recuperação dos contratos.
    if (orcamentoEsgotado(somenteRecuperacao ? orcamentoMs * (2 / 3) : orcamentoMs)) {
      interrompidaPorTempo = true
      break
    }
    pagamentosAnalisados++
    try {
      let remota: CobrancaRemotaAsaas | undefined
      if (cobranca.tipo === "PIX_AUTOMATICO_INICIAL" && cobranca.asaasPaymentId) {
        remota = await obterCobrancaAsaas(cobranca.asaasPaymentId)
      } else {
        const encontradas = await listarCobrancasAsaas({
          externalReference: cobranca.externalReference,
          limit: 2,
        })
        if (encontradas.data.length > 1) {
          throw new Error(
            "Mais de uma cobrança Asaas usa a mesma referência; concilie manualmente.",
          )
        }
        remota = encontradas.data[0]
      }
      if (!remota) {
        if (cobranca.status === "ERRO" || !reservaAindaEmAndamento(cobranca.atualizadoEm, agora)) {
          const motivo = cobranca.ultimoErro ?? ERRO_COBRANCA_AUSENTE_ASAAS
          const status =
            !cobranca.asaasPaymentId && !STATUS_COBRANCA_TERMINAL.includes(cobranca.status as never)
              ? "ERRO"
              : cobranca.status
          const atualizada = await db.$transaction(async (tx) => {
            const resultado = await tx.cobrancaAsaas.updateMany({
              where: {
                id: cobranca.id,
                status: cobranca.status,
                asaasPaymentId: cobranca.asaasPaymentId,
                atualizadoEm: cobranca.atualizadoEm,
              },
              data: { status, ultimoErro: motivo },
            })
            if (resultado.count > 0 && status !== cobranca.status) {
              await registrarLog(
                {
                  autorId: null,
                  acao: "PAGAMENTO",
                  entidade: "CobrancaAsaas",
                  entidadeId: cobranca.id,
                  valorAntigo: { status: cobranca.status, ultimoErro: cobranca.ultimoErro },
                  valorNovo: { status, ultimoErro: motivo },
                  justificativa: "Reconciliação de intenção sem cobrança correspondente no Asaas.",
                },
                tx,
              )
            }
            return resultado.count > 0
          })
          if (atualizada) {
            falhasPagamentos.push({ cobrancaId: cobranca.id, motivo })
          }
        }
        continue
      }
      const incluirQrCode =
        ["PIX_MENSAL", "PIX_AUTOMATICO_FALLBACK"].includes(cobranca.tipo) &&
        !qrCodeAindaValido(cobranca) &&
        ["PENDING", "OVERDUE"].includes(remota.status)
      await persistirCobrancaRemota(cobranca.id, remota, incluirQrCode)
      pagamentosAtualizados++
    } catch (erro) {
      const motivo = mensagemErroAsaasSegura(erro)
      if (somenteRecuperacao) {
        const atualizada = await db.cobrancaAsaas.updateMany({
          where: {
            id: cobranca.id,
            status: cobranca.status,
            asaasPaymentId: cobranca.asaasPaymentId,
            atualizadoEm: cobranca.atualizadoEm,
          },
          data: { ultimoErro: motivo },
        })
        if (!atualizada.count) continue
      } else {
        await db.cobrancaAsaas.update({
          where: { id: cobranca.id },
          data: { ultimoErro: motivo },
        })
      }
      falhasPagamentos.push({ cobrancaId: cobranca.id, motivo })
    } finally {
      if (somenteRecuperacao) {
        // Mesmo uma revisão sem alteração precisa sair do início do lote.
        // O CAS preserva a atualização/reserva feita por um webhook ou ação concorrente.
        await db.cobrancaAsaas.updateMany({
          where: {
            id: cobranca.id,
            status: cobranca.status,
            asaasPaymentId: cobranca.asaasPaymentId,
            atualizadoEm: cobranca.atualizadoEm,
          },
          data: { atualizadoEm: new Date() },
        })
      }
    }
  }

  if (orcamentoEsgotado()) interrompidaPorTempo = true
  const contratos = orcamentoEsgotado()
    ? []
    : await db.contratoPixAutomatico.findMany({
        where: {
          status: {
            in: somenteRecuperacao
              ? ["PENDENTE_AUTORIZACAO", "CANCELANDO", "ERRO"]
              : ["PENDENTE_AUTORIZACAO", "ATIVO", "CANCELANDO", "ERRO"],
          },
          asaasAuthorizationId: { not: null },
          ...(somenteRecuperacao ? { atualizadoEm: { lte: corteRecuperacao } } : {}),
        },
        include: { aluno: { include: { clienteAsaas: true } } },
        orderBy: { atualizadoEm: "asc" },
        take: limite,
      })
  let autorizacoesAtualizadas = 0
  const falhasAutorizacoes: Array<{ contratoId: string; motivo: string }> = []
  for (const contrato of contratos) {
    if (orcamentoEsgotado()) {
      interrompidaPorTempo = true
      break
    }
    autorizacoesAnalisadas++
    try {
      const customerId = contrato.aluno.clienteAsaas?.asaasCustomerId
      if (!customerId || !contrato.asaasAuthorizationId) continue
      const remota = (
        await listarAutorizacoesPixAutomaticoAsaas({ customerId, limit: 100 })
      ).data.find((item) => item.id === contrato.asaasAuthorizationId)
      if (!remota) continue
      await aplicarWebhookAsaas({
        id: `reconcile:${remota.id}:${remota.status}`,
        event: EVENTO_AUTORIZACAO_POR_STATUS[remota.status],
        authorization: { id: remota.id },
      })
      autorizacoesAtualizadas++
    } catch (erro) {
      const motivo = mensagemErroAsaasSegura(erro)
      await db.contratoPixAutomatico.update({
        where: { id: contrato.id },
        data: { ultimoErro: motivo },
      })
      falhasAutorizacoes.push({ contratoId: contrato.id, motivo })
    } finally {
      if (somenteRecuperacao) {
        // Uma autorização ainda pendente ou um evento já deduplicado pode não
        // modificar o contrato. Rotacionar apenas essa revisão inalterada evita
        // selecionar sempre os mesmos primeiros 25, sem tocar em uma reserva
        // ou atualização concorrente do aluno/webhook.
        await db.contratoPixAutomatico.updateMany({
          where: {
            id: contrato.id,
            status: contrato.status,
            atualizadoEm: contrato.atualizadoEm,
          },
          data: { atualizadoEm: new Date() },
        })
      }
    }
  }

  return {
    ok: !interrompidaPorTempo && falhasPagamentos.length === 0 && falhasAutorizacoes.length === 0,
    pagamentosAnalisados,
    autorizacoesAnalisadas,
    interrompidaPorTempo,
    pagamentosAtualizados,
    autorizacoesAtualizadas,
    falhasPagamentos,
    falhasAutorizacoes,
  }
}

function statusCobrancaPorEvento(evento: string): StatusCobrancaAsaas | null {
  if (evento === "PAYMENT_RECEIVED" || evento === "PAYMENT_CONFIRMED") return "RECEBIDA" as const
  if (evento === "PAYMENT_OVERDUE") return "VENCIDA" as const
  if (evento === "PAYMENT_DELETED") return "CANCELADA" as const
  if (evento === "PAYMENT_REFUNDED" || evento === "PAYMENT_PARTIALLY_REFUNDED") {
    return "ESTORNADA" as const
  }
  if (evento.includes("REFUSED")) return "RECUSADA" as const
  return null
}

function statusCobrancaPorInstrucao(evento: string): StatusCobrancaAsaas | null {
  if (evento === "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_REFUSED") return "RECUSADA"
  if (evento === "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_CANCELLED") return "CANCELADA"
  if (
    evento === "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_CREATED" ||
    evento === "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_SCHEDULED"
  ) {
    return "PENDENTE"
  }
  return null
}

async function baixarMensalidadePeloAsaas(
  tx: Prisma.TransactionClient,
  cobranca: {
    id: string
    mensalidadeId: string
    externalReference: string
    valorCobrado: Prisma.Decimal | null
  },
  webhook: WebhookAsaas,
) {
  const mensalidade = await tx.mensalidade.findUnique({
    where: { id: cobranca.mensalidadeId },
    include: { aluno: { select: { usuarioId: true } } },
  })
  if (!mensalidade) return
  // Uma autorização/CONFIRMED não libera matrícula trancada; é necessário RECEIVED.
  if (mensalidade.reativacaoMatricula && webhook.event !== "PAYMENT_RECEIVED") return
  if (
    mensalidade.status === "PAGA" &&
    mensalidade.formaPagamento === "PIX_ASAAS" &&
    mensalidade.cobrancaQuitacaoAsaasId === cobranca.id
  ) {
    return
  }
  const outraTentativaRecebida = await tx.cobrancaAsaas.findFirst({
    where: { mensalidadeId: mensalidade.id, id: { not: cobranca.id }, status: "RECEBIDA" },
    select: { id: true },
  })
  if (outraTentativaRecebida) {
    await tx.cobrancaAsaas.update({
      where: { id: cobranca.id },
      data: { ultimoErro: "Possível pagamento duplicado; conciliação manual necessária." },
    })
    await tx.notificacao.create({
      data: {
        usuarioId: mensalidade.aluno.usuarioId,
        tipo: "FINANCEIRO",
        titulo: "Pagamento duplicado em conciliação",
        mensagem: `${mensalidade.competencia}: identificamos mais de um pagamento Asaas e a academia fará a conciliação.`,
      },
    })
    const gestores = await tx.usuario.findMany({
      where: { papel: "GESTOR", ativo: true },
      select: { id: true },
    })
    if (gestores.length > 0) {
      await tx.notificacao.createMany({
        data: gestores.map((gestor) => ({
          usuarioId: gestor.id,
          tipo: "FINANCEIRO" as const,
          titulo: "Possível pagamento Asaas duplicado",
          mensagem: `${mensalidade.competencia}: há duas tentativas recebidas para a mesma mensalidade.`,
        })),
      })
    }
    return
  }
  if (
    webhook.payment?.externalReference &&
    webhook.payment.externalReference !== cobranca.externalReference
  ) {
    await tx.cobrancaAsaas.update({
      where: { id: cobranca.id },
      data: { status: "ERRO", ultimoErro: "Referência externa divergente no webhook." },
    })
    return
  }
  if (
    webhook.payment?.value !== undefined &&
    Math.abs(webhook.payment.value - Number(cobranca.valorCobrado ?? mensalidade.valor)) > 0.001
  ) {
    await tx.cobrancaAsaas.update({
      where: { id: cobranca.id },
      data: { status: "ERRO", ultimoErro: "Valor divergente no webhook." },
    })
    return
  }

  // O recebimento pode chegar depois de uma isenção e do cancelamento remoto.
  // Preserve ambos os fatos e sinalize a conciliação, sem reabrir a mensalidade.
  if (mensalidade.status === "ISENTA") {
    const motivo = "Pagamento identificado após isenção; conciliação manual necessária."
    await tx.cobrancaAsaas.update({
      where: { id: cobranca.id },
      data: { ultimoErro: motivo, pixCopiaECola: null, qrCodeExpiraEm: null },
    })
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "CobrancaAsaas",
        entidadeId: cobranca.id,
        valorNovo: {
          mensalidadeId: mensalidade.id,
          competencia: mensalidade.competencia,
          statusMensalidade: mensalidade.status,
          valorRecebido:
            webhook.payment?.value ?? Number(cobranca.valorCobrado ?? mensalidade.valor),
          evento: webhook.id,
        },
        justificativa: motivo,
      },
      tx,
    )
    const gestores = await tx.usuario.findMany({
      where: { papel: "GESTOR", ativo: true },
      select: { id: true },
    })
    if (gestores.length > 0) {
      await tx.notificacao.createMany({
        data: gestores.map((gestor) => ({
          usuarioId: gestor.id,
          tipo: "FINANCEIRO" as const,
          titulo: "Pagamento em mensalidade isenta",
          mensagem: `${mensalidade.competencia}: há pagamento identificado após a isenção. Concilie a cobrança.`,
          chaveDeduplicacao: `pagamento-isenta:${cobranca.id}:${gestor.id}`,
        })),
        skipDuplicates: true,
      })
    }
    return
  }

  const dataInformada = webhook.payment?.paymentDate ?? webhook.dateCreated
  const dataRecebimento = interpretarDataAsaas(dataInformada) ?? new Date()
  const origemData = webhook.payment?.paymentDate
    ? "payment.paymentDate"
    : webhook.dateCreated
      ? "webhook.dateCreated"
      : "instante_processamento"
  const adimplenciaNoPagamento =
    mensalidade.valorBase != null && mensalidade.valorComDesconto != null
      ? resumoAdimplencia(mensalidade, dataRecebimento)
      : null
  const valorRecebido = webhook.payment?.value ?? Number(cobranca.valorCobrado ?? mensalidade.valor)
  if (
    adimplenciaNoPagamento?.temDesconto &&
    Math.abs(valorRecebido - adimplenciaNoPagamento.valorAtual) > 0.001
  ) {
    const motivo =
      "Pagamento recebido com valor diferente do devido na data do pagamento; conciliação manual necessária."
    await tx.cobrancaAsaas.update({
      where: { id: cobranca.id },
      data: { ultimoErro: motivo, pixCopiaECola: null, qrCodeExpiraEm: null },
    })
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "CobrancaAsaas",
        entidadeId: cobranca.id,
        valorNovo: {
          valorRecebido,
          valorDevido: adimplenciaNoPagamento.valorAtual,
          pagoEm: dataRecebimento.toISOString(),
          evento: webhook.id,
          motivo,
        },
        justificativa:
          "Recebimento preservado sem quitar a mensalidade nem emitir outra cobrança integral.",
      },
      tx,
    )
    const gestores = await tx.usuario.findMany({
      where: { papel: "GESTOR", ativo: true },
      select: { id: true },
    })
    if (gestores.length > 0) {
      await tx.notificacao.createMany({
        data: gestores.map((gestor) => ({
          usuarioId: gestor.id,
          tipo: "FINANCEIRO" as const,
          titulo: "Pagamento com valor divergente",
          mensagem: `${mensalidade.competencia}: pagamento recebido após mudança do desconto. Concilie os valores antes de cobrar novamente.`,
        })),
      })
    }
    return
  }
  const alterada = await tx.mensalidade.updateMany({
    where: { id: mensalidade.id, status: { in: ["EM_ABERTO", "VENCIDA"] } },
    data: {
      status: "PAGA",
      pagoEm: dataRecebimento,
      formaPagamento: "PIX_ASAAS",
      cobrancaQuitacaoAsaasId: cobranca.id,
      ...(adimplenciaNoPagamento?.temDesconto ? { valor: valorRecebido } : {}),
    },
  })
  if (alterada.count === 0) return

  await registrarLog(
    {
      autorId: null,
      acao: "PAGAMENTO",
      entidade: "Mensalidade",
      entidadeId: mensalidade.id,
      valorAntigo: { status: mensalidade.status, valor: Number(mensalidade.valor) },
      valorNovo: {
        status: "PAGA",
        formaPagamento: "PIX_ASAAS",
        pagoEm: dataRecebimento.toISOString(),
        origemData,
        evento: webhook.id,
        valor: valorRecebido,
      },
    },
    tx,
  )
  await tx.notificacao.create({
    data: {
      usuarioId: mensalidade.aluno.usuarioId,
      tipo: "FINANCEIRO",
      titulo: "Pagamento confirmado",
      mensagem: `${mensalidade.competencia}: pagamento via PIX confirmado.`,
    },
  })
  await efetivarReativacaoMatricula(tx, mensalidade, dataRecebimento)
  await sincronizarStatusFinanceiroAluno(tx, mensalidade.alunoId)
}

/** Consulta autenticada como contingência quando o webhook ainda não chegou. */
export async function verificarPagamentoReativacaoAsaas(params: {
  alunoId: string
  mensalidadeId: string
}) {
  const cobranca = await db.cobrancaAsaas.findFirst({
    where: {
      mensalidadeId: params.mensalidadeId,
      mensalidade: { alunoId: params.alunoId, reativacaoMatricula: true },
      asaasPaymentId: { not: null },
    },
    orderBy: { geracao: "desc" },
    select: { asaasPaymentId: true },
  })
  if (!cobranca?.asaasPaymentId) {
    return { ok: false as const, motivo: "A cobrança de reativação ainda não está disponível." }
  }
  try {
    const remota = await obterCobrancaAsaas(cobranca.asaasPaymentId)
    const evento = eventoPagamentoParaStatusAsaas(remota.status)
    if (!evento && remota.status === "PENDING") return { ok: true as const, duplicado: false }
    if (!evento)
      return { ok: false as const, motivo: "A cobrança requer conciliação com a gestão." }
    // Valida cliente, referência, valor, meio e vencimento antes de qualquer baixa.
    return await aplicarWebhookAsaas({
      id: `consulta-reativacao:${cobranca.asaasPaymentId}:${remota.status}`,
      event: evento,
      payment: {
        id: remota.id,
        customer: remota.customer,
        billingType: remota.billingType,
        externalReference: remota.externalReference,
        status: remota.status,
        value: remota.value,
        dueDate: remota.dueDate,
        paymentDate: remota.paymentDate,
        refundedValue: remota.refundedValue,
        pixAutomaticAuthorizationId: remota.pixAutomaticAuthorizationId,
        conciliationIdentifier: remota.conciliationIdentifier,
        split: remota.split,
      },
    })
  } catch (erro) {
    return { ok: false as const, motivo: mensagemErroAsaasSegura(erro) }
  }
}

export async function estornarMensalidadePeloAsaas(
  tx: Prisma.TransactionClient,
  cobranca: { id: string; mensalidadeId: string; estornoParcialPendenteEm?: Date | null },
  webhook: WebhookAsaas,
) {
  const mensalidade = await tx.mensalidade.findUnique({
    where: { id: cobranca.mensalidadeId },
    include: { aluno: { select: { usuarioId: true } } },
  })
  if (!mensalidade) return
  if (mensalidade.cobrancaQuitacaoAsaasId !== cobranca.id) {
    if (cobranca.estornoParcialPendenteEm) {
      await tx.cobrancaAsaas.update({
        where: { id: cobranca.id },
        data: { estornoParcialPendenteEm: null, ativa: false, ultimoErro: null },
      })
    }
    return
  }
  const outraTentativaRecebida = await tx.cobrancaAsaas.findFirst({
    where: { mensalidadeId: mensalidade.id, id: { not: cobranca.id }, status: "RECEBIDA" },
    select: { id: true, recebidaEmAsaas: true },
  })
  if (outraTentativaRecebida) {
    await tx.cobrancaAsaas.update({
      where: { id: outraTentativaRecebida.id },
      data: {
        ativa: true,
        ultimoErro: "Promovida após estorno da tentativa que havia quitado a mensalidade.",
      },
    })
    await tx.mensalidade.updateMany({
      where: { id: mensalidade.id, cobrancaQuitacaoAsaasId: cobranca.id },
      data: {
        status: "PAGA",
        pagoEm: outraTentativaRecebida.recebidaEmAsaas ?? mensalidade.pagoEm,
        formaPagamento: "PIX_ASAAS",
        cobrancaQuitacaoAsaasId: outraTentativaRecebida.id,
      },
    })
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "Mensalidade",
        entidadeId: mensalidade.id,
        valorAntigo: { cobrancaQuitacaoAsaasId: cobranca.id },
        valorNovo: { cobrancaQuitacaoAsaasId: outraTentativaRecebida.id, evento: webhook.id },
        justificativa: "Quitação transferida para outra tentativa recebida após estorno.",
      },
      tx,
    )
    return
  }

  const novoStatus = statusMensalidadeEfetivo({
    status: "EM_ABERTO",
    vencimento: mensalidade.vencimento,
  })
  const alterada = await tx.mensalidade.updateMany({
    where: {
      id: mensalidade.id,
      cobrancaQuitacaoAsaasId: cobranca.id,
      OR: [
        { status: "PAGA", formaPagamento: "PIX_ASAAS" },
        ...(cobranca.estornoParcialPendenteEm ? [{ status: "CANCELADA" as const }] : []),
      ],
    },
    data: {
      status: novoStatus,
      pagoEm: null,
      formaPagamento: null,
      cobrancaQuitacaoAsaasId: null,
    },
  })
  if (alterada.count === 0) return
  await tx.cobrancaAsaas.update({
    where: { id: cobranca.id },
    data: { estornoParcialPendenteEm: null, ativa: false },
  })

  await registrarLog(
    {
      autorId: null,
      acao: "PAGAMENTO",
      entidade: "Mensalidade",
      entidadeId: mensalidade.id,
      valorAntigo: { status: mensalidade.status, formaPagamento: mensalidade.formaPagamento },
      valorNovo: { status: novoStatus, formaPagamento: null, evento: webhook.id },
      justificativa: "Estorno integral confirmado pelo Asaas.",
    },
    tx,
  )
  await tx.notificacao.create({
    data: {
      usuarioId: mensalidade.aluno.usuarioId,
      tipo: "FINANCEIRO",
      titulo: "Pagamento estornado",
      mensagem: `${mensalidade.competencia}: o pagamento via PIX foi estornado.`,
    },
  })
  await sincronizarStatusFinanceiroAluno(tx, mensalidade.alunoId)
}

export async function conciliarEstornoParcialPeloAsaas(
  tx: Prisma.TransactionClient,
  cobranca: { id: string; mensalidadeId: string },
  webhook: WebhookAsaas,
) {
  const mensalidade = await tx.mensalidade.findUnique({
    where: { id: cobranca.mensalidadeId },
    include: { aluno: { select: { usuarioId: true } } },
  })
  if (!mensalidade) return
  if (mensalidade.cobrancaQuitacaoAsaasId !== cobranca.id) return
  const outraTentativaRecebida = await tx.cobrancaAsaas.findFirst({
    where: { mensalidadeId: mensalidade.id, id: { not: cobranca.id }, status: "RECEBIDA" },
    select: { id: true, recebidaEmAsaas: true },
  })
  if (outraTentativaRecebida) {
    await tx.cobrancaAsaas.update({
      where: { id: outraTentativaRecebida.id },
      data: {
        ativa: true,
        ultimoErro: "Promovida após estorno parcial da tentativa que havia quitado a mensalidade.",
      },
    })
    await tx.mensalidade.updateMany({
      where: { id: mensalidade.id, cobrancaQuitacaoAsaasId: cobranca.id },
      data: {
        status: "PAGA",
        pagoEm: outraTentativaRecebida.recebidaEmAsaas ?? mensalidade.pagoEm,
        formaPagamento: "PIX_ASAAS",
        cobrancaQuitacaoAsaasId: outraTentativaRecebida.id,
      },
    })
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "Mensalidade",
        entidadeId: mensalidade.id,
        valorAntigo: { cobrancaQuitacaoAsaasId: cobranca.id },
        valorNovo: { cobrancaQuitacaoAsaasId: outraTentativaRecebida.id, evento: webhook.id },
        justificativa: "Quitação transferida após estorno parcial da tentativa anterior.",
      },
      tx,
    )
    return
  }

  const valorEstornado = webhook.payment?.refundedValue
  const detalheValor =
    valorEstornado === null || valorEstornado === undefined
      ? "valor não informado"
      : `valor ${valorEstornado.toFixed(2)}`
  const observacao = [
    mensalidade.observacao,
    `Conciliação manual: estorno parcial Asaas (${detalheValor}), evento ${webhook.id}.`,
  ]
    .filter(Boolean)
    .join("\n")

  const alterada = await tx.mensalidade.updateMany({
    where: {
      id: mensalidade.id,
      status: "PAGA",
      formaPagamento: "PIX_ASAAS",
      cobrancaQuitacaoAsaasId: cobranca.id,
    },
    data: { status: "CANCELADA", pagoEm: null, formaPagamento: null, observacao },
  })
  if (alterada.count === 0) return

  await registrarLog(
    {
      autorId: null,
      acao: "PAGAMENTO",
      entidade: "Mensalidade",
      entidadeId: mensalidade.id,
      valorAntigo: { status: mensalidade.status, formaPagamento: mensalidade.formaPagamento },
      valorNovo: {
        status: "CANCELADA",
        formaPagamento: null,
        evento: webhook.id,
        valorEstornado: valorEstornado ?? null,
      },
      justificativa: "Estorno parcial bloqueado para conciliação financeira manual.",
    },
    tx,
  )
  await tx.notificacao.create({
    data: {
      usuarioId: mensalidade.aluno.usuarioId,
      tipo: "FINANCEIRO",
      titulo: "Pagamento em conciliação",
      mensagem: `${mensalidade.competencia}: houve um estorno parcial e a academia fará a conciliação.`,
    },
  })
  const gestores = await tx.usuario.findMany({
    where: { papel: "GESTOR", ativo: true },
    select: { id: true },
  })
  if (gestores.length > 0) {
    await tx.notificacao.createMany({
      data: gestores.map((gestor) => ({
        usuarioId: gestor.id,
        tipo: "FINANCEIRO" as const,
        titulo: "Estorno parcial para conciliar",
        mensagem: `${mensalidade.competencia}: revise o estorno parcial do pagamento Asaas.`,
      })),
    })
  }
  await sincronizarStatusFinanceiroAluno(tx, mensalidade.alunoId)
}

async function cancelarContratoPorEstornoInicial(
  tx: Prisma.TransactionClient,
  cobranca: {
    id: string
    contratoPixAutomaticoId: string | null
    tipo: CobrancaParaValidacaoWebhook["tipo"]
  },
  webhook: WebhookAsaas,
) {
  if (cobranca.tipo !== "PIX_AUTOMATICO_INICIAL" || !cobranca.contratoPixAutomaticoId) return

  const contrato = await tx.contratoPixAutomatico.findUnique({
    where: { id: cobranca.contratoPixAutomaticoId },
    select: { alunoId: true, status: true },
  })
  if (!contrato) return

  await tx.contratoPixAutomatico.update({
    where: { id: cobranca.contratoPixAutomaticoId },
    data: {
      status: "CANCELADO",
      ultimoErro: "Pagamento inicial estornado; autorização recorrente encerrada.",
    },
  })
  await voltarAlunoParaPixMensalAposContrato(tx, {
    id: cobranca.contratoPixAutomaticoId,
    alunoId: contrato.alunoId,
  })
  await tx.cobrancaAsaas.updateMany({
    where: {
      contratoPixAutomaticoId: cobranca.contratoPixAutomaticoId,
      id: { not: cobranca.id },
      status: { in: ["CRIANDO", "PENDENTE", "CANCELANDO", "VENCIDA", "RECUSADA", "ERRO"] },
    },
    data: {
      ativa: false,
      status: "CANCELADA",
      ultimoErro: "Contrato cancelado após estorno do pagamento inicial.",
    },
  })
  await tx.mensalidade.updateMany({
    where: {
      contratoPixAutomaticoId: cobranca.contratoPixAutomaticoId,
      status: { in: ["EM_ABERTO", "VENCIDA", "CANCELADA"] },
    },
    data: { contratoPixAutomaticoId: null, numeroCicloPix: null },
  })

  if (contrato.status !== "CANCELADO") {
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "ContratoPixAutomatico",
        entidadeId: cobranca.contratoPixAutomaticoId,
        valorAntigo: { status: contrato.status },
        valorNovo: { status: "CANCELADO", evento: webhook.event },
        justificativa: "Estorno integral do pagamento inicial confirmado pelo Asaas.",
      },
      tx,
    )
  }
}

async function auditarEstadoCobranca(
  tx: Prisma.TransactionClient,
  params: {
    cobrancaId: string
    statusAntigo: StatusCobrancaAsaas
    statusNovo: StatusCobrancaAsaas
    webhook: WebhookAsaas
  },
) {
  if (params.statusAntigo === params.statusNovo) return
  await registrarLog(
    {
      autorId: null,
      acao: "PAGAMENTO",
      entidade: "CobrancaAsaas",
      entidadeId: params.cobrancaId,
      valorAntigo: { status: params.statusAntigo },
      valorNovo: { status: params.statusNovo, evento: params.webhook.event },
      justificativa: `Evento Asaas ${params.webhook.id}.`,
    },
    tx,
  )
}

type CobrancaParaValidacaoWebhook = {
  asaasPaymentId: string | null
  externalReference: string
  valorCobrado: Prisma.Decimal | null
  taxaAsaas: Prisma.Decimal | null
  tipo:
    | "PIX_MENSAL"
    | "PIX_AUTOMATICO_INICIAL"
    | "PIX_AUTOMATICO_RECORRENTE"
    | "PIX_AUTOMATICO_FALLBACK"
  vencimentoAsaas: Date | null
  mensalidade: {
    valor: Prisma.Decimal
    vencimento: Date
    aluno: { clienteAsaas: { asaasCustomerId: string | null } | null }
  }
  contratoPixAutomatico: {
    asaasAuthorizationId: string | null
    asaasConciliationId: string | null
  } | null
}

const selecaoCobrancaWebhook = {
  id: true,
  mensalidadeId: true,
  contratoPixAutomaticoId: true,
  asaasPaymentId: true,
  externalReference: true,
  valorCobrado: true,
  taxaAsaas: true,
  tipo: true,
  status: true,
  vencimentoAsaas: true,
  estornoParcialPendenteEm: true,
  mensalidade: {
    select: {
      valor: true,
      vencimento: true,
      aluno: {
        select: { clienteAsaas: { select: { asaasCustomerId: true } } },
      },
    },
  },
  contratoPixAutomatico: {
    select: { asaasAuthorizationId: true, asaasConciliationId: true },
  },
} satisfies Prisma.CobrancaAsaasSelect

const selecaoCobrancaOperacional = {
  ...selecaoCobrancaWebhook,
  ativa: true,
  atualizadoEm: true,
} satisfies Prisma.CobrancaAsaasSelect

type CobrancaOperacional = Prisma.CobrancaAsaasGetPayload<{
  select: typeof selecaoCobrancaOperacional
}>

async function localizarCobrancaWebhook(
  tx: Prisma.TransactionClient,
  pagamento: NonNullable<WebhookAsaas["payment"]>,
) {
  const exata = await tx.cobrancaAsaas.findFirst({
    where: {
      OR: [
        { asaasPaymentId: pagamento.id },
        ...(pagamento.externalReference
          ? [{ externalReference: pagamento.externalReference }]
          : []),
      ],
    },
    select: selecaoCobrancaWebhook,
  })
  if (exata) return exata
  if (!pagamento.conciliationIdentifier) return null

  const inicial = await tx.cobrancaAsaas.findFirst({
    where: {
      asaasPaymentId: null,
      tipo: "PIX_AUTOMATICO_INICIAL",
      contratoPixAutomatico: {
        asaasConciliationId: pagamento.conciliationIdentifier,
      },
    },
    select: selecaoCobrancaWebhook,
  })
  return inicial
}

async function divergenciaPagamentoWebhook(
  cobranca: CobrancaParaValidacaoWebhook,
  pagamento: NonNullable<WebhookAsaas["payment"]>,
  agendamentoPix?: { tx: Prisma.TransactionClient; autorizacaoDoEvento?: string | null },
) {
  if (cobranca.asaasPaymentId && cobranca.asaasPaymentId !== pagamento.id) {
    return "Identificador da cobrança divergente no webhook."
  }
  if (
    cobranca.tipo !== "PIX_AUTOMATICO_INICIAL" &&
    (!pagamento.externalReference || pagamento.externalReference !== cobranca.externalReference)
  ) {
    return "Referência externa divergente no webhook."
  }
  if (
    !pagamento.customer ||
    pagamento.customer !== cobranca.mensalidade.aluno.clienteAsaas?.asaasCustomerId
  ) {
    return "Cliente Asaas divergente no webhook."
  }
  if (pagamento.billingType !== "PIX") return "Meio de pagamento divergente no webhook."
  if (
    pagamento.value === undefined ||
    Math.abs(pagamento.value - Number(cobranca.valorCobrado ?? cobranca.mensalidade.valor)) > 0.001
  ) {
    return "Valor divergente no webhook."
  }
  // Cobranças de matrícula mantêm a data enviada pelo seu emissor no fuso da academia.
  // As demais cobranças preservam a serialização UTC usada na criação neste serviço.
  const vencimento = cobranca.vencimentoAsaas ?? cobranca.mensalidade.vencimento
  const emitidaNaMatricula =
    cobranca.externalReference.startsWith("matricula:") ||
    cobranca.externalReference.startsWith("aula-avulsa:")
  const vencimentoEsperado = emitidaNaMatricula
    ? formatarDataInput(vencimento)
    : dataAsaas(vencimento)
  if (
    cobranca.tipo !== "PIX_AUTOMATICO_INICIAL" &&
    (!pagamento.dueDate || pagamento.dueDate !== vencimentoEsperado)
  ) {
    return "Vencimento divergente no webhook."
  }
  if (
    cobranca.tipo === "PIX_AUTOMATICO_INICIAL" &&
    (!pagamento.conciliationIdentifier ||
      pagamento.conciliationIdentifier !== cobranca.contratoPixAutomatico?.asaasConciliationId)
  ) {
    return "Identificador de conciliação divergente no webhook."
  }
  const autorizacaoEsperada =
    cobranca.tipo === "PIX_AUTOMATICO_FALLBACK"
      ? null
      : (cobranca.contratoPixAutomatico?.asaasAuthorizationId ?? null)
  const autorizacaoRecebida = pagamento.pixAutomaticAuthorizationId ?? null
  const autorizacaoDivergente =
    cobranca.tipo === "PIX_AUTOMATICO_INICIAL"
      ? autorizacaoRecebida !== null && autorizacaoEsperada !== autorizacaoRecebida
      : autorizacaoEsperada !== autorizacaoRecebida
  if (!autorizacaoDivergente) return null

  // A instrução autenticada vincula a cobrança à autorização quando a consulta omite o ID.
  if (
    agendamentoPix &&
    cobranca.tipo === "PIX_AUTOMATICO_RECORRENTE" &&
    autorizacaoEsperada !== null &&
    autorizacaoRecebida === null &&
    cobranca.asaasPaymentId === pagamento.id &&
    (!agendamentoPix.autorizacaoDoEvento ||
      agendamentoPix.autorizacaoDoEvento === autorizacaoEsperada)
  ) {
    const agendamento = await agendamentoPix.tx.eventoWebhookAsaas.findFirst({
      where: {
        evento: "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_SCHEDULED",
        asaasPaymentId: pagamento.id,
        asaasAuthorizationId: autorizacaoEsperada,
      },
      select: { asaasEventId: true },
    })
    if (agendamento) return null
  }
  return "Autorização PIX Automático divergente no webhook."
}

async function obterCobrancaRemotaParaCancelamento(cobranca: CobrancaOperacional) {
  if (cobranca.asaasPaymentId) return obterCobrancaAsaas(cobranca.asaasPaymentId)
  const encontradas = await listarCobrancasAsaas({
    externalReference: cobranca.externalReference,
    limit: 2,
  })
  if (encontradas.data.length > 1) {
    throw new Error("Mais de uma cobrança Asaas usa a mesma referência; concilie manualmente.")
  }
  return encontradas.data[0] ?? null
}

async function cancelarCobrancaRemotaPendente(
  cobranca: CobrancaOperacional,
  autorId: string | null,
) {
  const remota = await obterCobrancaRemotaParaCancelamento(cobranca)
  if (!remota) return { estado: "AUSENTE" as const }

  const divergencia = await divergenciaPagamentoWebhook(cobranca, {
    id: remota.id,
    customer: remota.customer,
    billingType: remota.billingType,
    externalReference: remota.externalReference,
    status: remota.status,
    value: remota.value,
    dueDate: remota.dueDate,
    conciliationIdentifier: remota.conciliationIdentifier,
    pixAutomaticAuthorizationId: remota.pixAutomaticAuthorizationId,
  })
  if (divergencia) throw new Error(divergencia)

  if (
    ["RECEIVED", "CONFIRMED", "REFUNDED", "PARTIALLY_REFUNDED", "DELETED"].includes(remota.status)
  ) {
    await persistirCobrancaRemota(cobranca.id, remota, false, autorId)
    return {
      estado: ["RECEIVED", "CONFIRMED"].includes(remota.status)
        ? ("RECEBIDA" as const)
        : ("TERMINAL" as const),
    }
  }
  if (!["PENDING", "OVERDUE"].includes(remota.status)) {
    throw new Error(`A cobrança Asaas está no estado ${remota.status} e não pode ser cancelada.`)
  }

  const excluida = await excluirCobrancaAsaas(remota.id)
  if (!excluida.deleted || excluida.id !== remota.id) {
    throw new Error("O Asaas não confirmou a exclusão da cobrança.")
  }
  return { estado: "CANCELADA" as const, asaasPaymentId: remota.id }
}

async function cancelarCobrancaAsaasOperacional(
  params: {
    cobrancaId: string
    autorId: string | null
  },
  opcoes: { permitirVinculadaAoPixAutomatico: boolean; justificativa?: string },
) {
  const cobranca = await db.cobrancaAsaas.findUnique({
    where: { id: params.cobrancaId },
    select: selecaoCobrancaOperacional,
  })
  if (!cobranca) return { ok: false as const, motivo: "Cobrança Asaas não encontrada." }
  if (cobranca.tipo !== "PIX_MENSAL" && !opcoes.permitirVinculadaAoPixAutomatico) {
    return {
      ok: false as const,
      motivo: "Cancele o PIX Automático para encerrar uma cobrança vinculada ao contrato.",
    }
  }
  if (!cobranca.ativa || ["CANCELADA", "ESTORNADA"].includes(cobranca.status)) {
    return { ok: true as const }
  }
  if (cobranca.status === "RECEBIDA") {
    return { ok: false as const, motivo: "Uma cobrança recebida não pode ser cancelada." }
  }

  const reservada = await db.cobrancaAsaas.updateMany({
    where: {
      id: cobranca.id,
      ativa: true,
      status: cobranca.status,
      atualizadoEm: cobranca.atualizadoEm,
    },
    data: { status: "CANCELANDO", ultimoErro: null },
  })
  if (reservada.count === 0) {
    return { ok: false as const, motivo: "A cobrança foi alterada por outra operação." }
  }

  try {
    const remota = await cancelarCobrancaRemotaPendente(cobranca, params.autorId)
    if (remota.estado === "RECEBIDA") {
      return { ok: false as const, motivo: "O pagamento já foi confirmado pelo Asaas." }
    }
    if (remota.estado === "TERMINAL") return { ok: true as const }

    const resultado = await db.$transaction(async (tx) => {
      await bloquearMensalidades(tx, [cobranca.mensalidadeId])
      const atual = await tx.cobrancaAsaas.findUnique({ where: { id: cobranca.id } })
      if (!atual) return { ok: false as const, motivo: "Cobrança Asaas não encontrada." }
      if (["CANCELADA", "ESTORNADA"].includes(atual.status)) return { ok: true as const }
      if (atual.status === "RECEBIDA") {
        return { ok: false as const, motivo: "O pagamento já foi confirmado pelo Asaas." }
      }
      if (atual.status !== "CANCELANDO") {
        return { ok: false as const, motivo: "A cobrança foi alterada por outra operação." }
      }
      await tx.cobrancaAsaas.update({
        where: { id: atual.id },
        data: {
          asaasPaymentId: atual.asaasPaymentId ?? remota.asaasPaymentId,
          status: "CANCELADA",
          ativa: false,
          statusAsaas: remota.estado === "CANCELADA" ? "DELETED" : atual.statusAsaas,
          pixCopiaECola: null,
          qrCodeExpiraEm: null,
          ultimoErro: null,
        },
      })
      await registrarLog(
        {
          autorId: params.autorId,
          acao: "PAGAMENTO",
          entidade: "CobrancaAsaas",
          entidadeId: atual.id,
          valorAntigo: { status: cobranca.status, ativa: true },
          valorNovo: { status: "CANCELADA", ativa: false },
          justificativa:
            opcoes.justificativa ?? "Cobrança cancelada antes de uma alteração financeira manual.",
        },
        tx,
      )
      return { ok: true as const }
    })
    return resultado
  } catch (erro) {
    const motivo = mensagemErroAsaasSegura(erro)
    await db.cobrancaAsaas.updateMany({
      where: { id: cobranca.id, status: "CANCELANDO" },
      data: { status: "ERRO", ultimoErro: motivo },
    })
    return { ok: false as const, motivo }
  }
}

export function cancelarCobrancaAsaasPendente(params: { cobrancaId: string; autorId: string }) {
  return cancelarCobrancaAsaasOperacional(params, {
    permitirVinculadaAoPixAutomatico: false,
  })
}

export function cancelarCobrancaAsaasAntesDeBaixaManual(params: {
  cobrancaId: string
  autorId: string | null
}) {
  return cancelarCobrancaAsaasOperacional(params, {
    permitirVinculadaAoPixAutomatico: true,
  })
}

export async function cancelarPixAutomatico(params: { alunoId: string; autorId: string | null }) {
  const contrato = await db.contratoPixAutomatico.findFirst({
    where: {
      alunoId: params.alunoId,
      status: { in: ["CRIANDO", "PENDENTE_AUTORIZACAO", "ATIVO", "CANCELANDO", "ERRO"] },
    },
    include: {
      aluno: { include: { clienteAsaas: true } },
      cobrancas: {
        where: { ativa: true },
        select: selecaoCobrancaOperacional,
      },
      mensalidades: { select: { id: true } },
    },
    orderBy: { criadoEm: "desc" },
  })
  if (!contrato) {
    return { ok: false as const, motivo: "Nenhum PIX Automático em andamento foi encontrado." }
  }

  const reservada = await db.contratoPixAutomatico.updateMany({
    where: { id: contrato.id, status: contrato.status, atualizadoEm: contrato.atualizadoEm },
    data: { status: "CANCELANDO", ultimoErro: null },
  })
  if (reservada.count === 0) {
    return { ok: false as const, motivo: "A autorização foi alterada por outra operação." }
  }

  try {
    const customerId = contrato.aluno.clienteAsaas?.asaasCustomerId
    let autorizacao: AutorizacaoPixAutomaticoAsaas | null = null
    if (contrato.asaasAuthorizationId) {
      autorizacao = await obterAutorizacaoPixAutomaticoAsaas(contrato.asaasAuthorizationId)
    } else if (customerId) {
      const contractId = `ecvo-${contrato.id}`.slice(0, 35)
      autorizacao =
        (await listarAutorizacoesPixAutomaticoAsaas({ customerId, limit: 100 })).data.find(
          (item) => item.contractId === contractId,
        ) ?? null
    }

    if (autorizacao) {
      if (
        !customerId ||
        autorizacao.customerId !== customerId ||
        autorizacao.contractId !== `ecvo-${contrato.id}`.slice(0, 35) ||
        autorizacao.frequency !== "MONTHLY" ||
        autorizacao.paymentCreationMode !== "MANUAL" ||
        autorizacao.retryPolicy !== "NOT_ALLOWED" ||
        Number(autorizacao.value) !== Number(contrato.valor) ||
        autorizacao.startDate !== dataAsaas(contrato.inicio) ||
        autorizacao.finishDate !== dataAsaas(contrato.fim)
      ) {
        throw new Error("A autorização consultada no Asaas diverge do contrato local.")
      }
      if (["CREATED", "ACTIVE"].includes(autorizacao.status)) {
        const cancelada = await cancelarAutorizacaoPixAutomaticoAsaas(autorizacao.id)
        if (cancelada.id !== autorizacao.id || cancelada.status !== "CANCELLED") {
          throw new Error("O Asaas não confirmou o cancelamento da autorização.")
        }
      }
    }

    for (const cobranca of contrato.cobrancas) {
      const resultado = await cancelarCobrancaRemotaPendente(cobranca, params.autorId)
      if (resultado.estado === "RECEBIDA" || resultado.estado === "TERMINAL") continue
    }

    return db.$transaction(async (tx) => {
      await bloquearMensalidades(
        tx,
        contrato.mensalidades.map((mensalidade) => mensalidade.id),
      )
      const atual = await tx.contratoPixAutomatico.findUnique({ where: { id: contrato.id } })
      if (!atual) {
        return { ok: false as const, motivo: "Contrato PIX Automático não encontrado." }
      }
      await tx.cobrancaAsaas.updateMany({
        where: {
          contratoPixAutomaticoId: contrato.id,
          status: { notIn: ["RECEBIDA", "ESTORNADA"] },
        },
        data: {
          status: "CANCELADA",
          ativa: false,
          pixCopiaECola: null,
          qrCodeExpiraEm: null,
          ultimoErro: null,
        },
      })
      if (atual.status !== "CANCELADO") {
        await tx.contratoPixAutomatico.update({
          where: { id: contrato.id },
          data: {
            asaasAuthorizationId: atual.asaasAuthorizationId ?? autorizacao?.id,
            status: "CANCELADO",
            pixCopiaECola: null,
            qrCodeExpiraEm: null,
            ultimoErro: null,
          },
        })
        await registrarLog(
          {
            autorId: params.autorId,
            acao: "PAGAMENTO",
            entidade: "ContratoPixAutomatico",
            entidadeId: contrato.id,
            valorAntigo: { status: contrato.status },
            valorNovo: { status: "CANCELADO", tipoCobrancaPix: "MENSAL" },
            justificativa: "PIX Automático cancelado pelo usuário.",
          },
          tx,
        )
      }
      await voltarAlunoParaPixMensalAposContrato(tx, { id: contrato.id, alunoId: params.alunoId })
      return { ok: true as const }
    })
  } catch (erro) {
    const motivo = mensagemErroAsaasSegura(erro)
    await db.contratoPixAutomatico.updateMany({
      where: { id: contrato.id, status: "CANCELANDO" },
      data: { status: "ERRO", ultimoErro: motivo },
    })
    return { ok: false as const, motivo }
  }
}

async function bloquearWebhookComSplitInesperadoDaContingencia(
  tx: Prisma.TransactionClient,
  webhook: WebhookAsaas,
) {
  const informaSplit =
    webhook.event.startsWith("PAYMENT_SPLIT_") || (webhook.payment?.split?.length ?? 0) > 0
  if (!informaSplit || !webhook.payment) return false

  const referencias = [
    webhook.payment.id ? { asaasPaymentId: webhook.payment.id } : null,
    webhook.payment.externalReference
      ? { externalReference: webhook.payment.externalReference }
      : null,
  ].filter((item): item is NonNullable<typeof item> => Boolean(item))
  if (referencias.length === 0) return false

  let identificada = await tx.cobrancaAsaas.findFirst({
    where: { OR: referencias },
    select: { id: true, mensalidadeId: true },
  })
  if (!identificada) {
    const referenciasSplit = (webhook.payment.split ?? [])
      .map((split) => split.externalReference)
      .filter((referencia): referencia is string => Boolean(referencia))
    if (referenciasSplit.length > 0) {
      const split = await tx.splitPagamentoAsaas.findFirst({
        where: {
          externalReference: { in: referenciasSplit },
          motivo: MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
          cobrancaAsaasId: { not: null },
        },
        select: {
          cobrancaAsaas: { select: { id: true, mensalidadeId: true } },
        },
      })
      identificada = split?.cobrancaAsaas ?? null
    }
  }
  if (!identificada) return false

  await bloquearMensalidades(tx, [identificada.mensalidadeId])
  const cobranca = await tx.cobrancaAsaas.findUnique({
    where: { id: identificada.id },
    include: { splits: { orderBy: { criadoEm: "asc" } } },
  })
  if (
    !cobranca ||
    !(cobranca.splits ?? []).some((split) => split.motivo === MOTIVO_CONTINGENCIA_SPLIT_ASAAS)
  ) {
    return false
  }

  const atualizada = await tx.cobrancaAsaas.update({
    where: { id: cobranca.id },
    data: {
      asaasPaymentId: cobranca.asaasPaymentId ?? webhook.payment.id,
      status: "ERRO",
      ativa: false,
      statusAsaas: webhook.payment.status ?? cobranca.statusAsaas,
      pixCopiaECola: null,
      qrCodeExpiraEm: null,
      ultimoEventoAsaas: webhook.event,
      ultimoErro: ERRO_SPLIT_INESPERADO_CONTINGENCIA,
    },
  })
  await registrarLog(
    {
      autorId: null,
      acao: "PAGAMENTO",
      entidade: "CobrancaAsaas",
      entidadeId: cobranca.id,
      valorAntigo: { status: cobranca.status, asaasPaymentId: cobranca.asaasPaymentId },
      valorNovo: {
        status: atualizada.status,
        asaasPaymentId: atualizada.asaasPaymentId,
        motivo: ERRO_SPLIT_INESPERADO_CONTINGENCIA,
      },
      justificativa: `Evento Asaas ${webhook.id}.`,
    },
    tx,
  )
  return true
}

async function aplicarWebhookAsaas(webhook: WebhookAsaas, autorizacaoDoEvento?: string | null) {
  const authorizationId = idAutorizacaoDoWebhook(webhook)
  const paymentInstructionId = idPagamentoInstrucaoDoWebhook(webhook)
  const notificacoesParaEnviar: Parameters<typeof enviarPushParaNotificacoes>[0] = []
  const resultado = await db.$transaction(async (tx) => {
    const inserido = await tx.eventoWebhookAsaas.createMany({
      data: {
        asaasEventId: webhook.id,
        evento: webhook.event,
        asaasPaymentId: webhook.payment?.id ?? paymentInstructionId,
        asaasAuthorizationId: authorizationId,
      },
      skipDuplicates: true,
    })
    if (inserido.count === 0) return { ok: true as const, duplicado: true }

    if (webhook.account && webhook.accountStatus) {
      const aplicada = await aplicarStatusContaAsaasDoWebhook(tx, {
        accountId: webhook.account.id,
        general: webhook.accountStatus.general,
        evento: webhook.event,
      })
      if (!aplicada) {
        await tx.eventoWebhookAsaas.delete({ where: { asaasEventId: webhook.id } })
        return {
          ok: false as const,
          duplicado: false,
          motivo: "A conta ainda não foi materializada localmente; o evento deve ser reenviado.",
        }
      }
      return { ok: true as const, duplicado: false }
    }

    if (await bloquearWebhookComSplitInesperadoDaContingencia(tx, webhook)) {
      return { ok: true as const, duplicado: false }
    }

    if (webhook.event.startsWith("PAYMENT_SPLIT_")) {
      const atualizados = await reconciliarSplitsWebhook(tx, {
        evento: webhook.event,
        splitId: webhook.additionalInfo?.splitId,
        splits: webhook.payment?.split,
        asaasPaymentId: webhook.payment?.id,
      })
      if (
        atualizados.length === 0 &&
        (webhook.additionalInfo?.splitId ||
          referenciaPagamentoEcvo(webhook.payment?.externalReference))
      ) {
        await tx.eventoWebhookAsaas.delete({ where: { asaasEventId: webhook.id } })
        return {
          ok: false as const,
          duplicado: false,
          motivo: "O split ainda não foi materializado localmente; o evento deve ser reenviado.",
        }
      }
      return { ok: true as const, duplicado: false }
    }

    let contratoIdAfetado: string | null = null
    const statusPagamento = statusCobrancaPorEvento(webhook.event)

    if (webhook.payment?.split) {
      await reconciliarSplitsWebhook(tx, {
        evento: webhook.event,
        splits: webhook.payment.split,
        asaasPaymentId: webhook.payment.id,
      })
    }

    if (webhook.payment && statusPagamento) {
      const reativacao = await aplicarPagamentoCobrancaReativacao(tx, webhook)
      if (reativacao) {
        if (!reativacao.ok) {
          await tx.eventoWebhookAsaas.delete({ where: { asaasEventId: webhook.id } })
          return { ok: false as const, duplicado: false, motivo: reativacao.motivo }
        }
        return { ok: true as const, duplicado: false }
      }
      const matriculaIdentificada = await tx.cobrancaMatriculaAsaas.findFirst({
        where: {
          OR: [
            { asaasPaymentId: webhook.payment.id },
            ...(webhook.payment.externalReference
              ? [{ externalReference: webhook.payment.externalReference }]
              : []),
          ],
        },
        select: { id: true },
      })
      if (matriculaIdentificada) {
        await tx.$queryRaw`SELECT "id" FROM "CobrancaMatriculaAsaas" WHERE "id" = ${matriculaIdentificada.id} FOR UPDATE`
        const cobrancaMatricula = await tx.cobrancaMatriculaAsaas.findUnique({
          where: { id: matriculaIdentificada.id },
          select: {
            id: true,
            solicitacaoId: true,
            acessoAulaAvulsaId: true,
            mensalidadeId: true,
            status: true,
            asaasPaymentId: true,
            asaasCustomerId: true,
            externalReference: true,
            finalidade: true,
            valor: true,
            taxaAsaas: true,
            estornoParcialPendenteEm: true,
            vencimentoAsaas: true,
          },
        })
        // Uma cobrança de matrícula cancelada pode já ter sido vinculada à mensalidade.
        // Seu vencimento remoto ainda precisa ser consumido sem desfazer a conciliação local.
        if (
          cobrancaMatricula &&
          (!cobrancaMatricula.mensalidadeId ||
            (cobrancaMatricula.status === "CANCELADA" && webhook.event === "PAYMENT_OVERDUE"))
        ) {
          const resultado = await aplicarWebhookPagamentoMatricula(tx, cobrancaMatricula, webhook)
          if (resultado.ok && "notificacoes" in resultado && resultado.notificacoes) {
            notificacoesParaEnviar.push(...resultado.notificacoes)
          }
          if (!resultado.ok) {
            await tx.eventoWebhookAsaas.delete({ where: { asaasEventId: webhook.id } })
          }
          return resultado
        }
      }

      const cobranca = await localizarCobrancaWebhook(tx, webhook.payment)
      if (cobranca) {
        await bloquearMensalidades(tx, [cobranca.mensalidadeId])
        const estadoAtual = await tx.cobrancaAsaas.findUnique({
          where: { id: cobranca.id },
          select: { ativa: true, status: true },
        })
        if (!estadoAtual) return { ok: true as const, duplicado: false }

        const agendamentoPix =
          statusPagamento === "RECEBIDA" || statusPagamento === "ESTORNADA"
            ? { tx, autorizacaoDoEvento }
            : undefined
        const divergencia = await divergenciaPagamentoWebhook(
          cobranca,
          webhook.payment,
          agendamentoPix,
        )
        if (divergencia) {
          const statusDivergente = ["RECEBIDA", "ESTORNADA"].includes(estadoAtual.status)
            ? estadoAtual.status
            : "ERRO"
          await tx.cobrancaAsaas.update({
            where: { id: cobranca.id },
            data: {
              status: statusDivergente,
              ultimoErro: divergencia,
              ultimoEventoAsaas: webhook.event,
            },
          })
          if (statusDivergente === estadoAtual.status) {
            await registrarLog(
              {
                autorId: null,
                acao: "PAGAMENTO",
                entidade: "CobrancaAsaas",
                entidadeId: cobranca.id,
                valorAntigo: { status: estadoAtual.status },
                valorNovo: { status: statusDivergente, evento: webhook.event, divergencia },
                justificativa: `Evento Asaas ${webhook.id} divergente, sem regredir estado terminal.`,
              },
              tx,
            )
          } else {
            await auditarEstadoCobranca(tx, {
              cobrancaId: cobranca.id,
              statusAntigo: estadoAtual.status,
              statusNovo: statusDivergente,
              webhook,
            })
          }
          await tx.eventoWebhookAsaas.delete({ where: { asaasEventId: webhook.id } })
          return { ok: false as const, duplicado: false, motivo: divergencia }
        }
        const statusAplicado = proximoStatusCobrancaAsaas(estadoAtual.status, statusPagamento)
        const outraRecebida =
          statusAplicado === "RECEBIDA"
            ? await tx.cobrancaAsaas.findFirst({
                where: {
                  mensalidadeId: cobranca.mensalidadeId,
                  id: { not: cobranca.id },
                  status: "RECEBIDA",
                },
                select: { id: true },
              })
            : null
        const outraAtiva = await tx.cobrancaAsaas.findFirst({
          where: {
            mensalidadeId: cobranca.mensalidadeId,
            id: { not: cobranca.id },
            ativa: true,
          },
          select: { id: true, status: true },
        })
        const mensalidadeQuitada =
          statusAplicado === "RECEBIDA"
            ? await tx.mensalidade.findUnique({
                where: { id: cobranca.mensalidadeId },
                select: { cobrancaQuitacaoAsaasId: true },
              })
            : null
        const estaEleitaComoQuitacao =
          statusAplicado === "RECEBIDA" &&
          (mensalidadeQuitada?.cobrancaQuitacaoAsaasId === cobranca.id ||
            (!mensalidadeQuitada?.cobrancaQuitacaoAsaasId && !outraRecebida))
        if (estaEleitaComoQuitacao && outraAtiva) {
          await tx.cobrancaAsaas.update({
            where: { id: outraAtiva.id },
            data: {
              ativa: false,
              ultimoErro: "Outra tentativa foi recebida; concilie a cobrança remota substituída.",
            },
          })
          const gestores = await tx.usuario.findMany({
            where: { papel: "GESTOR", ativo: true },
            select: { id: true },
          })
          if (gestores.length > 0) {
            await tx.notificacao.createMany({
              data: gestores.map((gestor) => ({
                usuarioId: gestor.id,
                tipo: "FINANCEIRO" as const,
                titulo: "Tentativa Asaas substituída após pagamento",
                mensagem: "Uma tentativa anterior foi paga; revise a cobrança remota mais recente.",
              })),
            })
          }
        }
        const ativa =
          statusAplicado === "RECEBIDA"
            ? estaEleitaComoQuitacao
            : !["CANCELADA", "ESTORNADA"].includes(statusAplicado) && !outraAtiva
        const recebidaEmAsaas =
          statusAplicado === "RECEBIDA"
            ? (interpretarDataAsaas(webhook.payment.paymentDate ?? webhook.dateCreated) ??
              new Date())
            : undefined
        await tx.cobrancaAsaas.update({
          where: { id: cobranca.id },
          data: {
            asaasPaymentId: webhook.payment.id,
            status: statusAplicado,
            taxaAsaas:
              statusAplicado === "RECEBIDA"
                ? (cobranca.taxaAsaas ??
                  calcularTaxaAsaas(
                    Number(
                      cobranca.valorCobrado ?? webhook.payment.value ?? cobranca.mensalidade.valor,
                    ),
                  ))
                : undefined,
            ativa,
            recebidaEmAsaas,
            statusAsaas:
              webhook.event === "PAYMENT_DELETED" ? "DELETED" : (webhook.payment.status ?? null),
            ultimoEventoAsaas: webhook.event,
            ultimoErro: null,
          },
        })
        await auditarEstadoCobranca(tx, {
          cobrancaId: cobranca.id,
          statusAntigo: estadoAtual.status,
          statusNovo: statusAplicado,
          webhook,
        })
        contratoIdAfetado = cobranca.contratoPixAutomaticoId
        if (webhook.event === "PAYMENT_RECEIVED" || webhook.event === "PAYMENT_CONFIRMED") {
          await baixarMensalidadePeloAsaas(tx, cobranca, webhook)
        }
        if (webhook.event === "PAYMENT_REFUNDED") {
          await estornarMensalidadePeloAsaas(tx, cobranca, webhook)
          await cancelarContratoPorEstornoInicial(tx, cobranca, webhook)
        }
        if (webhook.event === "PAYMENT_PARTIALLY_REFUNDED") {
          await tx.cobrancaAsaas.update({
            where: { id: cobranca.id },
            data: {
              ativa: false,
              estornoParcialPendenteEm: new Date(),
              ultimoErro: "Estorno parcial recebido; conciliação manual necessária.",
            },
          })
          await conciliarEstornoParcialPeloAsaas(tx, cobranca, webhook)
        }
      } else {
        const clienteLocal = webhook.payment.customer
          ? await tx.clienteAsaas.findUnique({
              where: { asaasCustomerId: webhook.payment.customer },
              select: { id: true },
            })
          : null
        // As intenções ECVO reservam uma referência antes da criação remota.
        // O mesmo cliente também pode ter cobranças criadas manualmente no Asaas;
        // reconhecer o cliente, sozinho, não identifica uma intenção do sistema.
        if (
          referenciaPagamentoEcvo(webhook.payment.externalReference) ||
          webhook.payment.pixAutomaticAuthorizationId
        ) {
          await tx.eventoWebhookAsaas.delete({ where: { asaasEventId: webhook.id } })
          return {
            ok: false as const,
            duplicado: false as const,
            motivo: "A cobrança ainda não foi vinculada à intenção local.",
          }
        }
        await registrarLog(
          {
            autorId: null,
            acao: "PAGAMENTO",
            entidade: "EventoWebhookAsaas",
            entidadeId: webhook.id,
            valorNovo: {
              asaasPaymentId: webhook.payment.id,
              asaasCustomerId: webhook.payment.customer ?? null,
              clienteAsaasId: clienteLocal?.id ?? null,
              externalReference: webhook.payment.externalReference ?? null,
              evento: webhook.event,
              statusAsaas: webhook.payment.status ?? null,
              resultado: "COBRANCA_NAO_GERENCIADA",
            },
            justificativa:
              "Cobrança sem vínculo ou referência ECVO; evento consumido sem baixa financeira local.",
          },
          tx,
        )
      }
    }

    if (!webhook.payment && paymentInstructionId) {
      const cobranca = await tx.cobrancaAsaas.findUnique({
        where: { asaasPaymentId: paymentInstructionId },
        select: {
          id: true,
          contratoPixAutomaticoId: true,
          status: true,
          mensalidade: {
            select: {
              competencia: true,
              aluno: { select: { usuarioId: true } },
            },
          },
        },
      })
      const status = statusCobrancaPorInstrucao(webhook.event)
      if (cobranca && status) {
        const statusAplicado = proximoStatusCobrancaAsaas(cobranca.status, status)
        await tx.cobrancaAsaas.update({
          where: { id: cobranca.id },
          data: {
            status: statusAplicado,
            statusAsaas: webhook.paymentInstruction?.status ?? null,
            ultimoEventoAsaas: webhook.event,
          },
        })
        await auditarEstadoCobranca(tx, {
          cobrancaId: cobranca.id,
          statusAntigo: cobranca.status,
          statusNovo: statusAplicado,
          webhook,
        })
        if (statusAplicado === "RECUSADA" || statusAplicado === "CANCELADA") {
          await tx.notificacao.create({
            data: {
              usuarioId: cobranca.mensalidade.aluno.usuarioId,
              tipo: "FINANCEIRO",
              titulo: "Cobrança PIX requer atenção",
              mensagem: `${cobranca.mensalidade.competencia}: o débito automático não foi concluído. Acesse o financeiro para pagar via PIX.`,
            },
          })
        }
        contratoIdAfetado = cobranca.contratoPixAutomaticoId
      }
    }

    if (authorizationId) {
      const status = statusContratoPorEvento(webhook.event)
      if (status) {
        const contrato = await tx.contratoPixAutomatico.findUnique({
          where: { asaasAuthorizationId: authorizationId },
          include: {
            mensalidades: {
              where: { numeroCicloPix: 1 },
              include: {
                cobrancasAsaas: {
                  where: { tipo: "PIX_AUTOMATICO_INICIAL" },
                  orderBy: { geracao: "desc" },
                  take: 1,
                },
              },
            },
          },
        })
        if (contrato) {
          const statusAplicado = proximoStatusContratoPixAutomatico(contrato.status, status)
          await tx.contratoPixAutomatico.update({
            where: { id: contrato.id },
            data: { status: statusAplicado, ultimoErro: null },
          })
          if (statusAplicado !== contrato.status) {
            await registrarLog(
              {
                autorId: null,
                acao: "PAGAMENTO",
                entidade: "ContratoPixAutomatico",
                entidadeId: contrato.id,
                valorAntigo: { status: contrato.status },
                valorNovo: { status: statusAplicado, evento: webhook.event },
                justificativa: `Evento Asaas ${webhook.id}.`,
              },
              tx,
            )
          }
          contratoIdAfetado = contrato.id
          const primeira = contrato.mensalidades[0]
          const cobrancaInicial = primeira?.cobrancasAsaas[0]
          if (statusAplicado === "ATIVO" && cobrancaInicial) {
            const cobranca = {
              id: cobrancaInicial.id,
              mensalidadeId: primeira.id,
              externalReference: cobrancaInicial.externalReference,
              valorCobrado: cobrancaInicial.valorCobrado,
            }
            const statusCobrancaAplicado = proximoStatusCobrancaAsaas(
              cobrancaInicial.status,
              "RECEBIDA",
            )
            await tx.cobrancaAsaas.update({
              where: { id: cobranca.id },
              data: {
                asaasPaymentId: webhook.payment?.id ?? undefined,
                status: statusCobrancaAplicado,
                taxaAsaas:
                  statusCobrancaAplicado === "RECEBIDA"
                    ? (cobrancaInicial.taxaAsaas ??
                      calcularTaxaAsaas(
                        Number(cobrancaInicial.valorCobrado ?? primeira?.valor ?? 0),
                      ))
                    : undefined,
                ativa: true,
                recebidaEmAsaas:
                  interpretarDataAsaas(webhook.payment?.paymentDate ?? webhook.dateCreated) ??
                  new Date(),
                ultimoEventoAsaas: webhook.event,
                ultimoErro: null,
              },
            })
            await auditarEstadoCobranca(tx, {
              cobrancaId: cobranca.id,
              statusAntigo: cobrancaInicial.status,
              statusNovo: statusCobrancaAplicado,
              webhook,
            })
            await baixarMensalidadePeloAsaas(tx, cobranca, webhook)
          }
          if (statusAplicado === "ATIVO") {
            await tx.aluno.update({
              where: { id: contrato.alunoId },
              data: { tipoCobrancaPix: tipoPixAutomaticoDoContrato(contrato.totalCiclos) },
            })
          }
          if (["CANCELADO", "RECUSADO", "EXPIRADO"].includes(statusAplicado)) {
            await voltarAlunoParaPixMensalAposContrato(tx, contrato)
            if (cobrancaInicial && cobrancaInicial.status !== "RECEBIDA") {
              const statusInicial = statusAplicado === "RECUSADO" ? "RECUSADA" : "CANCELADA"
              await tx.cobrancaAsaas.update({
                where: { id: cobrancaInicial.id },
                data: {
                  ativa: false,
                  status: statusInicial,
                  ultimoEventoAsaas: webhook.event,
                  ultimoErro: null,
                },
              })
              await auditarEstadoCobranca(tx, {
                cobrancaId: cobrancaInicial.id,
                statusAntigo: cobrancaInicial.status,
                statusNovo: statusInicial,
                webhook,
              })
            }
            await tx.cobrancaAsaas.updateMany({
              where: {
                contratoPixAutomaticoId: contrato.id,
                ...(cobrancaInicial ? { id: { not: cobrancaInicial.id } } : {}),
                status: { notIn: ["RECEBIDA", "ESTORNADA"] },
              },
              data: {
                ativa: false,
                status: "CANCELADA",
                pixCopiaECola: null,
                qrCodeExpiraEm: null,
                ultimoErro: null,
              },
            })
          } else if (statusAplicado !== "ATIVO" && cobrancaInicial) {
            await tx.cobrancaAsaas.updateMany({
              where: {
                id: cobrancaInicial.id,
                ultimoErro: ERRO_COBRANCA_AUSENTE_ASAAS,
              },
              data: { ultimoErro: null },
            })
          }
        }
      }
    }

    if (contratoIdAfetado) {
      const anterior = await tx.contratoPixAutomatico.findUniqueOrThrow({
        where: { id: contratoIdAfetado },
        select: { status: true, totalCiclos: true },
      })
      tipoPixAutomaticoDoContrato(anterior.totalCiclos)
      const competenciasRecebidas = await tx.cobrancaAsaas.groupBy({
        by: ["mensalidadeId"],
        where: {
          contratoPixAutomaticoId: contratoIdAfetado,
          status: "RECEBIDA",
          mensalidade: {
            status: "PAGA",
            contratoPixAutomaticoId: contratoIdAfetado,
            numeroCicloPix: { gte: 1, lte: anterior.totalCiclos },
          },
        },
      })
      if (
        competenciasRecebidas.length === anterior.totalCiclos &&
        anterior.status !== "CONCLUIDO"
      ) {
        const contrato = await tx.contratoPixAutomatico.update({
          where: { id: contratoIdAfetado },
          data: { status: "CONCLUIDO" },
        })
        await voltarAlunoParaPixMensalAposContrato(tx, contrato)
        await registrarLog(
          {
            autorId: null,
            acao: "PAGAMENTO",
            entidade: "ContratoPixAutomatico",
            entidadeId: contrato.id,
            valorAntigo: { status: anterior.status },
            valorNovo: { status: "CONCLUIDO", evento: webhook.event },
            justificativa: `${anterior.totalCiclos} mensalidades recebidas e quitadas pelo Asaas.`,
          },
          tx,
        )
      } else if (
        webhook.event === "PAYMENT_REFUNDED" ||
        webhook.event === "PAYMENT_PARTIALLY_REFUNDED"
      ) {
        const alterado = await tx.contratoPixAutomatico.updateMany({
          where: { id: contratoIdAfetado, status: "CONCLUIDO" },
          data: { status: "ERRO", ultimoErro: "Pagamento do ciclo estornado no Asaas." },
        })
        if (alterado.count > 0) {
          await registrarLog(
            {
              autorId: null,
              acao: "PAGAMENTO",
              entidade: "ContratoPixAutomatico",
              entidadeId: contratoIdAfetado,
              valorAntigo: { status: "CONCLUIDO" },
              valorNovo: { status: "ERRO", evento: webhook.event },
              justificativa: "Estorno posterior à conclusão do ciclo.",
            },
            tx,
          )
        }
      }
    }

    return { ok: true as const, duplicado: false }
  })
  if (resultado.ok && notificacoesParaEnviar.length > 0) {
    await enviarPushParaNotificacoes(notificacoesParaEnviar)
  }
  return resultado
}

async function cancelarAutorizacaoRemotaSeEstornoInicial(remota: CobrancaRemotaAsaas) {
  if (remota.status !== "REFUNDED") return

  const select = {
    mensalidade: { select: { vencimento: true } },
    contratoPixAutomatico: {
      select: {
        id: true,
        asaasAuthorizationId: true,
        asaasConciliationId: true,
        aluno: { select: { clienteAsaas: { select: { asaasCustomerId: true } } } },
      },
    },
  } satisfies Prisma.CobrancaAsaasSelect
  let cobranca = await db.cobrancaAsaas.findFirst({
    where: {
      tipo: "PIX_AUTOMATICO_INICIAL",
      OR: [
        { asaasPaymentId: remota.id },
        ...(remota.externalReference ? [{ externalReference: remota.externalReference }] : []),
      ],
    },
    select,
  })
  if (!cobranca && remota.conciliationIdentifier) {
    const candidata = await db.cobrancaAsaas.findFirst({
      where: {
        tipo: "PIX_AUTOMATICO_INICIAL",
        asaasPaymentId: null,
        contratoPixAutomatico: {
          asaasConciliationId: remota.conciliationIdentifier,
        },
      },
      select,
    })
    cobranca = candidata
  }
  const contrato = cobranca?.contratoPixAutomatico
  const authorizationId = contrato?.asaasAuthorizationId
  const customerId = contrato?.aluno.clienteAsaas?.asaasCustomerId
  if (!contrato || !authorizationId || !customerId) return
  if (
    remota.conciliationIdentifier &&
    remota.conciliationIdentifier !== contrato.asaasConciliationId
  ) {
    throw new Error("O pagamento inicial estornado diverge da conciliação local.")
  }
  if (remota.customer !== customerId) {
    throw new Error("O pagamento inicial estornado diverge do cliente local.")
  }
  if (
    remota.pixAutomaticAuthorizationId &&
    remota.pixAutomaticAuthorizationId !== authorizationId
  ) {
    throw new Error("O pagamento inicial estornado diverge da autorização local.")
  }

  const autorizacao = await obterAutorizacaoPixAutomaticoAsaas(authorizationId)
  if (
    autorizacao.customerId !== customerId ||
    autorizacao.contractId !== `ecvo-${contrato.id}`.slice(0, 35)
  ) {
    throw new Error("A autorização a cancelar diverge do contrato local.")
  }
  if (autorizacao.status === "ACTIVE") {
    await cancelarAutorizacaoPixAutomaticoAsaas(authorizationId)
  }
}

export async function processarWebhookAsaas(webhook: WebhookAsaas) {
  if (webhook.event === "PAYMENT_DELETED" && webhook.payment) {
    // Depois da exclusão, o recurso remoto pode não estar mais consultável. O evento autenticado
    // ainda é validado por ID, cliente, referência, valor, vencimento e meio de pagamento locais.
    return aplicarWebhookAsaas(webhook)
  }

  if (webhook.payment && statusCobrancaPorEvento(webhook.event)) {
    const remota = await obterCobrancaAsaas(webhook.payment.id)
    const eventoAtual = eventoPagamentoParaStatusAsaas(remota.status)
    if (!eventoAtual) {
      throw new Error("A cobrança consultada no Asaas não está em um estado conciliável.")
    }
    await cancelarAutorizacaoRemotaSeEstornoInicial(remota)
    const webhookConsultado: WebhookAsaas = {
      ...webhook,
      event: eventoAtual,
      payment: {
        id: remota.id,
        customer: remota.customer,
        billingType: remota.billingType,
        externalReference: remota.externalReference,
        status: remota.status,
        value: remota.value,
        refundedValue: remota.refundedValue,
        dueDate: remota.dueDate,
        paymentDate: remota.paymentDate,
        conciliationIdentifier: remota.conciliationIdentifier,
        pixAutomaticAuthorizationId: remota.pixAutomaticAuthorizationId,
        split: remota.split,
      },
    }
    return aplicarWebhookAsaas(webhookConsultado, webhook.payment.pixAutomaticAuthorizationId)
  }

  const authorizationId = idAutorizacaoDoWebhook(webhook)
  if (authorizationId && statusContratoPorEvento(webhook.event)) {
    const contrato = await db.contratoPixAutomatico.findUnique({
      where: { asaasAuthorizationId: authorizationId },
      include: { aluno: { include: { clienteAsaas: true } } },
    })
    if (!contrato) {
      const remota = await obterAutorizacaoPixAutomaticoAsaas(authorizationId)
      if (!remota.contractId.startsWith("ecvo-")) return aplicarWebhookAsaas(webhook)
      return {
        ok: false as const,
        duplicado: false as const,
        motivo: "A autorização ainda não foi vinculada ao contrato local.",
      }
    }

    const remota = await obterAutorizacaoPixAutomaticoAsaas(authorizationId)
    const customerId = contrato.aluno.clienteAsaas?.asaasCustomerId
    if (
      !customerId ||
      remota.customerId !== customerId ||
      remota.contractId !== `ecvo-${contrato.id}`.slice(0, 35) ||
      remota.frequency !== "MONTHLY" ||
      remota.paymentCreationMode !== "MANUAL" ||
      remota.retryPolicy !== "NOT_ALLOWED" ||
      Number(remota.value) !== Number(contrato.valor) ||
      remota.startDate !== dataAsaas(contrato.inicio) ||
      remota.finishDate !== dataAsaas(contrato.fim)
    ) {
      throw new Error("A autorização consultada no Asaas diverge do contrato local.")
    }
    return aplicarWebhookAsaas({
      ...webhook,
      event: EVENTO_AUTORIZACAO_POR_STATUS[remota.status],
      authorization: { id: remota.id },
    })
  }

  const paymentInstructionId = idPagamentoInstrucaoDoWebhook(webhook)
  if (paymentInstructionId && statusCobrancaPorInstrucao(webhook.event)) {
    const cobranca = await db.cobrancaAsaas.findUnique({
      where: { asaasPaymentId: paymentInstructionId },
      select: { id: true },
    })
    if (!cobranca) {
      const authorizationId = idAutorizacaoDoWebhook(webhook)
      const contrato = authorizationId
        ? await db.contratoPixAutomatico.findUnique({
            where: { asaasAuthorizationId: authorizationId },
            select: { id: true },
          })
        : null
      const remota =
        authorizationId && !contrato
          ? await obterAutorizacaoPixAutomaticoAsaas(authorizationId)
          : null
      if (!contrato && !remota?.contractId.startsWith("ecvo-")) {
        return aplicarWebhookAsaas(webhook)
      }
      return {
        ok: false as const,
        duplicado: false as const,
        motivo: "A instrução ainda não foi vinculada à cobrança local.",
      }
    }
  }

  return aplicarWebhookAsaas(webhook)
}

function statusContratoPorEvento(evento: string): StatusContratoPixAutomatico | null {
  const mapa: Record<string, StatusContratoPixAutomatico> = {
    PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CREATED: "PENDENTE_AUTORIZACAO",
    PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED: "ATIVO",
    PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED: "CANCELADO",
    PIX_AUTOMATIC_RECURRING_AUTHORIZATION_REFUSED: "RECUSADO",
    PIX_AUTOMATIC_RECURRING_AUTHORIZATION_EXPIRED: "EXPIRADO",
  }
  return mapa[evento] ?? null
}
