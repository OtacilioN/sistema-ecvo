import Link from "next/link"
import { redirect } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { HOME_POR_PAPEL, sessaoOpcional } from "@/lib/auth/dal"
import { temReferenciaLegadaChamadaFoto } from "@/lib/services/referencia-chamada-foto.service"
import { RetirarReferenciaChamadaFoto } from "./participacao-chamada-foto"

export default async function Page() {
  const sessao = await sessaoOpcional()
  if (!sessao) redirect("/login")
  if (sessao.papel !== "ALUNO") redirect(HOME_POR_PAPEL[sessao.papel])
  const temReferencia = await temReferenciaLegadaChamadaFoto(sessao.sub)

  return (
    <Card className="w-full max-w-xl">
      <CardHeader>
        <CardTitle>Referência da chamada por foto</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          As novas referências do piloto são temporárias e cadastradas pelo professor durante a
          aula.
        </p>
        {temReferencia ? (
          <RetirarReferenciaChamadaFoto />
        ) : (
          <p className="text-sm text-muted-foreground">Sua conta está sem referência armazenada.</p>
        )}
        <Link href="/aluno/perfil" className="inline-block text-sm text-primary hover:underline">
          Voltar ao perfil
        </Link>
      </CardContent>
    </Card>
  )
}
