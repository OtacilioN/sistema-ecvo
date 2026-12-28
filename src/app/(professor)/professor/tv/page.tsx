import { AvisosTv } from "@/components/tv/avisos-tv"
import { CabecalhoPagina } from "@/components/ui/cabecalho-pagina"
import { exigirProfessor } from "@/lib/auth/dal"

export const dynamic = "force-dynamic"

export default async function TvProfessorPage() {
  await exigirProfessor()
  return (
    <div className="max-w-2xl space-y-6">
      <CabecalhoPagina
        titulo="Avisos da TV"
        descricao="Os avisos se alternam na TV da escola durante as aulas e nos intervalos."
      />
      <AvisosTv />
    </div>
  )
}
