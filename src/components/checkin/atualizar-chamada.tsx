"use client"

import { RefreshCw } from "lucide-react"
import { useRouter } from "next/navigation"
import { useCallback, useTransition } from "react"
import { useAtualizacaoAutomaticaAula } from "@/components/checkin/use-atualizacao-automatica-aula"
import { Button } from "@/components/ui/button"
import type { JanelaAtualizacaoAula } from "@/lib/janela-atualizacao-aula"

export function AtualizarChamada({ janela }: { janela: JanelaAtualizacaoAula | null }) {
  const router = useRouter()
  const [atualizando, iniciarAtualizacao] = useTransition()
  const atualizar = useCallback(() => iniciarAtualizacao(() => router.refresh()), [router])
  useAtualizacaoAutomaticaAula(janela, atualizar)
  return (
    <Button variant="outline" onClick={atualizar} disabled={atualizando}>
      <RefreshCw className={atualizando ? "size-4 animate-spin" : "size-4"} />
      {atualizando ? "Atualizando…" : "Atualizar chamada"}
    </Button>
  )
}
