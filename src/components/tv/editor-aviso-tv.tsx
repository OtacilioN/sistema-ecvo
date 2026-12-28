"use client"

import { useActionState, useState } from "react"
import { acaoRetirarAvisoTv, acaoSalvarAvisoTv } from "@/app/actions/avisos-tv"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"

export function EditorAvisoTv({ textoAtual, semana }: { textoAtual?: string; semana: boolean }) {
  const [texto, setTexto] = useState(textoAtual ?? "")
  const [erro, publicar, pendente] = useActionState(acaoSalvarAvisoTv, "")
  return (
    <form action={publicar} className="space-y-4">
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="texto-tv">Mensagem</Label>
          <span className="text-xs tabular-nums text-muted-foreground">{texto.length}/140</span>
        </div>
        <Textarea
          id="texto-tv"
          name="texto"
          maxLength={140}
          required
          rows={3}
          placeholder="Ex. Amanhã, leve o kimono para o treino das 19h."
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1 space-y-2">
          <Label htmlFor="validade-tv">Duração a partir da publicação</Label>
          <Select name="validade" id="validade-tv" defaultValue={semana ? "semana" : "hoje"}>
            <option value="hoje">Até o fim de hoje</option>
            <option value="semana">Por 7 dias</option>
          </Select>
        </div>
        <Button type="submit" disabled={pendente || !texto.trim()}>
          {pendente ? "Publicando…" : textoAtual ? "Atualizar aviso" : "Publicar aviso"}
        </Button>
      </div>
      {erro && (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      )}
    </form>
  )
}

export function RetirarAvisoTv({ id, atualizadoEm }: { id: string; atualizadoEm: string }) {
  const [erro, retirar, pendente] = useActionState(acaoRetirarAvisoTv, "")
  return (
    <form action={retirar}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="atualizadoEm" value={atualizadoEm} />
      <Button type="submit" variant="outline" size="sm" disabled={pendente}>
        {pendente ? "Retirando…" : "Retirar da TV"}
      </Button>
      {erro && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {erro}
        </p>
      )}
    </form>
  )
}
