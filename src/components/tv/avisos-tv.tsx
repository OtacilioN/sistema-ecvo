import { Megaphone } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { exigirPapel } from "@/lib/auth/dal"
import { listarAvisosTvParaEdicao } from "@/lib/services/avisos-tv.service"
import { fimExclusivoDoDiaAcademia, formatarDataHora } from "@/lib/utils/datas"
import { EditorAvisoTv, RetirarAvisoTv } from "./editor-aviso-tv"

export async function AvisosTv() {
  const usuario = await exigirPapel("PROFESSOR", "GESTOR")
  const agora = new Date()
  const avisos = await listarAvisosTvParaEdicao(agora)
  const meu = avisos.find((aviso) => aviso.autorId === usuario.id)

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Megaphone className="size-5 text-primary" aria-hidden />
            {meu ? "Editar meu aviso" : "Novo aviso para a TV"}
          </CardTitle>
          <CardDescription>
            Cada pessoa pode manter um aviso por vez. Todos na escola poderão ler a mensagem. Evite
            dados pessoais.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <EditorAvisoTv
            key={meu?.atualizadoEm.toISOString() ?? "novo"}
            textoAtual={meu?.texto}
            semana={!!meu && meu.expiraEm > fimExclusivoDoDiaAcademia(agora)}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Avisos publicados ({avisos.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {avisos.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum aviso ativo.</p>
          ) : (
            <ul className="divide-y">
              {avisos.map((aviso) => (
                <li
                  key={aviso.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-auto basis-60 space-y-1">
                    <p className="font-medium [overflow-wrap:anywhere]">{aviso.texto}</p>
                    <p className="text-sm text-muted-foreground">
                      {aviso.autorId === usuario.id ? "Você" : aviso.autor.nome} · Até{" "}
                      {formatarDataHora(aviso.expiraEm)}
                    </p>
                  </div>
                  {(usuario.papel === "GESTOR" || aviso.autorId === usuario.id) && (
                    <RetirarAvisoTv id={aviso.id} atualizadoEm={aviso.atualizadoEm.toISOString()} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
