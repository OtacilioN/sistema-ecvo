"use client"

import { useRouter } from "next/navigation"
import { useActionState, useEffect, useState } from "react"
import { desconectarTvAction, gerarCodigoTvAction } from "@/app/actions/pareamento-tv"
import { Button } from "@/components/ui/button"
import { formatarHora } from "@/lib/utils/datas"

function EnderecoTv({ endereco }: { endereco: string }) {
  const [resultado, setResultado] = useState("")
  async function copiar() {
    try {
      await navigator.clipboard.writeText(endereco)
      setResultado("Endereço copiado.")
    } catch {
      setResultado("Selecione e copie o endereço acima.")
    }
  }
  return (
    <div className="mt-3 space-y-2">
      <p>Para conectar automaticamente, abra este endereço só na TV.</p>
      <code className="block select-all break-all">{endereco}</code>
      <Button type="button" size="sm" variant="outline" onClick={copiar}>
        Copiar endereço da TV
      </Button>
      {resultado && <p>{resultado}</p>}
    </div>
  )
}

export function PareamentoTv({
  conectado,
  expiraEm,
}: {
  conectado: boolean
  expiraEm: Date | null
}) {
  const router = useRouter()
  const [url, setUrl] = useState("/tv")
  const [dados, gerar, gerando] = useActionState(async () => gerarCodigoTvAction(), null)
  const [desconectado, desconectar, pendente] = useActionState(async () => {
    await desconectarTvAction()
    return true
  }, false)
  useEffect(() => {
    setUrl(new URL("/tv", location.origin).href)
  }, [])
  useEffect(() => {
    if (!expiraEm) return
    const timer = setInterval(() => router.refresh(), 5000)
    return () => clearInterval(timer)
  }, [expiraEm, router])
  return (
    <div className="space-y-3 text-sm">
      <p>
        Abra{" "}
        <a className="font-semibold underline" href={url} target="_blank" rel="noreferrer">
          {url}
        </a>{" "}
        no navegador da TV e digite o código.{" "}
        {conectado && "Ao conectar outra TV, a anterior perderá o acesso."}
      </p>
      {expiraEm && dados?.expiraEm.getTime() === expiraEm.getTime() && (
        <div role="status" className="rounded-lg bg-muted p-3">
          <strong className="block text-3xl tracking-widest tabular-nums">
            {dados.codigo.slice(0, 4)} {dados.codigo.slice(4)}
          </strong>
          Uso único até {formatarHora(expiraEm)}. Após cinco erros, gere outro código.
          <EnderecoTv key={dados.codigo} endereco={`${url}?codigo=${dados.codigo}`} />
        </div>
      )}
      {desconectado && !conectado && !expiraEm && <p role="status">Acesso encerrado.</p>}
      <div className="flex flex-wrap gap-2">
        <form action={gerar}>
          <Button disabled={gerando || pendente}>
            {expiraEm ? "Gerar novo código" : "Gerar código"}
          </Button>
        </form>
        {(conectado || expiraEm) && (
          <form
            action={desconectar}
            onSubmit={(e) => {
              if (
                conectado &&
                !window.confirm("Desconectar a TV e cancelar qualquer código em aberto?")
              )
                e.preventDefault()
            }}
          >
            <Button variant="outline" disabled={gerando || pendente}>
              {conectado ? "Desconectar TV" : "Cancelar código"}
            </Button>
          </form>
        )}
      </div>
    </div>
  )
}
