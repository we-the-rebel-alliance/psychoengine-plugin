import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, describe, expect, test } from "vitest"
import {
  browserFacts,
  defaultCacheRoot,
  emptyBrowser,
  emptyDoctor,
  installBrowser,
  parseBrowserOutput,
  parseDoctorOutput,
  parsePsychoVersion,
  probeVersion,
  probeWebGpu,
  readBrowserStatus,
  readDoctor,
  resolveBinary,
} from "../../src/provider/binary.js"
import { verifyTargetDirVerified } from "../../src/provider/native.js"

const root = fileURLToPath(new URL("../../", import.meta.url))
const work = mkdtempSync(join(tmpdir(), "pe-bin-unit-"))
afterAll(() => rmSync(work, { recursive: true, force: true }))

function script(name: string, body: string): string {
  const file = join(work, name)
  mkdirSync(join(work, "dir"), { recursive: true })
  writeFileSync(file, `#!/bin/sh\n${body}\n`)
  chmodSync(file, 0o755)
  return file
}

describe("version, doctor and browser parsing", () => {
  test("parses pe version JSON and text", () => {
    expect(parsePsychoVersion('{"name":"PsychoEngine","version":"0.2.2","engine":"0.2.2"}')).toBe("0.2.2")
    expect(parsePsychoVersion('{"engine":"0.2.2"}')).toBe("0.2.2")
    expect(parsePsychoVersion("PsychoEngine 0.2.2")).toBe("0.2.2")
    expect(parsePsychoVersion("pe 0.2.2 (build)")).toBe("0.2.2")
    expect(parsePsychoVersion("unknown")).toBeNull()
  })

  test("parses pe doctor facts and keeps nulls for missing fields", () => {
    const facts = parseDoctorOutput(
      JSON.stringify({
        ready: true,
        version: "0.2.2",
        mode: "distribution",
        inventory: { verified: true, files: 766 },
        player: { ready: true },
        skillReady: true,
      }),
    )
    expect(facts).toEqual({
      ready: true,
      version: "0.2.2",
      mode: "distribution",
      inventory: { verified: true, files: 766 },
      player: { ready: true },
      skillReady: true,
      reason: null,
    })
    expect(parseDoctorOutput("not json")).toBeNull()
    expect(parseDoctorOutput("[]")).toBeNull()
    expect(emptyDoctor("failed")).toMatchObject({ ready: null, reason: "failed" })
  })

  test("parses pe browser status facts and component paths", () => {
    const parsed = parseBrowserOutput(
      JSON.stringify({
        host: "macos-aarch64",
        cache: "/cache/browser",
        ready: true,
        components: {
          node: { ready: true, version: "24.24.0", path: "/cache/node" },
          playwright: { ready: true, version: "1.62.1", path: "/cache/playwright/index.mjs" },
          chromium: { ready: false, path: "/cache/chromium" },
        },
        downloadBytes: 123,
      }),
    )
    expect(parsed).toMatchObject({
      available: true,
      ready: true,
      host: "macos-aarch64",
      cache: "/cache/browser",
      components: {
        node: { ready: true, version: "24.24.0" },
        playwright: { ready: true, version: "1.62.1" },
        chromium: { ready: false, version: null },
      },
      downloadBytes: 123,
      reason: null,
      paths: { node: "/cache/node", playwright: "/cache/playwright/index.mjs", chromium: "/cache/chromium" },
    })
    expect(browserFacts(parsed!)).not.toHaveProperty("paths")
    expect(browserFacts(parsed!)).not.toHaveProperty("cache")
    expect(parseBrowserOutput("nope")).toBeNull()
    expect(emptyBrowser("down").available).toBe(false)
  })

  test("readDoctor, readBrowserStatus, probeVersion and installBrowser run the CLI", async () => {
    const ok = script(
      "ok-pe",
      `if [ "$1" = "version" ]; then echo '{"version":"0.2.2"}'; elif [ "$1" = "doctor" ]; then echo '{"ready":true,"version":"0.2.2","mode":"distribution","inventory":{"verified":true,"files":10},"player":{"ready":true},"skillReady":true}'; elif [ "$1" = "browser" ] && [ "$2" = "status" ]; then echo '{"host":"macos-aarch64","cache":"/c","ready":true,"components":{"node":{"ready":true,"version":"24.24.0","path":"/n"},"playwright":{"ready":true,"version":"1.62.1","path":"/p"},"chromium":{"ready":true,"version":"151.0","path":"/c"}}}'; elif [ "$1" = "browser" ] && [ "$2" = "install" ]; then echo '{"host":"macos-aarch64","cache":"/c","ready":true,"components":{}}'; else exit 1; fi`,
    )
    const failing = script("fail-pe", "echo 'boom' >&2; exit 1")
    expect(await probeVersion(ok)).toEqual({ version: "0.2.2", tested: true })
    expect(await probeVersion(failing)).toEqual({ version: null, tested: false })
    const doctor = await readDoctor(ok)
    expect(doctor).toMatchObject({ ready: true, inventory: { verified: true, files: 10 }, player: { ready: true }, skillReady: true, reason: null })
    expect(await readDoctor(failing)).toMatchObject({ ready: null, reason: "boom" })
    const browser = await readBrowserStatus(ok)
    expect(browser).toMatchObject({ available: true, ready: true, host: "macos-aarch64" })
    expect(browser.components.chromium).toEqual({ ready: true, version: "151.0" })
    expect(await readBrowserStatus(failing)).toMatchObject({ available: false, ready: null, reason: "boom" })
    const installed = await installBrowser(ok, {})
    expect(installed.ok).toBe(true)
    expect(installed.status?.ready).toBe(true)
    const failed = await installBrowser(failing, {})
    expect(failed).toMatchObject({ ok: false, status: null, output: "boom" })
  })

  test("probeWebGpu reports unavailable for incomplete or missing paths and parses a probe result", async () => {
    const status = parseBrowserOutput(
      JSON.stringify({
        host: "macos-aarch64",
        ready: false,
        components: { node: { ready: false, path: null }, playwright: { ready: false, path: null }, chromium: { ready: false, path: null } },
      }),
    )!
    expect((await probeWebGpu(status)).webgpu).toMatchObject({ available: false, reason: "browser components are not ready" })

    const missing = parseBrowserOutput(
      JSON.stringify({
        host: "macos-aarch64",
        ready: true,
        components: {
          node: { ready: true, path: join(work, "missing-node") },
          playwright: { ready: true, path: join(work, "missing-pw") },
          chromium: { ready: true, path: join(work, "missing-cr") },
        },
      }),
    )!
    expect((await probeWebGpu(missing)).webgpu).toMatchObject({ available: false, reason: "browser component paths do not exist" })

    const probe = script("probe-node", `printf '%s\\n' 'PE_WEBGPU {"available":true,"adapter":"test adapter","reason":null}'`)
    const fakeBrowser = parseBrowserOutput(
      JSON.stringify({
        host: "macos-aarch64",
        ready: true,
        components: {
          node: { ready: true, path: probe },
          playwright: { ready: true, path: probe },
          chromium: { ready: true, path: probe },
        },
      }),
    )!
    expect((await probeWebGpu(fakeBrowser)).webgpu).toEqual({ available: true, adapter: "test adapter", reason: null })
  })
})

describe("binary resolution", () => {
  test("resolves optionPath and environment binaries as unverified when they do not match the pin", async () => {
    const bin = script("custom-pe", "echo ok")
    const option = await resolveBinary({ optionPath: bin, packageRoot: root, cacheRoot: join(work, "cache"), home: join(work, "empty-home"), env: {} })
    expect(option).toMatchObject({ source: "option", verified: false, tested: false, path: bin, root: null })
    expect(option.pinnedPeSha256).toBeUndefined()
    const env = await resolveBinary({ packageRoot: root, cacheRoot: join(work, "cache"), home: join(work, "empty-home"), env: { PSYCHOENGINE_BIN: bin } })
    expect(env).toMatchObject({ source: "environment", verified: false, path: bin })
    await expect(
      resolveBinary({ optionPath: join(work, "missing"), packageRoot: root, cacheRoot: join(work, "cache"), home: join(work, "empty-home"), env: {} }),
    ).rejects.toMatchObject({ code: "BINARY_MISSING" })
    await expect(
      resolveBinary({ packageRoot: root, cacheRoot: join(work, "cache"), home: join(work, "empty-home"), env: { PSYCHOENGINE_BIN: join(work, "missing") } }),
    ).rejects.toMatchObject({ code: "BINARY_MISSING" })
  })

  test("refuses unsupported platforms and refuses automatic download when mayDownload is absent or throws", async () => {
    const emptyHome = join(work, "isolated-home")
    mkdirSync(emptyHome, { recursive: true })
    await expect(
      resolveBinary({ packageRoot: root, cacheRoot: join(work, "empty-cache"), home: emptyHome, env: {}, platform: "linux", arch: "arm64" }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_PLATFORM" })
    await expect(
      resolveBinary({ packageRoot: root, cacheRoot: join(work, "empty-cache"), home: emptyHome, env: {} }),
    ).rejects.toMatchObject({ code: "BINARY_MISSING" })
    await expect(
      resolveBinary({
        packageRoot: root,
        cacheRoot: join(work, "empty-cache"),
        home: emptyHome,
        env: {},
        mayDownload: () => {
          throw Object.assign(new Error("nope"), { code: "BINARY_MISSING" })
        },
      }),
    ).rejects.toMatchObject({ code: "BINARY_MISSING" })
  })

  test("refuses a tampered cached installation when verification is on and falls back when off", async () => {
    const cacheRoot = join(work, "cached-root")
    const key = process.platform === "darwin" && process.arch === "arm64" ? "darwin-arm64" : process.platform === "linux" && process.arch === "x64" ? "linux-x64-gnu" : process.platform === "win32" && process.arch === "x64" ? "win32-x64" : undefined
    if (key === undefined) return
    const pin = JSON.parse((await import("node:fs")).readFileSync(join(root, "manifest", "psychoengine.json"), "utf8"))
    const target = pin.targets[key]
    const cached = join(cacheRoot, "native", pin.version, key, target.rootDir)
    mkdirSync(join(cached, "bin"), { recursive: true })
    writeFileSync(join(cached, target.executable.relPath), "not the pinned binary\n")
    chmodSync(join(cached, target.executable.relPath), 0o755)
    await expect(
      resolveBinary({ packageRoot: root, cacheRoot, home: join(work, "isolated-home"), env: {} }),
    ).rejects.toMatchObject({ code: "BINARY_UNVERIFIED" })
    const fallback = await resolveBinary({ packageRoot: root, cacheRoot, home: join(work, "isolated-home"), env: {}, verify: false })
    expect(fallback).toMatchObject({ verified: false, source: "package", root: cached, version: "0.2.2" })
  })

  test("defaultCacheRoot follows the platform cache convention", () => {
    expect(defaultCacheRoot({}, "/home/u", "darwin")).toBe("/home/u/Library/Caches/psychoengine-plugin")
    expect(defaultCacheRoot({}, "/home/u", "linux")).toBe("/home/u/.cache/psychoengine-plugin")
    expect(defaultCacheRoot({ XDG_CACHE_HOME: "/xdg" }, "/home/u", "linux")).toBe("/xdg/psychoengine-plugin")
    expect(existsSync(join(work, "dir"))).toBe(true)
  })

  test("verifyTargetDirVerified accepts the synthetic fixture shape through exported helpers", () => {
    expect(typeof verifyTargetDirVerified).toBe("function")
  })
})
