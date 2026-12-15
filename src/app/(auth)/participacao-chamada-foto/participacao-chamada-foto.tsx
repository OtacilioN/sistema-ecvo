"use client"

import { useState, useTransition } from "react"
import { acaoRevogarReferenciaChamadaFoto } from "@/app/actions/chamada-foto"
import { Button } from "@/components/ui/button"

export function RetirarReferenciaChamadaFoto() {
  const [enviando, iniciarRetirada] = useTransition()
  const [erro, setErro] = useState<string>()

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="destructive"
        disabled={enviando}
        onClick={() =>
          iniciarRetirada(async () => {
            setErro(undefined)
            try {
              const resultado = await acaoRevogarReferenciaChamadaFoto()
              setErro(resultado.erro)
            } catch {
              setErro("Não foi possível retirar a autorização. Tente novamente.")
            }
          })
        }
      >
        {enviando ? "Retirando autorização…" : "Retirar autorização do piloto anterior"}
      </Button>
      {erro && (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      )}
    </div>
  )
}
