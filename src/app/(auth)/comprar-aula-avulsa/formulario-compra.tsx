"use client"

import { useActionState } from "react"
import { BotaoEnviar } from "@/components/ui/botao-enviar"
import { Label } from "@/components/ui/label"
import { acaoPagamentoCompraAvulsa } from "./actions"

type CompraProps =
  | {
      opcoes: { id: string; rotulo: string }[]
      rotuloBotao: string
    }
  | {
      aulaId: string
      operacao: "gerar" | "verificar"
      rotuloBotao: string
    }

export function FormularioCompraAvulsa(props: CompraProps) {
  const [estado, acao] = useActionState(acaoPagamentoCompraAvulsa, undefined)
  const selecionaAula = "opcoes" in props
  return (
    <form className="space-y-3" action={acao}>
      <input type="hidden" name="operacao" value={selecionaAula ? "gerar" : props.operacao} />
      {selecionaAula ? (
        <div className="space-y-2">
          <Label htmlFor="aula-avulsa">Dia e horário da aula</Label>
          <select
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            defaultValue=""
            id="aula-avulsa"
            name="aulaId"
            required
          >
            <option value="" disabled>
              Escolha uma aula
            </option>
            {props.opcoes.map((opcao) => (
              <option key={opcao.id} value={opcao.id}>
                {opcao.rotulo}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <input type="hidden" name="aulaId" value={props.aulaId} />
      )}
      {estado?.erro && (
        <p className="text-sm text-destructive" role="alert">
          {estado.erro}
        </p>
      )}
      {estado?.mensagem && (
        <p className="text-sm text-muted-foreground" role="status">
          {estado.mensagem}
        </p>
      )}
      <BotaoEnviar variant={selecionaAula ? "default" : "outline"}>{props.rotuloBotao}</BotaoEnviar>
    </form>
  )
}
