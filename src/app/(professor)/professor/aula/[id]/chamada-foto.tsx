"use client"

import { Camera, ImageUp, LoaderCircle, Plus, ScanFace, Search, TriangleAlert } from "lucide-react"
import { type FormEvent, useEffect, useRef, useState } from "react"
import {
  acaoAnalisarChamadaFoto,
  acaoBuscarAlunoChamadaFoto,
  acaoRegistrarChamadaFoto,
} from "@/app/actions/chamada-foto"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import type {
  AlunoChamadaFoto,
  ResultadoChamadaFoto,
  SugestaoChamadaFoto,
} from "@/lib/chamada-foto"
import { MAX_PESSOAS_CHAMADA_FOTO } from "@/lib/chamada-foto"
import { criarUrlFoto, type RostoChamadaFoto } from "@/lib/chamada-foto-navegador"

type PessoaNaFoto = {
  id: number
  caixa?: RostoChamadaFoto["caixa"]
  aluno?: AlunoChamadaFoto
  sugestao?: SugestaoChamadaFoto
  resultado?: ResultadoChamadaFoto
  semMatricula?: boolean
}

function concluida(pessoa: PessoaNaFoto) {
  return pessoa.resultado?.status === "REGISTRADO" || pessoa.resultado?.status === "JA_REGISTRADO"
}

function rotuloStatus(pessoa: PessoaNaFoto) {
  switch (pessoa.resultado?.status) {
    case "REGISTRADO":
      return "Check-in feito pela foto"
    case "JA_REGISTRADO":
      return "Já tinha check-in"
    case "INADIMPLENTE":
      return "Sem check-in"
    case "SEM_MATRICULA":
      return "Sem matrícula ativa nesta modalidade"
    case "BLOQUEADO":
      return "Check-in não realizado"
  }
  if (pessoa.sugestao?.jaTinhaCheckin) return "Já tinha check-in"
  if (pessoa.semMatricula) return "Sem matrícula"
  if (pessoa.aluno) return pessoa.sugestao ? "Identificação sugerida" : "Identificação manual"
  return "Não identificado"
}

export function ChamadaFoto({ aulaId }: { aulaId: string }) {
  const camera = useRef<HTMLInputElement>(null)
  const galeria = useRef<HTMLInputElement>(null)
  const [aberta, setAberta] = useState(false)
  const [foto, setFoto] = useState<string>()
  const [pessoas, setPessoas] = useState<PessoaNaFoto[]>([])
  const [identificando, setIdentificando] = useState<number>()
  const [operacao, setOperacao] = useState<"analisar" | "registrar">()
  const [analisada, setAnalisada] = useState(false)
  const [erro, setErro] = useState<string>()

  useEffect(
    () => () => {
      if (foto) URL.revokeObjectURL(foto)
    },
    [foto],
  )

  function carregarFoto(arquivo: File | undefined) {
    if (!arquivo) return
    try {
      setFoto(criarUrlFoto(arquivo))
      setPessoas([])
      setIdentificando(undefined)
      setAnalisada(false)
      setErro(undefined)
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível abrir a foto.")
    }
  }

  async function analisar() {
    if (!foto || operacao || pessoas.length) return
    setErro(undefined)
    setOperacao("analisar")
    try {
      const { analisarRostos } = await import("@/lib/chamada-foto-navegador")
      const rostos = await analisarRostos(foto)
      const linhas = rostos.map((rosto, indice) => ({ id: indice + 1, caixa: rosto.caixa }))
      setPessoas(linhas)
      if (rostos.length === 0) {
        setErro("Nenhum rosto encontrado. Tente outra foto ou adicione as pessoas pela lista.")
        return
      }
      if (rostos.every((rosto) => !rosto.vetor)) return
      const resposta = await acaoAnalisarChamadaFoto({
        aulaId,
        vetores: rostos.map((rosto) => rosto.vetor),
      })
      if (!resposta.sugestoes) {
        setErro(resposta.erro)
        return
      }
      const { sugestoes } = resposta
      setPessoas(
        linhas.map((linha, indice) => {
          const sugestao = sugestoes[indice]
          return sugestao ? { ...linha, aluno: sugestao, sugestao } : linha
        }),
      )
    } catch (falha) {
      setErro(
        falha instanceof Error && falha.message.startsWith("Não foi possível abrir")
          ? falha.message
          : "A análise da foto falhou. Você pode identificar as pessoas pela lista ou tentar outra foto.",
      )
    } finally {
      setAnalisada(true)
      setOperacao(undefined)
    }
  }

  function atualizarPessoa(id: number, aluno?: AlunoChamadaFoto, semMatricula = false) {
    setPessoas((atuais) =>
      atuais.map((pessoa) =>
        pessoa.id === id ? { id, caixa: pessoa.caixa, aluno, semMatricula } : pessoa,
      ),
    )
    setIdentificando(undefined)
  }

  const pendentes = pessoas.flatMap((pessoa) =>
    pessoa.aluno && !concluida(pessoa)
      ? [{ alunoId: pessoa.aluno.alunoId, referenciaId: pessoa.sugestao?.referenciaId }]
      : [],
  )

  async function confirmar() {
    if (operacao || !pendentes.length) return
    setErro(undefined)
    setIdentificando(undefined)
    setOperacao("registrar")
    try {
      const resposta = await acaoRegistrarChamadaFoto({ aulaId, selecoes: pendentes })
      if (!resposta.resultados) {
        setErro(resposta.erro)
        return
      }
      const porAluno = new Map(resposta.resultados.map((item) => [item.alunoId, item]))
      setPessoas((atuais) =>
        atuais.map((pessoa) => {
          const resultado = pessoa.aluno && porAluno.get(pessoa.aluno.alunoId)
          return resultado ? { ...pessoa, resultado } : pessoa
        }),
      )
    } catch {
      setErro(
        "Não foi possível carregar o resultado. Confirme novamente para consultar os check-ins registrados.",
      )
    } finally {
      setOperacao(undefined)
    }
  }

  const registrados = pessoas.filter((pessoa) => pessoa.resultado?.status === "REGISTRADO").length
  const jaRegistrados = pessoas.filter((pessoa) =>
    pessoa.resultado
      ? pessoa.resultado.status === "JA_REGISTRADO"
      : pessoa.sugestao?.jaTinhaCheckin,
  ).length
  const inadimplentes = pessoas.filter((pessoa) =>
    pessoa.resultado ? pessoa.resultado.inadimplente : pessoa.sugestao?.inadimplente,
  )
  const semIdentificacao = pessoas.filter((pessoa) => !pessoa.aluno && !pessoa.semMatricula).length
  const fotoAtiva = Boolean(foto && (analisada || pessoas.length))

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
        <div className="flex flex-wrap items-center gap-2">
          <ScanFace className="size-5 text-primary" aria-hidden />
          <CardTitle>Chamada por foto</CardTitle>
          <Badge variant="outline">Piloto opcional</Badge>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={aberta}
          disabled={Boolean(operacao)}
          onClick={() => {
            if (aberta) {
              setFoto(undefined)
              setPessoas([])
              setAnalisada(false)
              setErro(undefined)
              setIdentificando(undefined)
            }
            setAberta(!aberta)
          }}
        >
          {aberta ? "Encerrar chamada por foto" : "Abrir chamada por foto"}
        </Button>
      </CardHeader>
      {aberta && (
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Fotografe apenas adultos que autorizaram participar. Revise os nomes antes de confirmar
            a chamada.
          </p>
          <fieldset disabled={Boolean(operacao)} className="flex flex-wrap gap-2">
            <input
              ref={camera}
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              aria-label="Foto da câmera"
              onChange={(evento) => {
                carregarFoto(evento.target.files?.[0])
                evento.target.value = ""
              }}
            />
            <input
              ref={galeria}
              type="file"
              accept="image/*"
              hidden
              aria-label="Arquivo de foto"
              onChange={(evento) => {
                carregarFoto(evento.target.files?.[0])
                evento.target.value = ""
              }}
            />
            <Button type="button" variant="outline" onClick={() => camera.current?.click()}>
              <Camera aria-hidden /> Tirar foto
            </Button>
            <Button type="button" variant="outline" onClick={() => galeria.current?.click()}>
              <ImageUp aria-hidden /> Escolher foto
            </Button>
            {foto && !fotoAtiva && (
              <Button type="button" onClick={analisar}>
                <ScanFace aria-hidden /> Analisar foto
              </Button>
            )}
          </fieldset>

          {operacao && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" aria-hidden />
              {operacao === "analisar"
                ? "Analisando os rostos da foto…"
                : "Verificando e registrando os check-ins…"}
            </p>
          )}
          {erro && (
            <p role="alert" className="text-sm text-destructive">
              {erro}
            </p>
          )}

          {foto && (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,1fr)]">
              <div className="self-start overflow-hidden rounded-md border bg-muted">
                <div className="relative">
                  {/* A imagem selecionada só existe no navegador. */}
                  {/* biome-ignore lint/performance/noImgElement: URL local da câmera ou da galeria. */}
                  <img
                    src={foto}
                    alt="Foto da turma para identificação"
                    className="block h-auto w-full"
                  />
                  {pessoas.map(
                    (pessoa) =>
                      pessoa.caixa && (
                        <a
                          key={pessoa.id}
                          href={`#foto-pessoa-${pessoa.id}`}
                          aria-label={`Ver pessoa ${pessoa.id}`}
                          className="absolute rounded border-2 border-white bg-black/10 text-white shadow-sm focus-visible:ring-2 focus-visible:ring-primary"
                          style={{
                            left: `${pessoa.caixa.x * 100}%`,
                            top: `${pessoa.caixa.y * 100}%`,
                            width: `${pessoa.caixa.largura * 100}%`,
                            height: `${pessoa.caixa.altura * 100}%`,
                          }}
                        >
                          <span className="absolute -top-2 left-0 rounded bg-black px-1 text-xs tabular-nums">
                            {pessoa.id}
                          </span>
                        </a>
                      ),
                  )}
                </div>
              </div>

              {analisada && (
                <div className="min-w-0 space-y-3">
                  <h3 className="font-semibold">Relatório da foto</h3>
                  <div role="status" className="flex flex-wrap gap-2 text-xs">
                    <Badge variant="success">{registrados} pela foto</Badge>
                    <Badge variant="secondary">{jaRegistrados} já registrados</Badge>
                    <Badge variant="outline">{semIdentificacao} sem identificação</Badge>
                  </div>
                  {inadimplentes.length > 0 && (
                    <div
                      role="alert"
                      className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
                    >
                      <p className="flex items-center gap-2 font-semibold">
                        <TriangleAlert className="size-4 shrink-0" aria-hidden /> Inadimplência
                        identificada
                      </p>
                      <p className="mt-1 break-words">
                        {inadimplentes.map((pessoa) => pessoa.aluno?.nome).join(", ")}
                      </p>
                    </div>
                  )}
                  <ul className="divide-y rounded-md border">
                    {pessoas.map((pessoa) => (
                      <li
                        id={`foto-pessoa-${pessoa.id}`}
                        key={pessoa.id}
                        className="scroll-mt-20 space-y-2 p-3 target:bg-muted"
                      >
                        <div className="flex items-start gap-2">
                          <span className="flex size-6 shrink-0 items-center justify-center rounded bg-muted text-xs font-semibold tabular-nums">
                            {pessoa.id}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="break-words text-sm font-medium">
                              {pessoa.aluno?.nome ?? `Pessoa ${pessoa.id}`}
                            </div>
                            <p className="text-xs text-muted-foreground">{rotuloStatus(pessoa)}</p>
                          </div>
                          {(pessoa.resultado
                            ? pessoa.resultado.inadimplente
                            : pessoa.sugestao?.inadimplente) && (
                            <Badge variant="warning">Inadimplente</Badge>
                          )}
                        </div>
                        {pessoa.resultado?.motivo && (
                          <p className="text-sm text-muted-foreground">{pessoa.resultado.motivo}</p>
                        )}

                        {!concluida(pessoa) && identificando !== pessoa.id && (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={Boolean(operacao)}
                              onClick={() => setIdentificando(pessoa.id)}
                            >
                              <Search aria-hidden />{" "}
                              {pessoa.aluno ? "Corrigir identificação" : "Buscar aluno"}
                            </Button>
                            {!pessoa.semMatricula && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={Boolean(operacao)}
                                onClick={() => atualizarPessoa(pessoa.id, undefined, true)}
                              >
                                Marcar sem matrícula
                              </Button>
                            )}
                            {pessoa.aluno && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={Boolean(operacao)}
                                onClick={() => atualizarPessoa(pessoa.id)}
                              >
                                Limpar
                              </Button>
                            )}
                          </div>
                        )}
                        {identificando === pessoa.id && (
                          <BuscarAlunoFoto
                            aulaId={aulaId}
                            ocupados={
                              new Set(
                                pessoas
                                  .filter((item) => item.id !== pessoa.id)
                                  .map((item) => item.aluno?.alunoId),
                              )
                            }
                            selecionar={(aluno) => atualizarPessoa(pessoa.id, aluno)}
                            fechar={() => setIdentificando(undefined)}
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={Boolean(operacao) || pessoas.length >= MAX_PESSOAS_CHAMADA_FOTO}
                      onClick={() => {
                        const id = pessoas.length + 1
                        setPessoas([...pessoas, { id }])
                        setIdentificando(id)
                      }}
                    >
                      <Plus aria-hidden /> Adicionar pessoa
                    </Button>
                    <Button
                      type="button"
                      disabled={Boolean(operacao) || pendentes.length === 0}
                      onClick={confirmar}
                    >
                      Confirmar chamada
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      )}
    </Card>
  )
}

function BuscarAlunoFoto({
  aulaId,
  ocupados,
  selecionar,
  fechar,
}: {
  aulaId: string
  ocupados: Set<string | undefined>
  selecionar: (aluno: AlunoChamadaFoto) => void
  fechar: () => void
}) {
  const [consulta, setConsulta] = useState("")
  const [alunos, setAlunos] = useState<AlunoChamadaFoto[]>()
  const [erro, setErro] = useState<string>()
  const [buscando, setBuscando] = useState(false)

  async function buscar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    setErro(undefined)
    setAlunos(undefined)
    setBuscando(true)
    try {
      const resposta = await acaoBuscarAlunoChamadaFoto({ aulaId, busca: consulta })
      setAlunos(resposta.alunos)
      setErro(resposta.erro)
    } catch {
      setErro("Não foi possível buscar alunos. Tente novamente.")
    } finally {
      setBuscando(false)
    }
  }

  return (
    <div className="space-y-2">
      <form onSubmit={buscar} className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Nome do aluno"
          placeholder="Nome do aluno"
          value={consulta}
          maxLength={120}
          onChange={(evento) => {
            setConsulta(evento.target.value)
            setAlunos(undefined)
          }}
          className="min-w-32 flex-1"
          disabled={buscando}
        />
        <Button type="submit" size="sm" disabled={buscando || consulta.trim().length < 2}>
          {buscando ? "Buscando…" : "Buscar"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={fechar}>
          Cancelar
        </Button>
      </form>
      {erro && (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      )}
      {alunos?.length === 0 && (
        <p className="text-sm text-muted-foreground">Nenhum aluno encontrado.</p>
      )}
      {Boolean(alunos?.length) && (
        <ul className="max-h-48 divide-y overflow-auto rounded-md border">
          {alunos?.map((aluno) => (
            <li key={aluno.alunoId}>
              <button
                type="button"
                disabled={ocupados.has(aluno.alunoId)}
                onClick={() => selecionar(aluno)}
                className="w-full break-words px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
              >
                {aluno.nome}
                {ocupados.has(aluno.alunoId) ? " (já identificado na foto)" : ""}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
