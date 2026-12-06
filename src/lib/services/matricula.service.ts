import "server-only"
import { Prisma } from "@prisma/client"
import {
  planoCompativelComAulaAvulsa,
  VALOR_AULA_AVULSA,
  VALOR_COMPLEMENTO_AULA_AVULSA,
  VALOR_MENSALIDADE_AULA_AVULSA,
} from "@/lib/aula-avulsa"
import { gerarHashSenha } from "@/lib/auth/senha"
import { db } from "@/lib/db"
import {
  ratearTaxaMatriculaFamilia,
  snapshotPessoaMatriculaFamilia,
} from "@/lib/financeiro/matricula-familia"
import { vencimentoDoPagamentoInicial } from "@/lib/financeiro/vencimento"
import { registrarLog } from "@/lib/services/auditoria.service"
import { registrarMensalidadeInicialPagaAsaas } from "@/lib/services/financeiro.service"
import { criarNotificacao, enviarPushParaNotificacoes } from "@/lib/services/notificacao.service"
import { fimExclusivoDaSemanaAcademia, formatarDataHora } from "@/lib/utils/datas"
import type {
  AprovacaoMatriculaInput,
  RejeicaoMatriculaInput,
  SolicitacaoMatriculaInput,
} from "@/lib/validations/matricula"

type DadosComprovante = {
  url: string
  contentType: string
  nomeOriginal: string
}

export type NotificacaoMatriculaConcluida = NonNullable<
  Awaited<ReturnType<typeof criarNotificacao>>
>

type ClienteMatricula = Prisma.TransactionClient

const ROTULO_TIPO_PAGAMENTO = {
  MENSALISTA: "mensalista",
  AULA_AVULSA: "aula avulsa",
  WELLHUB: "Wellhub",
  TOTALPASS: "TotalPass",
} as const

async function notificarGestoresSobreMatricula(
  cliente: ClienteMatricula,
  params: { titulo: string; mensagem: string },
) {
  const gestores = await cliente.usuario.findMany({
    where: { papel: "GESTOR", ativo: true },
    select: { id: true },
  })

  const notificacoes = []
  for (const gestor of gestores) {
    const notificacao = await criarNotificacao(
      cliente,
      {
        usuarioId: gestor.id,
        tipo: "MATRICULA",
        ...params,
      },
      { enviarPush: false },
    )
    if (notificacao) notificacoes.push(notificacao)
  }

  return notificacoes
}

export async function notificarMatriculaAlunoAntigoPaga(
  tx: ClienteMatricula,
  solicitacaoId: string,
) {
  const solicitacao = await tx.solicitacaoMatricula.findUnique({
    where: { id: solicitacaoId },
    select: { nome: true, status: true, descontoAlunoAntigo: true },
  })
  if (!solicitacao?.descontoAlunoAntigo || solicitacao.status !== "PENDENTE") return []
  return notificarGestoresSobreMatricula(tx, {
    titulo: "Matrícula aguardando análise",
    mensagem: `${solicitacao.nome} pagou a matrícula com desconto para alunos antigos e aguarda aprovação.`,
  })
}

export function listarOpcoesPublicasMatricula() {
  const agora = new Date()
  return db.modalidade.findMany({
    where: { ativa: true },
    orderBy: { nome: "asc" },
    select: {
      id: true,
      nome: true,
      descricao: true,
      turmas: {
        where: {
          ativa: true,
          ehEvento: false,
          horaInicio: { not: null },
          horaFim: { not: null },
        },
        orderBy: [{ horaInicio: "asc" }, { criadoEm: "asc" }],
        select: {
          id: true,
          nome: true,
          diaSemana: true,
          diasSemana: true,
          horaInicio: true,
          horaFim: true,
          local: true,
          nivel: true,
          professor: { select: { usuario: { select: { nome: true } } } },
          aulas: {
            where: { cancelada: false, inicio: { gt: agora } },
            orderBy: { inicio: "asc" },
            take: 24,
            select: { id: true, inicio: true, fim: true },
          },
        },
      },
    },
  })
}

export async function solicitarMatricula(
  params: SolicitacaoMatriculaInput & {
    comprovante?: DadosComprovante | null
    descontoAlunoAntigo?: boolean
  },
) {
  const agora = new Date()
  if (
    params.descontoAlunoAntigo &&
    (params.tipoPagamento !== "MENSALISTA" || params.modalidadeIds.length !== 1)
  ) {
    return {
      ok: false as const,
      motivo: "O desconto para alunos antigos exige uma modalidade e matrícula mensalista.",
    }
  }
  if (params.tipoPagamento !== "MENSALISTA" && params.comprovante) {
    return {
      ok: false as const,
      motivo: "Este tipo de matrícula não recebe comprovante de pagamento.",
    }
  }
  const [conta, aluno, pedido] = await Promise.all([
    db.usuario.findUnique({ where: { email: params.email }, select: { id: true } }),
    db.aluno.findUnique({ where: { cpf: params.cpf }, select: { id: true } }),
    db.solicitacaoMatricula.findFirst({
      where: { OR: [{ email: params.email }, { cpf: params.cpf }] },
      select: { id: true },
    }),
  ])
  if (conta || aluno || pedido) return conflitoCadastroMatricula()

  const senhaHash = await gerarHashSenha(params.senha)

  try {
    const resultadoTransacao = await db.$transaction(async (tx) => {
      const modalidadesEncontradas = await tx.modalidade.findMany({
        where: { id: { in: params.modalidadeIds }, ativa: true },
        select: { id: true, nome: true },
      })
      if (modalidadesEncontradas.length !== params.modalidadeIds.length) {
        throw new ErroMatricula("Uma das modalidades selecionadas não está disponível.")
      }
      const modalidadesPorId = new Map(
        modalidadesEncontradas.map((modalidade) => [modalidade.id, modalidade]),
      )
      const modalidades = params.modalidadeIds.map((id) => modalidadesPorId.get(id)!)
      const modalidadePrincipal = modalidades[0]
      if (!modalidadePrincipal) {
        throw new ErroMatricula("Selecione ao menos uma modalidade.")
      }
      const aulaAvulsa =
        params.tipoPagamento === "AULA_AVULSA"
          ? await tx.aula.findFirst({
              where: {
                id: params.aulaAvulsaId ?? "",
                cancelada: false,
                inicio: { gt: agora },
                turma: {
                  ativa: true,
                  ehEvento: false,
                  modalidadeId: modalidadePrincipal.id,
                  modalidade: { ativa: true },
                },
              },
              select: {
                id: true,
                inicio: true,
                fim: true,
                turma: { select: { nome: true, local: true, capacidade: true } },
              },
            })
          : null
      if (params.tipoPagamento === "AULA_AVULSA" && !aulaAvulsa) {
        throw new ErroMatricula(
          "A aula escolhida não está mais disponível para esta modalidade. Escolha outro horário.",
        )
      }
      const exigePlano =
        params.tipoPagamento === "MENSALISTA" || params.tipoPagamento === "AULA_AVULSA"
      const plano =
        params.tipoPagamento === "MENSALISTA"
          ? await tx.plano.findFirst({
              where: {
                ...(params.descontoAlunoAntigo
                  ? { alunoAntigo: true, quantidadeModalidadesMatricula: null }
                  : { alunoAntigo: false, quantidadeModalidadesMatricula: modalidades.length }),
                familia: false,
                ativo: true,
                periodicidade: "MENSAL",
              },
              select: {
                id: true,
                nome: true,
                valor: true,
                quantidadeModalidadesMatricula: true,
              },
            })
          : params.tipoPagamento === "AULA_AVULSA"
            ? await tx.plano.findFirst({
                where: { padrao: true, ativo: true, periodicidade: "MENSAL" },
                select: {
                  id: true,
                  nome: true,
                  valor: true,
                  quantidadeModalidadesMatricula: true,
                },
              })
            : null
      if (exigePlano && !plano) {
        throw new ErroMatricula(
          params.tipoPagamento === "MENSALISTA"
            ? `O plano para ${modalidades.length} ${modalidades.length === 1 ? "modalidade" : "modalidades"} não está configurado.`
            : "O plano padrão de matrícula não está configurado.",
        )
      }
      if (
        params.tipoPagamento === "AULA_AVULSA" &&
        plano &&
        !planoCompativelComAulaAvulsa(Number(plano.valor))
      ) {
        throw new ErroMatricula(
          "A aula avulsa está indisponível porque o plano mensal padrão não está em R$ 100,00.",
        )
      }

      const criada = await tx.solicitacaoMatricula.create({
        data: {
          nome: params.nome,
          email: params.email,
          senhaHash,
          cpf: params.cpf,
          telefone: params.telefone,
          dataNascimento: params.dataNascimento,
          endereco: params.endereco,
          contatoEmergencia: params.contatoEmergencia,
          restricoesMedicas: params.restricoesMedicas,
          tipoPagamento: params.tipoPagamento,
          beneficioAtivoDeclarado: params.beneficioAtivoDeclarado,
          descontoAlunoAntigo: params.descontoAlunoAntigo === true,
          aulaAvulsaId: aulaAvulsa?.id ?? null,
          modalidadePrincipalId: modalidadePrincipal.id,
          modalidades: {
            create: modalidades.map((modalidade) => ({ modalidadeId: modalidade.id })),
          },
          planoId: plano?.id ?? null,
          comprovantePagamentoUrl: params.comprovante?.url ?? null,
          comprovanteContentType: params.comprovante?.contentType ?? null,
          comprovanteNomeOriginal: params.comprovante?.nomeOriginal ?? null,
        },
      })

      await registrarLog(
        {
          autorId: null,
          acao: "MATRICULA_SOLICITADA",
          entidade: "SolicitacaoMatricula",
          entidadeId: criada.id,
          valorNovo: {
            modalidadeIds: modalidades.map((modalidade) => modalidade.id),
            modalidadeNomes: modalidades.map((modalidade) => modalidade.nome),
            quantidadeModalidades: modalidades.length,
            tipoPagamento: params.tipoPagamento,
            beneficioAtivoDeclarado: params.beneficioAtivoDeclarado,
            descontoAlunoAntigo: params.descontoAlunoAntigo === true,
            comprovanteInformado: Boolean(params.comprovante),
            planoId: plano?.id ?? null,
            planoNome: plano?.nome ?? null,
            valorPlano: plano ? Number(plano.valor) : null,
            aulaAvulsaId: aulaAvulsa?.id ?? null,
            aulaAvulsaInicio: aulaAvulsa?.inicio.toISOString() ?? null,
            valorAulaAvulsa: params.tipoPagamento === "AULA_AVULSA" ? VALOR_AULA_AVULSA : null,
          },
        },
        tx,
      )

      const notificacoes =
        params.tipoPagamento === "WELLHUB" || params.tipoPagamento === "TOTALPASS"
          ? await notificarGestoresSobreMatricula(tx, {
              titulo: "Matrícula aguardando análise",
              mensagem: `${params.nome} solicitou matrícula em ${modalidades.map((modalidade) => modalidade.nome).join(", ")}. Tipo de pagamento: ${ROTULO_TIPO_PAGAMENTO[params.tipoPagamento]}.`,
            })
          : []

      return { solicitacao: criada, notificacoes }
    })

    await enviarPushParaNotificacoes(resultadoTransacao.notificacoes)

    return { ok: true as const, solicitacao: resultadoTransacao.solicitacao }
  } catch (erro) {
    if (erro instanceof ErroMatricula) return { ok: false as const, motivo: erro.message }
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002") {
      return conflitoCadastroMatricula()
    }
    throw erro
  }
}

export function listarMatriculasPendentes() {
  return db.solicitacaoMatricula.findMany({
    where: {
      status: "PENDENTE",
      OR: [
        { tipoPagamento: { in: ["WELLHUB", "TOTALPASS"] }, beneficioAtivoDeclarado: true },
        {
          tipoPagamento: "MENSALISTA",
          descontoAlunoAntigo: true,
          cobrancasAsaas: { some: { status: "RECEBIDA", finalidade: "PRIMEIRA_MENSALIDADE" } },
        },
      ],
    },
    orderBy: { criadoEm: "asc" },
    select: {
      id: true,
      nome: true,
      email: true,
      cpf: true,
      telefone: true,
      dataNascimento: true,
      endereco: true,
      contatoEmergencia: true,
      restricoesMedicas: true,
      tipoPagamento: true,
      beneficioAtivoDeclarado: true,
      descontoAlunoAntigo: true,
      comprovantePagamentoUrl: true,
      comprovanteContentType: true,
      comprovanteNomeOriginal: true,
      criadoEm: true,
      aulaAvulsa: {
        select: {
          id: true,
          inicio: true,
          fim: true,
          turma: { select: { nome: true, local: true } },
        },
      },
      plano: { select: { id: true, nome: true, valor: true, periodicidade: true } },
      cobrancasAsaas: {
        where: { status: "RECEBIDA" },
        orderBy: { recebidaEmAsaas: "desc" },
        take: 1,
        select: {
          id: true,
          asaasPaymentId: true,
          asaasCustomerId: true,
          externalReference: true,
          competencia: true,
          valor: true,
          taxaAsaas: true,
          vencimentoAsaas: true,
          pixCopiaECola: true,
          qrCodeExpiraEm: true,
          invoiceUrl: true,
          statusAsaas: true,
          recebidaEmAsaas: true,
        },
      },
      modalidadePrincipal: { select: { id: true, nome: true } },
      modalidades: {
        orderBy: { criadoEm: "asc" },
        select: { modalidade: { select: { id: true, nome: true } } },
      },
    },
  })
}

export async function aprovarMatricula(
  params: AprovacaoMatriculaInput & {
    autorId: string | null
    agora?: Date
    origem?: "MANUAL" | "AUTOMATICA"
    transacao?: Prisma.TransactionClient
    enviarPush?: boolean
    pagamentoFamilia?: {
      cobrancaId: string
      valorUnitario: number
      taxaAsaas: number
      snapshot: Prisma.InputJsonValue
      titular: boolean
    }
  },
) {
  const agora = params.agora ?? new Date()
  const origem = params.origem ?? "MANUAL"
  try {
    const executar = async (tx: Prisma.TransactionClient) => {
      const solicitacao = await tx.solicitacaoMatricula.findUnique({
        where: { id: params.solicitacaoId },
        include: {
          modalidadePrincipal: { select: { id: true, nome: true, ativa: true } },
          modalidades: {
            orderBy: { criadoEm: "asc" },
            select: { modalidade: { select: { id: true, nome: true, ativa: true } } },
          },
          aulaAvulsa: {
            select: {
              id: true,
              inicio: true,
              fim: true,
              cancelada: true,
              turma: {
                select: { ativa: true, ehEvento: true, modalidadeId: true, capacidade: true },
              },
            },
          },
          plano: true,
          cobrancasAsaas: {
            orderBy: { recebidaEmAsaas: "desc" },
          },
        },
      })
      if (solicitacao?.status !== "PENDENTE") {
        return { ok: false as const, motivo: "Esta matrícula já foi analisada ou não existe." }
      }
      if (
        solicitacao.matriculaFamiliaId &&
        (!params.pagamentoFamilia || !params.transacao || origem !== "AUTOMATICA")
      ) {
        return {
          ok: false as const,
          motivo: "A matrícula família depende da confirmação do PIX do grupo.",
        }
      }
      if (!solicitacao.senhaHash) {
        return { ok: false as const, motivo: "Esta solicitação não possui credenciais válidas." }
      }
      const modalidades =
        solicitacao.modalidades.length > 0
          ? solicitacao.modalidades.map((vinculo) => vinculo.modalidade)
          : [solicitacao.modalidadePrincipal]
      if (modalidades.some((modalidade) => !modalidade.ativa)) {
        return { ok: false as const, motivo: "Uma das modalidades solicitadas está inativa." }
      }
      const mensalista = solicitacao.tipoPagamento === "MENSALISTA"
      const aulaAvulsa = solicitacao.tipoPagamento === "AULA_AVULSA"
      const externo =
        solicitacao.tipoPagamento === "WELLHUB" || solicitacao.tipoPagamento === "TOTALPASS"
      if (origem === "MANUAL" && !externo && !(mensalista && solicitacao.descontoAlunoAntigo)) {
        return {
          ok: false as const,
          motivo:
            "Matrículas mensalistas e aulas avulsas são aprovadas automaticamente após o pagamento recebido pelo Asaas.",
        }
      }
      if (origem === "AUTOMATICA" && solicitacao.descontoAlunoAntigo) {
        return { ok: false as const, motivo: "Esta matrícula com desconto exige análise manual." }
      }
      if (origem === "AUTOMATICA" && !mensalista && !aulaAvulsa) {
        return { ok: false as const, motivo: "Este tipo de matrícula exige análise manual." }
      }
      const tipoAluno = mensalista
        ? "MENSALISTA"
        : aulaAvulsa
          ? "AVULSO"
          : solicitacao.tipoPagamento === "WELLHUB"
            ? "WELLHUB"
            : "TOTALPASS"
      const plataformaExterna =
        solicitacao.tipoPagamento === "WELLHUB"
          ? "WELLHUB"
          : solicitacao.tipoPagamento === "TOTALPASS"
            ? "TOTALPASS"
            : null
      const plano = solicitacao.plano
      const finalidadeEsperada = aulaAvulsa ? "AULA_AVULSA" : "PRIMEIRA_MENSALIDADE"
      let cobrancaMatricula = params.pagamentoFamilia
        ? await tx.cobrancaMatriculaAsaas.findUnique({
            where: { id: params.pagamentoFamilia.cobrancaId },
          })
        : solicitacao.cobrancasAsaas.find(
            (cobranca) =>
              cobranca.status === "RECEBIDA" && cobranca.finalidade === finalidadeEsperada,
          )
      if (solicitacao.descontoAlunoAntigo && cobrancaMatricula) {
        await tx.$queryRaw`SELECT "id" FROM "CobrancaMatriculaAsaas" WHERE "id" = ${cobrancaMatricula.id} FOR UPDATE`
        cobrancaMatricula =
          (await tx.cobrancaMatriculaAsaas.findUnique({ where: { id: cobrancaMatricula.id } })) ??
          undefined
      }
      if (params.pagamentoFamilia) {
        const grupo = await tx.matriculaFamilia.findUnique({
          where: { id: solicitacao.matriculaFamiliaId ?? "" },
          select: { titularSolicitacaoId: true, _count: { select: { pessoas: true } } },
        })
        if (
          !grupo ||
          grupo.titularSolicitacaoId !== cobrancaMatricula?.solicitacaoId ||
          grupo._count.pessoas < 2 ||
          grupo._count.pessoas > 4 ||
          Math.round(Number(cobrancaMatricula.valor) * 100) !==
            Math.round(grupo._count.pessoas * params.pagamentoFamilia.valorUnitario * 100)
        ) {
          return { ok: false as const, motivo: "Pagamento da matrícula família inconsistente." }
        }
      }
      const regraVencimento =
        mensalista &&
        (origem === "AUTOMATICA" || solicitacao.descontoAlunoAntigo) &&
        cobrancaMatricula?.recebidaEmAsaas
          ? vencimentoDoPagamentoInicial(cobrancaMatricula.recebidaEmAsaas)
          : { diaVencimento: params.diaVencimento, vencimentoMesSeguinte: false }
      const { diaVencimento } = regraVencimento
      if (mensalista) {
        if (!plano) {
          return { ok: false as const, motivo: "O plano da solicitação não está disponível." }
        }
        if (!diaVencimento) {
          return { ok: false as const, motivo: "Informe o dia de vencimento." }
        }
        if (
          modalidades.length < 1 ||
          modalidades.length > 3 ||
          !plano.ativo ||
          plano.periodicidade !== "MENSAL" ||
          (params.pagamentoFamilia
            ? !plano.familia
            : solicitacao.descontoAlunoAntigo
              ? plano.familia || !plano.alunoAntigo || modalidades.length !== 1
              : plano.familia ||
                plano.alunoAntigo ||
                plano.quantidadeModalidadesMatricula !== modalidades.length)
        ) {
          return {
            ok: false as const,
            motivo: "A quantidade de modalidades não corresponde ao plano da solicitação.",
          }
        }
        if (
          cobrancaMatricula?.status !== "RECEBIDA" ||
          !cobrancaMatricula?.recebidaEmAsaas ||
          !cobrancaMatricula.asaasPaymentId ||
          !cobrancaMatricula.asaasCustomerId ||
          cobrancaMatricula.estornoParcialPendenteEm
        ) {
          return {
            ok: false as const,
            motivo: "A primeira mensalidade ainda não foi confirmada pelo Asaas.",
          }
        }
      } else if (modalidades.length !== 1) {
        return {
          ok: false as const,
          motivo: "Este tipo de matrícula deve possuir somente uma modalidade.",
        }
      } else if (aulaAvulsa) {
        if (!plano || !planoCompativelComAulaAvulsa(Number(plano.valor))) {
          return { ok: false as const, motivo: "O plano mensal de R$ 100,00 não está disponível." }
        }
        if (
          !cobrancaMatricula?.recebidaEmAsaas ||
          !cobrancaMatricula.asaasPaymentId ||
          !cobrancaMatricula.asaasCustomerId ||
          Number(cobrancaMatricula.valor) !== VALOR_AULA_AVULSA
        ) {
          return {
            ok: false as const,
            motivo: "O pagamento de R$ 20,00 ainda não foi confirmado pelo Asaas.",
          }
        }
      } else if (externo) {
        if (!solicitacao.beneficioAtivoDeclarado) {
          return {
            ok: false as const,
            motivo: "A declaração de benefício ativo não foi confirmada.",
          }
        }
        if (plano || solicitacao.cobrancasAsaas.length > 0) {
          return {
            ok: false as const,
            motivo: "A solicitação externa possui uma configuração financeira inconsistente.",
          }
        }
      } else return { ok: false as const, motivo: "Tipo de matrícula inválido." }

      const reservada = await tx.solicitacaoMatricula.updateMany({
        where: { id: solicitacao.id, status: "PENDENTE" },
        data: { status: "APROVADA" },
      })
      if (reservada.count !== 1) {
        return { ok: false as const, motivo: "Esta matrícula acabou de ser analisada." }
      }

      const usuario = await tx.usuario.create({
        data: {
          nome: solicitacao.nome,
          email: solicitacao.email,
          senhaHash: solicitacao.senhaHash,
          dataNascimento: solicitacao.dataNascimento,
          papel: "ALUNO",
          aluno: {
            create: {
              tipo: tipoAluno,
              status: "ATIVO",
              cpf: solicitacao.cpf,
              telefone: solicitacao.telefone,
              dataNascimento: solicitacao.dataNascimento,
              endereco: solicitacao.endereco,
              dataInicio: agora,
              contatoEmergencia: solicitacao.contatoEmergencia,
              restricoesMedicas: solicitacao.restricoesMedicas,
              planoId: mensalista ? (plano?.id ?? null) : null,
              ...(mensalista ? regraVencimento : {}),
              modalidades: { connect: modalidades.map((modalidade) => ({ id: modalidade.id })) },
              modalidadesPlano: {
                create: modalidades.map((modalidade) => ({
                  modalidadeId: modalidade.id,
                  plataformaExterna,
                })),
              },
            },
          },
        },
        include: { aluno: true },
      })
      if (!usuario.aluno) throw new ErroMatricula("Não foi possível criar o aluno.")

      if (aulaAvulsa && solicitacao.aulaAvulsa && plano && cobrancaMatricula) {
        await tx.$queryRaw`SELECT "id" FROM "Aula" WHERE "id" = ${solicitacao.aulaAvulsa.id} FOR UPDATE`
        const aulaAtual = await tx.aula.findUnique({
          where: { id: solicitacao.aulaAvulsa.id },
          select: {
            inicio: true,
            fim: true,
            cancelada: true,
            turma: {
              select: { ativa: true, ehEvento: true, modalidadeId: true, capacidade: true },
            },
          },
        })
        const aulaVinculavel =
          aulaAtual &&
          !aulaAtual.cancelada &&
          aulaAtual.turma.ativa &&
          !aulaAtual.turma.ehEvento &&
          aulaAtual.turma.modalidadeId === modalidades[0]?.id

        // O pagamento recebido permite concluir a matrícula mesmo que a aula tenha passado
        // ou não possa mais ser vinculada. Só criamos a reserva quando a aula ainda existe
        // e mantém o vínculo original com a modalidade.
        if (aulaVinculavel) {
          if (aulaAtual.fim.getTime() > agora.getTime()) {
            const [comparecimentos, checkins] = await Promise.all([
              tx.comparecimento.findMany({
                where: {
                  aulaId: solicitacao.aulaAvulsa.id,
                  status: { in: ["CONFIRMADO", "CONVERTIDO_CHECKIN"] },
                },
                select: { alunoId: true },
              }),
              tx.checkin.findMany({
                where: { aulaId: solicitacao.aulaAvulsa.id, status: "VALIDO" },
                select: { alunoId: true },
              }),
            ])
            const ocupacao = new Set([
              ...comparecimentos.map((item) => item.alunoId),
              ...checkins.map((item) => item.alunoId),
            ]).size
            if (aulaAtual.turma.capacidade > 0 && ocupacao >= aulaAtual.turma.capacidade) {
              throw new ErroMatricula(
                "A aula escolhida ficou lotada. Concilie o pagamento antes de aprovar.",
              )
            }
          }
          await tx.acessoAulaAvulsa.create({
            data: {
              solicitacaoId: solicitacao.id,
              alunoId: usuario.aluno.id,
              aulaId: solicitacao.aulaAvulsa.id,
              valorPago: VALOR_AULA_AVULSA,
              valorPlanoSnapshot: VALOR_MENSALIDADE_AULA_AVULSA,
              valorComplemento: VALOR_COMPLEMENTO_AULA_AVULSA,
              prazoConversao: fimExclusivoDaSemanaAcademia(aulaAtual.inicio),
            },
          })
          await tx.comparecimento.create({
            data: {
              alunoId: usuario.aluno.id,
              aulaId: solicitacao.aulaAvulsa.id,
              status: "CONFIRMADO",
            },
          })
        }
      }

      if (mensalista && plano && cobrancaMatricula) {
        const mensalidade = await registrarMensalidadeInicialPagaAsaas(tx, {
          alunoId: usuario.aluno.id,
          competencia: cobrancaMatricula.competencia,
          valor: params.pagamentoFamilia
            ? params.pagamentoFamilia.valorUnitario
            : cobrancaMatricula.valor,
          pagoEm: cobrancaMatricula.recebidaEmAsaas!,
          autorId: params.autorId,
          agora,
        })
        if (!mensalidade.ok) throw new ErroMatricula(mensalidade.motivo)

        if (params.pagamentoFamilia || cobrancaMatricula.repasseSnapshot) {
          await tx.mensalidade.update({
            where: { id: mensalidade.mensalidade.id },
            data: {
              repasseSnapshot:
                params.pagamentoFamilia?.snapshot ?? cobrancaMatricula.repasseSnapshot!,
            },
          })
        }

        if (!params.pagamentoFamilia || params.pagamentoFamilia.titular)
          await tx.clienteAsaas.create({
            data: {
              alunoId: usuario.aluno.id,
              asaasCustomerId: cobrancaMatricula.asaasCustomerId!,
              tipoPagador: "ALUNO",
            },
          })
        const cobrancaCanonica = await tx.cobrancaAsaas.create({
          data: {
            mensalidadeId: mensalidade.mensalidade.id,
            tipo: "PIX_MENSAL",
            status: "RECEBIDA",
            ativa: true,
            asaasPaymentId: params.pagamentoFamilia ? null : cobrancaMatricula.asaasPaymentId!,
            cobrancaFamiliaId: params.pagamentoFamilia?.cobrancaId,
            externalReference: params.pagamentoFamilia
              ? `${cobrancaMatricula.externalReference}:pessoa:${solicitacao.id}`
              : cobrancaMatricula.externalReference,
            vencimentoAsaas: cobrancaMatricula.vencimentoAsaas,
            statusAsaas: cobrancaMatricula.statusAsaas,
            pixCopiaECola: cobrancaMatricula.pixCopiaECola,
            qrCodeExpiraEm: cobrancaMatricula.qrCodeExpiraEm,
            invoiceUrl: cobrancaMatricula.invoiceUrl,
            ultimoEventoAsaas: cobrancaMatricula.ultimoEventoAsaas,
            recebidaEmAsaas: cobrancaMatricula.recebidaEmAsaas,
            valorCobrado: params.pagamentoFamilia
              ? params.pagamentoFamilia.valorUnitario
              : cobrancaMatricula.valor,
            taxaAsaas: params.pagamentoFamilia
              ? params.pagamentoFamilia.taxaAsaas
              : cobrancaMatricula.taxaAsaas,
          },
        })
        if (!params.pagamentoFamilia)
          await tx.splitPagamentoAsaas.updateMany({
            where: { cobrancaMatriculaAsaasId: cobrancaMatricula.id },
            data: { cobrancaMatriculaAsaasId: null, cobrancaAsaasId: cobrancaCanonica.id },
          })
        await tx.mensalidade.update({
          where: { id: mensalidade.mensalidade.id },
          data: { cobrancaQuitacaoAsaasId: cobrancaCanonica.id },
        })
        if (!params.pagamentoFamilia)
          await tx.cobrancaMatriculaAsaas.update({
            where: { id: cobrancaMatricula.id },
            data: { mensalidadeId: mensalidade.mensalidade.id, ativa: false },
          })
      }

      if (aulaAvulsa && cobrancaMatricula) {
        await tx.clienteAsaas.create({
          data: {
            alunoId: usuario.aluno.id,
            asaasCustomerId: cobrancaMatricula.asaasCustomerId!,
            tipoPagador: "ALUNO",
          },
        })
        await tx.cobrancaMatriculaAsaas.update({
          where: { id: cobrancaMatricula.id },
          data: { ativa: false },
        })
      }

      await tx.solicitacaoMatricula.update({
        where: { id: solicitacao.id },
        data: {
          status: "APROVADA",
          alunoId: usuario.aluno.id,
          planoAprovadoId: mensalista ? (plano?.id ?? null) : null,
          analisadoPorId: params.autorId,
          analisadoEm: agora,
          senhaHash: null,
        },
      })

      await registrarLog(
        {
          autorId: params.autorId,
          acao: "ALUNO_CRIADO",
          entidade: "Aluno",
          entidadeId: usuario.aluno.id,
          valorNovo: {
            origem: "SOLICITACAO_MATRICULA",
            usuarioId: usuario.id,
            tipo: tipoAluno,
            status: "ATIVO",
            planoId: mensalista ? (plano?.id ?? null) : null,
            modalidadeIds: modalidades.map((modalidade) => modalidade.id),
            plataformaExterna,
            aulaAvulsaId: solicitacao.aulaAvulsa?.id ?? null,
          },
        },
        tx,
      )
      await registrarLog(
        {
          autorId: params.autorId,
          acao: "MATRICULA_APROVADA",
          entidade: "SolicitacaoMatricula",
          entidadeId: solicitacao.id,
          valorAntigo: { status: "PENDENTE" },
          valorNovo: {
            status: "APROVADA",
            alunoId: usuario.aluno.id,
            tipoPagamento: solicitacao.tipoPagamento,
            beneficioAtivoDeclarado: solicitacao.beneficioAtivoDeclarado,
            descontoAlunoAntigo: solicitacao.descontoAlunoAntigo,
            planoId: mensalista ? (plano?.id ?? null) : null,
            planoAlvoConversaoId: aulaAvulsa ? (plano?.id ?? null) : null,
            modalidadeIds: modalidades.map((modalidade) => modalidade.id),
            modalidadeNomes: modalidades.map((modalidade) => modalidade.nome),
            diaVencimento: mensalista ? diaVencimento : null,
            vencimentoMesSeguinte: mensalista ? regraVencimento.vencimentoMesSeguinte : null,
            origemAprovacao: origem,
            pagamentoAsaasConfirmado: mensalista,
            pagamentoAulaAvulsaAsaasConfirmado: aulaAvulsa,
            pagamentoDispensado: externo,
            origemFinanceira: mensalista || aulaAvulsa ? "ECVO" : solicitacao.tipoPagamento,
            asaasPaymentId: cobrancaMatricula?.asaasPaymentId ?? null,
            aulaAvulsa: solicitacao.aulaAvulsa
              ? formatarDataHora(solicitacao.aulaAvulsa.inicio)
              : null,
            comprovanteInformado: Boolean(solicitacao.comprovantePagamentoUrl),
          },
        },
        tx,
      )

      const notificacoes = await notificarGestoresSobreMatricula(tx, {
        titulo: "Matrícula aprovada",
        mensagem: `A matrícula de ${solicitacao.nome} em ${modalidades.map((modalidade) => modalidade.nome).join(", ")} está concluída. O acesso ao sistema está liberado.`,
      })

      return { ok: true as const, alunoId: usuario.aluno.id, notificacoes }
    }
    const resultado = params.transacao
      ? await executar(params.transacao)
      : await db.$transaction(executar)
    if (!resultado.ok) {
      if (params.transacao) throw new ErroMatricula(resultado.motivo)
      return resultado
    }

    if (params.transacao) return resultado

    if (params.enviarPush !== false) {
      await enviarPushParaNotificacoes(resultado.notificacoes)
    }
    return { ok: true as const, alunoId: resultado.alunoId }
  } catch (erro) {
    if (params.transacao) throw erro
    if (erro instanceof ErroMatricula) return { ok: false as const, motivo: erro.message }
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002") {
      return {
        ok: false as const,
        motivo: "Já existe um aluno com o e-mail ou CPF desta solicitação.",
      }
    }
    throw erro
  }
}

export async function rejeitarMatricula(
  params: RejeicaoMatriculaInput & { autorId: string; agora?: Date },
) {
  const agora = params.agora ?? new Date()

  return db.$transaction(async (tx) => {
    const solicitacao = await tx.solicitacaoMatricula.findUnique({
      where: { id: params.solicitacaoId },
      select: {
        id: true,
        nome: true,
        status: true,
        tipoPagamento: true,
        descontoAlunoAntigo: true,
        matriculaFamiliaId: true,
        _count: { select: { cobrancasAsaas: true } },
        cobrancasAsaas: {
          where: { status: "RECEBIDA" },
          select: { id: true },
          take: 1,
        },
      },
    })
    if (solicitacao?.status !== "PENDENTE") {
      return { ok: false as const, motivo: "Esta matrícula já foi analisada ou não existe." }
    }
    if (solicitacao.matriculaFamiliaId)
      return {
        ok: false as const,
        motivo: "A matrícula família deve ser conciliada como um único grupo.",
      }
    if (solicitacao.descontoAlunoAntigo && solicitacao._count.cobrancasAsaas > 0) {
      return {
        ok: false as const,
        motivo:
          "Esta matrícula possui histórico de cobrança Asaas e não pode ser rejeitada por esta tela. É necessária conciliação administrativa.",
      }
    }
    if (
      (solicitacao.tipoPagamento === "MENSALISTA" || solicitacao.tipoPagamento === "AULA_AVULSA") &&
      solicitacao.cobrancasAsaas.length > 0
    ) {
      return {
        ok: false as const,
        motivo:
          "Esta matrícula possui pagamento confirmado. Concilie o pagamento antes de rejeitar a solicitação.",
      }
    }

    const rejeitada = await tx.solicitacaoMatricula.updateMany({
      where: { id: solicitacao.id, status: "PENDENTE" },
      data: {
        status: "REJEITADA",
        justificativa: params.justificativa,
        analisadoPorId: params.autorId,
        analisadoEm: agora,
        senhaHash: null,
      },
    })
    if (rejeitada.count !== 1) {
      return { ok: false as const, motivo: "Esta matrícula acabou de ser analisada." }
    }

    await registrarLog(
      {
        autorId: params.autorId,
        acao: "MATRICULA_REJEITADA",
        entidade: "SolicitacaoMatricula",
        entidadeId: solicitacao.id,
        valorAntigo: { status: "PENDENTE" },
        valorNovo: { status: "REJEITADA", tipoPagamento: solicitacao.tipoPagamento },
        justificativa: params.justificativa,
      },
      tx,
    )

    return { ok: true as const }
  })
}

function conflitoCadastroMatricula() {
  return {
    ok: false as const,
    retomar: true as const,
    motivo: "Já existe um pedido ou uma conta com os dados informados.",
  }
}

class ErroMatricula extends Error {}

/** Executada somente com a cobrança bloqueada, na transação do recebimento. */
export async function aprovarMatriculaFamilia(tx: Prisma.TransactionClient, cobrancaId: string) {
  const cobranca = await tx.cobrancaMatriculaAsaas.findUnique({
    where: { id: cobrancaId },
    include: {
      solicitacao: {
        include: {
          matriculaFamilia: {
            include: { pessoas: { orderBy: { id: "asc" }, include: { plano: true } } },
          },
        },
      },
    },
  })
  const familia = cobranca?.solicitacao.matriculaFamilia
  if (!familia) return null
  await tx.$queryRaw`SELECT "id" FROM "MatriculaFamilia" WHERE "id" = ${familia.id} FOR UPDATE`
  const grupoBloqueado = await tx.matriculaFamilia.findUnique({
    where: { id: familia.id },
    include: { pessoas: { orderBy: { id: "asc" }, include: { plano: true } } },
  })
  if (!grupoBloqueado) throw new ErroMatricula("Matrícula família não encontrada.")
  const pessoas = grupoBloqueado.pessoas
  if (
    familia.titularSolicitacaoId !== cobranca.solicitacaoId ||
    pessoas.length < 2 ||
    pessoas.length > 4 ||
    Number(cobranca.valor) <= 0 ||
    Math.round(Number(cobranca.valor) * 100) % pessoas.length !== 0 ||
    cobranca.finalidade !== "PRIMEIRA_MENSALIDADE" ||
    cobranca.status !== "RECEBIDA" ||
    cobranca.estornoParcialPendenteEm ||
    !cobranca.recebidaEmAsaas ||
    !cobranca.asaasPaymentId ||
    !cobranca.asaasCustomerId
  ) {
    throw new ErroMatricula("O pagamento da matrícula família possui dados inconsistentes.")
  }
  if (pessoas.every((pessoa) => pessoa.status === "APROVADA")) return []
  if (
    pessoas.some(
      (pessoa) =>
        pessoa.status !== "PENDENTE" ||
        pessoa.tipoPagamento !== "MENSALISTA" ||
        !pessoa.plano?.familia ||
        !pessoa.plano.ativo ||
        pessoa.plano.periodicidade !== "MENSAL" ||
        pessoa.plano.id !== cobranca.solicitacao.planoId,
    )
  ) {
    throw new ErroMatricula("Os participantes da matrícula família possuem dados inconsistentes.")
  }
  const taxas = ratearTaxaMatriculaFamilia(Number(cobranca.taxaAsaas ?? 0), pessoas.length)
  const notificacoes: NotificacaoMatriculaConcluida[] = []
  for (const [indice, pessoa] of pessoas.entries()) {
    const resultado = await aprovarMatricula({
      solicitacaoId: pessoa.id,
      autorId: null,
      agora: cobranca.recebidaEmAsaas,
      origem: "AUTOMATICA",
      transacao: tx,
      enviarPush: false,
      pagamentoFamilia: {
        cobrancaId,
        valorUnitario: Number(cobranca.valor) / pessoas.length,
        taxaAsaas: taxas[indice],
        snapshot: snapshotPessoaMatriculaFamilia(cobranca.repasseSnapshot, pessoa.id),
        titular: pessoa.id === familia.titularSolicitacaoId,
      },
    })
    if (!resultado.ok) throw new ErroMatricula(resultado.motivo)
    if ("notificacoes" in resultado) notificacoes.push(...resultado.notificacoes)
  }
  await tx.cobrancaMatriculaAsaas.update({ where: { id: cobrancaId }, data: { ativa: false } })
  return notificacoes
}
