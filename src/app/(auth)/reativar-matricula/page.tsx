import Link from "next/link"
import { redirect } from "next/navigation"
import QRCode from "qrcode"
import { sair } from "@/app/actions/auth"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { exigirAlunoTrancado } from "@/lib/auth/dal"
import { ROTA_PARTICIPACAO_CHAMADA_FOTO } from "@/lib/chamada-foto"
import { db } from "@/lib/db"
import { emitirPixReativacao } from "@/lib/services/pix-reativacao.service"
import { formatarBRL } from "@/lib/utils/formato"
import { PagamentoReativacao } from "./pagamento-reativacao"

export const dynamic = "force-dynamic"

export default async function Page() {
  const { alunoId, usuario } = await exigirAlunoTrancado()
  const cobranca = await emitirPixReativacao({ alunoId, autorId: usuario.id })
  // A conciliação pode ter reativado o aluno durante a recuperação do PIX.
  const aluno = await db.aluno.findUnique({
    where: { id: alunoId },
    select: { status: true, referenciaChamadaFoto: { select: { id: true } } },
  })
  if (aluno?.status === "ATIVO" || aluno?.status === "INADIMPLENTE") redirect("/aluno")

  const erro = cobranca.ok ? undefined : cobranca.motivo
  const qrExpiraEmMs = cobranca.ok ? cobranca.qrCodeExpiraEm?.getTime() : undefined
  const pixCopiaECola =
    cobranca.ok && qrExpiraEmMs && qrExpiraEmMs > Date.now() ? cobranca.pixCopiaECola : null
  const qrCodeDataUrl = pixCopiaECola ? await QRCode.toDataURL(pixCopiaECola, { margin: 1 }) : null

  return (
    <Card className="w-full max-w-xl">
      <CardHeader>
        <CardTitle>Matrícula trancada</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <p className="text-sm text-muted-foreground">
          {usuario.nome}, sua matrícula está trancada. Para reativar seu acesso, é necessário pagar
          a mensalidade.
        </p>
        {cobranca.ok && (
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
        {aluno?.referenciaChamadaFoto && (
          <Link
            href={ROTA_PARTICIPACAO_CHAMADA_FOTO}
            className="inline-block text-sm text-primary hover:underline"
          >
            Gerenciar autorização da chamada por foto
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
