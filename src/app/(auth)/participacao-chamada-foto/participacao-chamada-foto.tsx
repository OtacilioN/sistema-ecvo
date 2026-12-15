"use client"

import { type FormEvent, useRef, useState } from "react"
import {
  acaoAutorizarReferenciaChamadaFoto,
  acaoRevogarReferenciaChamadaFoto,
} from "@/app/actions/chamada-foto"
import { Button } from "@/components/ui/button"
import { criarUrlFoto } from "@/lib/chamada-foto-navegador"

export function ParticipacaoChamadaFoto({
  temReferencia,
  podeCadastrar,
}: {
  temReferencia: boolean
  podeCadastrar: boolean
}) {
  const camera = useRef<HTMLInputElement>(null)
  const galeria = useRef<HTMLInputElement>(null)
  const [arquivo, setArquivo] = useState<File>()
  const [autorizou, setAutorizou] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string>()
  const [mensagem, setMensagem] = useState<string>()

  async function cadastrar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    if (!arquivo || !autorizou) return
    let url: string | undefined
    setEnviando(true)
    setErro(undefined)
    setMensagem(undefined)
    try {
      url = criarUrlFoto(arquivo)
      const { analisarRostos } = await import("@/lib/chamada-foto-navegador")
      const rostos = await analisarRostos(url)
      const vetor = rostos[0]?.vetor
      if (rostos.length !== 1 || !vetor) {
        setErro("Tire uma foto só do seu rosto, de frente e com boa iluminação.")
        return
      }
      const resultado = await acaoAutorizarReferenciaChamadaFoto(vetor, autorizou)
      if (resultado.erro) {
        setErro(resultado.erro)
        return
      }
      setArquivo(undefined)
      setAutorizou(false)
      setMensagem("Referência autorizada e cadastrada.")
    } catch (falha) {
      setErro(
        falha instanceof Error && falha.message.startsWith("Selecione")
          ? falha.message
          : "Não foi possível cadastrar a referência. Tente outra foto.",
      )
    } finally {
      if (url) URL.revokeObjectURL(url)
      setEnviando(false)
    }
  }

  async function revogar() {
    setEnviando(true)
    setErro(undefined)
    setMensagem(undefined)
    try {
      const resultado = await acaoRevogarReferenciaChamadaFoto()
      if (resultado.erro) setErro(resultado.erro)
      else setMensagem("Autorização retirada e referência excluída.")
    } catch {
      setErro("Não foi possível retirar a autorização. Tente novamente.")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="space-y-3">
      {temReferencia && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 p-3">
          <p className="text-sm font-medium">Referência facial autorizada</p>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            disabled={enviando}
            onClick={revogar}
          >
            Retirar autorização
          </Button>
        </div>
      )}
      {podeCadastrar && !temReferencia && (
        <form onSubmit={cadastrar}>
          <fieldset disabled={enviando} className="space-y-3">
            <label className="flex items-start gap-3 rounded-md border p-3 text-sm">
              <input
                type="checkbox"
                checked={autorizou}
                onChange={(evento) => setAutorizou(evento.target.checked)}
                className="mt-1 size-4 shrink-0 accent-primary"
              />
              <span>
                Autorizo a ECVO a criar e usar minha referência biométrica facial exclusivamente
                para me identificar na chamada por foto.
              </span>
            </label>
            <input
              ref={camera}
              type="file"
              accept="image/*"
              capture="user"
              hidden
              aria-label="Selfie da câmera"
              onChange={(evento) => {
                setArquivo(evento.target.files?.[0])
                evento.target.value = ""
              }}
            />
            <input
              ref={galeria}
              type="file"
              accept="image/*"
              hidden
              aria-label="Arquivo da foto individual"
              onChange={(evento) => {
                setArquivo(evento.target.files?.[0])
                evento.target.value = ""
              }}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => camera.current?.click()}>
                Tirar selfie
              </Button>
              <Button type="button" variant="outline" onClick={() => galeria.current?.click()}>
                Escolher foto
              </Button>
            </div>
            {arquivo && <p className="break-all text-sm text-muted-foreground">{arquivo.name}</p>}
            <Button type="submit" disabled={!arquivo || !autorizou || enviando}>
              {enviando ? "Cadastrando…" : "Autorizar e cadastrar"}
            </Button>
          </fieldset>
        </form>
      )}
      {mensagem && (
        <p role="status" className="text-sm">
          {mensagem}
        </p>
      )}
      {erro && (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      )}
    </div>
  )
}
