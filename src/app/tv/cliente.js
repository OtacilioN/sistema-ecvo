// biome-ignore-all lint/complexity/useOptionalChain: TV Box sem suporte a ES2020.
// biome-ignore-all lint/complexity/useArrowFunction: TV Box sem suporte a ES2015.
// biome-ignore-all lint/style/useTemplate: manter sintaxe ES5.
;(function () {
  var leitura = null
  var recebido = 0
  var inicio = 0
  var offline = false
  var ocupado = false
  var timer
  var proximaGrade = 0
  var musica = criarPlayerTv(ajustarTela)
  var codigoInicial = lerCodigo()
  var dias = [
    "Domingo",
    "Segunda-feira",
    "Terça-feira",
    "Quarta-feira",
    "Quinta-feira",
    "Sexta-feira",
    "Sábado",
  ]
  var meses = [
    "janeiro",
    "fevereiro",
    "março",
    "abril",
    "maio",
    "junho",
    "julho",
    "agosto",
    "setembro",
    "outubro",
    "novembro",
    "dezembro",
  ]

  function elemento(id) {
    return document.getElementById(id)
  }

  function texto(id, valor) {
    var el = elemento(id)
    if (el.textContent !== valor) el.textContent = valor
  }

  // Em alguns TV Boxes, 100vh inclui a área atrás das barras do Chrome.
  function ajustarTela() {
    var visivel = window.visualViewport
    var altura = window.innerHeight
    if (visivel && visivel.height) altura = Math.min(altura, Math.floor(visivel.height))
    if (!altura) return
    var largura = musica.dimensionar(window.innerWidth, altura)
    var tela = elemento("tela")
    tela.style.height = altura + "px"
    tela.style.width = largura + "px"
    // Escala do painel em rem, inclusive nos navegadores sem min() no CSS.
    document.documentElement.style.fontSize = Math.min(largura / 10, altura / 5) + "px"
    ajustarAviso()
    musica.verificarVisibilidade()
  }

  // A quebra de linhas depende da fonte, da largura e das palavras do aviso.
  function ajustarAviso() {
    var rodape = elemento("rodape")
    if (rodape.hidden) return
    var aviso = elemento("aviso")
    aviso.style.fontSize = ""
    var limite = rodape.clientHeight * 0.9
    if (window.getComputedStyle(rodape).flexDirection === "column") {
      limite -= rodape.firstElementChild.offsetHeight
    }
    var tamanho = parseFloat(window.getComputedStyle(aviso).fontSize)
    var i
    for (i = 0; i < 8 && aviso.offsetHeight > limite; i++) {
      tamanho *= 0.9
      aviso.style.fontSize = tamanho + "px"
    }
  }

  function lerCodigo() {
    var codigos = window.location.search.match(/[?&]codigo(?:=[^&]*)?(?=&|$)/g)
    if (!codigos) return null
    try {
      window.history.replaceState(null, "", "/tv")
    } catch (_erro) {
      return ""
    }
    return codigos.length === 1 ? codigos[0].split("=")[1] || "" : ""
  }

  function dataLocal(ms) {
    // Compatível com aparelhos sem Intl ou com fuso configurado errado.
    var minutos = typeof leitura.fusoMinutos === "number" ? leitura.fusoMinutos : -180
    return new Date(ms + minutos * 60000)
  }

  function dois(n) {
    return ("0" + n).slice(-2)
  }

  function hora(ms) {
    var d = dataLocal(ms)
    return dois(d.getUTCHours()) + ":" + dois(d.getUTCMinutes())
  }

  function data(ms) {
    var d = dataLocal(ms)
    return dias[d.getUTCDay()] + ", " + dois(d.getUTCDate()) + " de " + meses[d.getUTCMonth()]
  }

  function faixa(aula) {
    return hora(aula.inicio) + " – " + hora(aula.fim)
  }

  function tela(id) {
    var painel = id === "intervalo" || id === "chamada"
    elemento("topo").hidden = !painel
    elemento("rodape").hidden = !painel
    elemento("espera").hidden = id !== "espera"
    elemento("conectar").hidden = id !== "conectar"
    elemento("intervalo").hidden = id !== "intervalo"
    elemento("chamada").hidden = id !== "chamada"
    if (id !== "chamada") {
      texto("nomes", "")
      texto("total", "")
    }
    if (!painel) {
      texto("aviso", "")
      musica.sincronizar(null)
    }
  }

  function chamada(q) {
    var total = q.aula.nomes.length
    texto("total", String(total))
    elemento("total").className = total > 99 ? "centena" : ""
    texto("alunos", total === 1 ? "Aluno presente" : "Alunos presentes")
    texto("pagina", q.paginas > 1 ? "Página " + q.pagina + " de " + q.paginas : "")
    elemento("zero").hidden = total !== 0
    var lista = elemento("nomes")
    lista.hidden = total === 0
    lista.className = q.nomes.length <= 6 ? "unica" : ""
    while (lista.children.length > q.nomes.length) lista.removeChild(lista.lastChild)
    var i, linha
    for (i = 0; i < q.nomes.length; i++) {
      linha = lista.children[i]
      if (!linha) {
        linha = document.createElement("li")
        linha.appendChild(document.createElement("span"))
        lista.appendChild(linha)
      }
      if (linha.firstChild.textContent !== q.nomes[i]) linha.firstChild.textContent = q.nomes[i]
    }
  }

  function atualizar() {
    if (!leitura) return
    var agora = Date.now()
    var idade = agora - recebido
    if (idade < 0 || idade >= 90000) {
      leitura = null
      texto("mensagem", "Reconectando…")
      tela("espera")
      return
    }
    var instante = leitura.agora + idade
    var q = quadroAtual(leitura, instante, Math.max(0, (agora - inicio) / 1000))
    var aula = q.aula
    var proxima = q.proxima
    var estado = aula ? "Em aula" : "Escola de Combate"
    if (q.total > 1) estado += " · Turma " + q.numero + " de " + q.total
    texto("estado", offline ? "Reconectando…" : estado)
    elemento("ponto").hidden = !aula
    texto("horario", aula ? faixa(aula) : "")
    texto("modalidade", aula ? aula.modalidade : "ECVO")
    texto("turma", aula && aula.turma && aula.turma !== aula.modalidade ? " / " + aula.turma : "")
    texto("hora", hora(instante))
    texto("data", data(instante))
    var aviso = q.aviso || (aula ? "Bom treino!" : "Boas-vindas à ECVO!")
    var mudouAviso = elemento("aviso").textContent !== aviso
    texto("aviso", aviso)
    if (aula) chamada(q)
    else {
      texto("legenda", proxima ? "Próxima aula" : "ECVO")
      texto("proxima", proxima ? proxima.modalidade : "Sem aulas no momento")
      texto("grupo", proxima && proxima.turma ? proxima.turma : "")
      texto("quando", proxima ? data(proxima.inicio) + " · " + faixa(proxima) : "")
    }
    tela(aula ? "chamada" : "intervalo")
    if (mudouAviso) ajustarAviso()
  }

  // Um pedido de cada vez. Também limita o tempo em WebViews que não
  // implementam timeout do XMLHttpRequest.
  function solicitar(codigo, controle, concluir) {
    ocupado = true
    clearTimeout(timer)
    var finalizado = false
    var xhr
    var limite = setTimeout(function () {
      terminar(0)
      if (xhr) xhr.abort()
    }, 15000)
    function terminar(status, corpo) {
      if (finalizado) return
      finalizado = true
      clearTimeout(limite)
      ocupado = false
      concluir(status, corpo)
    }
    try {
      xhr = new XMLHttpRequest()
      xhr.open(codigo ? "POST" : "GET", controle ? "/api/tv?controle" : "/api/tv", true)
      xhr.onload = function () {
        terminar(xhr.status, xhr.responseText)
      }
      xhr.onerror = xhr.onabort = function () {
        terminar(0)
      }
      if (codigo) xhr.setRequestHeader("Content-Type", "application/json")
      xhr.send(codigo ? JSON.stringify({ codigo: codigo }) : null)
    } catch (_erro) {
      terminar(0)
    }
  }

  function conectar(codigo) {
    if (ocupado) return
    var erro = elemento("erro")
    erro.hidden = true
    if (!/^[0-9]{8}$/.test(codigo)) {
      texto("erro", "Confira o código. Digite os oito números sem espaços.")
      erro.hidden = false
      return
    }
    elemento("enviar").disabled = true
    texto("enviar", "Conectando…")
    solicitar(codigo, false, function (status) {
      var motivo
      elemento("enviar").disabled = false
      texto("enviar", "Conectar")
      if (status === 200) {
        elemento("codigo").value = ""
        tela("espera")
        consultar()
      } else {
        motivo =
          status === 403
            ? "Código inválido ou expirado. Confira os números ou gere outro código."
            : "Não foi possível conectar. Verifique a internet e tente novamente."
        texto("erro", motivo)
        erro.hidden = false
      }
    })
  }

  function consultar(somenteControle) {
    if (ocupado || !elemento("conectar").hidden) return
    // Eventos online e de visibilidade sempre solicitam a grade completa.
    var controle = somenteControle === true && leitura && Date.now() < proximaGrade
    solicitar(null, controle, function (status, corpo) {
      var codigo, resposta, agora, espera
      if (status === 401) {
        leitura = null
        tela("conectar")
        codigo = codigoInicial
        codigoInicial = null
        if (codigo !== null) conectar(codigo)
        return
      }
      try {
        if (status !== 200) throw new Error()
        resposta = JSON.parse(corpo)
        agora = Date.now()
        if (!controle) {
          proximaGrade = agora + tempoAteConsulta(resposta)
          recebido = agora
          if (!inicio) inicio = recebido
          leitura = resposta
          offline = false
          atualizar()
        }
        codigoInicial = null
        espera = Math.max(0, proximaGrade - agora)
        if (resposta.playlist && espera > 3000) timer = setTimeout(consultar, 3000, true)
        else timer = setTimeout(consultar, espera)
      } catch (_erro) {
        offline = true
        texto("mensagem", "Reconectando… Verifique a internet da TV.")
        timer = setTimeout(consultar, 5000)
        return
      }
      // O YouTube é opcional. Uma falha dele não interrompe a chamada.
      if (leitura) musica.sincronizar(resposta.playlist)
    })
  }

  function manterAtiva() {
    if (navigator.wakeLock && !document.hidden) {
      navigator.wakeLock.request("screen").catch(function () {})
    }
  }
  elemento("ampliar").onclick = function () {
    var raiz = document.documentElement
    var sair = document.exitFullscreen || document.webkitExitFullscreen
    var entrar = raiz.requestFullscreen || raiz.webkitRequestFullscreen
    if (document.fullscreenElement || document.webkitFullscreenElement) sair.call(document)
    else if (entrar) entrar.call(raiz)
  }
  elemento("conectar").onsubmit = function (evento) {
    evento.preventDefault()
    conectar(elemento("codigo").value)
  }
  ajustarTela()
  window.addEventListener("resize", ajustarTela)
  if (window.visualViewport) window.visualViewport.addEventListener("resize", ajustarTela)
  if (document.fonts) document.fonts.addEventListener("loadingdone", ajustarAviso)
  window.addEventListener("online", consultar)
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) {
      ajustarTela()
      atualizar()
      consultar()
      manterAtiva()
    }
  })
  setInterval(atualizar, 1000)
  consultar()
  manterAtiva()
})()
