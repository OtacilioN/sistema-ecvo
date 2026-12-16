import Link from "next/link"
import { redirect } from "next/navigation"
import QRCode from "qrcode"
import { sair } from "@/app/actions/auth"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ROTA_COMPRA_AULA_AVULSA, VALOR_AULA_AVULSA } from "@/lib/aula-avulsa"
import { exigirAlunoTrancado } from "@/lib/auth/dal"
import { ROTA_PARTICIPACAO_CHAMADA_FOTO } from "@/lib/chamada-foto"
import { db } from "@/lib/db"
import { obterCadastroRecompraAulaAvulsa } from "@/lib/services/aula-avulsa-compra.service"
import { emitirPixReativacao } from "@/lib/services/pix-reativacao.service"
import { formatarBRL } from "@/lib/utils/formato"
import { PagamentoReativacao } from "./pagamento-reativacao"

export const dynamic = "force-dynamic"

export default async function Page({
  searchParams,
}: {
  searchParams?: Promise<{ opcao?: string }>
} = {}) {
  const { alunoId, usuario } = await exigirAlunoTrancado()
  const cadastroAvulso = await obterCadastroRecompraAulaAvulsa(alunoId)
  const escolherForma = Boolean(cadastroAvulso && (await searchParams)?.opcao !== "mensalidade")
  const cobranca = escolherForma
    ? null
    : await emitirPixReativacao({ alunoId, autorId: usuario.id })
  // A conciliação pode ter reativado o aluno durante a recuperação do PIX.
  const aluno = await db.aluno.findUnique({
    where: { id: alunoId },
    select: { status: true, referenciaChamadaFoto: { select: { id: true } } },
  })
  if (aluno?.status === "ATIVO" || aluno?.status === "INADIMPLENTE") redirect("/aluno")

  const erro = cobranca && !cobranca.ok ? cobranca.motivo : undefined
  const qrExpiraEmMs = cobranca?.ok ? cobranca.qrCodeExpiraEm?.getTime() : undefined
  const pixCopiaECola =
    cobranca?.ok && qrExpiraEmMs && qrExpiraEmMs > Date.now() ? cobranca.pixCopiaECola : null
  const qrCodeDataUrl = pixCopiaECola ? await QRCode.toDataURL(pixCopiaECola, { margin: 1 }) : null

  return (
    <Card className="w-full max-w-xl">
      <CardHeader>
        <CardTitle>Matrícula trancada</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <p className="text-sm text-muted-foreground">
          {usuario.nome}, sua matrícula está trancada.{" "}
          {escolherForma
            ? "Escolha uma aula avulsa para voltar a treinar ou contrate o plano mensal."
            : "Pague a mensalidade para reativar seu acesso ao plano mensal."}
        </p>
        {escolherForma && (
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href={ROTA_COMPRA_AULA_AVULSA}>
                Comprar aula avulsa de {formatarBRL(VALOR_AULA_AVULSA)}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/reativar-matricula?opcao=mensalidade" prefetch={false}>
                Ver pagamento da mensalidade
              </Link>
            </Button>
          </div>
        )}
        {cobranca?.ok && (
          <div className="rounded-lg bg-muted p-4">
            <p className="font-semibold">Mensalidade: {formatarBRL(cobranca.valor)}</p>
            <p className="text-sm text-muted-foreground">{cobranca.nomePlano}</p>
            <p className="mt-2 text-sm">
              Após o recebimento do PIX, sua matrícula e seu acesso serão reativados
              automaticamente.
            </p>
          </div>
        )}
        {erro && (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        )}
        {cobranca && (
          <PagamentoReativacao
            mensalidadeId={
              cobranca.ok && cobranca.tipo === "MENSAL" ? cobranca.mensalidadeId : undefined
            }
            cobrancaReativacaoId={
              cobranca.ok && cobranca.tipo === "AVULSA" ? cobranca.cobrancaReativacaoId : undefined
            }
            pixCopiaECola={pixCopiaECola}
            qrCodeDataUrl={qrCodeDataUrl}
            qrExpiraEmMs={pixCopiaECola ? qrExpiraEmMs : undefined}
          />
        )}
        {cadastroAvulso && !escolherForma && (
          <Link
            href="/reativar-matricula"
            className="inline-block text-sm text-primary hover:underline"
          >
            Voltar às opções de reativação
          </Link>
        )}
        {aluno?.referenciaChamadaFoto && (
          <Link
            href={ROTA_PARTICIPACAO_CHAMADA_FOTO}
            className="inline-block text-sm text-primary hover:underline"
          >
            Gerenciar referência do piloto anterior
          </Link>
        )}
        <form action={sair}>
          <button type="submit" className="text-sm text-muted-foreground underline">
            Sair da conta
          </button>
        </form>
      </CardContent>
    </Card>
  )
}
