const VERSAO = "ecvo-pwa-v3"
const CACHE_APP = `${VERSAO}-app`
const CACHE_PAGINAS = `${VERSAO}-pages`
const CACHE_ESTATICOS = `${VERSAO}-static`
const CACHES_ATUAIS = new Set([CACHE_APP, CACHE_PAGINAS, CACHE_ESTATICOS])

const ARQUIVOS_APP = [
  "/offline",
  "/manifest.webmanifest",
  "/pwa/icon-192.png",
  "/pwa/icon-512.png",
  "/pwa/maskable-192.png",
  "/pwa/maskable-512.png",
  "/apple-touch-icon.png",
  "/logo.jpeg",
]

const URL_NOTIFICACOES_PADRAO = "/aluno/notificacoes"

function mesmaOrigem(url) {
  return url.origin === self.location.origin
}

function ehArquivoEstatico(url, request) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/pwa/") ||
    request.destination === "style" ||
    request.destination === "script" ||
    request.destination === "font" ||
    request.destination === "image"
  )
}

function podeSalvar(response) {
  return response?.ok && response.type === "basic"
}

function ehPaginaSemCache(endereco) {
  return [
    "/tv",
    "/gestao/tv",
    "/professor/tv",
    "/gestao/checkin",
    "/redefinir-senha",
    "/participacao-chamada-foto",
  ].includes(new URL(endereco, self.location.origin).pathname.replace(/\/+$/, ""))
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_APP)
      .then((cache) => cache.addAll(ARQUIVOS_APP))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((nomes) =>
        Promise.all(
          nomes
            .filter((nome) => nome.startsWith("ecvo-pwa-") && !CACHES_ATUAIS.has(nome))
            .map((nome) => caches.delete(nome)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener("fetch", (event) => {
  const { request } = event

  if (
    request.method !== "GET" ||
    (request.cache === "only-if-cached" && request.mode !== "same-origin")
  ) {
    return
  }

  const url = new URL(request.url)
  if (!mesmaOrigem(url)) return

  if (ehArquivoEstatico(url, request)) {
    event.respondWith(cacheFirst(request))
    return
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirstPagina(request))
  }
})

self.addEventListener("push", (event) => {
  const dados = dadosPush(event)
  const titulo = dados.titulo || "ECVO"
  const mensagem = dados.mensagem || "Você tem uma nova notificação."
  const url = typeof dados.url === "string" ? dados.url : URL_NOTIFICACOES_PADRAO

  event.waitUntil(
    self.registration.showNotification(titulo, {
      body: mensagem,
      icon: "/pwa/icon-192.png",
      badge: "/pwa/maskable-192.png",
      tag: dados.notificacaoId || dados.tipo || "ecvo-notificacao",
      data: {
        url,
        notificacaoId: dados.notificacaoId || null,
      },
    }),
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || URL_NOTIFICACOES_PADRAO, self.location.origin)

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((janelas) => {
      const aberta = janelas.find((janela) => new URL(janela.url).origin === url.origin)
      if (aberta) {
        aberta.navigate(url.href)
        return aberta.focus()
      }
      return clients.openWindow(url.href)
    }),
  )
})

function dadosPush(event) {
  if (!event.data) return {}

  try {
    return event.data.json()
  } catch (_erro) {
    return { mensagem: event.data.text() }
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_ESTATICOS)
  const salvo = await cache.match(request)
  if (salvo) return salvo

  const response = await fetch(request)
  if (podeSalvar(response)) {
    cache.put(request, response.clone())
  }

  return response
}

async function networkFirstPagina(request) {
  const cache = await caches.open(CACHE_PAGINAS)
  // Páginas com dados sensíveis ou acesso temporário exigem consulta online.
  const permiteCache = !ehPaginaSemCache(request.url)

  try {
    const response = await fetch(request)
    if (permiteCache && !ehPaginaSemCache(response.url) && podeSalvar(response)) {
      cache.put(request, response.clone())
    }
    return response
  } catch (_erro) {
    const paginaSalva = permiteCache ? await cache.match(request) : null
    if (paginaSalva && !ehPaginaSemCache(paginaSalva.url)) return paginaSalva

    const fallback = await caches.match("/offline")
    if (fallback) return fallback

    return new Response("Sem conexão.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    })
  }
}
