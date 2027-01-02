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
