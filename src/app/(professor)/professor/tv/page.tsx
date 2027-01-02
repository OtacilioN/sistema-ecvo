import { AvisosTv } from "@/components/tv/avisos-tv"
import { ControlePlaylistTv } from "@/components/tv/controle-playlist-tv"
import { CabecalhoPagina } from "@/components/ui/cabecalho-pagina"
import { exigirProfessor } from "@/lib/auth/dal"
import { obterPlaylistTv } from "@/lib/services/playlist-tv.service"

export const dynamic = "force-dynamic"

export default async function TvProfessorPage() {
  await exigirProfessor()
  return (
    <div className="max-w-2xl space-y-6">
      <CabecalhoPagina
        titulo="TV da escola"
        descricao="Controle a playlist e publique avisos para as aulas e os intervalos."
      />
      <ControlePlaylistTv inicial={await obterPlaylistTv()} />
      <AvisosTv />
    </div>
  )
}
