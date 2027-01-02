"use client"

import { ListMusic, Pause, Play, Repeat, SkipBack, SkipForward, Volume2, X } from "lucide-react"
import { useEffect, useState, useTransition } from "react"
import { acaoConsultarPlaylistTv, acaoControlarPlaylistTv } from "@/app/actions/playlist-tv"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { ComandoTv, PlaylistTv } from "@/lib/playlist-tv"

const botoes = [
  { tipo: "anterior", nome: "Anterior", icone: SkipBack },
  { tipo: "tocar", nome: "Tocar", icone: Play },
  { tipo: "pausar", nome: "Pausar", icone: Pause },
  { tipo: "proxima", nome: "Próxima", icone: SkipForward },
] as const

export function ControlePlaylistTv({ inicial }: { inicial: PlaylistTv | null }) {
  const [playlist, setPlaylist] = useState(inicial)
  const [url, setUrl] = useState<string | null>(null)
  const [volume, setVolume] = useState<number | null>(null)
  const [erro, setErro] = useState("")
  const [mensagem, setMensagem] = useState("")
  const [pendente, iniciar] = useTransition()
  const atual = playlist ? `https://www.youtube.com/playlist?list=${playlist.playlistId}` : ""

  // Professor e gestor compartilham o controle. Uma consulta antiga não pode
  // substituir a resposta de um comando nem interromper o ajuste do volume.
  useEffect(() => {
    if (pendente || volume !== null) return
    let cancelada = false
    let consultando = false
    async function sincronizar() {
      if (document.hidden || consultando) return
      consultando = true
      try {
        const nova = await acaoConsultarPlaylistTv()
        if (cancelada) return
        if (nova?.versao !== playlist?.versao || nova?.sessao !== playlist?.sessao) {
          setPlaylist(nova)
          setMensagem("Outro controle atualizou a playlist.")
        } else setMensagem("")
      } catch {
        if (!cancelada) setMensagem("Sem conexão com o controle. Tentando novamente…")
      } finally {
        consultando = false
      }
    }
    const timer = window.setInterval(sincronizar, 10000)
    document.addEventListener("visibilitychange", sincronizar)
    return () => {
      cancelada = true
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", sincronizar)
    }
  }, [pendente, volume, playlist])

  function enviar(comando: ComandoTv) {
    if (pendente) return
    setErro("")
    setMensagem("")
    iniciar(async () => {
      try {
        const resposta = await acaoControlarPlaylistTv(comando, playlist?.versao ?? null)
        setPlaylist(resposta.playlist)
        if (resposta.erro) {
          setErro(resposta.erro)
          return
        }
        if (comando.tipo === "definir" || comando.tipo === "remover") setUrl(null)
        setMensagem(comando.tipo === "remover" ? "Playlist removida." : "Comando enviado.")
      } catch {
        setErro("Não foi possível enviar o comando. Confira a conexão e tente novamente.")
      } finally {
        setVolume(null)
      }
    })
  }

  function ajustarVolume(valor: number) {
    if (valor === playlist?.volume) setVolume(null)
    else enviar({ tipo: "volume", volume: valor })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ListMusic className="size-5 text-primary" aria-hidden />
          Playlist do YouTube
        </CardTitle>
        <CardDescription>Use apenas conteúdo autorizado para exibição na escola.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <fieldset disabled={pendente} className="space-y-3" aria-label="Controle da playlist">
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault()
              if (url?.trim() && url.trim() !== atual) enviar({ tipo: "definir", url: url.trim() })
            }}
          >
            <div className="flex-1 space-y-2">
              <Label htmlFor="playlist-tv">Link da playlist</Label>
              <Input
                id="playlist-tv"
                type="url"
                required
                autoComplete="off"
                spellCheck={false}
                placeholder="https://www.youtube.com/playlist?list=…"
                value={url ?? atual}
                onChange={(e) => setUrl(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
              />
            </div>
            <Button disabled={!url?.trim() || url.trim() === atual}>
              {playlist ? "Trocar playlist" : "Tocar na TV"}
            </Button>
          </form>

          {playlist && (
            <div className="space-y-2 rounded-lg bg-muted/60 p-2 sm:p-3">
              <div className="grid grid-cols-4 gap-1.5">
                {botoes.map(({ tipo, nome, icone: Icone }) => (
                  <Button
                    key={tipo}
                    type="button"
                    className="h-14 flex-col gap-1 px-0 text-xs sm:h-11 sm:flex-row sm:gap-2 sm:text-sm"
                    variant={
                      tipo === (playlist.tocando ? "pausar" : "tocar") ? "default" : "outline"
                    }
                    onClick={() => enviar({ tipo })}
                  >
                    <Icone aria-hidden />
                    {nome}
                  </Button>
                ))}
              </div>
              <div className="flex items-center gap-3 px-1">
                <Label htmlFor="volume-tv" className="flex items-center gap-1.5">
                  <Volume2 aria-hidden className="size-4" />
                  Volume
                </Label>
                <input
                  type="range"
                  id="volume-tv"
                  className="h-9 flex-1 cursor-pointer accent-primary"
                  min={0}
                  max={100}
                  value={volume ?? playlist.volume}
                  onChange={(e) => setVolume(e.currentTarget.valueAsNumber)}
                  onPointerUp={(e) => ajustarVolume(e.currentTarget.valueAsNumber)}
                  onPointerCancel={() => setVolume(null)}
                  onKeyUp={(e) => ajustarVolume(e.currentTarget.valueAsNumber)}
                  onBlur={() => setVolume(null)}
                />
                <span className="w-10 text-right text-sm tabular-nums">
                  {volume ?? playlist.volume}%
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={playlist.repetir ? "outline" : "ghost"}
                  aria-pressed={playlist.repetir}
                  onClick={() => enviar({ tipo: "repetir", repetir: !playlist.repetir })}
                >
                  <Repeat aria-hidden className={playlist.repetir ? "text-primary" : ""} />
                  Repetir
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (window.confirm("Parar e remover a playlist da TV da escola?"))
                      enviar({ tipo: "remover" })
                  }}
                >
                  <X aria-hidden />
                  Remover
                </Button>
              </div>
            </div>
          )}
        </fieldset>
        {erro && (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        )}
        <p role="status" className="text-sm font-medium empty:hidden">
          {pendente ? "Enviando…" : mensagem}
        </p>
        <p className="text-sm text-muted-foreground">
          A primeira playlist pode levar até 1 minuto para aparecer. Os comandos levam alguns
          segundos. Se o Chrome bloquear o som, aperte o botão de reprodução no vídeo da TV.
        </p>
      </CardContent>
    </Card>
  )
}
