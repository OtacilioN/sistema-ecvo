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
