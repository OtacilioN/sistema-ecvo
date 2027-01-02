// biome-ignore-all lint/complexity/useArrowFunction: TV Box sem suporte a ES2015.
// biome-ignore-all lint/complexity/useOptionalChain: TV Box sem suporte a ES2020.
// Script clássico compartilhado com os testes. Manter compatível com ES5.
/** @typedef {import("@/lib/services/painel-tv.service").DadosTv} DadosTv */

/** @param {DadosTv} dados @param {number} agora @param {number} segundos */
function quadroAtual(dados, agora, segundos) {
  var aulas = dados.aulas.filter(function (a) {
    return a.inicio <= agora && a.fim > agora
  })
  var avisos = dados.avisos.filter(function (a) {
    return a.expiraEm > agora
  })
  var rodada = Math.floor(segundos / 10)
  var indice = rodada % (aulas.length || 1)
  var aula = aulas[indice]
  var nomes = aula ? aula.nomes : []
  var porPagina = 12
  var paginas = Math.ceil(nomes.length / porPagina) || 1
  var pagina = Math.floor(rodada / (aulas.length || 1)) % paginas
  var inicio = pagina * porPagina
  var aviso = avisos[Math.floor(segundos / 15) % (avisos.length || 1)]
  return {
    aula: aula,
    numero: indice + 1,
    total: aulas.length,
    nomes: nomes.slice(inicio, inicio + porPagina),
    pagina: pagina + 1,
    paginas: paginas,
    aviso: aviso && aviso.texto,
    proxima: dados.proxima && dados.proxima.inicio > agora ? dados.proxima : null,
  }
}

/** @param {DadosTv} dados */
function tempoAteConsulta(dados) {
  var intervalo = dados.aulas.length ? 10000 : 60000
  dados.aulas.forEach(function (a) {
    intervalo = Math.min(intervalo, a.fim - dados.agora)
  })
  if (dados.proxima) intervalo = Math.min(intervalo, dados.proxima.inicio - dados.agora)
  return Math.max(500, intervalo)
}

if (typeof module !== "undefined")
  module.exports = { quadroAtual: quadroAtual, tempoAteConsulta: tempoAteConsulta }
