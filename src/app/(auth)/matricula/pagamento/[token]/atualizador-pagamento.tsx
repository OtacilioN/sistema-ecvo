"use client"

import { Check, Copy } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { useAtualizacaoPagamento } from "@/components/use-atualizacao-pagamento"
import type { ConsultaStatusPix } from "@/lib/financeiro/status-pix"

export function AtualizadorPagamento({
  ativo,
  consulta,
}: {
  ativo: boolean
  consulta: ConsultaStatusPix
}) {
  useAtualizacaoPagamento(ativo, consulta)
  return null
}

export function CopiarPix({ payload }: { payload: string }) {
  const [copiado, setCopiado] = useState(false)
  async function copiar() {
    await navigator.clipboard.writeText(payload)
    setCopiado(true)
    window.setTimeout(() => setCopiado(false), 2_000)
  }
  return (
    <Button type="button" variant="outline" onClick={copiar}>
      {copiado ? <Check className="size-4" /> : <Copy className="size-4" />}
      {copiado ? "Copiado" : "Copiar código PIX"}
    </Button>
  )
}
