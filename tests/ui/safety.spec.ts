import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
// @ts-expect-error Нет @types/node: такой же приём использует playwright.config.ts.
import { readFileSync } from "node:fs";

async function unlock(page: Page) {
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await expect(page.getByRole("heading", { name: "web-01 (прод)" })).toBeVisible();
}

// Задерживаем ответ выдуманного backend: секреты настоящего хранилища не используются.
async function delayReveal(page: Page, command = "reveal_field") {
  await page.evaluate((command) => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> }; releaseReveal?: () => void };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      const value = await invoke(cmd, args);
      if (cmd === command) {
        w.__TAURI_INTERNALS__.invoke = invoke;
        await new Promise<void>((resolve) => { w.releaseReveal = resolve; });
      }
      return value;
    };
  }, command);
}

async function releaseReveal(page: Page) {
  await page.evaluate(() => (window as unknown as { releaseReveal?: () => void }).releaseReveal?.());
}

async function emulateTauriWindow(page: Page) {
  const { permissions } = JSON.parse(readFileSync("src-tauri/capabilities/default.json", "utf8"));
  await page.evaluate((permissions: string[]) => {
    const w = window as unknown as {
      isTauri: boolean;
      closedByCommand: boolean;
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: string } };
        invoke: (cmd: string, args?: unknown) => Promise<unknown>;
      };
    };
    w.isTauri = true;
    w.__TAURI_INTERNALS__.metadata = { currentWindow: { label: "main" } };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "plugin:window|close" || cmd === "plugin:window|destroy") {
        const permission = cmd.endsWith("destroy") ? "core:window:allow-destroy" : "core:window:allow-close";
        if (!permissions.includes(permission)) throw new Error(`Нет разрешения ${permission}`);
        w.closedByCommand = true;
        return null;
      }
      return invoke(cmd, args);
    };
  }, permissions);
}

test("показанные секреты забываются при переходе в настройки", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Показать password" }).click();
  await expect(page.getByText("q7#Lm2vX9pTe")).toBeVisible();
  const revealedKeys = () => page.evaluate(async () => {
    const path = performance.getEntriesByType("resource").find(({ name }) => /\/src\/lib\/vault\.svelte(?:\.ts)?(?:\?|$)/.test(name))?.name;
    if (!path) throw new Error("Модуль состояния записей не загружен");
    const { vault } = await import(path);
    return Object.keys(vault.revealed);
  });
  expect(await revealedKeys()).toHaveLength(1);
  await page.getByRole("button", { name: "Настройки" }).click();
  expect(await revealedKeys()).toEqual([]);
  await page.getByRole("button", { name: "Назад" }).click();
  await expect(page.getByText("q7#Lm2vX9pTe")).toHaveCount(0);
});

test("ответ показа не перезаписывает правку, введённую во время запроса", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Редактировать" }).click();
  await delayReveal(page);
  await page.getByRole("button", { name: "Показать значение" }).click();
  const field = page.getByLabel("Значение поля password");
  await field.fill("new-draft-password");
  await releaseReveal(page);
  await expect(field).toHaveValue("new-draft-password");
});

test("запоздавший показ не возвращает секрет после ухода с главного экрана", async ({ page }) => {
  await unlock(page);
  await delayReveal(page);
  await page.getByRole("button", { name: "Показать password" }).click();
  await page.getByRole("button", { name: "Настройки" }).click();
  await releaseReveal(page);
  await page.getByRole("button", { name: "Назад" }).click();
  await expect(page.getByText("q7#Lm2vX9pTe")).toHaveCount(0);
});

test("отменённая генерация не возвращает пароль в заново открытый диалог", async ({ page }) => {
  await unlock(page);
  await page.keyboard.press("Control+n");
  await page.getByRole("button", { name: "Сервер", exact: true }).click();
  await delayReveal(page, "generate_password");
  await page.getByRole("button", { name: "Сгенерировать пароль" }).click();
  const dialog = page.getByRole("dialog", { name: "Генератор пароля" });
  await dialog.getByRole("button", { name: "Сгенерировать", exact: true }).click();
  await dialog.getByRole("button", { name: "Отмена" }).click();
  await page.getByRole("button", { name: "Сгенерировать пароль" }).click();
  await releaseReveal(page);
  await expect(dialog.getByRole("button", { name: "Использовать" })).toBeDisabled();
});

test("запоздавший показ не заменяет применённый сгенерированный пароль", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Редактировать" }).click();
  await delayReveal(page);
  await page.getByRole("button", { name: "Показать значение" }).click();
  await page.getByRole("button", { name: "Сгенерировать пароль" }).click();
  const dialog = page.getByRole("dialog", { name: "Генератор пароля" });
  await dialog.getByRole("button", { name: "Сгенерировать", exact: true }).click();
  await dialog.getByRole("button", { name: "Использовать" }).click();
  const field = page.getByLabel("Значение поля password");
  const generated = await field.inputValue();
  expect(generated).toHaveLength(20);
  await releaseReveal(page);
  await expect(field).toHaveValue(generated);
  await expect(field).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await page.getByRole("button", { name: "Показать password" }).click();
  await expect(page.getByText(generated, { exact: true })).toBeVisible();
});

test("выход из редактора после подтверждения закрытия имеет разрешение Tauri", async ({ page }) => {
  await unlock(page);
  await emulateTauriWindow(page);
  await page.keyboard.press("Control+n");
  await page.getByLabel("Название").fill("черновик перед закрытием");
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> } };
    return w.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "tauri://close-requested", payload: null });
  });
  await page.getByRole("dialog", { name: "Сохранить изменения?" }).getByRole("button", { name: "Не сохранять" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { closedByCommand?: boolean }).closedByCommand ?? false)).toBe(true);
});

test("чистый редактор закрывается по запросу Tauri", async ({ page }) => {
  await unlock(page);
  await emulateTauriWindow(page);
  await page.getByRole("button", { name: "Редактировать" }).click();
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> } };
    return w.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "tauri://close-requested", payload: null });
  });
  await expect.poll(() => page.evaluate(() => (window as unknown as { closedByCommand?: boolean }).closedByCommand ?? false)).toBe(true);
});
