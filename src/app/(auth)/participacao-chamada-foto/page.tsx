import Link from "next/link"
import { redirect } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { HOME_POR_PAPEL, sessaoOpcional } from "@/lib/auth/dal"
import { consultarParticipacaoChamadaFoto } from "@/lib/services/referencia-chamada-foto.service"
import { ParticipacaoChamadaFoto } from "./participacao-chamada-foto"

export default async function Page() {
  const sessao = await sessaoOpcional()
  if (!sessao) redirect("/login")
  if (sessao.papel !== "ALUNO") redirect(HOME_POR_PAPEL[sessao.papel])
  const { temReferencia, podeCadastrar } = await consultarParticipacaoChamadaFoto(sessao.sub)

  return (
    <Card className="w-full max-w-xl">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>Participação na chamada por foto</CardTitle>
          <Badge variant="outline">Piloto opcional</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          A ECVO usa uma referência facial derivada de uma foto individual para sugerir seu nome ao
          professor durante a chamada por foto. A referência fica criptografada no sistema até você
          retirar a autorização. A foto individual fica no seu dispositivo.
        </p>
        <p className="text-sm text-muted-foreground">
          Você pode retirar a autorização aqui a qualquer momento. Os check-ins habituais continuam
          disponíveis.
        </p>
        <ParticipacaoChamadaFoto temReferencia={temReferencia} podeCadastrar={podeCadastrar} />
        {!temReferencia && !podeCadastrar && (
          <p className="text-sm text-muted-foreground">
            Nenhuma referência facial cadastrada. A adesão está indisponível para sua conta no
            momento.
          </p>
        )}
        <Link href="/aluno/perfil" className="inline-block text-sm text-primary hover:underline">
          Voltar ao perfil
        </Link>
      </CardContent>
    </Card>
  )
}
