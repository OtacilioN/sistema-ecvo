import type { DadosTv } from "@/lib/services/painel-tv.service"

const POR_PAGINA = 12

export function quadroAtual(dados: DadosTv, agora: number, segundos: number) {
  const aulas = dados.aulas.filter((a) => a.inicio <= agora && a.fim > agora)
  const avisos = dados.avisos.filter((a) => a.expiraEm > agora)
  // A cada volta pelas turmas, avançar uma página de cada lista.
  const rodada = Math.floor(segundos / 10)
  const indice = rodada % (aulas.length || 1)
  const aula = aulas[indice]
  const paginas = Math.ceil((aula?.nomes.length ?? 0) / POR_PAGINA) || 1
  const pagina = Math.floor(rodada / (aulas.length || 1)) % paginas
  const inicio = pagina * POR_PAGINA
  return {
    aula,
    numero: indice + 1,
    total: aulas.length,
    nomes: aula?.nomes.slice(inicio, inicio + POR_PAGINA) ?? [],
    pagina: pagina + 1,
    paginas,
    aviso: avisos[Math.floor(segundos / 15) % (avisos.length || 1)]?.texto,
    proxima: dados.proxima && dados.proxima.inicio > agora ? dados.proxima : null,
  }
}

export function tempoAteConsulta(dados: DadosTv) {
  const intervalo = dados.aulas.length ? 10_000 : 60_000
  return Math.max(
    500,
    Math.min(
      intervalo,
      ...dados.aulas.map((a) => a.fim - dados.agora),
      dados.proxima ? dados.proxima.inicio - dados.agora : intervalo,
    ),
  )
}
