"use client"

import { useActionState } from "react"
import { acaoEmitirPixReativacaoGestao } from "@/app/actions/pix-reativacao-gestao"
import { Button } from "@/components/ui/button"

export function FormPixReativacao({
  alunoId,
  aoFechar,
}: {
  alunoId: string
  aoFechar: () => void
}) {
  const [estado, acao, pendente] = useActionState(acaoEmitirPixReativacaoGestao, undefined)

  return (
    <form action={acao} className="space-y-5">
      <input type="hidden" name="alunoId" value={alunoId} />
      {estado?.pix ? (
        <div role="status" className="space-y-1 rounded-lg bg-muted p-4 text-sm">
          <p className="font-semibold">PIX de {estado.pix.valor} disponível</p>
          <p>O QR Code está disponível na tela de reativação do aluno.</p>
          <p className="text-muted-foreground">QR Code válido até {estado.pix.validade}.</p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Gere o PIX para disponibilizar o QR Code na tela de reativação do aluno.
        </p>
      )}
      {estado?.erro && (
        <p role="alert" className="text-sm text-destructive">
          {estado.erro}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
        {!estado?.pix && (
          <Button type="submit" disabled={pendente}>
            {pendente ? "Gerando PIX…" : estado?.erro ? "Tentar novamente" : "Gerar PIX"}
          </Button>
        )}
      </div>
    </form>
  )
}
