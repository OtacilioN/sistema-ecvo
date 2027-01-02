import { parse } from "acorn"
import { expect, it } from "vitest"
import { GET } from "./route"

it("entrega /tv sem depender dos pacotes do app ou de sintaxe posterior ao ES5", async () => {
  const response = GET()
  const html = await response.text()
  expect(response.headers.get("content-type")).toContain("text/html")
  expect(response.headers.get("cache-control")).toContain("no-store")
  expect(html).not.toContain("/_next/")
  expect(html).not.toMatch(/youtube|criarPlayerTv|#musica|<iframe|api\/tv\?controle/i)
  expect(html).not.toContain("BARLOW_")
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  expect(scripts).toHaveLength(1)
  const js = scripts[0][1]
  expect(js).toContain("XMLHttpRequest")
  expect(js).not.toMatch(/\b(AbortController|fetch|URLSearchParams|Promise)\b/)
  expect(() => parse(js, { ecmaVersion: 5 })).not.toThrow()
})
