import { ArrowLeft } from "lucide-react"
import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import { redirect } from "next/navigation"
import QRCode from "qrcode"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ROTA_COMPRA_AULA_AVULSA, VALOR_AULA_AVULSA } from "@/lib/aula-avulsa"
import { exigirAlunoParaCompraAvulsa, ROTA_REATIVACAO_MATRICULA } from "@/lib/auth/dal"
import { pixCobrancaMatriculaDisponivel } from "@/lib/financeiro/status-pix"
import { listarRecomprasAulaAvulsa } from "@/lib/services/aula-avulsa-compra.service"
import { formatarDataHora, formatarHora } from "@/lib/utils/datas"
import { formatarBRL } from "@/lib/utils/formato"
import { CopiarPix } from "../matricula/pagamento/[token]/atualizador-pagamento"
import { FormularioCompraAvulsa } from "./formulario-compra"

export const metadata: Metadata = { title: "Comprar aula avulsa" }
export const dynamic = "force-dynamic"

type TelaCompra = NonNullable<Awaited<ReturnType<typeof listarRecomprasAulaAvulsa>>>
type Compra = TelaCompra["compras"][number]

function tituloAula(aula: TelaCompra["aulas"][number]) {
  const horario = `${formatarDataHora(aula.inicio)}–${formatarHora(aula.fim)}`
  return [horario, aula.turma.nome, aula.turma.local].filter(Boolean).join(" · ")
}

function situacaoCompra(compra: Compra) {
  if (compra.cobranca?.status === "ESTORNADA") return "Estornada"
  if (compra.status === "CONVERTIDO") return "Crédito usado na mensalidade"
  if (compra.status === "USADO") return "Check-in realizado"
  if (compra.status === "CANCELADO" || compra.aula.cancelada) {
    return compra.cobranca?.status === "RECEBIDA" ? "Pagamento em revisão" : "Cancelada"
  }
  if (compra.status === "ATIVO") return "Confirmada"
  if (compra.cobranca?.statusAsaas === "CONFIRMED") return "Pagamento em processamento"
  return "Aguardando pagamento"
}

function linkCompra(aulaId: string) {
  return `${ROTA_COMPRA_AULA_AVULSA}?compra=${encodeURIComponent(aulaId)}`
}

async function DetalhesCompra({ compra, disponivel }: { compra: Compra; disponivel: boolean }) {
  const { aula, cobranca } = compra
  const agora = new Date()
  const pendente = compra.status === "PENDENTE_PAGAMENTO"
  const podePagar = pendente && !aula.cancelada && aula.inicio > agora
  const payload =
    podePagar && cobranca && pixCobrancaMatriculaDisponivel(cobranca, agora)
      ? cobranca.pixCopiaECola
      : null
  const imagem = payload ? await QRCode.toDataURL(payload, { margin: 1 }) : null
  const situacao = situacaoCompra(compra)

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{situacao}</CardTitle>
          <Badge variant="outline">{formatarBRL(VALOR_AULA_AVULSA)}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">{tituloAula(aula)}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {payload && imagem && (
          <div className="grid gap-4 sm:grid-cols-[180px_1fr] sm:items-center">
            <Image
              src={imagem}
              alt="QR Code Pix da aula avulsa"
              width={180}
              height={180}
              unoptimized
              className="mx-auto rounded-lg border bg-white p-2"
            />
            <div className="min-w-0 space-y-2">
              <p className="text-sm font-medium">Pix Copia e Cola</p>
              <p className="break-all rounded-md bg-muted p-3 font-mono text-xs">{payload}</p>
              <CopiarPix payload={payload} />
            </div>
          </div>
        )}
        {situacao === "Pagamento em revisão" && (
          <p className="text-sm text-muted-foreground">
            O pagamento foi recebido, mas a reserva precisa de revisão. Entre em contato com a
            equipe da ECVO.
          </p>
        )}
        {situacao === "Confirmada" && (
          <Link href="/aluno" className="text-sm font-medium text-primary hover:underline">
            Ver na agenda
          </Link>
        )}
        {pendente && (
          <div className="space-y-3">
            {!podePagar && (
              <p className="text-sm text-muted-foreground">
                Esta aula está indisponível para novos pagamentos.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {podePagar && !payload && disponivel && cobranca?.statusAsaas !== "CONFIRMED" && (
                <FormularioCompraAvulsa
                  aulaId={aula.id}
                  operacao="gerar"
                  rotuloBotao="Atualizar Pix"
                />
              )}
              {cobranca && (
                <FormularioCompraAvulsa
                  aulaId={aula.id}
                  operacao="verificar"
                  rotuloBotao="Já paguei, verificar"
                />
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ compra?: string | string[] }>
}) {
  const { alunoId, status } = await exigirAlunoParaCompraAvulsa()
  const voltar = status === "TRANCADO" ? ROTA_REATIVACAO_MATRICULA : "/aluno"
  const [tela, { compra }] = await Promise.all([listarRecomprasAulaAvulsa(alunoId), searchParams])
  if (!tela) redirect(voltar)

  const destaque = tela.compras.find((item) => item.aulaId === compra)
  const outrasCompras = tela.compras.filter((item) => item.id !== destaque?.id)

  return (
    <main className="w-full max-w-2xl space-y-5">
      <Link
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        href={voltar}
      >
        <ArrowLeft className="size-4" />{" "}
        {status === "TRANCADO" ? "Voltar à reativação" : "Voltar à agenda"}
      </Link>
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Comprar aula avulsa</h1>
        <p className="text-sm text-muted-foreground">
          {tela.modalidade} · {formatarBRL(VALOR_AULA_AVULSA)} por aula
        </p>
      </header>

      {destaque && <DetalhesCompra compra={destaque} disponivel={tela.disponivel} />}

      <Card>
        <CardHeader>
          <CardTitle>{destaque ? "Escolher outra aula" : "Aulas disponíveis"}</CardTitle>
        </CardHeader>
        <CardContent>
          {!tela.disponivel ? (
            <p className="text-sm text-muted-foreground">
              A compra de novas aulas está temporariamente indisponível.
            </p>
          ) : tela.aulas.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma aula disponível no momento.</p>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                A reserva é confirmada após o recebimento do Pix.
              </p>
              <FormularioCompraAvulsa
                opcoes={tela.aulas.map((aula) => ({ id: aula.id, rotulo: tituloAula(aula) }))}
                rotuloBotao={`Gerar Pix de ${formatarBRL(VALOR_AULA_AVULSA)}`}
              />
            </div>
          )}
        </CardContent>
      </Card>

      {outrasCompras.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Compras recentes</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {outrasCompras.map((item) => (
                <li key={item.id}>
                  <Link
                    href={linkCompra(item.aulaId)}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 hover:underline"
                  >
                    <span className="text-sm">{tituloAula(item.aula)}</span>
                    <Badge variant="outline">{situacaoCompra(item)}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </main>
  )
}
