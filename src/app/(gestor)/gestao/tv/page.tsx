import { Tv } from "lucide-react"
import { AvisosTv } from "@/components/tv/avisos-tv"
import { ControlePlaylistTv } from "@/components/tv/controle-playlist-tv"
import { CabecalhoPagina } from "@/components/ui/cabecalho-pagina"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { exigirPapel } from "@/lib/auth/dal"
import { estadoPareamentoTv } from "@/lib/services/pareamento-tv.service"
import { obterPlaylistTv } from "@/lib/services/playlist-tv.service"
import { formatarDataHora } from "@/lib/utils/datas"
import { PareamentoTv } from "./pareamento-tv"

export default async function GestaoTv() {
  await exigirPapel("GESTOR")
  const [painel, playlist] = await Promise.all([estadoPareamentoTv(), obterPlaylistTv()])
  const ativo =
    painel?.codigoExpiraEm && painel.codigoExpiraEm > new Date() && painel.tentativas < 5
  return (
    <div className="max-w-3xl space-y-5">
      <CabecalhoPagina
        titulo="TV da escola"
        descricao="A TV acompanha a grade e mostra os check-ins da aula em andamento."
      />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Tv className="size-5 text-primary" aria-hidden />
            {painel?.conectadoEm
              ? `TV vinculada em ${formatarDataHora(painel.conectadoEm)}`
              : "Conectar a TV"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <PareamentoTv
            conectado={!!painel?.conectadoEm}
            expiraEm={ativo ? painel.codigoExpiraEm : null}
          />
        </CardContent>
      </Card>
      <ControlePlaylistTv inicial={playlist} />
      <AvisosTv />
    </div>
  )
}
