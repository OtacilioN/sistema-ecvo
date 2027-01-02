import { expect, test } from "@playwright/test"

test("TV limpa o código da URL e tenta usá-lo uma única vez", async ({ page }) => {
  const enviados: string[] = []
  await page.route("**/api/tv", async (route) => {
    const req = route.request()
    if (req.method() === "POST") {
      enviados.push(req.postDataJSON().codigo)
      return route.fulfill({ status: 403 })
    }
    return route.fulfill({ status: 401 })
  })
  await page.goto("/tv?codigo=00123456")
  await expect(page.locator("form").getByRole("alert")).toContainText("Código inválido")
  await expect(page).toHaveURL(/\/tv$/)
  await page.reload()
  await expect(page.getByLabel("Código de oito dígitos")).toBeEnabled()
  expect(enviados).toEqual(["00123456"])
  await page.goto("/tv?codigo=123&codigo=12345678")
  await expect(page.locator("form").getByRole("alert")).toContainText("oito números")
  await expect(page).toHaveURL(/\/tv$/)
  expect(enviados).toEqual(["00123456"])
})

test("TV Box conecta, exibe a chamada e apaga nomes ao perder a autorização", async ({ page }) => {
  await page.addInitScript(() => {
    for (const nome of ["fetch", "AbortController", "URLSearchParams"]) {
      Object.defineProperty(window, nome, { value: undefined })
    }
  })
  await page.setViewportSize({ width: 854, height: 480 })
  const agora = Date.parse("2027-01-02T21:25:00Z")
  let autorizada = false
  let tentativas = 0
  await page.route("**/api/tv", async (route) => {
    if (route.request().method() === "POST") {
      tentativas++
      autorizada = route.request().postDataJSON().codigo === "00123456"
      return route.fulfill({ status: autorizada ? 200 : 403, json: { ok: autorizada } })
    }
    if (!autorizada) return route.fulfill({ status: 401 })
    return route.fulfill({
      json: {
        agora,
        fusoMinutos: -180,
        aulas: [
          {
            modalidade: "Boxe",
            turma: "Adulto",
            inicio: agora - 10000,
            fim: agora + 600000,
            nomes: ["Ana O.", "Ana O."],
          },
        ],
        avisos: [{ texto: "Levar <luvas>", expiraEm: agora + 600000 }],
        proxima: null,
      },
    })
  })
  await page.goto("/tv?codigo=00123456")
  await expect(page.locator("#total")).toHaveText("2")
  await expect(page.locator("#nomes li")).toHaveCount(2)
  await expect(page.locator("#aviso")).toHaveText("Levar <luvas>")
  await expect(page.locator("#hora")).toHaveText("18:25")
  expect(
    await page.locator("#total").evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
  ).toBeGreaterThan(100)
  await expect(page).toHaveURL(/\/tv$/)
  await page.reload()
  await expect(page.locator("#total")).toBeVisible()
  expect(tentativas).toBe(1)
  autorizada = false
  await page.evaluate(() => window.dispatchEvent(new Event("online")))
  await expect(page.getByLabel("Código de oito dígitos")).toBeVisible()
  await expect(page.locator("#nomes li")).toHaveCount(0)
  await expect(page.locator("#aviso")).toHaveText("")
})

test("TV mantém o aviso inteiro na área visível com e sem as barras do Chrome", async ({
  page,
}) => {
  await page.setViewportSize({ width: 854, height: 480 })
  await page.addInitScript(() => {
    // O TV Box pode reportar 100vh maior do que a área realmente visível.
    Object.defineProperty(window.visualViewport, "height", { configurable: true, value: 356 })
  })
  const agora = Date.parse("2027-01-02T15:32:00Z")
  const aula = {
    modalidade: "Boxe e Kickboxing",
    turma: "Kickboxing 7:00",
    inicio: agora + 60000,
    fim: agora + 3660000,
  }
  const aviso = "W".repeat(27).concat(" ").repeat(5).trim()
  let emAula = false
  await page.route("**/api/tv", (route) =>
    route.fulfill({
      json: {
        agora,
        aulas: emAula ? [{ ...aula, inicio: agora, nomes: Array(13).fill("Ana O.") }] : [],
        proxima: emAula ? null : aula,
        avisos: [{ texto: aviso, expiraEm: aula.fim }],
      },
    }),
  )
  await page.goto("/tv")
  await expect(page.locator("#aviso")).toHaveText(aviso)
  await expect(page.locator("#proxima")).toHaveText(aula.modalidade)
  await page.evaluate(() => document.fonts.ready.then(() => true))

  async function conferir(altura: number, centro: string) {
    const medidas = await page.evaluate((seletor) => {
      const caixa = (s: string) => document.querySelector(s)!.getBoundingClientRect()
      const rodape = caixa("#rodape")
      const aviso = caixa("#aviso")
      return {
        fim: rodape.bottom,
        cabecalho: caixa("#topo").height / rodape.bottom,
        rodape: rodape.height / rodape.bottom,
        proporcao: (rodape.top - caixa("#topo").bottom) / rodape.bottom,
        aviso: aviso.height > 0 && aviso.top >= rodape.top && aviso.bottom <= rodape.bottom,
        centro: caixa(seletor).bottom <= rodape.top,
        largura: aviso.right <= window.innerWidth,
      }
    }, centro)
    expect(medidas.fim).toBeCloseTo(altura, 1)
    expect(medidas.cabecalho).toBeCloseTo(0.1, 3)
    expect(medidas.rodape).toBeCloseTo(0.16, 3)
    expect(medidas.proporcao).toBeCloseTo(0.74, 3)
    expect(medidas).toMatchObject({ aviso: true, centro: true, largura: true })
  }

  await conferir(356, "#quando")
  emAula = true
  await page.evaluate(() => window.dispatchEvent(new Event("online")))
  await expect(page.locator("#nomes li")).toHaveCount(12)
  for (const altura of [356, 480, 320]) {
    await page.evaluate((altura) => {
      Object.defineProperty(window.visualViewport, "height", { value: altura })
      window.visualViewport?.dispatchEvent(new Event("resize"))
    }, altura)
    await conferir(altura, "#nomes li:last-child")
  }
})

test("TV usa a tela inteira mesmo se receber uma playlist antiga", async ({ page }) => {
  const agora = Date.now()
  const chamadas: string[] = []
  await page.route("https://www.youtube.com/**", (route) => {
    chamadas.push(route.request().url())
    return route.abort()
  })
  await page.route("**/api/tv*", (route) => {
    if (route.request().url().includes("?controle")) chamadas.push(route.request().url())
    return route.fulfill({
      json: {
        agora,
        playlist: { playlistId: "PL_TESTE_ECVO_000", sessao: "teste", tocando: true },
        proxima: null,
        aulas: [
          {
            inicio: agora,
            fim: agora + 600000,
            modalidade: "Boxe",
            turma: "Adulto",
            nomes: Array(13).fill("Alexandre A."),
          },
        ],
        avisos: [{ texto: "W".repeat(140), expiraEm: agora + 600000 }],
      },
    })
  })
  await page.setViewportSize({ width: 854, height: 356 })
  await page.goto("/tv")
  await expect(page.locator("#musica, iframe")).toHaveCount(0)
  await expect(page.locator("#nomes li")).toHaveCount(12)
  for (const [width, height] of [
    [854, 356],
    [640, 238],
    [640, 190],
    [1280, 720],
  ]) {
    await page.setViewportSize({ width, height })
    await expect
      .poll(() =>
        page.evaluate(() => {
          const caixa = (s: string) => document.querySelector(s)!.getBoundingClientRect()
          const aviso = caixa("#aviso")
          const rodape = caixa("#rodape")
          return (
            Math.abs(caixa("#chamada").height / innerHeight - 0.74) < 0.001 &&
            caixa("#chamada").width === innerWidth &&
            rodape.width === innerWidth &&
            aviso.top >= rodape.top &&
            aviso.bottom <= rodape.bottom &&
            caixa("#nomes li:last-child").bottom <= rodape.top &&
            document.documentElement.scrollHeight <= innerHeight &&
            document.documentElement.scrollWidth <= innerWidth
          )
        }),
      )
      .toBe(true)
  }
  expect(chamadas).toEqual([])
})
