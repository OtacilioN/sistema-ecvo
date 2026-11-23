"use client"

import { RefreshCw } from "lucide-react"
import { useRouter } from "next/navigation"
import { useCallback, useState, useTransition } from "react"
import { useAtualizacaoAutomaticaAula } from "@/components/checkin/use-atualizacao-automatica-aula"
import { Button } from "@/components/ui/button"
import type { JanelaAtualizacaoAula } from "@/lib/janela-atualizacao-aula"
import { formatarHora } from "@/lib/utils/datas"

export function AtualizacaoAula({ janela }: { janela: JanelaAtualizacaoAula | null }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [ultimaAtualizacao, setUltimaAtualizacao] = useState(() => new Date())

  const atualizar = useCallback(() => {
    startTransition(() => {
      router.refresh()
      setUltimaAtualizacao(new Date())
    })
  }, [router])

  useAtualizacaoAutomaticaAula(janela, atualizar)

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-muted-foreground">
      <span>Atualizado às {formatarHora(ultimaAtualizacao)}</span>
      <Button type="button" variant="outline" size="sm" onClick={atualizar} disabled={isPending}>
        <RefreshCw className={isPending ? "animate-spin" : undefined} />
        Atualizar
      </Button>
    </div>
  )
}
