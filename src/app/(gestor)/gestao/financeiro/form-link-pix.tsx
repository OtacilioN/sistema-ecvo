"use client"

import { Check, Copy, ExternalLink, Link2 } from "lucide-react"
import { useActionState, useRef, useState } from "react"
import { acaoGerarLinkPixGestao } from "@/app/actions/pix-mensal-gestao"
import { BotaoEnviar } from "@/components/ui/botao-enviar"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatarCompetencia, formatarData, formatarDataInput } from "@/lib/utils/datas"
import { formatarBRL } from "@/lib/utils/formato"

export type DadosLinkPix = {
  nomeAluno: string
  competencia: string
  valorNumero: number
  vencimento: Date
}

export function FormLinkPix({
  mensalidadeId,
  dados,
}: {
  mensalidadeId: string
  dados: DadosLinkPix
}) {
  const [estado, gerar] = useActionState(acaoGerarLinkPixGestao, undefined)
  const [copia, setCopia] = useState<"copiado" | "manual" | null>(null)
  const campoLink = useRef<HTMLInputElement>(null)
  const pix = estado?.pix

  async function copiar(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      setCopia("copiado")
    } catch {
      campoLink.current?.focus()
      campoLink.current?.select()
      setCopia("manual")
    }
  }

  return (
    <div className="space-y-4 text-sm">
      <dl className="grid grid-cols-2 gap-3 rounded-md border border-border bg-muted/40 p-4">
        <div className="col-span-2">
          <dt className="text-muted-foreground">Mensalidade</dt>
          <dd className="font-medium">{formatarCompetencia(dados.competencia)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Valor</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {pix?.valor ?? formatarBRL(dados.valorNumero)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Vencimento</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {pix?.vencimento ?? formatarData(dados.vencimento)}
          </dd>
        </div>
      </dl>
      <p>O link abre a fatura sem login. Compartilhe apenas com quem fará o pagamento.</p>
      {pix ? (
        <div className="space-y-3">
          <Input
            aria-label="Link da fatura Pix"
            ref={campoLink}
            value={pix.url}
            readOnly
            onFocus={(evento) => evento.currentTarget.select()}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <Button type="button" onClick={() => copiar(pix.url)}>
              {copia === "copiado" ? <Check /> : <Copy />}
              <span aria-live="polite">{copia === "copiado" ? "Link copiado" : "Copiar link"}</span>
            </Button>
            <Button variant="outline" asChild>
              <a href={pix.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink /> Abrir fatura
              </a>
            </Button>
          </div>
          {copia === "manual" && (
            <p role="alert">A cópia automática falhou. Copie o link selecionado acima.</p>
          )}
        </div>
      ) : (
        <form action={gerar} className="space-y-3">
          <p className="text-muted-foreground">
            Se já houver uma cobrança Pix válida, o sistema usará a mesma fatura.
          </p>
          {estado?.erro && (
            <p role="alert" className="text-destructive">
              {estado.erro}
            </p>
          )}
          <BotaoEnviar className="w-full">
            <Link2 /> Gerar link Pix
          </BotaoEnviar>
          <input type="hidden" name="mensalidadeId" value={mensalidadeId} />
          <input type="hidden" name="valorCentavos" value={Math.round(dados.valorNumero * 100)} />
          <input type="hidden" name="vencimento" value={formatarDataInput(dados.vencimento)} />
          <input type="hidden" name="competencia" value={dados.competencia} />
        </form>
      )}
    </div>
  )
}
