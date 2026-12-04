import "server-only"
import {
  type Periodicidade,
  type Plataforma,
  Prisma,
  type StatusMensalidade,
  type StatusSplitPagamentoAsaas,
  type TipoAluno,
  type TipoPagamento,
} from "@prisma/client"
import { STATUS_ALUNO_OPERACIONAIS } from "@/lib/alunos/status"
import { db } from "@/lib/db"
import { resumoAdimplencia } from "@/lib/financeiro/adimplencia"
import {
  competenciasParaAdiantar,
  MOTIVO_ANTECIPACAO_PIX_AUTOMATICO,
  MOTIVO_ANTECIPACAO_PLANO,
  planoPermiteAdiantamento,
  STATUS_PIX_AUTOMATICO_EM_ANDAMENTO,
} from "@/lib/financeiro/antecipacao"
import { CUSTOS_FIXOS_PADRAO, totalizarCustosFixos } from "@/lib/financeiro/custos-fixos"
import { vencimentoDaCompetencia } from "@/lib/financeiro/vencimento"
import { gerarAvisosDiariosAdimplencia } from "@/lib/services/adimplencia.service"
import { registrarLog } from "@/lib/services/auditoria.service"
import { criarNotificacao } from "@/lib/services/notificacao.service"
import {
  MOTIVO_VINCULO_PLANO_FAMILIA,
  validarNovoVinculoPlanoFamilia,
} from "@/lib/services/vinculo-plano-familia"
import {
  chaveCompetencia,
  fimExclusivoDoDiaAcademia,
  formatarCompetencia,
  formatarData,
  inicioDoDiaAcademia,
} from "@/lib/utils/datas"

type Cliente = Prisma.TransactionClient | typeof db

export { vencimentoDaCompetencia } from "@/lib/financeiro/vencimento"

export type MensalidadeResumo = {
  status: StatusMensalidade
  vencimento: Date
}

export type ConfiguracaoRepasseFinanceiro = {
  valorBaseModalidade: number
  percentualProfessor: number
}

export type ItemRepasseModalidade = {
  professorId: string
  professorNome?: string | null
  modalidadeId?: string | null
  modalidadeNome?: string | null
  valorBase?: number | null
  valorRepasseProfessor?: number | null
}

export type ItemRepasseModalidadeCobranca = ItemRepasseModalidade & {
  plataformaExterna?: Plataforma | null
}

export type ItemRepasseMensalidadeSnapshot = {
  modalidadeId: string | null
  modalidadeNome: string | null
  professorId: string | null
  professorNome: string | null
  plataformaExterna: Plataforma | null
  valorBase: number
  valorRepasseProfessor?: number
}

export type PoliticaRepasseFinanceiro =
  | "MENSALIDADE_INTERNA"
  | "REPASSE_EXTERNO"
  | "REPASSE_EXTERNO_MENSAL"
  | "WELLHUB_MENSAL"

export type ResultadoRepasseFinanceiro = {
  valorRecebido: number
  valorBaseTotal: number
  desconto: number
  professores: Array<{
    professorId: string
    professorNome: string | null
    valor: number
    modalidades: Array<{
      modalidadeId: string | null
      modalidadeNome: string | null
      valor: number
      valorBase: number
      tetoProfessor: number
    }>
  }>
  sobraAposProfessores: number
}

export type ResultadoDistribuicaoSobraFinanceira = {
  sobraAposProfessores: number
  custosFixos: number
  saldoAposCustosFixos: number
  valorDistribuivel: number
  caixaInvestimento: number
  socioA: number
  socioB: number
}

export type ResultadoComposicaoRepasseProfessor = {
  direitoTotal: number
  splitConcluido: number
  splitEmProcessamento: number
  repasseManual: number
}

function cobrancaAsaasBloqueiaAlteracaoManual(
  cobrancas: Array<{ ativa: boolean }> | null | undefined,
): boolean {
  return Boolean(cobrancas?.some((cobranca) => cobranca.ativa))
}

const ALTERACAO_MANUAL_BLOQUEADA = Symbol("ALTERACAO_MANUAL_BLOQUEADA")

async function bloquearMensalidadeFinanceira(tx: Prisma.TransactionClient, mensalidadeId: string) {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "Mensalidade" WHERE "id" = ${mensalidadeId} FOR UPDATE`,
  )
}

const MOTIVO_COBRANCA_ASAAS_EM_ANDAMENTO =
  "Há uma cobrança Asaas em processamento. Concilie ou cancele a cobrança no Asaas antes de alterar a mensalidade manualmente."

const MOTIVO_ISENCAO_EM_ANDAMENTO =
  "A isenção do trancamento está em processamento. Aguarde a conclusão antes de alterar a mensalidade."
const MOTIVO_REABERTURA_ISENCAO =
  "Não é possível alterar ou reabrir a mensalidade isenta enquanto a matrícula estiver trancada ou houver cobrança de reativação ativa."

// A mensalidade deve estar bloqueada antes do aluno, na mesma ordem do trancamento.
async function bloqueioAlteracaoManualPorTrancamento(
  tx: Prisma.TransactionClient,
  params: { alunoId: string; reabrindoIsenta?: boolean },
) {
  await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${params.alunoId} FOR UPDATE`
  const [aluno, operacao, cobranca] = await Promise.all([
    params.reabrindoIsenta
      ? tx.aluno.findUnique({ where: { id: params.alunoId }, select: { status: true } })
      : null,
    tx.operacaoIsencaoTrancamento.findFirst({
      where: { alunoId: params.alunoId, status: { in: ["PENDENTE", "PROCESSANDO"] } },
      select: { id: true },
    }),
    params.reabrindoIsenta
      ? tx.cobrancaReativacaoAsaas.findFirst({
          where: { alunoId: params.alunoId, ativa: true },
          select: { id: true },
        })
      : null,
  ])
  if (operacao) return MOTIVO_ISENCAO_EM_ANDAMENTO
  if (params.reabrindoIsenta && (aluno?.status === "TRANCADO" || cobranca))
    return MOTIVO_REABERTURA_ISENCAO
  return null
}

export const CONFIGURACAO_REPASSE_PADRAO: ConfiguracaoRepasseFinanceiro = {
  valorBaseModalidade: 100,
  percentualProfessor: 60,
}

export const CUSTOS_FIXOS_MENSAIS = totalizarCustosFixos(CUSTOS_FIXOS_PADRAO)

export function statusMensalidadeEfetivo(
  mensalidade: MensalidadeResumo,
  hoje = new Date(),
): StatusMensalidade {
  if (mensalidade.status !== "EM_ABERTO") return mensalidade.status
  return mensalidade.vencimento.getTime() < inicioDoDia(hoje).getTime() ? "VENCIDA" : "EM_ABERTO"
}

export function mensalidadeBloqueiaTreino(
  mensalidade: MensalidadeResumo,
  hoje = new Date(),
): boolean {
  return statusMensalidadeEfetivo(mensalidade, hoje) === "VENCIDA"
}

export function mensalistaAdimplente(
  mensalidades: MensalidadeResumo[],
  hoje = new Date(),
): boolean {
  return mensalidades.every((mensalidade) => {
    const status = statusMensalidadeEfetivo(mensalidade, hoje)
    return status !== "VENCIDA"
  })
}

/** Sincroniza o preço devido sob a mesma trava utilizada na cobrança e na baixa. */
export async function sincronizarValorMensalidadeAdimplencia(
  tx: Prisma.TransactionClient,
  mensalidadeId: string,
  agora = new Date(),
  autorId: string | null = null,
) {
  await bloquearMensalidadeFinanceira(tx, mensalidadeId)
  const mensalidade = await tx.mensalidade.findUnique({ where: { id: mensalidadeId } })
  if (!mensalidade) return null
  const resumo = resumoAdimplencia(mensalidade, agora)
  if (resumo.valorAtual === Number(mensalidade.valor)) return mensalidade

  const atualizada = await tx.mensalidade.update({
    where: { id: mensalidadeId },
    data: { valor: resumo.valorAtual },
  })
  await registrarLog(
    {
      autorId,
      acao: "PAGAMENTO",
      entidade: "Mensalidade",
      entidadeId: mensalidadeId,
      valorAntigo: { valor: Number(mensalidade.valor) },
      valorNovo: {
        valor: resumo.valorAtual,
        valorBase: resumo.valorBase,
        valorComDesconto: resumo.valorComDesconto,
        descontoAtivo: resumo.descontoAtivo,
      },
      justificativa: "Aplicação do bônus de adimplência, válido até o vencimento da mensalidade.",
    },
    tx,
  )
  return atualizada
}

export async function sincronizarValoresAdimplencia(agora = new Date()) {
  const candidatas = await db.mensalidade.findMany({
    where: {
      status: { in: ["EM_ABERTO", "VENCIDA"] },
      valorBase: { not: null },
      valorComDesconto: { not: null },
    },
  })
  let atualizadas = 0
  for (const mensalidade of candidatas) {
    if (resumoAdimplencia(mensalidade, agora).valorAtual === Number(mensalidade.valor)) continue
    await db.$transaction((tx) => sincronizarValorMensalidadeAdimplencia(tx, mensalidade.id, agora))
    atualizadas++
  }
  return { ok: true as const, atualizadas }
}

export async function sincronizarStatusFinanceiroAluno(
  cliente: Cliente,
  alunoId: string,
  hoje = new Date(),
  autorId?: string,
) {
  const vencimentoPassado = inicioDoDia(hoje)
  const mensalidadeVencida = await cliente.mensalidade.findFirst({
    where: {
      alunoId,
      OR: [{ status: "VENCIDA" }, { status: "EM_ABERTO", vencimento: { lt: vencimentoPassado } }],
    },
    select: { id: true },
  })

  if (mensalidadeVencida) {
    const resultado = await cliente.aluno.updateMany({
      where: { id: alunoId, status: "ATIVO" },
      data: { status: "INADIMPLENTE" },
    })
    if (autorId && resultado.count > 0) {
      await registrarLog(
        {
          autorId,
          acao: "STATUS_ALUNO",
          entidade: "Aluno",
          entidadeId: alunoId,
          valorAntigo: { status: "ATIVO" },
          valorNovo: { status: "INADIMPLENTE", motivo: "Mensalidade vencida" },
        },
        cliente,
      )
    }
    return
  }

  const resultado = await cliente.aluno.updateMany({
    where: { id: alunoId, status: "INADIMPLENTE" },
    data: { status: "ATIVO" },
  })
  if (autorId && resultado.count > 0) {
    await registrarLog(
      {
        autorId,
        acao: "STATUS_ALUNO",
        entidade: "Aluno",
        entidadeId: alunoId,
        valorAntigo: { status: "INADIMPLENTE" },
        valorNovo: { status: "ATIVO", motivo: "Sem mensalidades vencidas" },
      },
      cliente,
    )
  }
}

export async function atualizarVencimentosMensalidadesAluno(
  cliente: Cliente,
  params: {
    alunoId: string
    diaVencimentoAnterior: number
    diaVencimentoNovo: number
    vencimentoMesSeguinteAnterior?: boolean
    vencimentoMesSeguinteNovo?: boolean
    hoje?: Date
    autorId?: string
  },
) {
  if (
    params.diaVencimentoAnterior === params.diaVencimentoNovo &&
    Boolean(params.vencimentoMesSeguinteAnterior) === Boolean(params.vencimentoMesSeguinteNovo)
  )
    return 0

  const mensalidades = await cliente.mensalidade.findMany({
    where: {
      alunoId: params.alunoId,
      contratoPixAutomaticoId: null,
      cobrancasAsaas: { none: { ativa: true } },
    },
    select: {
      id: true,
      competencia: true,
      status: true,
      valor: true,
      valorBase: true,
      valorComDesconto: true,
    },
  })
  const inicioHoje = inicioDoDia(params.hoje ?? new Date())

  for (const mensalidade of mensalidades) {
    const vencimento = vencimentoDaCompetencia(
      mensalidade.competencia,
      params.diaVencimentoNovo,
      params.vencimentoMesSeguinteNovo,
    )
    const status = statusMensalidadeAposNovoVencimento(mensalidade.status, vencimento, inicioHoje)
    await cliente.mensalidade.update({
      where: { id: mensalidade.id },
      data: {
        vencimento,
        status,
        ...(mensalidade.valorBase != null && mensalidade.valorComDesconto != null
          ? {
              valor: resumoAdimplencia({ ...mensalidade, vencimento, status }, params.hoje)
                .valorAtual,
            }
          : {}),
      },
    })
  }

  if (mensalidades.length > 0) {
    await sincronizarStatusFinanceiroAluno(
      cliente,
      params.alunoId,
      params.hoje ?? new Date(),
      params.autorId,
    )
  }

  return mensalidades.length
}

export function calcularRepasseFinanceiro(params: {
  valorRecebido: number
  itens: ItemRepasseModalidade[]
  politica?: PoliticaRepasseFinanceiro
  configuracao?: Partial<ConfiguracaoRepasseFinanceiro>
}): ResultadoRepasseFinanceiro {
  const config = { ...CONFIGURACAO_REPASSE_PADRAO, ...params.configuracao }
  validarConfiguracaoRepasse(config)
  if (params.valorRecebido < 0) throw new Error("Valor recebido não pode ser negativo.")
  if (params.itens.length === 0) throw new Error("Informe ao menos uma modalidade para repasse.")

  const politica = params.politica ?? "MENSALIDADE_INTERNA"
  const valorRecebidoCentavos = paraCentavos(params.valorRecebido)
  const itens = params.itens.map((item) => {
    const valorBaseCentavos = paraCentavos(item.valorBase ?? config.valorBaseModalidade)
    if (valorBaseCentavos <= 0) throw new Error("Valor base da modalidade deve ser positivo.")
    const valorRepasseProfessorCentavos =
      politica !== "REPASSE_EXTERNO" &&
      item.valorRepasseProfessor !== null &&
      item.valorRepasseProfessor !== undefined
        ? paraCentavos(item.valorRepasseProfessor)
        : null
    if (valorRepasseProfessorCentavos !== null && valorRepasseProfessorCentavos <= 0) {
      throw new Error("Valor de repasse do professor deve ser positivo.")
    }
    return {
      ...item,
      valorBaseCentavos,
      tetoProfessorCentavos:
        valorRepasseProfessorCentavos ??
        Math.round((valorBaseCentavos * config.percentualProfessor) / 100),
    }
  })
  const valorBaseTotalCentavos = itens.reduce((total, item) => total + item.valorBaseCentavos, 0)
  const tetoProfessoresCentavos = itens.reduce(
    (total, item) => total + item.tetoProfessorCentavos,
    0,
  )
  const resumoMensal = politica === "REPASSE_EXTERNO_MENSAL" || politica === "WELLHUB_MENSAL"
  const valoresProfessor =
    politica === "REPASSE_EXTERNO" || resumoMensal
      ? dividirProporcionalmente(
          Math.min(
            Math.round((valorRecebidoCentavos * config.percentualProfessor) / 100),
            resumoMensal ? tetoProfessoresCentavos : Number.POSITIVE_INFINITY,
          ),
          itens.map((item) => item.tetoProfessorCentavos),
        )
      : valorRecebidoCentavos >= tetoProfessoresCentavos
        ? itens.map((item) => item.tetoProfessorCentavos)
        : dividirProporcionalmente(
            valorRecebidoCentavos,
            itens.map((item) => item.tetoProfessorCentavos),
          )

  const repasseProfessoresCentavos = valoresProfessor.reduce((total, valor) => total + valor, 0)
  const sobraAposProfessoresCentavos = Math.max(
    0,
    valorRecebidoCentavos - repasseProfessoresCentavos,
  )

  const professores = new Map<
    string,
    ResultadoRepasseFinanceiro["professores"][number] & { valorCentavos: number }
  >()
  itens.forEach((item, index) => {
    const valorCentavos = valoresProfessor[index] ?? 0
    const atual =
      professores.get(item.professorId) ??
      ({
        professorId: item.professorId,
        professorNome: item.professorNome ?? null,
        valor: 0,
        valorCentavos: 0,
        modalidades: [],
      } satisfies ResultadoRepasseFinanceiro["professores"][number] & {
        valorCentavos: number
      })
    atual.valorCentavos += valorCentavos
    atual.valor = deCentavos(atual.valorCentavos)
    atual.modalidades.push({
      modalidadeId: item.modalidadeId ?? null,
      modalidadeNome: item.modalidadeNome ?? null,
      valor: deCentavos(valorCentavos),
      valorBase: deCentavos(item.valorBaseCentavos),
      tetoProfessor: deCentavos(item.tetoProfessorCentavos),
    })
    professores.set(item.professorId, atual)
  })

  return {
    valorRecebido: deCentavos(valorRecebidoCentavos),
    valorBaseTotal: deCentavos(valorBaseTotalCentavos),
    desconto: deCentavos(Math.max(0, valorBaseTotalCentavos - valorRecebidoCentavos)),
    professores: Array.from(professores.values()).map(({ valorCentavos: _, ...professor }) => ({
      ...professor,
    })),
    sobraAposProfessores: deCentavos(sobraAposProfessoresCentavos),
  }
}

export type ExclusaoModalidadeRepasseMensal = {
  competencia: string
  plataforma: Plataforma
  alunoId: string
  modalidadeId: string
  professorId: string
}

/** Corrige a elegibilidade de um mês sem alterar matrícula, receita ou mensalidade interna. */
export function calcularRepasseExternoMensal(params: {
  competencia: string
  plataforma: Plataforma
  alunoId: string
  valorRecebido: number
  itens: ItemRepasseModalidade[]
  exclusoes: ExclusaoModalidadeRepasseMensal[]
}): ResultadoRepasseFinanceiro & { modalidadesExcluidas: ItemRepasseModalidade[] } {
  const exclusoes = params.exclusoes.filter(
    (exclusao) =>
      exclusao.competencia === params.competencia &&
      exclusao.plataforma === params.plataforma &&
      exclusao.alunoId === params.alunoId,
  )
  const excluida = (item: ItemRepasseModalidade) =>
    exclusoes.some(
      (exclusao) =>
        exclusao.modalidadeId === item.modalidadeId && exclusao.professorId === item.professorId,
    )
  const modalidadesExcluidas = params.itens.filter(excluida)
  const itens = params.itens.filter((item) => !excluida(item))
  // Nenhuma matrícula continua sendo uma pendência. Uma exclusão explícita de todas
  // as modalidades é diferente: mantém a receita no caixa, sem professor elegível.
  if (itens.length === 0 && modalidadesExcluidas.length > 0) {
    if (!Number.isFinite(params.valorRecebido) || params.valorRecebido < 0) {
      throw new Error("Valor recebido inválido.")
    }
    const valorRecebido = deCentavos(paraCentavos(params.valorRecebido))
    return {
      valorRecebido,
      valorBaseTotal: 0,
      desconto: 0,
      professores: [],
      sobraAposProfessores: valorRecebido,
      modalidadesExcluidas,
    }
  }
  return {
    ...calcularRepasseFinanceiro({
      valorRecebido: params.valorRecebido,
      itens,
      politica: "REPASSE_EXTERNO_MENSAL",
    }),
    modalidadesExcluidas,
  }
}

/** Preserva cadastro legado somente quando não há cobertura financeira explícita. */
export function modalidadesExternasParaRepasse<T>(
  aluno: {
    tipo: TipoAluno
    modalidadesPlano: Array<{ plataformaExterna: Plataforma | null; modalidade: T }>
    modalidades: T[]
  },
  plataforma: Plataforma,
): T[] {
  if (aluno.modalidadesPlano.length > 0) {
    return aluno.modalidadesPlano
      .filter((item) => item.plataformaExterna === plataforma)
      .map((item) => item.modalidade)
  }
  return aluno.tipo === plataforma ? aluno.modalidades : []
}

export function modalidadesWellhubParaRepasse<T>(aluno: {
  tipo: TipoAluno
  modalidadesPlano: Array<{ plataformaExterna: Plataforma | null; modalidade: T }>
  modalidades: T[]
}): T[] {
  return modalidadesExternasParaRepasse(aluno, "WELLHUB")
}

/** Soma as contas por plataforma antes de aplicar o teto mensal de cada modalidade. */
export function consolidarReceitasExternasMensais<
  T extends { plataforma: Plataforma; alunoId: string; competencia: string; valorRepasse: number },
>(registros: T[]) {
  const grupos = new Map<
    string,
    {
      plataforma: Plataforma
      alunoId: string
      competencia: string
      valorCentavos: number
      registros: T[]
    }
  >()
  for (const registro of registros) {
    if (!registro.alunoId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(registro.competencia)) {
      throw new Error("Receita externa mensal exige aluno e competência válidos.")
    }
    if (!Number.isFinite(registro.valorRepasse) || registro.valorRepasse < 0) {
      throw new Error("Receita externa mensal deve ser um valor não negativo.")
    }
    const chave = `${registro.plataforma}:${registro.alunoId}:${registro.competencia}`
    const grupo = grupos.get(chave) ?? {
      plataforma: registro.plataforma,
      alunoId: registro.alunoId,
      competencia: registro.competencia,
      valorCentavos: 0,
      registros: [],
    }
    grupo.valorCentavos += paraCentavos(registro.valorRepasse)
    grupo.registros.push(registro)
    grupos.set(chave, grupo)
  }
  return Array.from(grupos.values()).map(({ valorCentavos, ...grupo }) => ({
    ...grupo,
    valorRecebido: deCentavos(valorCentavos),
  }))
}

/** Compatibilidade com consumidores do resumo mensal Wellhub. */
export function consolidarReceitasWellhubMensais<
  T extends { alunoId: string; competencia: string; valorRepasse: number },
>(registros: T[]) {
  return consolidarReceitasExternasMensais(
    registros.map((registro) => ({
      ...registro,
      plataforma: "WELLHUB" as const,
      registroOriginal: registro,
    })),
  ).map(({ plataforma: _, registros: registrosGrupo, ...grupo }) => ({
    ...grupo,
    registros: registrosGrupo.map(({ registroOriginal }) => registroOriginal),
  }))
}

export function calcularDistribuicaoSobraFinanceira(params: {
  totalRecebido: number
  totalProfessores: number
  custosFixos?: number
}): ResultadoDistribuicaoSobraFinanceira {
  const totalRecebidoCentavos = paraCentavos(params.totalRecebido)
  const totalProfessoresCentavos = paraCentavos(params.totalProfessores)
  const custosFixosCentavos = paraCentavos(params.custosFixos ?? CUSTOS_FIXOS_MENSAIS)

  if (totalRecebidoCentavos < 0 || totalProfessoresCentavos < 0 || custosFixosCentavos < 0) {
    throw new Error("Totais financeiros e custos fixos não podem ser negativos.")
  }

  const sobraAposProfessoresCentavos = totalRecebidoCentavos - totalProfessoresCentavos
  const saldoAposCustosFixosCentavos = sobraAposProfessoresCentavos - custosFixosCentavos
  const valorDistribuivelCentavos = Math.max(0, saldoAposCustosFixosCentavos)
  const [caixaInvestimentoCentavos, socioACentavos, socioBCentavos] = dividirProporcionalmente(
    valorDistribuivelCentavos,
    [1, 1, 1],
  )

  return {
    sobraAposProfessores: deCentavos(sobraAposProfessoresCentavos),
    custosFixos: deCentavos(custosFixosCentavos),
    saldoAposCustosFixos: deCentavos(saldoAposCustosFixosCentavos),
    valorDistribuivel: deCentavos(valorDistribuivelCentavos),
    caixaInvestimento: deCentavos(caixaInvestimentoCentavos),
    socioA: deCentavos(socioACentavos),
    socioB: deCentavos(socioBCentavos),
  }
}

const STATUS_SPLIT_EM_PROCESSAMENTO = new Set<StatusSplitPagamentoAsaas>([
  "PREPARADO",
  "PENDENTE",
  "AGUARDANDO_CREDITO",
  "PROCESSANDO",
])

export function calcularComposicaoRepasseProfessor(params: {
  direitoTotal: number
  splits: Array<{ valor: number; status: StatusSplitPagamentoAsaas }>
}): ResultadoComposicaoRepasseProfessor {
  const direitoTotalCentavos = paraCentavos(params.direitoTotal)
  if (direitoTotalCentavos < 0) throw new Error("Direito do professor não pode ser negativo.")

  let splitConcluidoBrutoCentavos = 0
  let splitEmProcessamentoBrutoCentavos = 0
  for (const split of params.splits) {
    const valorCentavos = paraCentavos(split.valor)
    if (valorCentavos < 0) throw new Error("Valor de split não pode ser negativo.")
    if (split.status === "CONCLUIDO") {
      splitConcluidoBrutoCentavos += valorCentavos
    } else if (STATUS_SPLIT_EM_PROCESSAMENTO.has(split.status)) {
      splitEmProcessamentoBrutoCentavos += valorCentavos
    }
  }

  const splitConcluidoCentavos = Math.min(direitoTotalCentavos, splitConcluidoBrutoCentavos)
  const saldoAposConcluidoCentavos = direitoTotalCentavos - splitConcluidoCentavos
  const splitEmProcessamentoCentavos = Math.min(
    saldoAposConcluidoCentavos,
    splitEmProcessamentoBrutoCentavos,
  )

  return {
    direitoTotal: deCentavos(direitoTotalCentavos),
    splitConcluido: deCentavos(splitConcluidoCentavos),
    splitEmProcessamento: deCentavos(splitEmProcessamentoCentavos),
    repasseManual: deCentavos(
      direitoTotalCentavos - splitConcluidoCentavos - splitEmProcessamentoCentavos,
    ),
  }
}

export function modalidadesMensalidadeInterna(
  itens: ItemRepasseModalidadeCobranca[],
): ItemRepasseModalidade[] {
  return itens
    .filter((item) => !item.plataformaExterna)
    .map(({ plataformaExterna: _, ...item }) => item)
}

export function lerRepasseSnapshotMensalidade(
  snapshot: Prisma.JsonValue | null,
): ItemRepasseMensalidadeSnapshot[] {
  if (!Array.isArray(snapshot)) return []

  const itens: ItemRepasseMensalidadeSnapshot[] = []
  for (const item of snapshot) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue
    const registro = item as Record<string, Prisma.JsonValue>
    const plataformaExterna = registro.plataformaExterna
    if (
      plataformaExterna !== null &&
      plataformaExterna !== "WELLHUB" &&
      plataformaExterna !== "TOTALPASS"
    ) {
      continue
    }
    const valorBase = Number(registro.valorBase)
    const valorRepasseProfessor = Number(registro.valorRepasseProfessor)
    itens.push({
      modalidadeId: typeof registro.modalidadeId === "string" ? registro.modalidadeId : null,
      modalidadeNome: typeof registro.modalidadeNome === "string" ? registro.modalidadeNome : null,
      professorId: typeof registro.professorId === "string" ? registro.professorId : null,
      professorNome: typeof registro.professorNome === "string" ? registro.professorNome : null,
      plataformaExterna,
      valorBase: Number.isFinite(valorBase) && valorBase > 0 ? valorBase : 100,
      ...(Number.isFinite(valorRepasseProfessor) && valorRepasseProfessor > 0
        ? { valorRepasseProfessor }
        : {}),
    })
  }

  return itens
}

export function montarRepasseSnapshotMensalidade(params: {
  modalidadesPlano: Array<{
    plataformaExterna: Plataforma | null
    modalidade: {
      id: string
      nome: string
      valorRepasseProfessor: Prisma.Decimal
      turmas: Array<{
        professorId: string | null
        professor: { usuario: { nome: string } } | null
      }>
    }
  }>
}): ItemRepasseMensalidadeSnapshot[] {
  return params.modalidadesPlano.map((vinculo) => {
    const professores = new Map<string, string>()
    for (const turma of vinculo.modalidade.turmas) {
      if (turma.professorId) {
        professores.set(turma.professorId, turma.professor?.usuario.nome ?? "Professor")
      }
    }

    let professorId: string | null = null
    let professorNome =
      professores.size === 0 ? "Sem professor definido" : "Mais de um professor ativo"
    if (professores.size === 1) {
      const [id, nome] = Array.from(professores.entries())[0]
      professorId = id
      professorNome = nome
    }

    return {
      modalidadeId: vinculo.modalidade.id,
      modalidadeNome: vinculo.modalidade.nome,
      professorId,
      professorNome,
      plataformaExterna: vinculo.plataformaExterna,
      valorBase: CONFIGURACAO_REPASSE_PADRAO.valorBaseModalidade,
      valorRepasseProfessor: Number(vinculo.modalidade.valorRepasseProfessor),
    }
  })
}

export function mensagemStatusMensalidade(params: {
  competencia: string
  status: StatusMensalidade
}): { titulo: string; mensagem: string } {
  const conteudos: Record<StatusMensalidade, { titulo: string; mensagem: string }> = {
    EM_ABERTO: {
      titulo: "Mensalidade em aberto",
      mensagem: "está em aberto",
    },
    PAGA: {
      titulo: "Pagamento confirmado",
      mensagem: "foi paga",
    },
    VENCIDA: {
      titulo: "Mensalidade vencida",
      mensagem: "está vencida",
    },
    CANCELADA: {
      titulo: "Mensalidade cancelada",
      mensagem: "foi cancelada",
    },
    ISENTA: {
      titulo: "Mensalidade isenta",
      mensagem: "foi marcada como isenta",
    },
  }
  const conteudo = conteudos[params.status]
  return {
    titulo: conteudo.titulo,
    mensagem: `A mensalidade de ${formatarCompetencia(params.competencia)} ${conteudo.mensagem}.`,
  }
}

export function mensagemLembreteVencimentoMensalidade(params: {
  alunoNome: string
  competencia: string
  vencimento: Date
  valor: number
}): { titulo: string; mensagem: string } {
  return {
    titulo: "Mensalidade vence amanhã",
    mensagem: `${params.alunoNome}: mensalidade de ${formatarCompetencia(params.competencia)}, no valor de ${formatarBRL(params.valor)}, vence em ${formatarData(params.vencimento)}.`,
  }
}

export function mensagemLembretePagamentoMensalidadeAluno(params: {
  competencia: string
  vencimento: Date
  valor: number
}): { titulo: string; mensagem: string } {
  return {
    titulo: "Mensalidade vence em 5 dias",
    mensagem: `Sua mensalidade de ${formatarCompetencia(params.competencia)}, no valor de ${formatarBRL(params.valor)}, vence em ${formatarData(params.vencimento)}. O pagamento via Pix está disponível no financeiro.`,
  }
}

export function mensagemInadimplenciaMensalidade(params: {
  alunoNome: string
  competencia: string
  vencimento: Date
  valor: number
}): { titulo: string; mensagem: string } {
  return {
    titulo: "Mensalidade em atraso",
    mensagem: `${params.alunoNome}: mensalidade de ${formatarCompetencia(params.competencia)}, no valor de ${formatarBRL(params.valor)}, vencida em ${formatarData(params.vencimento)}.`,
  }
}

export function mensagemInadimplenciaMensalidadeAluno(params: {
  competencia: string
  vencimento: Date
  valor: number
}): { titulo: string; mensagem: string } {
  return {
    titulo: "Mensalidade em atraso",
    mensagem: `Sua mensalidade de ${formatarCompetencia(params.competencia)}, no valor de ${formatarBRL(params.valor)}, venceu em ${formatarData(params.vencimento)}. Consulte o financeiro para regularizar.`,
  }
}

export function mensagemPagamentoAvulso(params: {
  tipo: TipoPagamento
  valor: number
  descricao?: string | null
}): { titulo: string; mensagem: string } {
  const rotulos: Record<TipoPagamento, string> = {
    AULA_UNICA: "aula única",
    DIARIA: "diária",
    PACOTE: "pacote",
    SEMINARIO: "seminário",
    EVENTO: "evento",
    EXAME: "exame",
    PRODUTO: "produto",
  }
  const valor = formatarBRL(params.valor)
  const rotulo = rotulos[params.tipo]
  const descricao = params.descricao?.trim().replace(/[.!?]+$/, "")
  return {
    titulo: "Pagamento registrado",
    mensagem: `${rotulo.charAt(0).toUpperCase()}${rotulo.slice(1)}: ${valor}${descricao ? `. ${descricao}` : ""}.`,
  }
}

function conteudosFinanceirosLegados(params: {
  contexto: "ALUNO_CINCO_DIAS" | "EQUIPE_AMANHA" | "EQUIPE_ATRASO"
  alunoNome?: string
  competencia: string
  vencimento: Date
  valor: number
}): Array<{ titulo: string; mensagem: string }> {
  if (params.contexto === "ALUNO_CINCO_DIAS") {
    return [
      {
        titulo: "Sua mensalidade vence em 5 dias",
        mensagem: `${params.competencia}: vencimento em ${formatarData(params.vencimento)}, valor ${formatarBRL(params.valor)}. Acesse o Financeiro para pagar via PIX.`,
      },
    ]
  }

  if (params.contexto === "EQUIPE_AMANHA") {
    return [
      {
        titulo: "Mensalidade vence amanhã",
        mensagem: `${params.alunoNome} · ${params.competencia}: vence em ${formatarData(params.vencimento)}, valor ${formatarBRL(params.valor)}.`,
      },
    ]
  }

  return [
    {
      titulo: "Mensalidade inadimplente",
      mensagem: `${params.alunoNome} · ${params.competencia}: vencida desde ${formatarData(params.vencimento)}, valor ${formatarBRL(params.valor)}.`,
    },
  ]
}

export async function criarPlano(params: {
  nome: string
  valor: number
  valorBase?: number
  periodicidade: Periodicidade
  limiteAulas?: number | null
  quantidadeModalidadesMatricula: number | null
  padrao: boolean
  autorId: string
}) {
  if (
    !Number.isFinite(params.valor) ||
    params.valor < 0 ||
    !Number.isFinite(params.valorBase ?? params.valor) ||
    (params.valorBase ?? params.valor) < params.valor
  ) {
    return {
      ok: false as const,
      motivo: "O valor base deve ser maior ou igual ao valor com desconto.",
    }
  }

  if (params.padrao && params.periodicidade !== "MENSAL") {
    return { ok: false as const, motivo: "O plano padrão precisa ter periodicidade mensal." }
  }
  if (params.padrao && params.quantidadeModalidadesMatricula !== 1) {
    return {
      ok: false as const,
      motivo: "O plano padrão precisa ser a oferta de 1 modalidade na matrícula online.",
    }
  }
  if (params.quantidadeModalidadesMatricula !== null && params.periodicidade !== "MENSAL") {
    return {
      ok: false as const,
      motivo: "O plano oferecido na matrícula online precisa ter periodicidade mensal.",
    }
  }
  if (
    params.quantidadeModalidadesMatricula !== null &&
    !(params.padrao && params.quantidadeModalidadesMatricula === 1) &&
    (await db.plano.findFirst({
      where: { quantidadeModalidadesMatricula: params.quantidadeModalidadesMatricula },
      select: { id: true },
    }))
  ) {
    return {
      ok: false as const,
      motivo: "Já existe um plano para esta quantidade de modalidades na matrícula online.",
    }
  }

  const plano = await db.$transaction(async (tx) => {
    if (params.padrao) {
      await tx.plano.updateMany({
        where: {
          OR: [{ padrao: true }, { quantidadeModalidadesMatricula: 1 }],
        },
        data: { padrao: false, quantidadeModalidadesMatricula: null },
      })
    }
    const criado = await tx.plano.create({
      data: {
        nome: params.nome,
        valor: params.valor,
        valorBase: params.valorBase ?? params.valor,
        periodicidade: params.periodicidade,
        limiteAulas: params.limiteAulas ?? null,
        quantidadeModalidadesMatricula: params.quantidadeModalidadesMatricula,
        padrao: params.padrao,
      },
    })

    await registrarLog(
      {
        autorId: params.autorId,
        acao: "PLANO",
        entidade: "Plano",
        entidadeId: criado.id,
        valorNovo: serializarPlano(criado),
      },
      tx,
    )
    return criado
  })

  return { ok: true as const, plano }
}

export async function atualizarPlano(params: {
  planoId: string
  nome: string
  valor: number
  valorBase?: number
  periodicidade: Periodicidade
  limiteAulas?: number | null
  quantidadeModalidadesMatricula: number | null
  ativo: boolean
  padrao: boolean
  autorId: string
}) {
  if (
    !Number.isFinite(params.valor) ||
    params.valor < 0 ||
    !Number.isFinite(params.valorBase ?? params.valor) ||
    (params.valorBase ?? params.valor) < params.valor
  ) {
    return {
      ok: false as const,
      motivo: "O valor base deve ser maior ou igual ao valor com desconto.",
    }
  }

  const anterior = await db.plano.findUnique({
    where: { id: params.planoId },
    select: {
      id: true,
      nome: true,
      valor: true,
      valorBase: true,
      periodicidade: true,
      limiteAulas: true,
      quantidadeModalidadesMatricula: true,
      ativo: true,
      padrao: true,
      familia: true,
      alunoAntigo: true,
    },
  })
  if (!anterior) return { ok: false as const, motivo: "Plano não encontrado." }
  if (anterior.familia && (params.padrao || params.quantidadeModalidadesMatricula !== null))
    return {
      ok: false as const,
      motivo: "O plano família não pode ser padrão nem uma oferta de matrícula individual.",
    }
  if (
    anterior.alunoAntigo &&
    (params.padrao ||
      params.quantidadeModalidadesMatricula !== null ||
      params.periodicidade !== "MENSAL")
  )
    return {
      ok: false as const,
      motivo:
        "O plano de alunos antigos precisa ser mensal e não pode ser uma oferta pública ou padrão.",
    }
  if (params.padrao && (!params.ativo || params.periodicidade !== "MENSAL")) {
    return { ok: false as const, motivo: "O plano padrão precisa estar ativo e ser mensal." }
  }
  if (params.padrao && params.quantidadeModalidadesMatricula !== 1) {
    return {
      ok: false as const,
      motivo: "O plano padrão precisa ser a oferta de 1 modalidade na matrícula online.",
    }
  }
  if (
    params.quantidadeModalidadesMatricula !== null &&
    (!params.ativo || params.periodicidade !== "MENSAL")
  ) {
    return {
      ok: false as const,
      motivo: "O plano oferecido na matrícula online precisa estar ativo e ser mensal.",
    }
  }
  if (
    params.quantidadeModalidadesMatricula !== null &&
    !(params.padrao && params.quantidadeModalidadesMatricula === 1) &&
    (await db.plano.findFirst({
      where: {
        quantidadeModalidadesMatricula: params.quantidadeModalidadesMatricula,
        id: { not: params.planoId },
      },
      select: { id: true },
    }))
  ) {
    return {
      ok: false as const,
      motivo: "Já existe um plano para esta quantidade de modalidades na matrícula online.",
    }
  }
  if (anterior.padrao && !params.padrao) {
    return {
      ok: false as const,
      motivo: "Defina outro plano como padrão antes de remover este vínculo.",
    }
  }

  const plano = await db.$transaction(async (tx) => {
    if (params.padrao) {
      await tx.plano.updateMany({
        where: {
          id: { not: params.planoId },
          OR: [{ padrao: true }, { quantidadeModalidadesMatricula: 1 }],
        },
        data: { padrao: false, quantidadeModalidadesMatricula: null },
      })
    }
    const atualizado = await tx.plano.update({
      where: { id: params.planoId },
      data: {
        nome: params.nome,
        valor: params.valor,
        valorBase: params.valorBase ?? params.valor,
        periodicidade: params.periodicidade,
        limiteAulas: params.limiteAulas ?? null,
        quantidadeModalidadesMatricula: params.quantidadeModalidadesMatricula,
        ativo: params.ativo,
        padrao: params.padrao,
      },
    })

    await registrarLog(
      {
        autorId: params.autorId,
        acao: "PLANO",
        entidade: "Plano",
        entidadeId: atualizado.id,
        valorAntigo: serializarPlano(anterior),
        valorNovo: serializarPlano(atualizado),
      },
      tx,
    )

    return atualizado
  })

  return { ok: true as const, plano }
}

export async function excluirPlano(params: {
  planoId: string
  planoDestinoId?: string | null
  autorId: string
}) {
  const plano = await db.plano.findUnique({
    where: { id: params.planoId },
    select: {
      id: true,
      nome: true,
      valor: true,
      valorBase: true,
      periodicidade: true,
      limiteAulas: true,
      quantidadeModalidadesMatricula: true,
      ativo: true,
      padrao: true,
      _count: { select: { alunos: true, mensalidades: true } },
    },
  })
  if (!plano) return { ok: false as const, motivo: "Plano não encontrado." }
  if (plano.padrao) {
    return {
      ok: false as const,
      motivo: "Defina outro plano como padrão antes de excluir este plano.",
    }
  }

  let planoDestino: { id: string; nome: string; familia: boolean } | null = null
  if (plano._count.alunos > 0) {
    if (!params.planoDestinoId) {
      return {
        ok: false as const,
        motivo: "Escolha um plano para migrar os alunos vinculados.",
      }
    }
    if (params.planoDestinoId === params.planoId) {
      return { ok: false as const, motivo: "Escolha um plano de destino diferente." }
    }
    planoDestino = await db.plano.findUnique({
      where: { id: params.planoDestinoId },
      select: { id: true, nome: true, familia: true },
    })
    if (!planoDestino) return { ok: false as const, motivo: "Plano de destino não encontrado." }
    if (planoDestino.familia) return { ok: false as const, motivo: MOTIVO_VINCULO_PLANO_FAMILIA }
  }

  await db.$transaction(async (tx) => {
    if (planoDestino) {
      await tx.aluno.updateMany({
        where: { planoId: params.planoId },
        data: { planoId: planoDestino.id },
      })
    }

    await tx.plano.delete({ where: { id: params.planoId } })

    await registrarLog(
      {
        autorId: params.autorId,
        acao: "PLANO",
        entidade: "Plano",
        entidadeId: plano.id,
        valorAntigo: {
          ...serializarPlano(plano),
          alunosVinculados: plano._count.alunos,
          mensalidadesHistoricas: plano._count.mensalidades,
        },
        valorNovo: {
          excluido: true,
          alunosMigrados: plano._count.alunos,
          planoDestinoId: planoDestino?.id ?? null,
          planoDestinoNome: planoDestino?.nome ?? null,
          mensalidadesMantidasSemPlano: plano._count.mensalidades,
        },
      },
      tx,
    )
  })

  return { ok: true as const, alunosMigrados: plano._count.alunos }
}

export async function vincularPlanoMensalista(params: {
  alunoId: string
  planoId: string
  diaVencimento: number
  modalidadeIds: string[]
  autorId: string
}) {
  const anterior = await db.aluno.findUnique({
    where: { id: params.alunoId },
    select: {
      tipo: true,
      planoId: true,
      diaVencimento: true,
      vencimentoMesSeguinte: true,
      modalidades: { select: { id: true } },
      modalidadesPlano: { select: { modalidadeId: true, plataformaExterna: true } },
    },
  })
  if (!anterior) return { ok: false as const, motivo: "Aluno não encontrado." }
  if (
    !(await validarNovoVinculoPlanoFamilia(db, {
      planoId: params.planoId,
      planoAnteriorId: anterior.planoId,
      alunoId: params.alunoId,
    }))
  )
    return { ok: false as const, motivo: MOTIVO_VINCULO_PLANO_FAMILIA }

  const modalidadeIds = Array.from(new Set(params.modalidadeIds))
  const modalidadesDoAluno = new Set(anterior.modalidades.map((modalidade) => modalidade.id))
  const modalidadeInvalida = modalidadeIds.some((id) => !modalidadesDoAluno.has(id))
  if (modalidadeInvalida) {
    return {
      ok: false as const,
      motivo: "Selecione apenas modalidades vinculadas ao cadastro do aluno.",
    }
  }

  const aluno = await db.$transaction(async (tx) => {
    const atualizado = await tx.aluno.update({
      where: { id: params.alunoId },
      data: {
        tipo: tipoAposVinculoPlano(anterior.tipo),
        planoId: params.planoId,
        diaVencimento: params.diaVencimento,
        vencimentoMesSeguinte:
          params.diaVencimento === 1 && anterior.vencimentoMesSeguinte === true,
      },
    })

    await tx.alunoPlanoModalidade.deleteMany({ where: { alunoId: params.alunoId } })
    const modalidadesExternas = anterior.modalidadesPlano.filter(
      (modalidade) =>
        modalidade.plataformaExterna &&
        modalidadesDoAluno.has(modalidade.modalidadeId) &&
        !modalidadeIds.includes(modalidade.modalidadeId),
    )
    await tx.alunoPlanoModalidade.createMany({
      data: [
        ...modalidadeIds.map((modalidadeId) => ({
          alunoId: params.alunoId,
          modalidadeId,
          plataformaExterna: null,
        })),
        ...modalidadesExternas.map((modalidade) => ({
          alunoId: params.alunoId,
          modalidadeId: modalidade.modalidadeId,
          plataformaExterna: modalidade.plataformaExterna,
        })),
      ],
      skipDuplicates: true,
    })
    const mensalidadesVencimentoAtualizadas = await atualizarVencimentosMensalidadesAluno(tx, {
      alunoId: params.alunoId,
      diaVencimentoAnterior: anterior.diaVencimento,
      diaVencimentoNovo: atualizado.diaVencimento,
      vencimentoMesSeguinteAnterior: anterior.vencimentoMesSeguinte,
      vencimentoMesSeguinteNovo: atualizado.vencimentoMesSeguinte,
      autorId: params.autorId,
    })

    await registrarLog(
      {
        autorId: params.autorId,
        acao: "PLANO",
        entidade: "Aluno",
        entidadeId: params.alunoId,
        valorAntigo: serializarVinculo({
          ...anterior,
          modalidadeIds: anterior.modalidadesPlano
            .filter((modalidade) => !modalidade.plataformaExterna)
            .map((modalidade) => modalidade.modalidadeId),
          modalidadesExternas,
        }),
        valorNovo: serializarVinculo({
          tipo: atualizado.tipo,
          planoId: atualizado.planoId,
          diaVencimento: atualizado.diaVencimento,
          vencimentoMesSeguinte: atualizado.vencimentoMesSeguinte,
          modalidadeIds,
          modalidadesExternas,
          mensalidadesVencimentoAtualizadas,
        }),
      },
      tx,
    )

    return atualizado
  })

  return { ok: true as const, aluno }
}

export async function gerarMensalidade(params: {
  alunoId: string
  competencia: string
  autorId?: string
}) {
  const resultado = await obterOuCriarMensalidade({ ...params, somenteOperacional: true })
  if (!resultado.ok) return resultado
  return { ok: true as const, mensalidade: resultado.mensalidade, criada: resultado.criada }
}

async function obterOuCriarMensalidade(params: {
  alunoId: string
  competencia: string
  autorId?: string
  somenteOperacional?: boolean
  agora?: Date
}) {
  return db.$transaction((tx) => obterOuCriarMensalidadeNaTransacao(tx, params))
}

export async function prepararMensalidadeAntecipada(params: {
  alunoId: string
  competencia: string
  autorId: string
  agora?: Date
}) {
  if (!competenciasParaAdiantar(params.agora).includes(params.competencia)) {
    return { ok: false as const, motivo: "Selecione o mês atual ou um dos dois próximos meses." }
  }
  return db.$transaction((tx) =>
    obterOuCriarMensalidadeNaTransacao(tx, {
      ...params,
      somenteOperacional: true,
      notificarDisponibilidade: false,
      antecipacao: true,
    }),
  )
}

export async function obterOuCriarMensalidadeNaTransacao(
  tx: Prisma.TransactionClient,
  params: {
    alunoId: string
    competencia: string
    autorId?: string
    somenteOperacional?: boolean
    notificarDisponibilidade?: boolean
    antecipacao?: boolean
    agora?: Date
  },
) {
  if (params.somenteOperacional) {
    await tx.$queryRaw`SELECT "id" FROM "Mensalidade" WHERE "alunoId" = ${params.alunoId} ORDER BY "id" FOR UPDATE`
    await tx.$queryRaw`SELECT "id" FROM "Aluno" WHERE "id" = ${params.alunoId} FOR UPDATE`
    const atual = await tx.aluno.findUnique({
      where: { id: params.alunoId },
      select: { status: true },
    })
    if (
      !atual ||
      !STATUS_ALUNO_OPERACIONAIS.includes(
        atual.status as (typeof STATUS_ALUNO_OPERACIONAIS)[number],
      )
    )
      return { ok: false as const, motivo: "Aluno não está ativo para geração de mensalidade." }
  }
  const aluno = await tx.aluno.findUnique({
    where: { id: params.alunoId },
    include: {
      plano: true,
      modalidadesPlano: {
        select: {
          plataformaExterna: true,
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
  if (!aluno) return { ok: false as const, motivo: "Aluno não encontrado." }
  if (params.antecipacao) {
    if (!planoPermiteAdiantamento(aluno.plano)) {
      return { ok: false as const, motivo: MOTIVO_ANTECIPACAO_PLANO }
    }
    if (
      aluno.tipoCobrancaPix !== "MENSAL" ||
      (await tx.contratoPixAutomatico.findFirst({
        where: { alunoId: aluno.id, status: { in: [...STATUS_PIX_AUTOMATICO_EM_ANDAMENTO] } },
        select: { id: true },
      }))
    ) {
      return { ok: false as const, motivo: MOTIVO_ANTECIPACAO_PIX_AUTOMATICO }
    }
  }
  if (!aluno.plano) {
    return {
      ok: false as const,
      motivo: "Mensalidade interna exige plano vinculado ao aluno.",
    }
  }
  const repasseSnapshot = montarRepasseSnapshotMensalidade({
    modalidadesPlano: aluno.modalidadesPlano,
  })
  const modalidadesInternas = repasseSnapshot.filter((modalidade) => !modalidade.plataformaExterna)
  if (modalidadesInternas.length === 0) {
    return {
      ok: false as const,
      motivo: "Mensalidade interna exige ao menos uma modalidade contratada no vínculo do aluno.",
    }
  }
  const plano = aluno.plano

  const existente = await tx.mensalidade.findUnique({
    where: {
      alunoId_competencia: { alunoId: aluno.id, competencia: params.competencia },
    },
  })
  if (existente) return { ok: true as const, mensalidade: existente, criada: false }

  const criada = await tx.mensalidade.create({
    data: {
      alunoId: aluno.id,
      planoId: plano.id,
      competencia: params.competencia,
      valor: resumoAdimplencia(
        {
          status: "EM_ABERTO",
          vencimento: vencimentoDaCompetencia(
            params.competencia,
            aluno.diaVencimento,
            aluno.vencimentoMesSeguinte,
          ),
          valor: plano.valor,
          valorBase: plano.valorBase ?? plano.valor,
          valorComDesconto: plano.valor,
        },
        params.agora,
      ).valorAtual,
      valorBase: plano.valorBase ?? plano.valor,
      valorComDesconto: plano.valor,
      vencimento: vencimentoDaCompetencia(
        params.competencia,
        aluno.diaVencimento,
        aluno.vencimentoMesSeguinte,
      ),
      repasseSnapshot: repasseSnapshot as unknown as Prisma.InputJsonValue,
    },
  })

  if (params.autorId) {
    await registrarLog(
      {
        autorId: params.autorId,
        acao: "PAGAMENTO",
        entidade: "Mensalidade",
        entidadeId: criada.id,
        valorNovo: {
          alunoId: aluno.id,
          competencia: criada.competencia,
          valor: Number(criada.valor),
          diaVencimento: aluno.diaVencimento,
          vencimentoMesSeguinte: aluno.vencimentoMesSeguinte,
          modalidadeIds: modalidadesInternas.map((modalidade) => modalidade.modalidadeId),
          repasseSnapshot,
          vencimento: criada.vencimento.toISOString(),
          status: criada.status,
        },
      },
      tx,
    )
  }

  if (params.notificarDisponibilidade !== false) {
    await criarNotificacao(tx, {
      usuarioId: aluno.usuarioId,
      tipo: "FINANCEIRO",
      titulo: "Nova mensalidade disponível",
      mensagem: `Mensalidade de ${formatarCompetencia(criada.competencia)}: ${formatarBRL(Number(criada.valor))}. Vencimento em ${formatarData(criada.vencimento)}.`,
    })
  }

  return { ok: true as const, mensalidade: criada, criada: true }
}

export async function gerarMensalidadesRecorrentes(params?: { competencia?: string }) {
  const competencia = params?.competencia ?? chaveCompetencia()
  const alunos = await db.aluno.findMany({
    where: {
      planoId: { not: null },
      status: { in: [...STATUS_ALUNO_OPERACIONAIS] },
    },
    select: { id: true },
    orderBy: { criadoEm: "asc" },
  })

  let criadas = 0
  let existentes = 0
  const puladas: Array<{ alunoId: string; motivo: string }> = []

  for (const aluno of alunos) {
    const resultado = await obterOuCriarMensalidade({
      alunoId: aluno.id,
      competencia,
      somenteOperacional: true,
    })
    if (!resultado.ok) {
      puladas.push({ alunoId: aluno.id, motivo: resultado.motivo })
      continue
    }
    if (resultado.criada) criadas++
    else existentes++
  }

  return {
    ok: true as const,
    competencia,
    alunosProcessados: alunos.length,
    criadas,
    existentes,
    puladas,
  }
}

/** Disponibiliza só a próxima competência que já precisa do aviso de cinco dias. */
export async function gerarMensalidadesParaLembrete(params?: { agora?: Date }) {
  const agora = params?.agora ?? new Date()
  const alvo = new Date(inicioDoDiaAcademia(agora).getTime() + 5 * 86_400_000)
  const competencia = chaveCompetencia(alvo)
  let criadas = 0
  let existentes = 0
  const puladas: Array<{ alunoId: string; motivo: string }> = []

  // A rotina recorrente já disponibiliza o mês atual. Não antecipa todos os alunos.
  if (competencia === chaveCompetencia(agora)) return { criadas, existentes, puladas }

  const alunos = await db.aluno.findMany({
    where: {
      planoId: { not: null },
      status: { in: [...STATUS_ALUNO_OPERACIONAIS] },
      usuario: { ativo: true },
      vencimentoMesSeguinte: false,
    },
    select: { id: true, diaVencimento: true, vencimentoMesSeguinte: true },
    orderBy: { criadoEm: "asc" },
  })
  for (const aluno of alunos) {
    const vencimento = vencimentoDaCompetencia(
      competencia,
      aluno.diaVencimento,
      aluno.vencimentoMesSeguinte,
    )
    if (inicioDoDiaAcademia(vencimento).getTime() !== alvo.getTime()) continue
    const resultado = await obterOuCriarMensalidade({
      alunoId: aluno.id,
      competencia,
      somenteOperacional: true,
      agora,
    })
    if (!resultado.ok) puladas.push({ alunoId: aluno.id, motivo: resultado.motivo })
    else if (resultado.criada) criadas++
    else existentes++
  }
  return { criadas, existentes, puladas }
}

export async function baixarMensalidade(params: {
  mensalidadeId: string
  formaPagamento?: string | null
  observacao?: string | null
  autorId: string
}) {
  return db.$transaction((tx) => baixarMensalidadeNaTransacao(tx, params))
}

async function baixarMensalidadeNaTransacao(
  tx: Prisma.TransactionClient,
  params: {
    mensalidadeId: string
    formaPagamento?: string | null
    observacao?: string | null
    pagoEm?: Date
    agora?: Date
    autorId: string | null
  },
) {
  const mensalidade = await tx.mensalidade.findUnique({
    where: { id: params.mensalidadeId },
    include: {
      aluno: { select: { usuarioId: true, usuario: { select: { nome: true } } } },
      cobrancasAsaas: { where: { ativa: true }, select: { ativa: true } },
    },
  })
  if (!mensalidade) return { ok: false as const, motivo: "Mensalidade não encontrada." }
  if (mensalidade.status === "PAGA") {
    return {
      ok: false as const,
      motivo: mensalidade.pagoEm
        ? `Competência já paga em ${formatarData(mensalidade.pagoEm)}.`
        : "Competência já paga.",
    }
  }
  if (mensalidade.status === "ISENTA") {
    return { ok: false as const, motivo: "Mensalidade já está quitada." }
  }
  if (cobrancaAsaasBloqueiaAlteracaoManual(mensalidade.cobrancasAsaas)) {
    return { ok: false as const, motivo: MOTIVO_COBRANCA_ASAAS_EM_ANDAMENTO }
  }

  await bloquearMensalidadeFinanceira(tx, params.mensalidadeId)
  const bloqueioTrancamento = await bloqueioAlteracaoManualPorTrancamento(tx, {
    alunoId: mensalidade.alunoId,
  })
  if (bloqueioTrancamento) return { ok: false as const, motivo: bloqueioTrancamento }
  const cobrancasAtivas = await tx.cobrancaAsaas.findMany({
    where: { mensalidadeId: params.mensalidadeId, ativa: true },
    select: { ativa: true },
  })
  if (cobrancaAsaasBloqueiaAlteracaoManual(cobrancasAtivas)) {
    return { ok: false as const, motivo: MOTIVO_COBRANCA_ASAAS_EM_ANDAMENTO }
  }

  const alterada = await tx.mensalidade.updateMany({
    where: {
      id: params.mensalidadeId,
      status: mensalidade.status,
      atualizadoEm: mensalidade.atualizadoEm,
    },
    data: {
      status: "PAGA",
      valor:
        params.formaPagamento === "PIX_ASAAS" && params.pagoEm
          ? mensalidade.valor
          : resumoAdimplencia(mensalidade, params.pagoEm ?? params.agora ?? new Date()).valorAtual,
      pagoEm: params.pagoEm ?? new Date(),
      formaPagamento: params.formaPagamento ?? null,
      cobrancaQuitacaoAsaasId: null,
      observacao: params.observacao ?? mensalidade.observacao,
    },
  })
  if (alterada.count === 0) {
    return { ok: false as const, motivo: "A mensalidade foi alterada por outra operação." }
  }

  await tx.cobrancaAsaas.updateMany({
    where: { mensalidadeId: params.mensalidadeId, estornoParcialPendenteEm: { not: null } },
    data: { estornoParcialPendenteEm: null },
  })
  const nova = await tx.mensalidade.findUniqueOrThrow({
    where: { id: params.mensalidadeId },
  })

  await registrarLog(
    {
      autorId: params.autorId,
      acao: "PAGAMENTO",
      entidade: "Mensalidade",
      entidadeId: mensalidade.id,
      valorAntigo: {
        alunoId: mensalidade.alunoId,
        alunoNome: mensalidade.aluno.usuario.nome,
        competencia: mensalidade.competencia,
        valor: Number(mensalidade.valor),
        status: mensalidade.status,
      },
      valorNovo: {
        alunoId: nova.alunoId,
        alunoNome: mensalidade.aluno.usuario.nome,
        competencia: nova.competencia,
        valor: Number(nova.valor),
        status: nova.status,
        pagoEm: nova.pagoEm?.toISOString() ?? null,
        formaPagamento: nova.formaPagamento,
      },
      justificativa: params.observacao ?? null,
    },
    tx,
  )

  await criarNotificacao(tx, {
    usuarioId: mensalidade.aluno.usuarioId,
    tipo: "FINANCEIRO",
    ...mensagemStatusMensalidade({ competencia: nova.competencia, status: nova.status }),
  })

  await sincronizarStatusFinanceiroAluno(
    tx,
    nova.alunoId,
    params.agora ?? new Date(),
    params.autorId ?? undefined,
  )

  return { ok: true as const, mensalidade: nova }
}

export async function registrarMensalidadeInicialPaga(
  tx: Prisma.TransactionClient,
  params: {
    alunoId: string
    competenciaEsperada: string
    pagoEm: Date
    formaPagamento?: string | null
    observacao?: string | null
    autorId: string
    agora?: Date
  },
) {
  const agora = params.agora ?? new Date()
  const competenciaAtual = chaveCompetencia(agora)
  if (params.competenciaEsperada !== competenciaAtual) {
    return {
      ok: false as const,
      motivo: "A competência mudou. Atualize a página e informe o pagamento novamente.",
    }
  }
  if (params.pagoEm.getTime() >= fimExclusivoDoDiaAcademia(agora).getTime()) {
    return { ok: false as const, motivo: "A data do pagamento não pode estar no futuro." }
  }

  const mensalidade = await obterOuCriarMensalidadeNaTransacao(tx, {
    alunoId: params.alunoId,
    competencia: competenciaAtual,
    autorId: params.autorId,
  })
  if (!mensalidade.ok) return mensalidade

  return baixarMensalidadeNaTransacao(tx, {
    mensalidadeId: mensalidade.mensalidade.id,
    pagoEm: params.pagoEm,
    agora,
    formaPagamento: params.formaPagamento,
    observacao: params.observacao ?? "Pagamento informado no cadastro do aluno.",
    autorId: params.autorId,
  })
}

export async function registrarMensalidadeInicialPagaAsaas(
  tx: Prisma.TransactionClient,
  params: {
    alunoId: string
    competencia: string
    valor: Prisma.Decimal | number
    pagoEm: Date
    autorId: string | null
    agora?: Date
  },
) {
  const agora = params.agora ?? new Date()
  if (params.pagoEm.getTime() >= fimExclusivoDoDiaAcademia(agora).getTime()) {
    return { ok: false as const, motivo: "A data do pagamento Asaas não pode estar no futuro." }
  }
  const mensalidade = await obterOuCriarMensalidadeNaTransacao(tx, {
    alunoId: params.alunoId,
    competencia: params.competencia,
    autorId: params.autorId ?? undefined,
  })
  if (!mensalidade.ok) return mensalidade
  if (Number(mensalidade.mensalidade.valor) !== Number(params.valor)) {
    await tx.mensalidade.update({
      where: { id: mensalidade.mensalidade.id },
      data: { valor: params.valor },
    })
  }
  return baixarMensalidadeNaTransacao(tx, {
    mensalidadeId: mensalidade.mensalidade.id,
    pagoEm: params.pagoEm,
    agora,
    formaPagamento: "PIX_ASAAS",
    observacao: "Primeira mensalidade confirmada pelo Asaas antes da aprovação da matrícula.",
    autorId: params.autorId,
  })
}

export async function darBaixaMensalidadeAluno(params: {
  alunoId: string
  competencia: string
  formaPagamento?: string | null
  observacao?: string | null
  autorId: string
}) {
  const mensalidade = await gerarMensalidade({
    alunoId: params.alunoId,
    competencia: params.competencia,
    autorId: params.autorId,
  })
  if (!mensalidade.ok) return mensalidade

  return baixarMensalidade({
    mensalidadeId: mensalidade.mensalidade.id,
    formaPagamento: params.formaPagamento,
    observacao: params.observacao,
    autorId: params.autorId,
  })
}

export async function atualizarStatusMensalidade(params: {
  mensalidadeId: string
  status: StatusMensalidade
  formaPagamento?: string | null
  observacao?: string | null
  autorId: string
}) {
  const mensalidade = await db.mensalidade.findUnique({
    where: { id: params.mensalidadeId },
    include: {
      aluno: { select: { usuarioId: true, usuario: { select: { nome: true } } } },
      cobrancasAsaas: { where: { ativa: true }, select: { ativa: true } },
    },
  })
  if (!mensalidade) return { ok: false as const, motivo: "Mensalidade não encontrada." }
  if (cobrancaAsaasBloqueiaAlteracaoManual(mensalidade.cobrancasAsaas)) {
    return { ok: false as const, motivo: MOTIVO_COBRANCA_ASAAS_EM_ANDAMENTO }
  }

  const atualizada = await db.$transaction(async (tx) => {
    await bloquearMensalidadeFinanceira(tx, params.mensalidadeId)
    const bloqueioTrancamento = await bloqueioAlteracaoManualPorTrancamento(tx, {
      alunoId: mensalidade.alunoId,
      reabrindoIsenta: mensalidade.status === "ISENTA",
    })
    if (bloqueioTrancamento) return { motivo: bloqueioTrancamento }
    const cobrancasAtivas = await tx.cobrancaAsaas.findMany({
      where: { mensalidadeId: params.mensalidadeId, ativa: true },
      select: { ativa: true },
    })
    if (cobrancaAsaasBloqueiaAlteracaoManual(cobrancasAtivas)) {
      return ALTERACAO_MANUAL_BLOQUEADA
    }
    const alterada = await tx.mensalidade.updateMany({
      where: {
        id: params.mensalidadeId,
        status: mensalidade.status,
        atualizadoEm: mensalidade.atualizadoEm,
      },
      data: {
        status: params.status,
        valor: resumoAdimplencia({
          ...mensalidade,
          status: params.status === "PAGA" ? mensalidade.status : params.status,
        }).valorAtual,
        pagoEm: params.status === "PAGA" ? (mensalidade.pagoEm ?? new Date()) : null,
        formaPagamento:
          params.status === "PAGA" ? (params.formaPagamento ?? mensalidade.formaPagamento) : null,
        cobrancaQuitacaoAsaasId: null,
        observacao: params.observacao ?? mensalidade.observacao,
      },
    })
    if (alterada.count === 0) return null
    await tx.cobrancaAsaas.updateMany({
      where: { mensalidadeId: params.mensalidadeId, estornoParcialPendenteEm: { not: null } },
      data: { estornoParcialPendenteEm: null },
    })
    const nova = await tx.mensalidade.findUniqueOrThrow({
      where: { id: params.mensalidadeId },
    })

    await registrarLog(
      {
        autorId: params.autorId,
        acao: "PAGAMENTO",
        entidade: "Mensalidade",
        entidadeId: mensalidade.id,
        valorAntigo: {
          alunoId: mensalidade.alunoId,
          alunoNome: mensalidade.aluno.usuario.nome,
          competencia: mensalidade.competencia,
          valor: Number(mensalidade.valor),
          status: mensalidade.status,
          pagoEm: mensalidade.pagoEm?.toISOString() ?? null,
          formaPagamento: mensalidade.formaPagamento,
          observacao: mensalidade.observacao,
        },
        valorNovo: {
          alunoId: nova.alunoId,
          alunoNome: mensalidade.aluno.usuario.nome,
          competencia: nova.competencia,
          valor: Number(nova.valor),
          status: nova.status,
          pagoEm: nova.pagoEm?.toISOString() ?? null,
          formaPagamento: nova.formaPagamento,
          observacao: nova.observacao,
        },
        justificativa: params.observacao ?? null,
      },
      tx,
    )

    await criarNotificacao(tx, {
      usuarioId: mensalidade.aluno.usuarioId,
      tipo: "FINANCEIRO",
      ...mensagemStatusMensalidade({ competencia: nova.competencia, status: nova.status }),
    })

    await sincronizarStatusFinanceiroAluno(tx, nova.alunoId, new Date(), params.autorId)

    return nova
  })

  if (atualizada === ALTERACAO_MANUAL_BLOQUEADA) {
    return { ok: false as const, motivo: MOTIVO_COBRANCA_ASAAS_EM_ANDAMENTO }
  }
  if (atualizada && "motivo" in atualizada) {
    return { ok: false as const, motivo: atualizada.motivo }
  }
  if (!atualizada) {
    return { ok: false as const, motivo: "A mensalidade foi alterada por outra operação." }
  }

  return { ok: true as const, mensalidade: atualizada }
}

export async function registrarPagamentoAvulso(params: {
  alunoId?: string | null
  tipo: TipoPagamento
  valor: number
  descricao?: string | null
  formaPagamento?: string | null
  autorId: string
}) {
  const aluno = params.alunoId
    ? await db.aluno.findUnique({
        where: { id: params.alunoId },
        select: { usuarioId: true },
      })
    : null
  if (params.alunoId && !aluno) return { ok: false as const, motivo: "Aluno não encontrado." }

  const pagamento = await db.$transaction(async (tx) => {
    const criado = await tx.pagamento.create({
      data: {
        alunoId: params.alunoId ?? null,
        tipo: params.tipo,
        valor: params.valor,
        descricao: params.descricao ?? null,
        formaPagamento: params.formaPagamento ?? null,
      },
    })

    await registrarLog(
      {
        autorId: params.autorId,
        acao: "PAGAMENTO",
        entidade: "Pagamento",
        entidadeId: criado.id,
        valorNovo: {
          alunoId: criado.alunoId,
          tipo: criado.tipo,
          valor: Number(criado.valor),
          descricao: criado.descricao,
          formaPagamento: criado.formaPagamento,
        },
      },
      tx,
    )

    if (aluno) {
      await criarNotificacao(tx, {
        usuarioId: aluno.usuarioId,
        tipo: "FINANCEIRO",
        ...mensagemPagamentoAvulso({
          tipo: criado.tipo,
          valor: Number(criado.valor),
          descricao: criado.descricao,
        }),
      })
    }

    return criado
  })

  return { ok: true as const, pagamento }
}

export async function gerarLembretesFinanceiros(cliente: Cliente = db, params?: { agora?: Date }) {
  const agora = params?.agora ?? new Date()
  const hoje = inicioDoDia(agora)
  const amanha = intervaloDoDia(new Date(hoje.getTime() + 24 * 60 * 60 * 1000))
  const emCincoDias = intervaloDoDia(new Date(hoje.getTime() + 5 * 24 * 60 * 60 * 1000))
  const vencidas = await vencerMensalidadesAtrasadas(cliente, { agora, notificarAlunos: false })
  const avisosAdimplencia = await gerarAvisosDiariosAdimplencia(cliente, { agora })
  const professoresNotificados = new Set<string>()

  const [gestores, vencemAmanha, vencemEmCincoDias, inadimplentes] = await Promise.all([
    cliente.usuario.findMany({
      where: { papel: "GESTOR", ativo: true },
      select: { id: true },
    }),
    cliente.mensalidade.findMany({
      where: {
        status: "EM_ABERTO",
        vencimento: { gte: amanha.inicio, lt: amanha.fim },
      },
      include: { aluno: { select: { usuario: { select: { nome: true } } } } },
      orderBy: { vencimento: "asc" },
    }),
    cliente.mensalidade.findMany({
      where: {
        status: "EM_ABERTO",
        vencimento: { gte: emCincoDias.inicio, lt: emCincoDias.fim },
        aluno: {
          status: { in: [...STATUS_ALUNO_OPERACIONAIS] },
          usuario: { ativo: true },
        },
      },
      include: { aluno: { select: { usuario: { select: { id: true } } } } },
      orderBy: { vencimento: "asc" },
    }),
    cliente.mensalidade.findMany({
      where: {
        status: "VENCIDA",
      },
      include: { aluno: { select: { usuarioId: true, usuario: { select: { nome: true } } } } },
      orderBy: { vencimento: "asc" },
    }),
  ])

  let lembretesCriados = 0
  let lembretesPagamentoCriados = 0
  let inadimplenciasCriadas = 0
  let alunosInadimplentesNotificados = 0

  for (const mensalidade of vencemEmCincoDias) {
    const paramsConteudo = {
      competencia: mensalidade.competencia,
      vencimento: mensalidade.vencimento,
      valor: Number(mensalidade.valor),
    }
    const conteudo = mensagemLembretePagamentoMensalidadeAluno(paramsConteudo)
    const legados = conteudosFinanceirosLegados({
      contexto: "ALUNO_CINCO_DIAS",
      ...paramsConteudo,
    })
    if (
      await criarNotificacaoFinanceiraUnica(
        cliente,
        mensalidade.aluno.usuario.id,
        conteudo,
        legados,
      )
    ) {
      lembretesPagamentoCriados++
    }
  }

  for (const mensalidade of vencemAmanha) {
    const paramsConteudo = {
      alunoNome: mensalidade.aluno.usuario.nome,
      competencia: mensalidade.competencia,
      vencimento: mensalidade.vencimento,
      valor: Number(mensalidade.valor),
    }
    const conteudo = mensagemLembreteVencimentoMensalidade(paramsConteudo)
    const legados = conteudosFinanceirosLegados({ contexto: "EQUIPE_AMANHA", ...paramsConteudo })
    for (const gestor of gestores) {
      if (await criarNotificacaoFinanceiraUnica(cliente, gestor.id, conteudo, legados)) {
        lembretesCriados++
      }
    }
    const professores = await listarUsuariosProfessoresDoAluno(cliente, mensalidade.alunoId)
    for (const professor of professores) {
      professoresNotificados.add(professor.usuarioId)
      if (await criarNotificacaoFinanceiraUnica(cliente, professor.usuarioId, conteudo, legados)) {
        lembretesCriados++
      }
    }
  }

  for (const mensalidade of inadimplentes) {
    // A manutenção pode ter vencido esta mensalidade durante a madrugada sem enviar avisos.
    // Consultamos somente VENCIDA agora: pagamentos entre a manutenção e os avisos ficam fora.
    const conteudoAluno = mensagemInadimplenciaMensalidadeAluno({
      competencia: mensalidade.competencia,
      vencimento: mensalidade.vencimento,
      valor: Number(mensalidade.valor),
    })
    if (
      await criarNotificacaoFinanceiraUnica(cliente, mensalidade.aluno.usuarioId, conteudoAluno)
    ) {
      alunosInadimplentesNotificados++
    }
    const paramsConteudo = {
      alunoNome: mensalidade.aluno.usuario.nome,
      competencia: mensalidade.competencia,
      vencimento: mensalidade.vencimento,
      valor: Number(mensalidade.valor),
    }
    const conteudo = mensagemInadimplenciaMensalidade(paramsConteudo)
    const legados = conteudosFinanceirosLegados({ contexto: "EQUIPE_ATRASO", ...paramsConteudo })
    for (const gestor of gestores) {
      if (await criarNotificacaoFinanceiraUnica(cliente, gestor.id, conteudo, legados)) {
        inadimplenciasCriadas++
      }
    }
    const professores = await listarUsuariosProfessoresDoAluno(cliente, mensalidade.alunoId)
    for (const professor of professores) {
      professoresNotificados.add(professor.usuarioId)
      if (await criarNotificacaoFinanceiraUnica(cliente, professor.usuarioId, conteudo, legados)) {
        inadimplenciasCriadas++
      }
    }
  }

  return {
    ok: true as const,
    gestoresNotificados: gestores.length,
    professoresNotificados: professoresNotificados.size,
    mensalidadesVencidasAtualizadas: vencidas.mensalidadesVencidas,
    alunosInadimplentesNotificados,
    mensalidadesAVencer: vencemAmanha.length,
    mensalidadesComLembretePagamento: vencemEmCincoDias.length,
    mensalidadesInadimplentes: inadimplentes.length,
    lembretesCriados,
    lembretesPagamentoCriados,
    inadimplenciasCriadas,
    avisosAdimplenciaCriados: avisosAdimplencia.total,
    totalCriado:
      lembretesCriados +
      lembretesPagamentoCriados +
      inadimplenciasCriadas +
      alunosInadimplentesNotificados +
      avisosAdimplencia.total,
  }
}

export const gerarLembretesFinanceirosGestores = gerarLembretesFinanceiros

export async function listarMensalidadesAcompanhamentoProfessor(
  professorId: string,
  cliente: Cliente = db,
  params?: { agora?: Date },
) {
  const hoje = inicioDoDia(params?.agora ?? new Date())
  const fimAmanha = new Date(hoje.getTime() + 2 * 24 * 60 * 60 * 1000)

  return cliente.mensalidade.findMany({
    where: {
      OR: [{ status: "VENCIDA" }, { status: "EM_ABERTO", vencimento: { lt: fimAmanha } }],
      aluno: {
        status: { in: [...STATUS_ALUNO_OPERACIONAIS] },
        usuario: { ativo: true },
        OR: condicoesAlunoDoProfessor(professorId),
      },
    },
    orderBy: [{ vencimento: "asc" }, { criadoEm: "desc" }],
    include: {
      aluno: {
        select: {
          usuario: { select: { nome: true } },
          plano: { select: { nome: true } },
        },
      },
    },
  })
}

export async function vencerMensalidadesAtrasadas(
  cliente: Cliente = db,
  params?: { agora?: Date; notificarAlunos?: boolean },
) {
  const hoje = inicioDoDia(params?.agora ?? new Date())

  const candidatas = await cliente.mensalidade.findMany({
    where: {
      status: "EM_ABERTO",
      vencimento: { lt: hoje },
    },
    select: {
      id: true,
      alunoId: true,
      competencia: true,
      vencimento: true,
      valor: true,
      aluno: { select: { usuarioId: true } },
    },
    orderBy: { vencimento: "asc" },
  })

  let mensalidadesVencidas = 0
  let alunosNotificados = 0

  for (const mensalidade of candidatas) {
    const resultado = await cliente.mensalidade.updateMany({
      where: { id: mensalidade.id, status: "EM_ABERTO" },
      data: { status: "VENCIDA" },
    })
    if (resultado.count === 0) continue

    await sincronizarStatusFinanceiroAluno(cliente, mensalidade.alunoId, hoje)

    mensalidadesVencidas += resultado.count
    if (params?.notificarAlunos === false) continue
    const conteudo = mensagemInadimplenciaMensalidadeAluno({
      competencia: mensalidade.competencia,
      vencimento: mensalidade.vencimento,
      valor: Number(mensalidade.valor),
    })
    if (await criarNotificacaoFinanceiraUnica(cliente, mensalidade.aluno.usuarioId, conteudo)) {
      alunosNotificados++
    }
  }

  return { ok: true as const, mensalidadesVencidas, alunosNotificados }
}

function condicoesAlunoDoProfessor(professorId: string): Prisma.AlunoWhereInput[] {
  return [
    {
      modalidades: {
        some: {
          ativa: true,
          professores: { some: { id: professorId, ativo: true, usuario: { ativo: true } } },
        },
      },
    },
    {
      modalidadesPlano: {
        some: {
          modalidade: {
            ativa: true,
            professores: { some: { id: professorId, ativo: true, usuario: { ativo: true } } },
          },
        },
      },
    },
    {
      modalidades: {
        some: {
          ativa: true,
          turmas: { some: { professorId, ativa: true } },
        },
      },
    },
    {
      modalidadesPlano: {
        some: {
          modalidade: {
            ativa: true,
            turmas: { some: { professorId, ativa: true } },
          },
        },
      },
    },
  ]
}

async function listarUsuariosProfessoresDoAluno(cliente: Cliente, alunoId: string) {
  return cliente.professor.findMany({
    where: {
      ativo: true,
      usuario: { ativo: true },
      OR: condicoesProfessorDoAluno(alunoId),
    },
    select: { usuarioId: true },
    orderBy: { usuario: { nome: "asc" } },
  })
}

function condicoesProfessorDoAluno(alunoId: string): Prisma.ProfessorWhereInput[] {
  return [
    {
      modalidades: {
        some: {
          ativa: true,
          alunos: { some: { id: alunoId } },
        },
      },
    },
    {
      modalidades: {
        some: {
          ativa: true,
          alunosPlanos: { some: { alunoId } },
        },
      },
    },
    {
      turmas: {
        some: {
          ativa: true,
          modalidade: { ativa: true, alunos: { some: { id: alunoId } } },
        },
      },
    },
    {
      turmas: {
        some: {
          ativa: true,
          modalidade: { ativa: true, alunosPlanos: { some: { alunoId } } },
        },
      },
    },
  ]
}

function statusMensalidadeAposNovoVencimento(
  status: StatusMensalidade,
  vencimento: Date,
  inicioHoje: Date,
): StatusMensalidade {
  if (status !== "EM_ABERTO" && status !== "VENCIDA") return status
  return vencimento.getTime() < inicioHoje.getTime() ? "VENCIDA" : "EM_ABERTO"
}

function inicioDoDia(data: Date): Date {
  return inicioDoDiaAcademia(data)
}

function intervaloDoDia(data: Date): { inicio: Date; fim: Date } {
  const inicio = inicioDoDia(data)
  const fim = new Date(inicio.getTime() + 24 * 60 * 60 * 1000)
  return { inicio, fim }
}

async function criarNotificacaoFinanceiraUnica(
  cliente: Cliente,
  usuarioId: string,
  conteudo: { titulo: string; mensagem: string },
  equivalentes: Array<{ titulo: string; mensagem: string }> = [],
): Promise<boolean> {
  const conteudosEquivalentes = [conteudo, ...equivalentes]
  const existente = await cliente.notificacao.findFirst({
    where: {
      usuarioId,
      tipo: "FINANCEIRO",
      OR: conteudosEquivalentes.map((item) => ({
        titulo: item.titulo,
        mensagem: item.mensagem,
      })),
    },
    select: { id: true },
  })
  if (existente) return false

  const criada = await criarNotificacao(cliente, {
    usuarioId,
    tipo: "FINANCEIRO",
    ...conteudo,
  })
  return Boolean(criada)
}

function validarConfiguracaoRepasse(config: ConfiguracaoRepasseFinanceiro) {
  if (config.valorBaseModalidade <= 0) {
    throw new Error("Valor base da modalidade deve ser positivo.")
  }
  if (config.percentualProfessor < 0 || config.percentualProfessor > 100) {
    throw new Error("Percentual de repasse do professor deve estar entre 0% e 100%.")
  }
}

function dividirProporcionalmente(totalCentavos: number, pesos: number[]): number[] {
  if (totalCentavos <= 0) return pesos.map(() => 0)
  const somaPesos = pesos.reduce((soma, peso) => soma + peso, 0)
  if (somaPesos <= 0) return pesos.map(() => 0)

  const partes = pesos.map((peso, index) => {
    const exato = (totalCentavos * peso) / somaPesos
    const inteiro = Math.floor(exato)
    return { index, inteiro, resto: exato - inteiro }
  })
  let sobra = totalCentavos - partes.reduce((soma, parte) => soma + parte.inteiro, 0)
  const ordenadas = [...partes].sort((a, b) => b.resto - a.resto || a.index - b.index)
  for (const parte of ordenadas) {
    if (sobra <= 0) break
    parte.inteiro += 1
    sobra -= 1
  }

  return partes.map((parte) => parte.inteiro)
}

function paraCentavos(valor: number): number {
  return Math.round(valor * 100)
}

function deCentavos(valor: number): number {
  return Number((valor / 100).toFixed(2))
}

function formatarBRL(valor: number): string {
  return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
}

function serializarPlano(plano: {
  nome: string
  valor: Prisma.Decimal | number
  valorBase?: Prisma.Decimal | number
  periodicidade: Periodicidade
  limiteAulas: number | null
  quantidadeModalidadesMatricula: number | null
  ativo: boolean
  padrao: boolean
}): Prisma.InputJsonObject {
  return {
    nome: plano.nome,
    valor: Number(plano.valor),
    valorBase: Number(plano.valorBase ?? plano.valor),
    periodicidade: plano.periodicidade,
    limiteAulas: plano.limiteAulas,
    quantidadeModalidadesMatricula: plano.quantidadeModalidadesMatricula,
    ativo: plano.ativo,
    padrao: plano.padrao,
  }
}

function serializarVinculo(vinculo: {
  tipo: TipoAluno
  planoId: string | null
  diaVencimento: number
  vencimentoMesSeguinte?: boolean
  modalidadeIds: string[]
  modalidadesExternas?: Array<{
    modalidadeId: string
    plataformaExterna: Plataforma | null
  }>
  mensalidadesVencimentoAtualizadas?: number
}): Prisma.InputJsonObject {
  return {
    tipo: vinculo.tipo,
    planoId: vinculo.planoId,
    diaVencimento: vinculo.diaVencimento,
    vencimentoMesSeguinte: vinculo.vencimentoMesSeguinte ?? false,
    modalidadeIds: vinculo.modalidadeIds,
    modalidadesExternas: vinculo.modalidadesExternas,
    ...(vinculo.mensalidadesVencimentoAtualizadas !== undefined
      ? { mensalidadesVencimentoAtualizadas: vinculo.mensalidadesVencimentoAtualizadas }
      : {}),
  }
}

function tipoAposVinculoPlano(tipo: TipoAluno): TipoAluno {
  return tipo === "AVULSO" ? "MENSALISTA" : tipo
}
