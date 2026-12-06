"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { acaoSolicitarRetomada } from "./actions"

export function FormRetomada() {
  const [estado, action, pendente] = useActionState(acaoSolicitarRetomada, undefined)
  return (
    <form action={action} className="space-y-3">
      <Label htmlFor="email">E-mail usado na matrícula</Label>
      <Input id="email" name="email" type="email" autoComplete="email" required maxLength={254} />
      {estado?.erro && (
        <p role="alert" className="text-sm text-destructive">
          {estado.erro}
        </p>
      )}
      {estado?.solicitado && (
        <p role="status" className="text-sm text-muted-foreground">
          Se houver um pedido pendente nesse e-mail, o link será enviado. Confira também o spam. No
          plano família, use o e-mail do titular.
        </p>
      )}
      <Button type="submit" disabled={pendente} className="w-full">
        {pendente ? "Solicitando…" : "Receber link por e-mail"}
      </Button>
    </form>
  )
}
