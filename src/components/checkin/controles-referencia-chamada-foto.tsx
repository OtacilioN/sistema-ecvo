import { Camera, ImageUp } from "lucide-react"
import { useId, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Select } from "@/components/ui/select"
import type { AlunoChamadaFoto } from "@/lib/chamada-foto"

export function SeletorFotoChamada({
  contexto,
  desabilitado,
  selecionar,
}: {
  contexto: "referência" | "turma"
  desabilitado: boolean
  selecionar: (arquivo: File) => void
}) {
  const camera = useRef<HTMLInputElement>(null)
  const galeria = useRef<HTMLInputElement>(null)
  const aceitar = "image/jpeg,image/png,image/webp"

  return (
    <div className="flex flex-wrap gap-2">
      <input
        ref={camera}
        type="file"
        accept={aceitar}
        capture="environment"
        hidden
        aria-label={`Câmera para foto de ${contexto}`}
        disabled={desabilitado}
        onChange={(evento) => {
          const arquivo = evento.target.files?.[0]
          evento.target.value = ""
          if (arquivo) selecionar(arquivo)
        }}
      />
      <input
        ref={galeria}
        type="file"
        accept={aceitar}
        hidden
        aria-label={`Arquivo de foto de ${contexto}`}
        disabled={desabilitado}
        onChange={(evento) => {
          const arquivo = evento.target.files?.[0]
          evento.target.value = ""
          if (arquivo) selecionar(arquivo)
        }}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={desabilitado}
        onClick={() => camera.current?.click()}
      >
        <Camera aria-hidden /> Tirar foto
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={desabilitado}
        onClick={() => galeria.current?.click()}
      >
        <ImageUp aria-hidden /> Escolher foto
      </Button>
    </div>
  )
}

export function ControlesReferenciaChamadaFoto({
  candidatos,
  referencias,
  carregando,
  erro,
  ocupado,
  alunoId,
  autorizou,
  selecionarAluno,
  autorizar,
  salvar,
  remover,
  tentarNovamente,
}: {
  candidatos: AlunoChamadaFoto[] | undefined
  referencias: ReadonlyMap<string, Float32Array>
  carregando: boolean
  erro: string | undefined
  ocupado: boolean
  alunoId: string
  autorizou: boolean
  selecionarAluno: (id: string) => void
  autorizar: (autorizou: boolean) => void
  salvar: (arquivo: File) => void
  remover: (id?: string) => void
  tentarNovamente: () => void
}) {
  const id = useId()
  const quantidade = referencias.size

  return (
    <fieldset className="min-w-0 space-y-3 rounded-md border p-3" disabled={ocupado}>
      <legend className="px-1 text-sm font-semibold">
        Referências da aula{quantidade > 0 && ` (${quantidade})`}
      </legend>
      <p className="text-sm text-muted-foreground">
        Escolha um aluno adulto e use uma foto individual. As referências ficam no navegador até
        encerrar a chamada ou sair da aula.
      </p>
      {carregando && (
        <p role="status" className="text-sm text-muted-foreground">
          Carregando alunos da aula…
        </p>
      )}
      {erro && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={tentarNovamente}>
            Buscar alunos novamente
          </Button>
        </div>
      )}
      {candidatos?.length === 0 && (
        <p className="text-sm text-muted-foreground">Nenhum aluno adulto disponível nesta aula.</p>
      )}
      {Boolean(candidatos?.length) && (
        <>
          <div className="space-y-1">
            <label className="text-sm font-medium" htmlFor={id}>
              Aluno da foto de referência
            </label>
            <Select
              id={id}
              value={alunoId}
              onChange={(evento) => selecionarAluno(evento.target.value)}
            >
              <option value="">Selecione um aluno</option>
              {candidatos?.map((aluno) => (
                <option key={aluno.alunoId} value={aluno.alunoId}>
                  {aluno.nome}
                  {referencias.has(aluno.alunoId) ? " (com referência)" : ""}
                </option>
              ))}
            </Select>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              checked={autorizou}
              disabled={!alunoId}
              onChange={(evento) => autorizar(evento.target.checked)}
            />
            O aluno autorizou o uso desta foto para a chamada por foto.
          </label>
          <SeletorFotoChamada
            contexto="referência"
            desabilitado={ocupado || !alunoId || !autorizou}
            selecionar={salvar}
          />
        </>
      )}
      {quantidade > 0 && (
        <div className="flex flex-wrap gap-2">
          {referencias.has(alunoId) && (
            <Button type="button" variant="ghost" size="sm" onClick={() => remover(alunoId)}>
              Remover referência selecionada
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={() => remover()}>
            Remover todas as referências
          </Button>
        </div>
      )}
    </fieldset>
  )
}
