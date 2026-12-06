import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { retomadaLiberadaAposConflito } from "@/lib/auth/retomada-matricula"
import { MENSAGEM_MATRICULA_AGUARDANDO_PROFESSOR } from "@/lib/matricula-mensagens"
import { consultarRetomadaMatricula } from "@/lib/services/retomada-matricula.service"
import { FormRetomada } from "./form-retomada"

export const metadata: Metadata = {
  title: "Retomar matrícula",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
}
export const dynamic = "force-dynamic"

export default async function RetomarMatriculaPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>
}) {
  const { token } = await searchParams
  const pedido = typeof token === "string" ? await consultarRetomadaMatricula(token) : null
  const liberada = !pedido && (await retomadaLiberadaAposConflito())
  if (!token && !liberada) redirect("/matricula")
  return (
    <main className="w-full max-w-md py-4">
      <Card>
        <CardContent className="space-y-5 p-6">
          <h1 className="text-2xl font-bold">Retomar matrícula</h1>
          {!pedido ? (
            <>
              <p className="text-sm text-muted-foreground">
                {token
                  ? liberada
                    ? "Este link expirou ou não pode mais ser usado. Peça um novo abaixo."
                    : "Este link expirou ou não pode mais ser usado. Volte à matrícula e use a opção de retomada se aparecer o aviso de cadastro existente."
                  : "Já começou sua matrícula? Receba um link no e-mail usado no cadastro para continuar de onde parou."}
              </p>
              {liberada && <FormRetomada />}
            </>
          ) : pedido.status === "PIX" && "caminho" in pedido ? (
            <>
              <p className="text-sm text-muted-foreground">
                Continue no mesmo pedido. Se o PIX venceu, use a opção de atualizar cobrança na tela
                de pagamento.
              </p>
              <Button asChild className="w-full">
                <Link href={pedido.caminho} prefetch={false}>
                  Ver meu pedido e PIX
                </Link>
              </Button>
            </>
          ) : pedido.status === "APROVADA" ? (
            <>
              <p className="text-sm text-muted-foreground">
                Seu pedido foi aprovado. Entre com o e-mail cadastrado.
              </p>
              <Button asChild className="w-full">
                <Link href="/login">Ir para o acesso</Link>
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {pedido.status === "AULA_INDISPONIVEL"
                ? "A aula escolhida já passou ou foi cancelada. Não pague o PIX antigo."
                : pedido.status === "REJEITADA"
                  ? "Sua solicitação não foi aprovada."
                  : MENSAGEM_MATRICULA_AGUARDANDO_PROFESSOR}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Quer trocar de plano ou horário, ou não tem mais acesso ao e-mail? Fale com a equipe da
            ECVO antes de pagar ou enviar outro pedido.
          </p>
          <Link href="/matricula" className="text-sm underline">
            Voltar para matrícula
          </Link>
        </CardContent>
      </Card>
    </main>
  )
}
