// biome-ignore-all lint/complexity/useArrowFunction: o TV Box roda Chrome 75, manter o script ES5.
// biome-ignore-all lint/complexity/useOptionalChain: manter o script ES5.
// biome-ignore-all lint/style/useTemplate: manter o script ES5.
// biome-ignore lint/correctness/noUnusedVariables: carregado com cliente.js pela rota estática.
function criarPlayerTv(ajustarTela) {
  var painel = document.getElementById("musica")
  var video = document.getElementById("video")
  var situacao = document.getElementById("situacao")
  var atual, aplicado, quadro, player, pronto, script, limite
  var aguardaVisibilidade = false
  var falha = "YouTube indisponível. Confira o vídeo ou atualize o Chrome."
  var toque = "Se não iniciar, aperte ▶ no vídeo."

  function dimensionar(largura, altura) {
    if (!atual) return largura
    var lateral = largura >= 480 && altura >= 200 && largura > altura
    var larguraVideo = lateral
      ? Math.max(200, Math.min(356, Math.floor(largura * 0.27)))
      : Math.max(200, Math.min(356, largura))
    painel.className = lateral ? "lateral" : "abaixo"
    situacao.hidden = lateral && altura < 330
    painel.firstElementChild.hidden = lateral && altura < 270
    painel.style.width = larguraVideo + "px"
    painel.style.height = lateral ? altura + "px" : "auto"
    return lateral ? largura - larguraVideo : largura
  }

  function mostrar(mensagem) {
    situacao.textContent = mensagem
  }

  function visivel() {
    var caixa = video.getBoundingClientRect()
    var altura = window.visualViewport ? window.visualViewport.height : window.innerHeight
    return (
      !document.hidden && Math.min(altura, caixa.bottom) - Math.max(0, caixa.top) > caixa.height / 2
    )
  }

  function pular(pulos) {
    var lista = player.getPlaylist()
    var indice = Math.max(0, player.getPlaylistIndex()) + pulos
    var n = lista && lista.length
    var destino
    if (n) {
      destino = atual.repetir ? ((indice % n) + n) % n : Math.min(n - 1, Math.max(0, indice))
      player.playVideoAt(destino)
    } else if (pulos > 0) player.nextVideo()
    else player.previousVideo()
  }

  function aplicar() {
    if (!pronto || !atual) return
    var anterior = aplicado
    var pulos = atual.pulos - (anterior ? anterior.pulos : 0)
    var reproduzir =
      aguardaVisibilidade || !anterior || anterior.reproducao !== atual.reproducao || pulos
    try {
      if (!anterior || anterior.volume !== atual.volume) {
        player.setVolume(atual.volume)
        if (atual.volume > 0) player.unMute()
      }
      if (!anterior || anterior.repetir !== atual.repetir) player.setLoop(atual.repetir)
      if (reproduzir && (atual.tocando || pulos) && !visivel()) {
        aguardaVisibilidade = true
        if (!atual.tocando) player.pauseVideo()
        return
      }
      aguardaVisibilidade = false
      if (pulos) pular(pulos)
      if (reproduzir) {
        if (atual.tocando) {
          mostrar(toque)
          player.playVideo()
        } else {
          player.pauseVideo()
          mostrar("Pausado")
        }
      }
      aplicado = atual
    } catch (_erro) {
      mostrar(falha)
    }
  }

  function conectar() {
    if (!quadro || player || !window.YT || !window.YT.Player) return
    var alvo = quadro
    try {
      player = new window.YT.Player(alvo, {
        events: {
          onReady: function () {
            if (quadro !== alvo) return
            clearTimeout(limite)
            pronto = true
            aplicar()
          },
          onAutoplayBlocked: function () {
            if (quadro === alvo) mostrar("Aperte ▶ no vídeo para iniciar.")
          },
          onStateChange: function (evento) {
            if (quadro !== alvo) return
            if (evento.data === 1) {
              mostrar("Em reprodução")
              verificarVisibilidade()
            }
            if (evento.data === 2) mostrar("Pausado")
            if (evento.data === 0) mostrar("Fim do vídeo")
          },
          onError: function () {
            if (quadro === alvo) mostrar("Vídeo indisponível. Tente avançar ou trocar a playlist.")
          },
        },
      })
    } catch (_erro) {
      mostrar(falha)
    }
  }

  function montar() {
    mostrar("Conectando ao YouTube…")
    quadro = document.createElement("iframe")
    quadro.title = "Playlist do YouTube"
    quadro.setAttribute("allow", "autoplay; encrypted-media; fullscreen")
    // O YouTube exige identificação do site. Não envie caminho ou parâmetros da TV.
    quadro.setAttribute("referrerpolicy", "strict-origin")
    quadro.src =
      "https://www.youtube.com/embed/videoseries?enablejsapi=1&playsinline=1&hl=pt-BR&list=" +
      encodeURIComponent(atual.playlistId) +
      "&origin=" +
      encodeURIComponent(window.location.origin)
    video.appendChild(quadro)
    limite = setTimeout(function () {
      mostrar(falha)
    }, 18000)
    if (window.YT && window.YT.Player) conectar()
    else if (!script) {
      window.onYouTubeIframeAPIReady = conectar
      script = document.createElement("script")
      script.src = "https://www.youtube.com/iframe_api"
      script.onerror = function () {
        script = null
        if (quadro) mostrar(falha)
      }
      document.head.appendChild(script)
    }
  }

  function sincronizar(nova) {
    if (!nova && !atual) return
    if (nova && atual && nova.sessao === atual.sessao) {
      if (nova.versao > atual.versao) {
        atual = nova
        aplicar()
      }
      return
    }
    clearTimeout(limite)
    pronto = false
    aguardaVisibilidade = false
    quadro = null
    aplicado = null
    if (player) {
      try {
        player.destroy()
      } catch (_erro) {
        /* O iframe também é removido abaixo. */
      }
      player = null
    }
    video.textContent = ""
    atual = nova
    painel.hidden = !atual
    ajustarTela()
    if (atual) montar()
  }

  function verificarVisibilidade() {
    if (!pronto || !atual) return
    if (visivel()) {
      if (aguardaVisibilidade) aplicar()
    } else if (player.getPlayerState && player.getPlayerState() === 1) {
      aguardaVisibilidade = atual.tocando
      player.pauseVideo()
    }
  }
  window.addEventListener("scroll", verificarVisibilidade)
  document.addEventListener("visibilitychange", verificarVisibilidade)
  return {
    sincronizar: sincronizar,
    dimensionar: dimensionar,
    verificarVisibilidade: verificarVisibilidade,
  }
}
