import "server-only"
import { randomUUID } from "node:crypto"
import type { CobrancaReativacaoAsaas, Prisma, SplitPagamentoAsaas } from "@prisma/client"
import {
  type CobrancaAsaas as CobrancaRemotaAsaas,
  criarCobrancaAsaas,
  erroApiAsaasTemCodigo,
  excluirCobrancaAsaas,
  listarCobrancasAsaas,
  obterCobrancaAsaas,
  obterQrCodePixAsaas,
} from "@/lib/asaas/client"
import { interpretarDataAsaas } from "@/lib/asaas/datas"
import { eventoPagamentoParaStatusAsaas } from "@/lib/asaas/estado"
import { mensagemErroAsaasSegura } from "@/lib/asaas/seguranca"
import { db } from "@/lib/db"
import { garantirClienteAsaas, processarWebhookAsaas } from "@/lib/services/asaas.service"
import { registrarLog } from "@/lib/services/auditoria.service"
import { isencaoAtualDoTrancamento } from "@/lib/services/elegibilidade-reativacao.service"
import { montarRepasseSnapshotMensalidade } from "@/lib/services/financeiro.service"
import {
  MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
  payloadSplitAsaas,
  persistirSplitsRemotos,
  prepararSplitsPagamento,
} from "@/lib/services/split-asaas.service"
import { chaveCompetencia, dataCivilParaDate, formatarDataInput } from "@/lib/utils/datas"

const PREPARAR_EMISSAO = "PREPARAR_EMISSAO"
const EMITIR = "EMITIR"
const COBRANCA_ALTERADA = "A cobrança mudou durante o processamento; atualize a página."
const SPLIT_INESPERADO =
  "A cobrança de reativação em contingência recebeu um split; concilie com a gestão."

type ReservaEmissao = Pick<
  CobrancaReativacaoAsaas,
  "id" | "ativa" | "status" | "operacaoPendente" | "atualizadoEm"
>

function emissaoRecusadaPeloAsaas(erro: unknown) {
  if (!(erro instanceof Error) || erro.name !== "ErroApiAsaas") return false
  const status = Reflect.get(erro, "status")
  const codigos = Reflect.get(erro, "codes")
  return (status === 400 || status === 401) && Array.isArray(codigos) && codigos.length > 0
}

async function persistirSplitsReativacao(
  tx: Prisma.TransactionClient,
  locais: SplitPagamentoAsaas[],
  remota: Pick<CobrancaRemotaAsaas, "split">,
) {
  const splitsAutomaticos = locais.filter(
    (split) => split.motivo !== MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
  )
  if (splitsAutomaticos.length !== locais.length && remota.split?.length) {
    return { ok: false as const, motivo: SPLIT_INESPERADO }
  }
  return persistirSplitsRemotos(tx, splitsAutomaticos, remota)
}

async function registrarContingenciaSplitReativacao(params: {
  reserva: ReservaEmissao
  splitIds: string[]
  motivo: string
  autorId: string | null
}) {
  return db.$transaction(async (tx) => {
    const [reservaRenovada] = await tx.cobrancaReativacaoAsaas.updateManyAndReturn({
      where: { ...params.reserva, asaasPaymentId: null },
      data: { ultimoErro: params.motivo },
      select: { atualizadoEm: true },
    })
    if (!reservaRenovada) return null
    const atualizados = await tx.splitPagamentoAsaas.updateMany({
      where: {
        id: { in: params.splitIds },
        cobrancaReativacaoAsaasId: params.reserva.id,
        status: "PREPARADO",
        asaasSplitId: null,
        statusAsaas: null,
      },
      data: { status: "RECUSADO", motivo: MOTIVO_CONTINGENCIA_SPLIT_ASAAS },
    })
    if (atualizados.count !== params.splitIds.length) {
      throw new Error("O split mudou durante a contingência; concilie antes de cobrar.")
    }
    await registrarLog(
      {
        autorId: params.autorId,
        acao: "PAGAMENTO",
        entidade: "CobrancaReativacaoAsaas",
        entidadeId: params.reserva.id,
        valorAntigo: { splitAutomatico: "PREPARADO", quantidade: atualizados.count },
        valorNovo: {
          splitAutomatico: "RECUSADO",
          repasse: "CONCILIACAO_MANUAL",
          motivo: MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
        },
      },
      tx,
    )
    return reservaRenovada
  })
}

/** A cobrança é separada da mensalidade isenta e não altera sua competência nem status. */
export async function prepararCobrancaReativacaoAvulsa(params: {
  alunoId: string
  autorId: string | null
}) {
  const cliente = await garantirClienteAsaas(params.alunoId, params.autorId)
  if (!cliente.ok) return cliente
  const reserva = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${params.alunoId} FOR UPDATE`
    const aluno = await tx.aluno.findUnique({
      where: { id: params.alunoId },
      include: {
        plano: true,
        modalidadesPlano: {
          include: {
            modalidade: {
              select: {
                id: true,
                nome: true,
                valorRepasseProfessor: true,
                turmas: {
                  where: { ativa: true, professorId: { not: null } },
                  orderBy: { criadoEm: "asc" },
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
    if (aluno?.status !== "TRANCADO")
      return { ok: false as const, motivo: "A matrícula não está trancada." }
    const mensalidadeIsenta = await tx.mensalidade.findUnique({
      where: { alunoId_competencia: { alunoId: aluno.id, competencia: chaveCompetencia() } },
      select: { id: true, alunoId: true, status: true, atualizadoEm: true },
    })
    if (mensalidadeIsenta?.status !== "ISENTA")
      return {
        ok: false as const,
        motivo: "A mensalidade atual requer o fluxo normal de reativação.",
      }
    if (!(await isencaoAtualDoTrancamento(tx, mensalidadeIsenta)))
      return {
        ok: false as const,
        motivo: "A isenção deste mês requer revisão da gestão para reativação.",
      }
    if (
      await tx.operacaoIsencaoTrancamento.findFirst({
        where: { alunoId: aluno.id, status: { in: ["PENDENTE", "PROCESSANDO"] } },
        select: { id: true },
      })
    )
      return {
        ok: false as const,
        motivo: "A isenção ainda está sendo processada. Tente novamente em instantes.",
      }
    if (
      !aluno.plano?.ativo ||
      aluno.plano.periodicidade !== "MENSAL" ||
      Number(aluno.plano.valor) <= 0
    )
      return { ok: false as const, motivo: "O plano mensal não está disponível. Procure a gestão." }
    const modalidades = aluno.modalidadesPlano.filter((item) => !item.plataformaExterna)
    if (!modalidades.length)
      return {
        ok: false as const,
        motivo: "Nenhuma modalidade interna está vinculada. Procure a gestão.",
      }
    const existente = await tx.cobrancaReativacaoAsaas.findFirst({
      where: { alunoId: aluno.id, ativa: true },
      include: { splits: true },
    })
    const valorReativacao = aluno.plano.valorBase ?? aluno.plano.valor
    if (existente) {
      if (Number(existente.valor) !== Number(valorReativacao))
        return {
          ok: false as const,
          motivo: "A cobrança de reativação existente requer conciliação com a gestão.",
        }
      if (existente.status === "CANCELANDO" || existente.operacaoPendente === "CANCELAR")
        return { ok: false as const, motivo: "O cancelamento da cobrança está em processamento." }
      if (
        ["PENDENTE", "VENCIDA"].includes(existente.status) &&
        existente.asaasPaymentId &&
        existente.pixCopiaECola &&
        existente.qrCodeExpiraEm &&
        existente.qrCodeExpiraEm > new Date()
      )
        return {
          ok: true as const,
          proprietaria: false as const,
          cobranca: existente,
        }
      if (existente.status === "CRIANDO" && Date.now() - existente.atualizadoEm.getTime() < 120000)
        return {
          ok: false as const,
          motivo: "A cobrança está sendo processada. Tente novamente em instantes.",
        }
      const [retomada] = await tx.cobrancaReativacaoAsaas.updateManyAndReturn({
        where: {
          id: existente.id,
          ativa: true,
          status: existente.status,
          atualizadoEm: existente.atualizadoEm,
        },
        data: {
          status: "CRIANDO",
          operacaoPendente:
            existente.operacaoPendente === PREPARAR_EMISSAO ? PREPARAR_EMISSAO : EMITIR,
        },
        select: { status: true, operacaoPendente: true, atualizadoEm: true },
      })
      if (!retomada) return { ok: false as const, motivo: COBRANCA_ALTERADA }
      return {
        ok: true as const,
        proprietaria: true as const,
        cobranca: { ...existente, ...retomada },
      }
    }
    const id = randomUUID()
    const snapshot = montarRepasseSnapshotMensalidade({ modalidadesPlano: modalidades })
    const cobranca = await tx.cobrancaReativacaoAsaas.create({
      data: {
        id,
        alunoId: aluno.id,
        planoId: aluno.plano.id,
        planoNome: aluno.plano.nome,
        competencia: chaveCompetencia(),
        valor: valorReativacao,
        repasseSnapshot: snapshot as unknown as Prisma.InputJsonValue,
        vencimentoAsaas: dataCivilParaDate(formatarDataInput(new Date())),
        asaasCustomerId: cliente.customerId,
        operacaoPendente: PREPARAR_EMISSAO,
        externalReference: `ecvo-reativacao:${id}`,
      },
    })
    const splits = await prepararSplitsPagamento(tx, {
      cobrancaReativacaoAsaasId: id,
      repasseSnapshot: cobranca.repasseSnapshot,
      valorCobranca: cobranca.valor,
      externalReferenceCobranca: cobranca.externalReference,
    })
    await registrarLog(
      {
        autorId: params.autorId,
        acao: "PAGAMENTO",
        entidade: "CobrancaReativacaoAsaas",
        entidadeId: id,
        valorNovo: {
          status: "CRIANDO",
          valor: Number(cobranca.valor),
          alunoId: aluno.id,
          competencia: cobranca.competencia,
        },
      },
      tx,
    )
    return {
      ok: true as const,
      proprietaria: true as const,
      cobranca: { ...cobranca, splits },
    }
  })
  if (!reserva.ok) return reserva
  const atual = reserva.cobranca
  if (!reserva.proprietaria)
    return { ok: true as const, cobranca: atual, plano: { nome: atual.planoNome } }
  const reservaEmissao = {
    id: atual.id,
    ativa: true,
    status: "CRIANDO" as const,
    operacaoPendente: atual.operacaoPendente,
    atualizadoEm: atual.atualizadoEm,
  }
  let erroAnterior = atual.operacaoPendente === EMITIR ? atual.ultimoErro : null
  let recusada = false
  let vencimento = atual.vencimentoAsaas
  let pagamentoValidado: Pick<CobrancaRemotaAsaas, "id" | "status"> | undefined
  function validarVinculoRemoto(remota: CobrancaRemotaAsaas) {
    if (
      typeof remota.id !== "string" ||
      !remota.id ||
      (atual.asaasPaymentId && remota.id !== atual.asaasPaymentId) ||
      remota.customer !== atual.asaasCustomerId ||
      remota.externalReference !== atual.externalReference ||
      remota.billingType !== "PIX" ||
      !Number.isFinite(remota.value) ||
      Math.abs(remota.value - Number(atual.valor)) > 0.001 ||
      remota.dueDate !== formatarDataInput(vencimento)
    ) {
      throw new Error("Cobrança divergente; procure a gestão para conciliação.")
    }
    return remota
  }
  try {
    const encontradas = await listarCobrancasAsaas({
      externalReference: atual.externalReference,
      limit: 2,
    })
    if (encontradas.data.length > 1)
      throw new Error("Mais de uma cobrança corresponde à reativação; concilie com a gestão.")
    const paymentId = atual.asaasPaymentId ?? encontradas.data[0]?.id
    let remota: CobrancaRemotaAsaas
    if (paymentId) {
      remota = await obterCobrancaAsaas(paymentId)
      erroAnterior = null
    } else {
      if (atual.operacaoPendente !== PREPARAR_EMISSAO)
        throw new Error(
          "Resultado anterior da cobrança incerto; concilie com a gestão antes de emitir outra.",
        )
      if (atual.asaasCustomerId !== cliente.customerId)
        throw new Error("Cadastro Asaas divergente; procure a gestão para conciliação.")

      const splitsEnviados = atual.splits.filter(
        (split) => split.motivo !== MOTIVO_CONTINGENCIA_SPLIT_ASAAS,
      )
      const split = payloadSplitAsaas(splitsEnviados)
      vencimento = dataCivilParaDate(formatarDataInput(new Date()))
      // Grava a possibilidade de envio antes do POST. Uma interrupção após este ponto exige busca pela referência.
      const [marcada] = await db.cobrancaReativacaoAsaas.updateManyAndReturn({
        where: reservaEmissao,
        data: { operacaoPendente: EMITIR, vencimentoAsaas: vencimento },
        select: { atualizadoEm: true },
      })
      if (!marcada) return { ok: false as const, motivo: COBRANCA_ALTERADA }
      reservaEmissao.operacaoPendente = EMITIR
      reservaEmissao.atualizadoEm = marcada.atualizadoEm
      const dadosCobranca = {
        customer: cliente.customerId,
        billingType: "PIX" as const,
        value: Number(atual.valor),
        dueDate: formatarDataInput(vencimento),
        description: `Reativação da matrícula - ${atual.competencia}`,
        externalReference: atual.externalReference,
      }
      const emitir = async (split?: ReturnType<typeof payloadSplitAsaas>) => {
        try {
          return await criarCobrancaAsaas({ ...dadosCobranca, split })
        } catch (erro) {
          recusada = emissaoRecusadaPeloAsaas(erro)
          throw erro
        }
      }
      try {
        remota = await emitir(split)
      } catch (erro) {
        if (
          !split?.length ||
          !erroApiAsaasTemCodigo(erro, "invalid_action") ||
          Reflect.get(Object(erro), "status") !== 400
        )
          throw erro

        // Confere o resultado do primeiro POST antes de autorizar a contingência de repasse.
        recusada = false
        erroAnterior = mensagemErroAsaasSegura(erro)
        const reconciliadas = await listarCobrancasAsaas({
          externalReference: atual.externalReference,
          limit: 2,
        })
        if (reconciliadas.data.length > 1) {
          throw new Error("Mais de uma cobrança corresponde à reativação; concilie com a gestão.")
        }
        const recuperada = reconciliadas.data[0]
          ? await obterCobrancaAsaas(reconciliadas.data[0].id)
          : null
        if (recuperada) pagamentoValidado = validarVinculoRemoto(recuperada)
        if (recuperada?.split?.length) {
          remota = recuperada
          erroAnterior = null
        } else {
          const renovada = await registrarContingenciaSplitReativacao({
            reserva: reservaEmissao,
            splitIds: splitsEnviados.map((item) => item.id),
            motivo: erroAnterior,
            autorId: params.autorId,
          })
          if (!renovada) return { ok: false as const, motivo: COBRANCA_ALTERADA }
          reservaEmissao.atualizadoEm = renovada.atualizadoEm
          erroAnterior = null
          remota = recuperada ?? (await emitir())
        }
      }
    }
    pagamentoValidado = validarVinculoRemoto(remota)
    if (remota.status !== "PENDING" && remota.status !== "OVERDUE") {
      if (eventoPagamentoParaStatusAsaas(remota.status))
        await processarWebhookAsaas({
          id: `consulta-reativacao-avulsa:${remota.id}:${remota.status}`,
          event: eventoPagamentoParaStatusAsaas(remota.status)!,
          payment: { id: remota.id },
        })
      return { ok: false as const, motivo: "A cobrança está sendo conciliada. Atualize a página." }
    }
    const qr = await obterQrCodePixAsaas(remota.id)
    const resultado = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "CobrancaReativacaoAsaas" WHERE "id" = ${atual.id} FOR UPDATE`
      const registro = await tx.cobrancaReativacaoAsaas.findUniqueOrThrow({
        where: { id: atual.id },
        include: { splits: true },
      })
      if (
        !registro.ativa ||
        registro.status !== reservaEmissao.status ||
        registro.operacaoPendente !== reservaEmissao.operacaoPendente ||
        registro.atualizadoEm.getTime() !== reservaEmissao.atualizadoEm.getTime()
      )
        throw new Error(COBRANCA_ALTERADA)
      const splits = await persistirSplitsReativacao(tx, registro.splits, remota)
      if (!splits.ok) throw new Error(splits.motivo)
      return tx.cobrancaReativacaoAsaas.update({
        where: { id: atual.id },
        data: {
          asaasPaymentId: remota.id,
          status: remota.status === "OVERDUE" ? "VENCIDA" : "PENDENTE",
          statusAsaas: remota.status,
          operacaoPendente: null,
          pixCopiaECola: qr.payload,
          qrCodeExpiraEm: interpretarDataAsaas(qr.expirationDate),
          ultimoErro: null,
        },
      })
    })
    return { ok: true as const, cobranca: resultado, plano: { nome: resultado.planoNome } }
  } catch (erro) {
    const motivo = mensagemErroAsaasSegura(erro)
    await db.cobrancaReativacaoAsaas.updateMany({
      where: reservaEmissao,
      data: {
        status: recusada ? "RECUSADA" : "ERRO",
        operacaoPendente: pagamentoValidado
          ? EMITIR
          : recusada
            ? PREPARAR_EMISSAO
            : reservaEmissao.operacaoPendente,
        ...(pagamentoValidado && {
          asaasPaymentId: pagamentoValidado.id,
          statusAsaas: pagamentoValidado.status,
        }),
        ultimoErro: erroAnterior ?? motivo,
      },
    })
    return { ok: false as const, motivo }
  }
}

export async function verificarPagamentoCobrancaReativacao(params: {
  alunoId: string
  cobrancaId: string
}) {
  const cobranca = await db.cobrancaReativacaoAsaas.findFirst({
    where: { id: params.cobrancaId, alunoId: params.alunoId },
    select: { asaasPaymentId: true },
  })
  if (!cobranca?.asaasPaymentId) return { ok: false as const, motivo: "Cobrança não encontrada." }
  try {
    const remota = await obterCobrancaAsaas(cobranca.asaasPaymentId)
    if (remota.status === "PENDING") return { ok: true as const }
    const evento = eventoPagamentoParaStatusAsaas(remota.status)
    if (!evento)
      return { ok: false as const, motivo: "A cobrança requer conciliação com a gestão." }
    return await processarWebhookAsaas({
      id: `consulta-reativacao-avulsa:${remota.id}:${remota.status}`,
      event: evento,
      payment: { id: remota.id },
    })
  } catch (erro) {
    return { ok: false as const, motivo: mensagemErroAsaasSegura(erro) }
  }
}

/** Chamado pelo processador autenticado de webhook, na mesma transação de deduplicação. */
export async function aplicarPagamentoCobrancaReativacao(
  tx: Prisma.TransactionClient,
  webhook: import("@/lib/validations/asaas").WebhookAsaas,
) {
  const pagamento = webhook.payment
  if (!pagamento) return null
  const candidata = await tx.cobrancaReativacaoAsaas.findFirst({
    where: {
      OR: [
        { asaasPaymentId: pagamento.id },
        ...(pagamento.externalReference
          ? [{ externalReference: pagamento.externalReference }]
          : []),
      ],
    },
    select: { id: true },
  })
  if (!candidata) return null
  await tx.$queryRaw`SELECT "id" FROM "CobrancaReativacaoAsaas" WHERE "id" = ${candidata.id} FOR UPDATE`
  const cobranca = await tx.cobrancaReativacaoAsaas.findUniqueOrThrow({
    where: { id: candidata.id },
    include: { splits: true },
  })
  if (
    (cobranca.asaasPaymentId && cobranca.asaasPaymentId !== pagamento.id) ||
    !cobranca.asaasCustomerId ||
    pagamento.customer !== cobranca.asaasCustomerId ||
    pagamento.externalReference !== cobranca.externalReference ||
    pagamento.billingType !== "PIX" ||
    pagamento.value === undefined ||
    Math.abs(pagamento.value - Number(cobranca.valor)) > 0.001 ||
    pagamento.dueDate !== formatarDataInput(cobranca.vencimentoAsaas)
  ) {
    return {
      ok: false as const,
      motivo: "Dados da cobrança de reativação divergentes; conciliação necessária.",
    }
  }
  const remota = { split: pagamento.split }
  const splits = await persistirSplitsReativacao(tx, cobranca.splits, remota)
  if (!splits.ok) return { ok: false as const, motivo: splits.motivo }
  if (webhook.event === "PAYMENT_RECEIVED" && cobranca.status !== "RECEBIDA") {
    if (cobranca.status === "ESTORNADA") return { ok: true as const }
    await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${cobranca.alunoId} FOR UPDATE`
    const aluno = await tx.aluno.findUnique({
      where: { id: cobranca.alunoId },
      select: { status: true, planoId: true },
    })
    const isencaoPendente = await tx.operacaoIsencaoTrancamento.findFirst({
      where: { alunoId: cobranca.alunoId, status: { in: ["PENDENTE", "PROCESSANDO"] } },
      select: { id: true },
    })
    if (isencaoPendente)
      return {
        ok: false as const,
        motivo: "Isenção ainda em processamento; o recebimento será conciliado novamente.",
      }
    const podeReativar =
      cobranca.ativa &&
      cobranca.status !== "CANCELADA" &&
      aluno?.status === "TRANCADO" &&
      aluno.planoId === cobranca.planoId
    const recebidaEm =
      interpretarDataAsaas(pagamento.paymentDate ?? webhook.dateCreated) ?? new Date()
    if (Number.isNaN(recebidaEm.getTime()))
      return { ok: false as const, motivo: "Data de pagamento inválida." }
    const { calcularTaxaAsaas } = await import("@/lib/financeiro/taxa-asaas")
    await tx.cobrancaReativacaoAsaas.update({
      where: { id: cobranca.id },
      data: {
        asaasPaymentId: pagamento.id,
        status: "RECEBIDA",
        operacaoPendente: null,
        ativa: false,
        statusAsaas: pagamento.status,
        recebidaEmAsaas: recebidaEm,
        taxaAsaas: calcularTaxaAsaas(Number(cobranca.valor)),
        pixCopiaECola: null,
        qrCodeExpiraEm: null,
        ultimoErro: podeReativar
          ? null
          : "Pagamento recebido após alteração da matrícula; concilie o acesso.",
      },
    })
    if (podeReativar) {
      await tx.aluno.update({ where: { id: cobranca.alunoId }, data: { status: "ATIVO" } })
      await registrarLog(
        {
          autorId: null,
          acao: "STATUS_ALUNO",
          entidade: "Aluno",
          entidadeId: cobranca.alunoId,
          valorAntigo: { status: "TRANCADO" },
          valorNovo: { status: "ATIVO", cobrancaReativacaoId: cobranca.id },
          justificativa: "Matrícula reativada após recebimento da cobrança separada pelo Asaas.",
        },
        tx,
      )
    } else {
      const gestores = await tx.usuario.findMany({
        where: { papel: "GESTOR", ativo: true },
        select: { id: true },
      })
      if (gestores.length)
        await tx.notificacao.createMany({
          data: gestores.map((gestor) => ({
            usuarioId: gestor.id,
            tipo: "FINANCEIRO" as const,
            titulo: "Pagamento de reativação requer conciliação",
            mensagem: `A matrícula mudou após a emissão da cobrança de reativação ${cobranca.competencia}; revise o acesso.`,
            chaveDeduplicacao: `reativacao-divergente:${cobranca.id}:${gestor.id}`,
          })),
          skipDuplicates: true,
        })
    }
  } else if (webhook.event === "PAYMENT_PARTIALLY_REFUNDED") {
    await tx.cobrancaReativacaoAsaas.update({
      where: { id: cobranca.id },
      data: {
        estornoParcialPendenteEm: new Date(),
        statusAsaas: pagamento.status,
        status: cobranca.status === "RECEBIDA" ? "RECEBIDA" : "ERRO",
        ativa: false,
        operacaoPendente: null,
        ultimoErro: "Estorno parcial exige conciliação manual.",
      },
    })
  } else if (webhook.event === "PAYMENT_REFUNDED") {
    await tx.cobrancaReativacaoAsaas.update({
      where: { id: cobranca.id },
      data: {
        status: "ESTORNADA",
        operacaoPendente: null,
        ativa: false,
        statusAsaas: pagamento.status,
        pixCopiaECola: null,
        qrCodeExpiraEm: null,
        estornoParcialPendenteEm: null,
        ultimoErro: "Estorno total exige conciliação manual do acesso.",
      },
    })
  } else if (
    webhook.event === "PAYMENT_OVERDUE" &&
    ["PENDENTE", "CRIANDO", "ERRO"].includes(cobranca.status)
  ) {
    await tx.cobrancaReativacaoAsaas.update({
      where: { id: cobranca.id },
      data: { status: "VENCIDA", asaasPaymentId: pagamento.id, statusAsaas: pagamento.status },
    })
  } else if (webhook.event === "PAYMENT_DELETED" && cobranca.status !== "RECEBIDA") {
    await tx.cobrancaReativacaoAsaas.update({
      where: { id: cobranca.id },
      data: {
        status: "CANCELADA",
        operacaoPendente: null,
        ativa: false,
        statusAsaas: pagamento.status,
        pixCopiaECola: null,
        qrCodeExpiraEm: null,
      },
    })
  }
  if (
    ["PAYMENT_RECEIVED", "PAYMENT_REFUNDED", "PAYMENT_PARTIALLY_REFUNDED"].includes(webhook.event)
  ) {
    await registrarLog(
      {
        autorId: null,
        acao: "PAGAMENTO",
        entidade: "CobrancaReativacaoAsaas",
        entidadeId: cobranca.id,
        valorAntigo: { status: cobranca.status, valor: Number(cobranca.valor) },
        valorNovo: {
          evento: webhook.event,
          pagamentoId: pagamento.id,
          valorEstornado: pagamento.refundedValue ?? null,
        },
        justificativa: `Evento Asaas ${webhook.id}.`,
      },
      tx,
    )
  }
  if (["PAYMENT_REFUNDED", "PAYMENT_PARTIALLY_REFUNDED"].includes(webhook.event)) {
    const gestores = await tx.usuario.findMany({
      where: { papel: "GESTOR", ativo: true },
      select: { id: true },
    })
    if (gestores.length)
      await tx.notificacao.createMany({
        data: gestores.map((gestor) => ({
          usuarioId: gestor.id,
          tipo: "FINANCEIRO" as const,
          titulo: "Estorno de reativação requer conciliação",
          mensagem: `Revise o estorno e o acesso do aluno na cobrança de reativação ${cobranca.competencia}.`,
          chaveDeduplicacao: `estorno-reativacao:${webhook.id}:${gestor.id}`,
        })),
        skipDuplicates: true,
      })
  }
  return { ok: true as const }
}

/** Fecha no provedor antes de permitir troca manual do estado da matrícula. */
export async function cancelarCobrancaReativacaoAvulsa(params: {
  alunoId: string
  autorId: string | null
}) {
  const cobranca = await db.cobrancaReativacaoAsaas.findFirst({
    where: { alunoId: params.alunoId, ativa: true },
  })
  if (!cobranca) return { ok: true as const, cancelada: false as const }
  if (
    ["CRIANDO", "CANCELANDO"].includes(cobranca.status) &&
    Date.now() - cobranca.atualizadoEm.getTime() < 120_000
  )
    return {
      ok: false as const,
      motivo:
        "A cobrança de reativação está em processamento; aguarde a conciliação antes de alterar a matrícula.",
    }
  const reserva = await db.cobrancaReativacaoAsaas.updateMany({
    where: {
      id: cobranca.id,
      ativa: true,
      status: cobranca.status,
      atualizadoEm: cobranca.atualizadoEm,
    },
    data: { status: "CANCELANDO", operacaoPendente: "CANCELAR", ultimoErro: null },
  })
  if (!reserva.count)
    return { ok: false as const, motivo: "A cobrança de reativação mudou; tente novamente." }
  try {
    let remota: CobrancaRemotaAsaas | undefined
    if (cobranca.asaasPaymentId) {
      remota = await obterCobrancaAsaas(cobranca.asaasPaymentId)
    } else {
      const encontradas = await listarCobrancasAsaas({
        externalReference: cobranca.externalReference,
        limit: 2,
      })
      if (encontradas.data.length > 1)
        throw new Error("Mais de uma cobrança corresponde à referência; conciliação necessária.")
      remota = encontradas.data[0]
      if (!remota)
        throw new Error(
          "Cobrança remota ainda não identificada; concilie antes de alterar a matrícula.",
        )
    }
    if (
      remota.customer !== cobranca.asaasCustomerId ||
      remota.externalReference !== cobranca.externalReference ||
      remota.billingType !== "PIX" ||
      Math.abs(remota.value - Number(cobranca.valor)) > 0.001 ||
      remota.dueDate !== formatarDataInput(cobranca.vencimentoAsaas)
    )
      throw new Error("Cobrança de reativação divergente; conciliação necessária.")
    if (["RECEIVED", "CONFIRMED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(remota.status)) {
      const evento = eventoPagamentoParaStatusAsaas(remota.status)
      if (evento)
        await processarWebhookAsaas({
          id: `conciliacao-cancelar-reativacao:${remota.id}:${remota.status}`,
          event: evento,
          payment: { id: remota.id },
        })
      await db.cobrancaReativacaoAsaas.updateMany({
        where: { id: cobranca.id, status: "CANCELANDO" },
        data: {
          status: "ERRO",
          ultimoErro:
            "Pagamento ou estorno remoto requer conciliação antes de alterar a matrícula.",
        },
      })
      return {
        ok: false as const,
        motivo:
          "A cobrança já foi paga ou está em conciliação; verifique o estado do aluno antes de alterar a matrícula.",
      }
    }
    if (!["PENDING", "OVERDUE", "DELETED"].includes(remota.status))
      throw new Error(
        "A cobrança não está disponível para cancelamento automático; concilie com a gestão.",
      )
    if (remota.status !== "DELETED") {
      const excluida = await excluirCobrancaAsaas(remota.id)
      if (!excluida.deleted || excluida.id !== remota.id)
        throw new Error("O Asaas não confirmou o cancelamento da cobrança.")
    }
    return await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "CobrancaReativacaoAsaas" WHERE "id" = ${cobranca.id} FOR UPDATE`
      const atual = await tx.cobrancaReativacaoAsaas.findUniqueOrThrow({
        where: { id: cobranca.id },
      })
      if (atual.status === "CANCELADA" && !atual.ativa)
        return { ok: true as const, cancelada: true as const }
      if (atual.status !== "CANCELANDO")
        return {
          ok: false as const,
          motivo: "A cobrança mudou durante o cancelamento; concilie antes de alterar a matrícula.",
        }
      await tx.cobrancaReativacaoAsaas.update({
        where: { id: atual.id },
        data: {
          status: "CANCELADA",
          operacaoPendente: null,
          asaasPaymentId: atual.asaasPaymentId ?? remota.id,
          ativa: false,
          statusAsaas: "DELETED",
          pixCopiaECola: null,
          qrCodeExpiraEm: null,
          ultimoErro: null,
        },
      })
      await registrarLog(
        {
          autorId: params.autorId,
          acao: "PAGAMENTO",
          entidade: "CobrancaReativacaoAsaas",
          entidadeId: atual.id,
          valorAntigo: { status: cobranca.status, ativa: true },
          valorNovo: { status: "CANCELADA", ativa: false },
          justificativa: "Cobrança de reativação cancelada antes de alteração manual da matrícula.",
        },
        tx,
      )
      return { ok: true as const, cancelada: true as const }
    })
  } catch (erro) {
    const motivo = mensagemErroAsaasSegura(erro)
    await db.cobrancaReativacaoAsaas.updateMany({
      where: { id: cobranca.id, status: "CANCELANDO" },
      data: { status: "ERRO", ultimoErro: motivo },
    })
    return { ok: false as const, motivo }
  }
}

/** Retoma operações abandonadas e consulta pagamentos sem depender da visita do aluno. */
export async function reconciliarCobrancasReativacao(params: { limite?: number } = {}) {
  const limite = Math.max(1, Math.min(params.limite ?? 20, 25))
  const limiteReserva = new Date(Date.now() - 120_000)
  const limiteConsulta = new Date(Date.now() - 15 * 60_000)
  const cobrancas = await db.cobrancaReativacaoAsaas.findMany({
    where: {
      ativa: true,
      OR: [
        {
          status: { in: ["PENDENTE", "VENCIDA"] },
          asaasPaymentId: { not: null },
          atualizadoEm: { lt: limiteConsulta },
        },
        { status: { in: ["CRIANDO", "CANCELANDO"] }, atualizadoEm: { lt: limiteReserva } },
        {
          status: "ERRO",
          operacaoPendente: { in: [PREPARAR_EMISSAO, EMITIR, "CANCELAR"] },
          atualizadoEm: { lt: limiteConsulta },
        },
      ],
    },
    orderBy: { atualizadoEm: "asc" },
    take: limite,
    select: { id: true, alunoId: true, status: true, asaasPaymentId: true, operacaoPendente: true },
  })
  let concluidas = 0
  let falhas = 0
  let processadas = 0
  const inicio = Date.now()
  for (const cobranca of cobrancas) {
    if (Date.now() - inicio >= 20_000) break
    processadas++
    try {
      const resultado =
        cobranca.status === "CANCELANDO" || cobranca.operacaoPendente === "CANCELAR"
          ? await cancelarCobrancaReativacaoAvulsa({ alunoId: cobranca.alunoId, autorId: null })
          : cobranca.status === "CRIANDO" ||
              cobranca.operacaoPendente === PREPARAR_EMISSAO ||
              cobranca.operacaoPendente === EMITIR
            ? await prepararCobrancaReativacaoAvulsa({ alunoId: cobranca.alunoId, autorId: null })
            : await verificarPagamentoCobrancaReativacao({
                alunoId: cobranca.alunoId,
                cobrancaId: cobranca.id,
              })
      if (resultado.ok) {
        concluidas++
        if (["PENDENTE", "VENCIDA"].includes(cobranca.status)) {
          await db.cobrancaReativacaoAsaas.updateMany({
            where: { id: cobranca.id, ativa: true, status: { in: ["PENDENTE", "VENCIDA"] } },
            data: { atualizadoEm: new Date() },
          })
        }
      } else {
        falhas++
        if (["PENDENTE", "VENCIDA"].includes(cobranca.status)) {
          await db.cobrancaReativacaoAsaas.updateMany({
            where: { id: cobranca.id, ativa: true, status: { in: ["PENDENTE", "VENCIDA"] } },
            data: { atualizadoEm: new Date() },
          })
        }
      }
    } catch {
      falhas++
    }
  }
  return { processadas, concluidas, falhas }
}
