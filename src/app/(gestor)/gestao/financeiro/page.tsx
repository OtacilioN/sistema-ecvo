import type { StatusContratoPixAutomatico, StatusMensalidade } from "@prisma/client"
import { AlertTriangle, CheckCircle2, Search, WalletCards } from "lucide-react"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CabecalhoPagina } from "@/components/ui/cabecalho-pagina"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { STATUS_ALUNO_OPERACIONAIS } from "@/lib/alunos/status"
import { exigirGestao } from "@/lib/auth/dal"
import { db } from "@/lib/db"
import { resumoAdimplencia } from "@/lib/financeiro/adimplencia"
import { pixAutomaticoEmAndamento } from "@/lib/financeiro/pix-automatico"
import { filtroPixGestao } from "@/lib/financeiro/pix-mensal-gestao"
import { rotuloVencimentoMensalidade } from "@/lib/financeiro/vencimento"
import { statusMensalidadeEfetivo } from "@/lib/services/financeiro.service"
import { cn } from "@/lib/utils"
import { formatarData, obterIntervaloMes } from "@/lib/utils/datas"
import { formatarBRL } from "@/lib/utils/formato"
import { AcoesFinanceiro, AcoesMensalidade, AcoesPlano } from "./acoes-financeiro"
import type { DadosLinkPix } from "./form-link-pix"

export const dynamic = "force-dynamic"

type SearchParams = Promise<Record<string, string | string[] | undefined>>
type SituacaoFiltro = "TODAS" | "VENCIDA" | "EM_ABERTO" | "PAGA" | "OUTRAS"
type MensalidadeVisivel = {
  id: string
  competencia: string
  valorNumero: number
  adimplencia: ReturnType<typeof resumoAdimplencia>
  vencimento: Date
  pagoEm: Date | null
  status: StatusMensalidade
  statusEfetivo: StatusMensalidade
  formaPagamento: string | null
  observacao: string | null
  aluno: { usuario: { nome: string } }
  plano: { nome: string } | null
  dadosPix?: DadosLinkPix
  contratoPixAutomatico: { status: StatusContratoPixAutomatico } | null
  cobrancasAsaas: {
    id: string
    tipo: string
    status: string
    ativa: boolean
    asaasPaymentId: string | null
    externalReference: string | null
    ultimoErro: string | null
    estornoParcialPendenteEm: Date | null
  }[]
}

const rotulosStatusMensalidade: Record<StatusMensalidade, string> = {
  EM_ABERTO: "Em aberto",
  PAGA: "Paga",
  VENCIDA: "Vencida",
  CANCELADA: "Cancelada",
  ISENTA: "Isenta",
}
const limitesMensalidades = [10, 20, 50, 100] as const
const situacoesFiltro: SituacaoFiltro[] = ["TODAS", "VENCIDA", "EM_ABERTO", "PAGA", "OUTRAS"]

function valorUnico(valor: string | string[] | undefined) {
  return Array.isArray(valor) ? valor[0] : valor
}

function limiteMensalidadesValido(valor: string | undefined) {
  const limite = Number(valor)
  return limitesMensalidades.includes(limite as (typeof limitesMensalidades)[number]) ? limite : 10
}

function situacaoFiltroValida(valor: string | undefined): SituacaoFiltro {
  return situacoesFiltro.includes(valor as SituacaoFiltro) ? (valor as SituacaoFiltro) : "TODAS"
}

function normalizarBusca(valor: string) {
  return valor
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
}

function correspondeASituacao(status: StatusMensalidade, situacao: SituacaoFiltro) {
  if (situacao === "TODAS") return true
  if (situacao === "OUTRAS") return status === "CANCELADA" || status === "ISENTA"
  return status === situacao
}

function ordenarMensalidades(mensalidades: MensalidadeVisivel[]) {
  return [...mensalidades].sort((a, b) => {
    const dataA = a.statusEfetivo === "PAGA" ? (a.pagoEm ?? a.vencimento) : a.vencimento
    const dataB = b.statusEfetivo === "PAGA" ? (b.pagoEm ?? b.vencimento) : b.vencimento
    const direcao = a.statusEfetivo === "PAGA" ? -1 : 1
    return (
      direcao * (dataA.getTime() - dataB.getTime()) ||
      a.aluno.usuario.nome.localeCompare(b.aluno.usuario.nome)
    )
  })
}

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const usuario = await exigirGestao()
  const params = await searchParams
  const limite = limiteMensalidadesValido(valorUnico(params.limite))
  const situacao = situacaoFiltroValida(valorUnico(params.situacao))
  const busca = (valorUnico(params.busca) ?? "").trim().slice(0, 100)
  const termoBusca = normalizarBusca(busca)
  const podeEditar = usuario.papel === "GESTOR"
  const agora = new Date()
  const { inicioMes, inicioProximoMes } = obterIntervaloMes(agora)
  const [
    planos,
    alunos,
    mensalidadesEncontradas,
    mensalidadesPix,
    pagamentos,
    recebidasNoMes,
    reativacoesNoMes,
    historicoReativacoes,
  ] = await Promise.all([
    db.plano.findMany({
      orderBy: { criadoEm: "desc" },
      include: {
        _count: {
          select: { alunos: { where: { status: { in: [...STATUS_ALUNO_OPERACIONAIS] } } } },
        },
      },
    }),
    db.aluno.findMany({
      where: { status: { in: [...STATUS_ALUNO_OPERACIONAIS] } },
      orderBy: { usuario: { nome: "asc" } },
      include: {
        usuario: { select: { nome: true } },
        plano: { select: { nome: true } },
        modalidades: { where: { ativa: true }, select: { id: true, nome: true } },
        modalidadesPlano: {
          where: { modalidade: { ativa: true } },
          select: {
            plataformaExterna: true,
            modalidade: { select: { id: true, nome: true } },
          },
        },
      },
    }),
    db.mensalidade.findMany({
      where: { aluno: { status: { in: [...STATUS_ALUNO_OPERACIONAIS] } } },
      include: {
        aluno: { select: { usuario: { select: { nome: true } } } },
        plano: { select: { nome: true } },
        contratoPixAutomatico: { select: { status: true } },
        cobrancasAsaas: {
          orderBy: { geracao: "desc" },
          take: 1,
          select: {
            id: true,
            tipo: true,
            status: true,
            ativa: true,
            asaasPaymentId: true,
            externalReference: true,
            ultimoErro: true,
            estornoParcialPendenteEm: true,
          },
        },
      },
    }),
    podeEditar ? db.mensalidade.findMany({ where: filtroPixGestao, select: { id: true } }) : [],
    db.pagamento.findMany({
      where: {
        OR: [{ alunoId: null }, { aluno: { status: { in: [...STATUS_ALUNO_OPERACIONAIS] } } }],
      },
      orderBy: { criadoEm: "desc" },
      take: 12,
      include: { aluno: { select: { usuario: { select: { nome: true } } } } },
    }),
    db.mensalidade.aggregate({
      where: {
        status: "PAGA",
        pagoEm: { gte: inicioMes, lt: inicioProximoMes },
      },
      _sum: { valor: true },
      _count: { _all: true },
    }),
    db.cobrancaReativacaoAsaas.aggregate({
      where: {
        status: "RECEBIDA",
        recebidaEmAsaas: { gte: inicioMes, lt: inicioProximoMes },
      },
      _sum: { valor: true },
      _count: { _all: true },
    }),
    db.cobrancaReativacaoAsaas.findMany({
      where: { status: { in: ["RECEBIDA", "ESTORNADA"] } },
      orderBy: { criadoEm: "desc" },
      take: 12,
      select: {
        id: true,
        competencia: true,
        valor: true,
        status: true,
        recebidaEmAsaas: true,
        estornoParcialPendenteEm: true,
        aluno: { select: { usuario: { select: { nome: true } } } },
      },
    }),
  ])

  const idsPix = new Set(mensalidadesPix.map(({ id }) => id))
  const mensalidadesComStatus: MensalidadeVisivel[] = mensalidadesEncontradas.map((mensalidade) => {
    const adimplencia = resumoAdimplencia(mensalidade, agora)
    return {
      ...mensalidade,
      adimplencia,
      valorNumero: adimplencia.valorAtual,
      dadosPix: idsPix.has(mensalidade.id)
        ? {
            nomeAluno: mensalidade.aluno.usuario.nome,
            competencia: mensalidade.competencia,
            valorNumero: adimplencia.valorAtual,
            vencimento: mensalidade.vencimento,
          }
        : undefined,
      statusEfetivo: statusMensalidadeEfetivo(mensalidade, agora),
    }
  })
  const mensalidadesFiltradas = mensalidadesComStatus.filter((mensalidade) => {
    const correspondeABusca =
      !termoBusca ||
      [mensalidade.aluno.usuario.nome, mensalidade.plano?.nome ?? "", mensalidade.competencia].some(
        (valor) => normalizarBusca(valor).includes(termoBusca),
      )
    return correspondeABusca && correspondeASituacao(mensalidade.statusEfetivo, situacao)
  })
  const vencidas = ordenarMensalidades(
    mensalidadesFiltradas.filter((mensalidade) => mensalidade.statusEfetivo === "VENCIDA"),
  )
  const emAberto = ordenarMensalidades(
    mensalidadesFiltradas.filter((mensalidade) => mensalidade.statusEfetivo === "EM_ABERTO"),
  )
  const pagas = ordenarMensalidades(
    mensalidadesFiltradas.filter((mensalidade) => mensalidade.statusEfetivo === "PAGA"),
  )
  const outras = ordenarMensalidades(
    mensalidadesFiltradas.filter(
      (mensalidade) =>
        mensalidade.statusEfetivo === "CANCELADA" || mensalidade.statusEfetivo === "ISENTA",
    ),
  )
  const resumo = {
    vencidas: mensalidadesComStatus.filter(
      (mensalidade) => mensalidade.statusEfetivo === "VENCIDA",
    ),
    emAberto: mensalidadesComStatus.filter(
      (mensalidade) => mensalidade.statusEfetivo === "EM_ABERTO",
    ),
  }
  const descontosEmRisco = resumo.vencidas.filter(
    (mensalidade) => mensalidade.adimplencia.temDesconto && mensalidade.adimplencia.descontoAtivo,
  ).length
  const descontosPerdidos = resumo.vencidas.filter(
    (mensalidade) => mensalidade.adimplencia.temDesconto && !mensalidade.adimplencia.descontoAtivo,
  ).length

  const alunosOpcao = alunos.map((aluno) => ({
    id: aluno.id,
    diaVencimento: aluno.diaVencimento,
    vencimentoMesSeguinte: aluno.vencimentoMesSeguinte,
    nome: aluno.usuario.nome,
    detalhe: aluno.plano
      ? `${aluno.tipo} · ${aluno.plano.nome} · ${rotuloVencimentoMensalidade(aluno.diaVencimento, aluno.vencimentoMesSeguinte)} · ${aluno.tipoCobrancaPix === "MENSAL" ? "PIX mensal" : "PIX Automático"}`
      : `${aluno.tipo} · ${rotuloVencimentoMensalidade(aluno.diaVencimento, aluno.vencimentoMesSeguinte)}`,
    modalidades: aluno.modalidades.map((modalidade) => ({
      id: modalidade.id,
      nome: modalidade.nome,
    })),
    modalidadeContratadaIds: aluno.modalidadesPlano
      .filter((item) => !item.plataformaExterna)
      .map((item) => item.modalidade.id),
  }))
  const planosOpcao = planos.map((plano) => ({
    id: plano.id,
    nome: plano.nome,
    valor: Number(plano.valor),
    valorBase: Number(plano.valorBase),
    periodicidade: plano.periodicidade,
    limiteAulas: plano.limiteAulas,
    quantidadeModalidadesMatricula: plano.quantidadeModalidadesMatricula,
    ativo: plano.ativo,
    padrao: plano.padrao,
  }))

  return (
    <div className="space-y-6">
      <CabecalhoPagina
        titulo="Financeiro"
        descricao="Acompanhe recebimentos, cobranças em aberto e inadimplência em um só lugar."
      >
        <Button asChild variant="outline">
          <Link href="/gestao/relatorios/evolucao-pagantes">Evolução de pagantes</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/gestao/financeiro/repasses">Repasses, custos e receitas</Link>
        </Button>
        {podeEditar && <AcoesFinanceiro alunos={alunosOpcao} />}
      </CabecalhoPagina>

      <section
        aria-labelledby="regra-desconto-adimplencia"
        className="rounded-xl border-2 border-amber-500 bg-amber-50 p-5 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 size-6 shrink-0" aria-hidden="true" />
          <div className="space-y-2">
            <h2 id="regra-desconto-adimplencia" className="text-lg font-bold">
              Desconto de adimplência: atenção ao prazo
            </h2>
            <p className="text-sm">
              Cada plano possui um valor base e um valor com desconto. O desconto vale até o
              vencimento. A partir do dia seguinte ao vencimento, a mensalidade passa ao valor base
              e os alunos recebem aviso da perda do desconto.
            </p>
            <p className="text-sm font-semibold">
              {descontosEmRisco} mensalidade(s) com desconto em risco · {descontosPerdidos}{" "}
              mensalidade(s) já sem desconto
            </p>
          </div>
        </div>
      </section>

      <section aria-label="Resumo financeiro" className="grid gap-4 md:grid-cols-3">
        <IndicadorFinanceiro
          titulo="Vencidas"
          valor={formatarBRL(
            resumo.vencidas.reduce((total, mensalidade) => total + mensalidade.valorNumero, 0),
          )}
          detalhe={`${resumo.vencidas.length} mensalidade(s) exigem atenção`}
          icone={<AlertTriangle className="size-5" />}
          destaque="destructive"
        />
        <IndicadorFinanceiro
          titulo="Em aberto"
          valor={formatarBRL(
            resumo.emAberto.reduce((total, mensalidade) => total + mensalidade.valorNumero, 0),
          )}
          detalhe={`${resumo.emAberto.length} mensalidade(s) a receber`}
          icone={<WalletCards className="size-5" />}
          destaque="warning"
        />
        <IndicadorFinanceiro
          titulo="Recebidas neste mês"
          valor={formatarBRL(
            Number(recebidasNoMes._sum.valor ?? 0) + Number(reativacoesNoMes._sum.valor ?? 0),
          )}
          detalhe={`${recebidasNoMes._count._all + reativacoesNoMes._count._all} recebimento(s) no mês`}
          icone={<CheckCircle2 className="size-5" />}
          destaque="success"
        />
      </section>

      {historicoReativacoes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Pagamentos de reativação</CardTitle>
            <CardDescription>Últimos pagamentos de reativação registrados.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {historicoReativacoes.map((reativacao) => (
              <div
                key={reativacao.id}
                className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3 last:border-0 last:pb-0"
              >
                <div>
                  <p className="font-medium">
                    {reativacao.aluno.usuario.nome} · {reativacao.competencia}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {formatarBRL(Number(reativacao.valor))}
                    {reativacao.recebidaEmAsaas && ` · ${formatarData(reativacao.recebidaEmAsaas)}`}
                  </p>
                </div>
                <Badge
                  variant={
                    reativacao.status === "RECEBIDA" && !reativacao.estornoParcialPendenteEm
                      ? "success"
                      : "warning"
                  }
                >
                  {reativacao.status === "ESTORNADA"
                    ? "Estornada"
                    : reativacao.estornoParcialPendenteEm
                      ? "Estorno parcial em análise"
                      : "Recebida"}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card className="border-primary/20">
        <CardHeader className="gap-1">
          <CardTitle>Mensalidades</CardTitle>
          <CardDescription>
            Pesquise por aluno, plano ou competência e refine a visualização.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-3 md:grid-cols-[minmax(0,1fr)_11rem_10rem_auto] md:items-end">
            <div className="grid gap-1.5">
              <Label htmlFor="busca-mensalidades">Buscar</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="busca-mensalidades"
                  name="busca"
                  defaultValue={busca}
                  placeholder="Nome do aluno, plano ou competência"
                  className="pl-9"
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="situacao-mensalidades">Situação</Label>
              <Select id="situacao-mensalidades" name="situacao" defaultValue={situacao}>
                <option value="TODAS">Todas</option>
                <option value="VENCIDA">Vencidas</option>
                <option value="EM_ABERTO">Em aberto</option>
                <option value="PAGA">Pagas</option>
                <option value="OUTRAS">Isentas e canceladas</option>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="limite-mensalidades">Por lista</Label>
              <Select id="limite-mensalidades" name="limite" defaultValue={String(limite)}>
                {limitesMensalidades.map((opcao) => (
                  <option key={opcao} value={opcao}>
                    {opcao} registros
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex gap-2">
              <Button type="submit">Aplicar</Button>
              {(busca || situacao !== "TODAS" || limite !== 10) && (
                <Button asChild variant="ghost">
                  <Link href="/gestao/financeiro">Limpar</Link>
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      <section aria-label="Listas de mensalidades" className="space-y-4">
        {(situacao === "TODAS" || situacao === "VENCIDA") && (
          <ListaMensalidades
            titulo="Mensalidades vencidas"
            descricao="Prioridade de cobrança: vencimento já ultrapassado."
            mensalidades={vencidas}
            limite={limite}
            podeEditar={podeEditar}
            vazio={
              busca ? "Nenhuma mensalidade vencida encontrada." : "Nenhuma mensalidade vencida."
            }
            destaque="vencida"
          />
        )}
        {(situacao === "TODAS" || situacao === "EM_ABERTO") && (
          <ListaMensalidades
            titulo="Mensalidades em aberto"
            descricao="Cobranças aguardando pagamento, ordenadas pelo próximo vencimento."
            mensalidades={emAberto}
            limite={limite}
            podeEditar={podeEditar}
            vazio={
              busca ? "Nenhuma mensalidade em aberto encontrada." : "Nenhuma mensalidade em aberto."
            }
            destaque="aberta"
          />
        )}
        {(situacao === "TODAS" || situacao === "PAGA") && (
          <ListaMensalidades
            titulo="Mensalidades pagas"
            descricao="Recebimentos mais recentes primeiro."
            mensalidades={pagas}
            limite={limite}
            podeEditar={podeEditar}
            vazio={busca ? "Nenhuma mensalidade paga encontrada." : "Nenhuma mensalidade paga."}
            destaque="paga"
          />
        )}
        {(situacao === "OUTRAS" || (situacao === "TODAS" && outras.length > 0)) && (
          <ListaMensalidades
            titulo="Isentas e canceladas"
            descricao="Registros sem cobrança ativa."
            mensalidades={outras}
            limite={limite}
            podeEditar={podeEditar}
            vazio="Nenhuma mensalidade isenta ou cancelada."
            destaque="neutra"
          />
        )}
      </section>

      <section className="grid gap-4 xl:grid-cols-[1fr_0.9fr]">
        <Card>
          <CardHeader>
            <CardTitle>Planos</CardTitle>
            <CardDescription>Valores e alunos vinculados aos planos ativos.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {planos.map((plano) => (
              <div key={plano.id} className="border-b border-border pb-3 last:border-0 last:pb-0">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-medium">{plano.nome}</p>
                  <div className="flex items-center gap-2">
                    <Badge variant={plano.ativo ? "success" : "secondary"}>
                      {plano.ativo ? "Ativo" : "Inativo"}
                    </Badge>
                    {plano.padrao && <Badge variant="outline">Padrão</Badge>}
                    {podeEditar && (
                      <AcoesPlano
                        plano={{
                          id: plano.id,
                          nome: plano.nome,
                          valor: Number(plano.valor),
                          valorBase: Number(plano.valorBase),
                          periodicidade: plano.periodicidade,
                          limiteAulas: plano.limiteAulas,
                          quantidadeModalidadesMatricula: plano.quantidadeModalidadesMatricula,
                          ativo: plano.ativo,
                          padrao: plano.padrao,
                        }}
                        planos={planosOpcao}
                        alunosVinculados={plano._count.alunos}
                      />
                    )}
                  </div>
                </div>
                <p className="text-sm text-muted-foreground">
                  Com desconto: {formatarBRL(Number(plano.valor))} · Valor base:{" "}
                  {formatarBRL(Number(plano.valorBase))} · {plano._count.alunos} aluno(s)
                </p>
              </div>
            ))}
            {planos.length === 0 && <p className="text-sm text-muted-foreground">Nenhum plano.</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Pagamentos avulsos</CardTitle>
            <CardDescription>Últimos 12 lançamentos fora das mensalidades.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {pagamentos.map((pagamento) => (
              <div
                key={pagamento.id}
                className="border-b border-border pb-3 last:border-0 last:pb-0"
              >
                <div className="flex items-center justify-between gap-3">
                  <p className="font-medium">{pagamento.aluno?.usuario.nome ?? "Sem aluno"}</p>
                  <Badge variant="outline">{pagamento.tipo}</Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  {formatarBRL(Number(pagamento.valor))} · {formatarData(pagamento.criadoEm)}
                </p>
                {pagamento.descricao && (
                  <p className="text-xs text-muted-foreground">{pagamento.descricao}</p>
                )}
              </div>
            ))}
            {pagamentos.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhum pagamento avulso.</p>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  )
}

function IndicadorFinanceiro({
  titulo,
  valor,
  detalhe,
  icone,
  destaque = "neutro",
}: {
  titulo: string
  valor: string
  detalhe: string
  icone: React.ReactNode
  destaque?: "destructive" | "warning" | "success" | "neutro"
}) {
  const estilosDestaque = {
    destructive: {
      card: "border-l-4 border-l-destructive",
      icone: "text-destructive dark:text-red-300",
    },
    warning: {
      card: "border-l-4 border-l-amber-700 dark:border-l-amber-400",
      icone: "text-amber-700 dark:text-amber-300",
    },
    success: {
      card: "border-l-4 border-l-emerald-700 dark:border-l-emerald-400",
      icone: "text-emerald-700 dark:text-emerald-300",
    },
    neutro: { card: "", icone: "text-card-foreground" },
  }
  return (
    <Card className={estilosDestaque[destaque].card}>
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 pb-2">
        <CardTitle className="text-sm font-semibold text-card-foreground">{titulo}</CardTitle>
        <div aria-hidden="true" className={estilosDestaque[destaque].icone}>
          {icone}
        </div>
      </CardHeader>
      <CardContent>
        <p className="break-words text-2xl font-bold tabular-nums text-card-foreground">{valor}</p>
        <p className="text-sm text-card-foreground/80">{detalhe}</p>
      </CardContent>
    </Card>
  )
}

function ListaMensalidades({
  titulo,
  descricao,
  mensalidades,
  limite,
  podeEditar,
  vazio,
  destaque,
}: {
  titulo: string
  descricao: string
  mensalidades: MensalidadeVisivel[]
  limite: number
  podeEditar: boolean
  vazio: string
  destaque: "vencida" | "aberta" | "paga" | "neutra"
}) {
  const visiveis = mensalidades.slice(0, limite)
  const estilos = {
    vencida: "border-destructive/30",
    aberta: "border-sky-300/60",
    paga: "border-emerald-300/60",
    neutra: "",
  }
  return (
    <Card className={estilos[destaque]}>
      <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <CardTitle>{titulo}</CardTitle>
          <CardDescription>{descricao}</CardDescription>
        </div>
        <Badge variant="outline" className="w-fit tabular-nums">
          {mensalidades.length} registro(s)
        </Badge>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="tabela-responsiva w-full text-sm">
            <thead className="border-b border-border text-left text-muted-foreground">
              <tr>
                <th className="p-4 font-medium">Aluno</th>
                <th className="p-4 font-medium">Plano · competência</th>
                <th className="p-4 font-medium">Vencimento</th>
                <th className="p-4 font-medium">Valor</th>
                <th className="p-4 font-medium">Cobrança</th>
                {podeEditar && (
                  <th className="p-4 text-right font-medium md:sticky md:right-0 md:z-20 md:bg-card md:pl-6">
                    <span className="sr-only">Ações</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {visiveis.map((mensalidade) => {
                const vencida = mensalidade.statusEfetivo === "VENCIDA"
                const quitada =
                  mensalidade.statusEfetivo === "PAGA" || mensalidade.statusEfetivo === "ISENTA"
                const cobrancaAsaas = mensalidade.cobrancasAsaas[0]
                return (
                  <tr
                    key={mensalidade.id}
                    className={cn(
                      "border-b border-border transition-colors last:border-0 hover:bg-muted/40",
                      vencida && "bg-destructive/5 hover:bg-destructive/10",
                    )}
                  >
                    <td className="p-4 font-medium" data-label="Aluno">
                      {mensalidade.aluno.usuario.nome}
                    </td>
                    <td className="p-4" data-label="Plano e competência">
                      <p>{mensalidade.plano?.nome ?? "Sem plano"}</p>
                      <p className="text-xs text-muted-foreground">{mensalidade.competencia}</p>
                    </td>
                    <td
                      className={cn(
                        "p-4 tabular-nums",
                        vencida && "font-semibold text-destructive",
                      )}
                      data-label="Vencimento"
                    >
                      {formatarData(mensalidade.vencimento)}
                    </td>
                    <td className="p-4 tabular-nums" data-label="Valor">
                      {formatarBRL(mensalidade.valorNumero)}
                      {!quitada &&
                        mensalidade.statusEfetivo !== "CANCELADA" &&
                        mensalidade.adimplencia.temDesconto && (
                          <p className="mt-1 max-w-56 text-xs text-muted-foreground">
                            {mensalidade.adimplencia.descontoAtivo
                              ? `Com desconto até ${formatarData(mensalidade.adimplencia.ultimoDiaComDesconto)}. Depois: ${formatarBRL(mensalidade.adimplencia.valorBase)}.`
                              : `Sem desconto desde ${formatarData(mensalidade.adimplencia.perdeDescontoEm)}.`}
                          </p>
                        )}
                    </td>
                    <td className="p-4" data-label="Cobrança">
                      <SituacaoCobranca
                        status={mensalidade.statusEfetivo}
                        cobrancaAsaas={cobrancaAsaas}
                      />
                    </td>
                    {podeEditar && (
                      <td
                        className={cn(
                          "p-4 md:sticky md:right-0 md:z-10 md:bg-card md:pl-6 md:shadow-[-10px_0_14px_-14px_rgba(1,1,1,0.55)]",
                          vencida && "md:bg-destructive/5",
                        )}
                        data-label="Ações"
                      >
                        <div className="flex justify-end">
                          <AcoesMensalidade
                            mensalidadeId={mensalidade.id}
                            dadosPix={mensalidade.dadosPix}
                            status={mensalidade.status}
                            formaPagamento={mensalidade.formaPagamento}
                            observacao={mensalidade.observacao}
                            quitada={quitada}
                            cobrancaAsaas={cobrancaAsaas}
                            pixRecorrenteEmAndamento={pixAutomaticoEmAndamento(
                              mensalidade.contratoPixAutomatico?.status,
                            )}
                          />
                        </div>
                      </td>
                    )}
                  </tr>
                )
              })}
              {visiveis.length === 0 && (
                <tr>
                  <td
                    colSpan={podeEditar ? 6 : 5}
                    className="p-10 text-center text-muted-foreground"
                  >
                    {vazio}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {mensalidades.length > limite && (
          <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
            Exibindo {limite} de {mensalidades.length} registros. Aumente o limite acima para ver
            mais.
          </p>
        )}
      </CardContent>
    </Card>
  )
}

function SituacaoCobranca({
  status,
  cobrancaAsaas,
}: {
  status: StatusMensalidade
  cobrancaAsaas: MensalidadeVisivel["cobrancasAsaas"][number] | undefined
}) {
  const vencida = status === "VENCIDA"
  const quitada = status === "PAGA" || status === "ISENTA"
  return (
    <div className="max-w-72 space-y-1">
      <Badge
        variant={vencida ? "destructive" : quitada ? "success" : "outline"}
        className={cn(
          "whitespace-nowrap",
          status === "EM_ABERTO" && "border-sky-200 bg-sky-50 text-sky-800",
        )}
      >
        {rotulosStatusMensalidade[status]}
      </Badge>
      {cobrancaAsaas && (
        <>
          <p className="text-xs text-muted-foreground">
            {cobrancaAsaas.estornoParcialPendenteEm
              ? "Estorno parcial pendente"
              : `Asaas: ${cobrancaAsaas.status}`}
          </p>
          {cobrancaAsaas.ultimoErro && (
            <p className="text-xs text-destructive">{cobrancaAsaas.ultimoErro}</p>
          )}
        </>
      )}
    </div>
  )
}
