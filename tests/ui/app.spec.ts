import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// В заглушке верный пароль — «password1», в хранилище пять выдуманных записей.

async function unlock(page: Page) {
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await expect(page.getByRole("heading", { name: "web-01 (прод)" })).toBeVisible();
}

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Записи" });
const mobileNewEntry = (page: Page) => page.locator(".mobile-new-entry");

async function openNewEntry(page: Page, template?: "Сервер") {
  if (!(await mobileNewEntry(page).isVisible())) {
    await sidebar(page).click({ button: "right", position: { x: 1, y: 1 } });
  }
  await page.getByRole("button", { name: "Новая запись", exact: true }).click();
  if (template) await page.getByRole("button", { name: template, exact: true }).click();
}

test.describe("большое демонстрационное хранилище по умолчанию", () => {
  test.use({ smallVault: false });

  test("в vault.md.age есть архив, все иконки и длинный список избранного", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Мастер-пароль").fill("password1");
    await page.getByRole("button", { name: "Разблокировать" }).click();
    await expect(page.getByRole("contentinfo")).toContainText("192 записи");
    const tree = sidebar(page);
    await expect(tree.getByRole("button", { name: "Стенд 8.3.6", exact: false })).toHaveCount(1);
    for (const [title, icon] of [
      [/Wi-Fi дома/, "key-round"],
      [/web-01 \(прод\)/, "server"],
      [/PostgreSQL каталог/, "database"],
      [/админка/, "globe"],
      [/SonarQube/, "shield-keyhole"],
      [/GitHub Actions/, "github"],
      [/GitLab — сборки/, "gitlab"],
      [/Docker registry/, "container"],
      [/Acme — Jira/, "list-checks"],
      [/Steam/, "gamepad-2"],
    ] as const) {
      await expect(tree.getByRole("button", { name: title }).locator("svg")).toHaveAttribute("data-icon", `lucide-${icon}`);
    }
    await page.getByRole("button", { name: "Избранное", exact: true }).click();
    const favorites = page.getByRole("main").getByRole("list").getByRole("button");
    expect(await favorites.count()).toBeGreaterThan(10);
  });
});

test("редактор предупреждает при смене шаблона и закрытии вкладки", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page, "Сервер");
  await page.getByLabel("Значение поля ssh").fill("typed");
  await page.getByRole("button", { name: "Сайт", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Сменить шаблон?" })).toBeVisible();
  await page.getByRole("dialog", { name: "Сменить шаблон?" }).getByRole("button", { name: "Отмена" }).click();
  await expect(page.getByLabel("Значение поля ssh")).toHaveValue("typed");
  expect(await page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })).toBe(true);
});

test("шаблон почты сохраняет логин и скрытый пароль", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page);
  await page.getByRole("button", { name: "Почта", exact: true }).click();
  await page.getByLabel("Название").fill("Резервный ящик");
  await page.getByLabel("Значение поля login").fill("backup@example.test");
  const password = page.getByLabel("Значение поля password");
  await expect(password).toHaveAttribute("type", "password");
  await password.fill("test-password");
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  const saved = sidebar(page).getByRole("button", { name: "Резервный ящик" });
  await expect(saved.locator("svg")).toHaveAttribute("data-icon", "lucide-mail");
});

test("выход с правками позволяет остаться или отказаться от них", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page);
  await page.getByLabel("Название").fill("черновик");
  await page.getByRole("button", { name: "Отмена" }).click();
  const dialog = page.getByRole("dialog", { name: "Сохранить изменения?" });
  await dialog.getByRole("button", { name: "Отмена" }).click();
  await expect(page.getByLabel("Название")).toHaveValue("черновик");
  await page.getByRole("button", { name: "Назад" }).click();
  await dialog.getByRole("button", { name: "Не сохранять" }).click();
  await expect(page.getByRole("heading", { name: "Новая запись" })).toHaveCount(0);
});

test("в генераторе можно посмотреть пароль перед применением", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page, "Сервер");
  const field = page.getByLabel("Значение поля password");
  await field.fill("draft");
  await page.getByRole("button", { name: "Сгенерировать пароль" }).click();
  const dialog = page.getByRole("dialog", { name: "Генератор пароля" });
  await dialog.getByRole("button", { name: "Сгенерировать", exact: true }).click();
  const preview = dialog.getByLabel("Новый пароль");
  await expect(preview).toHaveAttribute("readonly", "");
  const generated = await preview.inputValue();
  expect(generated).toHaveLength(20);
  await expect(field).toHaveValue("draft");
  await expect(dialog.getByRole("button", { name: "Показать пароль" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Использовать" }).click();
  await expect(field).toHaveValue(generated);
});

for (const width of [1280, 390]) {
  test(`генератор переносит длинный пароль по символам без скролла при ширине ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await page.getByLabel("Мастер-пароль").fill("password1");
    await page.getByRole("button", { name: "Разблокировать" }).click();
    await openNewEntry(page, "Сервер");
    await page.getByRole("button", { name: "Сгенерировать пароль" }).click();
    const dialog = page.getByRole("dialog", { name: "Генератор пароля" });
    await dialog.getByLabel("Длина").fill("128");
    await dialog.getByRole("button", { name: "Сгенерировать", exact: true }).click();
    const preview = dialog.getByLabel("Новый пароль");
    await expect(preview).toBeVisible();
    const fits = await preview.evaluate((el) => ({
      wrapsByCharacter: getComputedStyle(el).wordBreak === "break-all",
      fontSize: getComputedStyle(el).fontSize,
      fits: el.scrollWidth <= el.clientWidth,
      vertical: el.scrollHeight <= el.clientHeight,
      fullWidth: el.getBoundingClientRect().width >= el.closest("dialog")!.getBoundingClientRect().width * 0.65,
    }));
    expect(fits).toEqual({ wrapsByCharacter: true, fontSize: "15px", fits: true, vertical: true, fullWidth: true });
    await expect(preview).toHaveValue(/^.{128}$/);
  });
}

test("генератор применяет выбранные наборы только по кнопке Использовать", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page, "Сервер");
  const field = page.getByLabel("Значение поля password");
  await field.fill("draft");
  await page.getByRole("button", { name: "Сгенерировать пароль" }).click();
  await expect(field).toHaveValue("draft");
  await page.getByRole("dialog", { name: "Генератор пароля" }).getByRole("button", { name: "Отмена" }).click();
  await expect(field).toHaveValue("draft");
  await page.getByRole("button", { name: "Сгенерировать пароль" }).click();
  const dialog = page.getByRole("dialog", { name: "Генератор пароля" });
  await dialog.getByLabel("Прописные").uncheck();
  await dialog.getByLabel("Цифры").uncheck();
  await dialog.getByLabel("Символы").uncheck();
  await dialog.getByLabel("Длина").fill("12");
  await dialog.getByRole("button", { name: "Сгенерировать", exact: true }).click();
  await dialog.getByRole("button", { name: "Использовать" }).click();
  await expect(field).toHaveValue(/^[a-z]{12}$/);
});

test("настройки показывают срок показа и последнюю копию", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Настройки" }).click();
  await expect(page.getByRole("group", { name: "Скрывать секреты через" }).getByRole("button", { name: "30 с" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Файл и копии" }).click();
  await expect(page.getByText(/Последняя копия.*12 окт/)).toBeVisible();
  await page.getByRole("switch", { name: "Копия перед каждой записью" }).click();
  await expect(page.getByText("Создание копий выключено")).toBeVisible();
});

for (const [mode, expected] of [["empty", "Копий пока нет"], ["error", "Не удалось прочитать копии"]] as const) {
  test(`состояние копий: ${mode}`, async ({ page }) => {
    await page.goto(`/?backups=${mode}`);
    await page.getByLabel("Мастер-пароль").fill("password1");
    await page.getByRole("button", { name: "Разблокировать" }).click();
    await page.getByRole("button", { name: "Настройки" }).click();
    await page.getByRole("button", { name: "Файл и копии" }).click();
    await expect(page.getByText(expected)).toBeVisible();
  });
}

test("показанный секрет скрывается по таймеру", async ({ page }) => {
  await page.clock.install();
  await unlock(page);
  await page.getByRole("button", { name: "Показать password" }).click();
  await expect(page.getByText("q7#Lm2vX9pTe")).toBeVisible();
  await page.clock.fastForward(30_000);
  await expect(page.getByText("q7#Lm2vX9pTe")).toHaveCount(0);
});

test("редактор скрывает показанный секрет и сохраняет введённую правку", async ({ page }) => {
  await page.clock.install();
  await unlock(page);
  await page.getByRole("button", { name: "Редактировать" }).click();
  const field = page.getByLabel("Значение поля password");
  await page.getByRole("button", { name: "Показать значение" }).click();
  await expect(field).toHaveValue("q7#Lm2vX9pTe");
  await page.clock.fastForward(30_000);
  await expect(field).toHaveValue("");
  await page.getByRole("button", { name: "Показать значение" }).click();
  await field.fill("changed");
  await page.clock.fastForward(30_000);
  await expect(field).toHaveValue("changed");
  await expect(field).toHaveAttribute("type", "password");
});

test("таймер сохраняет многострочную правку после скрытия", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await page.getByRole("button", { name: /work\.md\.age/ }).click();
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await sidebar(page).getByRole("button", { name: /deploy-ключ/ }).click();
  await page.getByRole("button", { name: "Редактировать" }).click();
  await page.getByRole("button", { name: "Показать значение" }).click();
  const field = page.getByLabel("Значение поля private_key");
  await field.fill("line one\nline two");
  await page.clock.fastForward(30_000);
  await expect(field).toHaveAttribute("readonly", "");
  await page.getByRole("button", { name: "Показать значение" }).click();
  await expect(field).toHaveValue("line one\nline two");
});

test("прежний секрет в копии скрывается по таймеру", async ({ page }) => {
  await page.clock.install();
  await unlock(page);
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Файл и копии" }).click();
  await page.getByRole("button", { name: "Открыть резервные копии" }).click();
  const web01 = page.locator(".change", { hasText: "web-01 (прод)" });
  await web01.getByRole("button", { name: "Показать прежний password" }).click();
  await expect(web01.getByLabel("Прежнее значение password")).toContainText("Old#Pass-2025");
  await page.clock.fastForward(30_000);
  await expect(web01.getByLabel("Прежнее значение password")).toContainText("••••••••");
});

test("поле мастер-пароля снова маскируется по таймеру", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  const password = page.getByLabel("Мастер-пароль");
  await password.fill("password1");
  await page.getByRole("button", { name: "Показать пароль" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.clock.fastForward(30_000);
  await expect(password).toHaveAttribute("type", "password");
  await expect(password).toHaveValue("password1");
});

test("ошибка сохранения оставляет черновик в редакторе", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page, "Сервер");
  await page.getByLabel("Название").fill("ошибка записи");
  await page.getByLabel("Значение поля password").fill("draft-secret");
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  await expect(page.getByRole("alert")).toContainText("Не удалось записать файл");
  await expect(page.getByLabel("Значение поля password")).toHaveValue("draft-secret");
  await expect(page.getByRole("heading", { name: "Новая запись" })).toBeVisible();
});

test("генератор показывает ошибку без выбранных наборов", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page, "Сервер");
  await page.getByRole("button", { name: "Сгенерировать пароль" }).click();
  const dialog = page.getByRole("dialog", { name: "Генератор пароля" });
  for (const name of ["Строчные", "Прописные", "Цифры", "Символы"]) await dialog.getByLabel(name).uncheck();
  await dialog.getByRole("button", { name: "Сгенерировать", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Выберите хотя бы один набор символов");
  await expect(page.getByLabel("Значение поля password")).toHaveValue("");
});

test("язык интерфейса переключается, сохраняется после перезагрузки и возвращается на русский", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Внешний вид" }).click();
  await expect(page.getByRole("group", { name: "Язык интерфейса" }).getByRole("button", { name: "Русский" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("group", { name: "Язык интерфейса" }).getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.getByLabel("Master password").fill("password1");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("navigation", { name: "Entries" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "web-01 (прод)" })).toBeVisible();
  await page.getByRole("button", { name: "Copy ssh" }).click();
  await expect(page.getByRole("status")).toContainText("ssh command copied");
  await page.getByRole("button", { name: "Delete entry" }).click();
  await expect(page.getByRole("dialog", { name: /Delete entry/ })).toBeVisible();
  await page.getByRole("dialog", { name: /Delete entry/ }).getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Appearance" }).click();
  await expect(page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark" })).toBeVisible();
  await page.getByRole("button", { name: "File and backups" }).click();
  await page.getByRole("button", { name: "Rename…" }).click();
  await expect(page.getByRole("dialog", { name: "Rename vault" })).toBeVisible();
  await page.getByRole("dialog", { name: "Rename vault" }).getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Open backups" }).click();
  await expect(page.getByRole("heading", { name: "Backups" })).toBeVisible();
  await expect(page.locator(".date").first()).toContainText("Oct");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Appearance" }).click();
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "Русский" }).click();
  await expect(page.getByRole("heading", { name: "Внешний вид" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
});

test("неверный пароль показывает паузу перед следующей попыткой", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("не тот");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await expect(page.getByRole("alert")).toContainText("Неверный мастер-пароль");
  await expect(page.getByRole("alert")).toContainText("Следующая попытка через");
  await expect(page.getByRole("button", { name: "Разблокировать" })).toBeDisabled();
});

test("секрет скрыт, пока его не показали", async ({ page }) => {
  await unlock(page);
  await expect(page.getByText("q7#Lm2vX9pTe")).toHaveCount(0);
  await page.getByRole("button", { name: "Показать password" }).click();
  await expect(page.getByText("q7#Lm2vX9pTe")).toBeVisible();
  await page.getByRole("button", { name: "Скрыть password" }).click();
  await expect(page.getByText("q7#Lm2vX9pTe")).toHaveCount(0);
});

test("копирование ssh сообщает о команде и очистке буфера", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Скопировать ssh" }).click();
  await expect(page.getByRole("status")).toContainText("Скопирована команда ssh");
  await expect(page.getByRole("status")).toContainText("буфер очистится через 30 с");
});

test("поиск и фильтр по тегу сужают список", async ({ page }) => {
  await unlock(page);
  await page.getByRole("searchbox", { name: "Поиск" }).fill("почта");
  await expect(sidebar(page).getByRole("button", { name: /почта/ })).toBeVisible();
  await expect(sidebar(page).getByRole("button", { name: /web-01/ })).toHaveCount(0);
  await expect(page.getByText("1 из 5 записей")).toBeVisible();

  await page.getByRole("searchbox", { name: "Поиск" }).fill("");
  await page.getByRole("button", { name: "[dev] 1" }).click();
  await expect(page.getByText("1 из 5 записей")).toBeVisible();
});

test("раздел сворачивается и разворачивается", async ({ page }) => {
  await unlock(page);
  const server = sidebar(page).getByRole("button", { name: "server", exact: true });
  // Первый щелчок выбирает раздел, второй сворачивает, третий раскрывает.
  await server.click();
  await expect(server).toHaveAttribute("aria-expanded", "true");
  await server.click();
  await expect(server).toHaveAttribute("aria-expanded", "false");
  await expect(sidebar(page).getByRole("button", { name: /web-02/ })).toHaveCount(0);
  await server.click();
  await expect(sidebar(page).getByRole("button", { name: /web-02/ })).toBeVisible();
  // Стрелка у раздела сворачивает сразу.
  await server.locator(".chevron").click();
  await expect(server).toHaveAttribute("aria-expanded", "false");

  // Все разделы разом.
  await page.getByRole("button", { name: "Все записи", exact: true }).click();
  for (const name of ["work", "my"]) {
    await expect(sidebar(page).getByRole("button", { name, exact: true })).toHaveAttribute("aria-expanded", "false");
  }
  await expect(sidebar(page).getByRole("button", { name: /почта/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Все записи", exact: true }).click();
  await expect(sidebar(page).getByRole("button", { name: /почта/ })).toBeVisible();
  await expect(server).toHaveAttribute("aria-expanded", "true");
});

test("щелчок по разделу показывает все его записи без подразделов", async ({ page }) => {
  await unlock(page);
  await sidebar(page).getByRole("button", { name: "server", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "server" })).toBeVisible();
  await expect(page.getByText(/в разделе/)).toHaveCount(0);
  for (const title of ["web-01 (прод)", "web-02 (тест)", "БД каталога"]) {
    await expect(page.getByRole("region", { name: title })).toBeVisible();
  }
  await expect(page.getByRole("region", { name: "example.test" })).toHaveCount(0);

  // Курсор идёт по названиям записей раздела и их полям.
  await page.keyboard.press("Enter");
  await expect(page.locator(".title.cursor")).toHaveText("web-01 (прод)");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".field.cursor")).toContainText("deploy@203.0.113.10");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  await expect(page.locator(".field.cursor")).toContainText("deploy@198.51.100.24");
  await page.keyboard.press("Control+c");
  await expect(page.getByRole("status")).toContainText("Скопирована команда ssh");

  await page.getByRole("region", { name: "web-02 (тест)" }).getByRole("button", { name: "web-02 (тест)" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "web-02 (тест)" })).toBeVisible();

  // В разделе только подразделы: по ним тоже ходят стрелки, Enter или → открывает.
  await sidebar(page).getByRole("button", { name: "work", exact: true }).click();
  await expect(page.getByText("Прямо в этом разделе записей нет, только подразделы")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sub.cursor")).toContainText("server");
  await expect(page.locator(".sub.cursor")).toContainText("3 записи");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".sub.cursor")).toContainText("site");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "site" })).toBeVisible();
  await expect(page.locator(".title.cursor")).toHaveText("example.test");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("heading", { level: 1, name: "example.test" })).toBeVisible();
  await expect(page.locator(".field.cursor")).toContainText("https://example.test/");
});

test("стрелки ходят по списку и полям, Ctrl+C копирует поле под курсором", async ({ page }) => {
  await unlock(page);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("heading", { name: "web-02 (тест)" })).toBeVisible();

  await page.keyboard.press("ArrowRight");
  const cursor = page.locator(".field.cursor");
  await expect(cursor).toContainText("ssh");
  await page.keyboard.press("ArrowDown");
  await expect(cursor).toContainText("password");
  await page.keyboard.press(" ");
  await expect(page.getByText("Zk4!rW8nYb1s")).toBeVisible();
  await page.keyboard.press("Control+c");
  await expect(page.getByRole("status")).toContainText("Секрет скопирован");

  await page.keyboard.press("ArrowLeft");
  await expect(cursor).toHaveCount(0);
  await page.keyboard.press("ArrowLeft");
  const server = sidebar(page).getByRole("button", { name: "server", exact: true });
  await expect(server).toContainClass("on");
  await page.keyboard.press("ArrowLeft");
  await expect(server).toHaveAttribute("aria-expanded", "false");
  // → на разделе раскрывает его и переводит курсор в его список справа.
  await page.keyboard.press("ArrowRight");
  await expect(server).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".title.cursor")).toHaveText("web-01 (прод)");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".field.cursor")).toContainText("deploy@203.0.113.10");
  await page.keyboard.press("ArrowLeft");

  // С первой строки ↑ уходит в поиск, ↓ из поиска — обратно в список.
  // Первая строка — избранное.
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("searchbox", { name: "Поиск" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("searchbox", { name: "Поиск" })).not.toBeFocused();
  const favorites = page.getByRole("navigation", { name: "Избранное" });
  await expect(favorites.getByRole("button", { name: "Избранное", exact: true })).toContainClass("on");
});

test("ширина списка слева меняется и запоминается", async ({ page }) => {
  await unlock(page);
  const aside = page.locator("aside");
  const resizer = page.getByRole("separator", { name: "Ширина списка записей" });
  expect((await aside.boundingBox())!.width).toBe(320);

  // Мышью: край на 100 пикселей правее.
  const box = (await resizer.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 100, box.y + 200, { steps: 6 });
  await page.mouse.up();
  expect((await aside.boundingBox())!.width).toBe(420);

  // Ширина сохраняется: после настроек панель такая же.
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Назад" }).click();
  expect((await aside.boundingBox())!.width).toBe(420);

  // С клавиатуры: ← уже на 16, стрелки не уходят в список записей.
  await resizer.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(resizer).toHaveAttribute("aria-valuenow", "404");
  await expect(page.getByRole("heading", { name: "web-01 (прод)" })).toBeVisible();
  // Уже самой узкой не бывает.
  await page.keyboard.press("Home");
  await expect(resizer).toHaveAttribute("aria-valuenow", "220");

  await resizer.dblclick();
  await expect(resizer).toHaveAttribute("aria-valuenow", "320");
});

test("стрелки доходят до «Все записи» между избранным и разделами", async ({ page }) => {
  await unlock(page);
  const work = sidebar(page).getByRole("button", { name: "work", exact: true });
  const folders = sidebar(page).getByRole("button", { name: "Все записи", exact: true });

  // Home — заголовок избранного, через три строки — «Все записи».
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(folders).toContainClass("on");
  await expect(work).not.toContainClass("on");

  await page.keyboard.press("ArrowLeft");
  await expect(folders).toHaveAttribute("aria-expanded", "false");
  await expect(work).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ArrowRight");
  await expect(folders).toHaveAttribute("aria-expanded", "true");
  await expect(work).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Enter");
  await expect(folders).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Enter");
  await expect(folders).toHaveAttribute("aria-expanded", "true");

  // ↓ — к первому разделу, ↑ — обратно на кнопку и дальше в избранное.
  await page.keyboard.press("ArrowDown");
  await expect(work).toContainClass("on");
  await page.keyboard.press("ArrowUp");
  await expect(folders).toContainClass("on");
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("navigation", { name: "Избранное" }).getByRole("button", { name: /почта/ })).toContainClass(
    "on",
  );
});

test("стрелки ходят по избранному и раскрывают длинный список", async ({ page }) => {
  await unlock(page);
  const favorites = page.getByRole("navigation", { name: "Избранное" });
  for (const title of [/web-02/, /БД каталога/, /example\.test/]) {
    await sidebar(page).getByRole("button", { name: title }).click();
    await page.getByRole("button", { name: "Добавить в избранное" }).click();
  }
  await openNewEntry(page);
  await page.getByLabel("Название").fill("шестая");
  await page.getByLabel("Раздел").fill("my");
  await page.getByRole("button", { name: "В избранном" }).click();
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  await expect(page.getByRole("status")).toContainText("Запись добавлена");

  // Home — на заголовок избранного, → открывает панель справа и раскрывает список слева.
  await page.keyboard.press("Home");
  const head = favorites.getByRole("button", { name: "Избранное", exact: true });
  await expect(head).toContainClass("on");
  await page.keyboard.press("ArrowRight");
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Избранное" })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowLeft");

  // ↓ идёт по избранному, курсор подсвечен только там, а не в разделе.
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("heading", { name: "web-01 (прод)" })).toBeVisible();
  await expect(favorites.getByRole("button", { name: /web-01/ })).toContainClass("on");
  await expect(sidebar(page).getByRole("button", { name: /web-01/ })).not.toContainClass("on");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("heading", { name: "шестая" })).toBeVisible();
  await expect(favorites.getByRole("button", { name: /шестая/ })).toContainClass("on");

  // ← из избранного — к заголовку, следующая ↓ после избранного — в разделы.
  await page.keyboard.press("ArrowLeft");
  await expect(head).toContainClass("on");
  // End — на последнюю запись разделов: курсор уходит из избранного.
  await page.keyboard.press("End");
  await expect(sidebar(page).locator(".entry.on")).toHaveCount(1);
  await expect(favorites.locator(".on")).toHaveCount(0);

  // Свёрнутое избранное: после пятой записи ↓ уходит к «Все записи», шестая пропускается.
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowLeft");
  await expect(head).toHaveAttribute("aria-expanded", "false");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
  await expect(favorites.locator(".entry.on")).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await expect(sidebar(page).getByRole("button", { name: "Все записи", exact: true })).toContainClass("on");
  await expect(favorites.getByRole("button", { name: /шестая/ })).not.toContainClass("on");

  // Шестая, выбранная мышью: ↑ ведёт на пятую, ↓ — к «Все записи».
  await favorites.getByRole("button", { name: /шестая/ }).click();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("heading", { name: "почта" })).toBeVisible();
  await favorites.getByRole("button", { name: /шестая/ }).click();
  await page.keyboard.press("ArrowDown");
  await expect(sidebar(page).getByRole("button", { name: "Все записи", exact: true })).toContainClass("on");
});

test("избранное стоит на месте, пока прокручивается список", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await unlock(page);
  const favorites = page.getByRole("navigation", { name: "Избранное" });
  const top = (await favorites.boundingBox())!.y;
  await page.locator("aside .list").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(sidebar(page).getByRole("button", { name: "work", exact: true })).not.toBeInViewport();
  expect((await favorites.boundingBox())!.y).toBe(top);
  await expect(favorites).toBeInViewport();
});

test("«Все записи» занимает строку над разделами и остаётся при прокрутке", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await unlock(page);
  const folders = page.getByRole("button", { name: "Все записи", exact: true });
  const list = page.locator("aside .list");
  const work = sidebar(page).getByRole("button", { name: "work", exact: true });
  const header = (await folders.boundingBox())!;
  expect((await work.boundingBox())!.y).toBeGreaterThanOrEqual(header.y + header.height);

  const y = (await folders.boundingBox())!.y;
  await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(work).not.toBeInViewport();
  expect((await folders.boundingBox())!.y).toBe(y);
  await expect(folders).toBeInViewport();
  await folders.click();
  await expect(folders).toHaveAttribute("aria-expanded", "false");
});

test("у подписи избранной записи есть отступ от правого края", async ({ page }) => {
  await unlock(page);
  const entry = page.locator(".favorites .entry").first();
  const hint = (await entry.locator(".hint").boundingBox())!;
  const box = (await entry.boundingBox())!;
  expect(box.x + box.width - hint.x - hint.width).toBeCloseTo(16, 0);
});

test("новая запись подставляет выбранный раздел и сохраняется", async ({ page }) => {
  await unlock(page);
  await sidebar(page).getByRole("button", { name: "site", exact: true }).click();
  await openNewEntry(page, "Сервер");
  await expect(page.getByLabel("Раздел")).toHaveValue("work / site");

  await page.getByLabel("Название").fill("gamma");
  await page.getByLabel("Значение поля ssh").fill("deploy@192.0.2.1");
  await page.getByRole("button", { name: "Сгенерировать пароль" }).click();
  const generator = page.getByRole("dialog", { name: "Генератор пароля" });
  await generator.getByRole("button", { name: "Сгенерировать", exact: true }).click();
  await generator.getByRole("button", { name: "Использовать" }).click();
  await page.getByRole("button", { name: "Сохранить запись" }).click();

  await expect(page.getByRole("status")).toContainText("Запись добавлена");
  await expect(page.getByRole("heading", { name: "gamma" })).toBeVisible();
  const crumb = page.getByRole("navigation", { name: "Путь" });
  await expect(crumb).toHaveText("work / site");
  await expect(sidebar(page).getByRole("button", { name: "site", exact: true })).toHaveCount(1);
  // Щелчок по части пути открывает этот раздел.
  await crumb.getByRole("button", { name: "work" }).click();
  await expect(page.getByRole("heading", { name: "work" })).toBeVisible();
});

test("иконка берётся из названия или сохранённого шаблона, смена шаблона сохраняет поля", async ({ page }) => {
  await unlock(page);
  await expect(sidebar(page).getByRole("button", { name: /web-02/ }).locator("svg")).toHaveAttribute("data-icon", "lucide-key-round");
  await openNewEntry(page);
  await expect(page.locator('label[for="title"] svg')).toHaveCount(0);
  await page.getByRole("button", { name: "Сайт", exact: true }).click();
  await page.getByLabel("Название").fill("GitHub Actions");
  await page.getByLabel("Значение поля url").fill("https://example.test");
  await page.getByRole("button", { name: "В избранном", exact: true }).click();
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  const favorite = page.getByRole("navigation", { name: "Избранное" });
  for (const list of [sidebar(page), favorite]) {
    await expect(list.getByRole("button", { name: /GitHub Actions/ }).locator("svg")).toHaveAttribute("data-icon", "lucide-github");
  }
  await page.getByRole("button", { name: "Редактировать", exact: true }).click();
  await expect(page.getByRole("button", { name: "Сайт", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Токен", exact: true }).click();
  await expect(page.getByLabel("Значение поля url")).toHaveValue("https://example.test");
  await page.getByLabel("Название").fill("Токен сборки");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(sidebar(page).getByRole("button", { name: /Токен сборки/ }).locator("svg")).toHaveAttribute("data-icon", "lucide-shield-keyhole");
});

test("контекстное создание ставит запись после нажатой строки или первой в папке", async ({ page }) => {
  await unlock(page);
  const tree = sidebar(page);
  const addUnder = async (target: ReturnType<Page["getByRole"]>, title: string) => {
    await target.click({ button: "right" });
    await page.getByRole("button", { name: "Новая запись", exact: true }).click();
    await page.getByLabel("Название").fill(title);
    await page.getByRole("button", { name: "Сохранить запись" }).click();
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  };
  await addUnder(tree.getByRole("button", { name: /web-01/ }), "после первой");
  const folder = tree.getByRole("button", { name: "server", exact: true });
  await folder.locator(".chevron").click();
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  await addUnder(folder, "в начале");
  await expect(tree.getByRole("button", { name: /в начале|web-01|после первой|web-02/ })).toHaveText([
    /в начале/, /web-01/, /после первой/, /web-02/,
  ]);
});

test("новая запись сохраняется в исходном разделе со слешем в названии", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.evaluate(async () => {
    const module = "/src/lib/api.ts";
    const { api } = await import(module);
    await api.addEntry({ path: ["CI/CD"], title: "Существующая", tags: [], favorite: false, fields: [] });
  });
  await page.getByRole("button", { name: "Назад", exact: true }).click();
  const section = sidebar(page).getByRole("button", { name: "CI/CD", exact: true });
  await section.click({ button: "right" });
  await page.getByRole("button", { name: "Новая запись", exact: true }).click();
  await expect(page.getByLabel("Раздел")).toHaveValue("CI/CD");
  await page.getByLabel("Название").fill("Новая в CI/CD");
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  const crumb = page.getByRole("navigation", { name: "Путь" });
  await expect(crumb.getByRole("button", { name: "CI/CD", exact: true })).toBeVisible();
  await expect(section).toHaveCount(1);
});

test("в редакторе под тегами подсказываются существующие", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page);
  const tags = page.getByLabel("Теги");
  const hints = page.locator(".tag-hints button");
  await expect(hints).toHaveText(["prod", "dev", "work"]);

  // Набранный кусок сужает список, щелчок дописывает тег целиком.
  await tags.fill("pr");
  await expect(hints).toHaveText(["prod"]);
  await hints.first().click();
  await expect(tags).toHaveValue("prod, ");
  await expect(tags).toBeFocused();
  await expect(hints).toHaveText(["dev", "work"]);

  await hints.filter({ hasText: "work" }).click();
  await expect(tags).toHaveValue("prod, work, ");
  await expect(hints).toHaveText(["dev"]);
});

test("клавиатура открывает короткую папку избранного и выбирает запись в списке", async ({ page }) => {
  await unlock(page);
  const head = page.getByRole("button", { name: "Избранное", exact: true });
  await page.keyboard.press("Home");
  await expect(head).toContainClass("on");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("heading", { name: "Избранное" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "почта", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Избранное" })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("heading", { name: "web-01 (прод)" })).toBeVisible();
});

test("избранное открывается справа как папка и возвращает к списку после записи", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Избранное", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Избранное" })).toBeVisible();
  await expect(sidebar(page)).toBeVisible();
  const favorites = page.getByRole("main").getByRole("list");
  await expect(favorites.getByRole("button")).toHaveText([/web-01 .*work \/ server/, /почта.*my/]);
  await favorites.getByRole("button", { name: /почта/ }).click();
  await expect(page.getByRole("heading", { name: "почта" })).toBeVisible();
  await page.getByRole("button", { name: "Назад к избранному" }).click();
  await expect(favorites.getByRole("button")).toHaveCount(2);
  await sidebar(page).getByRole("button", { name: "work", exact: true }).click();
  await expect(page.getByRole("heading", { name: "work", exact: true })).toBeVisible();
});

test("на телефоне кнопка «Назад» возвращает из записи к избранному, затем к дереву", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await page.getByRole("button", { name: "Избранное", exact: true }).click();
  await page.getByRole("main").getByRole("button", { name: /почта/ }).click();
  await expect(page.getByRole("heading", { name: "почта" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Избранное" })).toBeVisible();
  await page.goBack();
  await expect(sidebar(page)).toBeVisible();
});

test("избранные записи показываются над разделами", async ({ page }) => {
  await unlock(page);
  const favorites = page.getByRole("navigation", { name: "Избранное" });
  const buttons = favorites.locator(".fav-scroll").getByRole("button");
  await expect(buttons).toHaveText([/web-01/, /почта/]);

  await favorites.getByRole("button", { name: /почта/ }).click();
  await expect(page.getByRole("heading", { name: "почта" })).toBeVisible();

  // Звёздочка в карточке убирает запись из избранного и добавляет обратно.
  await page.getByRole("button", { name: "Убрать из избранного" }).click();
  await expect(buttons).toHaveText([/web-01/]);
  await page.getByRole("button", { name: "Добавить в избранное" }).click();
  await expect(buttons).toHaveText([/web-01/, /почта/]);

  // В виде Markdown видна строка признака.
  await page.getByRole("tab", { name: "Markdown" }).click();
  await expect(page.getByText("favorite:")).toBeVisible();

  // Во время поиска избранное спрятано: найденное и так в списке.
  await page.getByRole("searchbox", { name: "Поиск" }).fill("web");
  await expect(favorites).toHaveCount(0);
});

test("длинное избранное прокручивается: видно 5 строк, раскрытое — 10", async ({ page }) => {
  await unlock(page);
  const favorites = page.getByRole("navigation", { name: "Избранное" });
  for (const title of [/web-02/, /БД каталога/, /example\.test/]) {
    await sidebar(page).getByRole("button", { name: title }).click();
    await page.getByRole("button", { name: "Добавить в избранное" }).click();
  }
  // Пять избранных: стрелки у заголовка нет.
  await expect(favorites.locator(".favorite-toggle")).toHaveCount(0);

  for (let i = 1; i <= 7; i++) {
    await openNewEntry(page);
    await page.getByLabel("Название").fill(`новая-${i}`);
    await page.getByRole("button", { name: "В избранном" }).click();
    await page.getByRole("button", { name: "Сохранить запись" }).click();
    await expect(page.getByRole("status")).toContainText("Запись добавлена");
  }

  // Двенадцать избранных, все в списке; в заголовке нет счётчика.
  const head = favorites.getByRole("button", { name: "Избранное", exact: true });
  await expect(head).toHaveAttribute("aria-expanded", "false");
  const box = favorites.locator(".fav-scroll");
  await expect(box.getByRole("button")).toHaveCount(12);
  const rowHeight = (await box.getByRole("button").first().boundingBox())!.height;
  expect((await box.boundingBox())!.height).toBe(rowHeight * 5);

  // Дальние записи — через прокрутку области избранного.
  const last = box.getByRole("button", { name: /новая-7/ });
  await expect(last).not.toBeInViewport();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();

  await head.locator(".favorite-toggle").click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  expect((await box.boundingBox())!.height).toBe(rowHeight * 10);
  await head.locator(".favorite-toggle").click();
  expect((await box.boundingBox())!.height).toBe(rowHeight * 5);
});

test("избранное переставляется перетаскиванием и Alt+стрелками", async ({ page }) => {
  await unlock(page);
  const favorites = page.getByRole("navigation", { name: "Избранное" });
  const rows = favorites.locator(".fav-scroll").getByRole("button");
  await expect(rows).toHaveText([/web-01/, /почта/]);

  // «почта» — на верхнюю половину «web-01».
  const from = (await favorites.getByRole("button", { name: /почта/ }).boundingBox())!;
  const to = (await favorites.getByRole("button", { name: /web-01/ }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 4, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("status")).toContainText("Порядок избранного изменён");
  await expect(rows).toHaveText([/почта/, /web-01/]);

  // Номер места виден в файле.
  await favorites.getByRole("button", { name: /почта/ }).click();
  await page.getByRole("tab", { name: "Markdown" }).click();
  await expect(page.locator("main").getByText("favorite:")).toBeVisible();
  await expect(page.locator("main")).toContainText("favorite: 1");

  // Alt+↓ возвращает её вниз, курсор остаётся на ней.
  await page.keyboard.press("Alt+ArrowDown");
  await expect(rows).toHaveText([/web-01/, /почта/]);
  await expect(favorites.getByRole("button", { name: /почта/ })).toContainClass("on");
  await expect(page.locator("main")).toContainText("favorite: 2");
});

test("в редакторе запись добавляется в избранное", async ({ page }) => {
  await unlock(page);
  await sidebar(page).getByRole("button", { name: /БД каталога/ }).click();
  await page.getByRole("button", { name: "Редактировать" }).click();
  const star = page.getByRole("button", { name: "В избранном" });
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Изменения сохранены");
  await expect(page.getByRole("navigation", { name: "Избранное" }).locator(".fav-scroll").getByRole("button")).toHaveText([
    /web-01/,
    /БД каталога/,
    /почта/,
  ]);
});

test("много тегов не вытесняют список записей", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page);
  await page.getByLabel("Название").fill("много тегов");
  await page.getByLabel("Теги").fill(Array.from({ length: 15 }, (_, i) => `tag-${i + 1}`).join(", "));
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  await expect(page.getByRole("status")).toContainText("Запись добавлена");

  const tags = page.locator("aside .tags");
  const more = page.getByRole("button", { name: /^Все теги \(\d+\)$/ });
  await expect(more).toBeVisible();
  expect((await tags.boundingBox())!.height).toBeLessThanOrEqual(62);
  await expect(sidebar(page).getByRole("button", { name: /web-01/ })).toBeInViewport();

  await more.click();
  expect((await tags.boundingBox())!.height).toBeGreaterThan(62);
  await page.getByRole("button", { name: "Свернуть теги" }).click();
  await expect(more).toBeVisible();
});

test("ключ поля с пробелом сохраняется как набран и так же показывается в карточке", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page);
  await page.getByLabel("Название").fill("API сервис");
  const keys = page.getByLabel("Ключ поля");
  await keys.first().fill("API key");
  await keys.first().blur();
  // В поле остаётся пробел: пользователь видит то, что набрал.
  await expect(keys.first()).toHaveValue("API key");
  await page.getByLabel("Значение поля API key").fill("https://api.example.test");
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  await expect(page.getByRole("heading", { name: "API сервис" })).toBeVisible();
  // В карточке ключ тот же, что набран: пробел остался пробелом.
  await expect(page.getByRole("button", { name: "Скопировать API key" })).toBeVisible();
  await page.getByRole("button", { name: "Редактировать" }).click();
  await expect(page.getByLabel("Ключ поля").first()).toHaveValue("API key");
});

test("в редакторе порядок полей меняется перетаскиванием и Alt+стрелками", async ({ page }) => {
  await unlock(page);
  await sidebar(page).getByRole("button", { name: /БД каталога/ }).click();
  await page.getByRole("button", { name: "Редактировать" }).click();
  const keys = page.getByLabel("Ключ поля");
  await expect(keys).toHaveCount(3); // note редактируется отдельно
  await expect(keys.nth(0)).toHaveValue("port");

  // Alt+↓ в поле ввода переносит поле ниже, фокус остаётся в нём.
  await keys.nth(0).focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(keys.nth(0)).toHaveValue("user");
  await expect(keys.nth(1)).toHaveValue("port");
  await expect(keys.nth(1)).toBeFocused();

  // Перетаскивание за ручку: password — наверх.
  const grip = page.getByRole("button", { name: "Переместить поле password" });
  const top = (await page.getByRole("button", { name: "Переместить поле user" }).boundingBox())!;
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(top.x + top.width / 2, top.y + top.height / 2 - 4, { steps: 8 });
  await page.mouse.up();
  await expect(keys.nth(0)).toHaveValue("password");
  await expect(keys.nth(1)).toHaveValue("user");
  await expect(keys.nth(2)).toHaveValue("port");

  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Изменения сохранены");
  await expect(page.locator("main .key")).toHaveText(["password", "user", "port"]);
});

test("выход из редактора с правками спрашивает подтверждение", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Редактировать" }).click();
  await page.getByLabel("Название").fill("web-01 (новая)");
  await page.keyboard.press("Escape");
  const dialog = page.getByRole("dialog", { name: "Сохранить изменения?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { name: "web-01 (новая)" })).toBeVisible();
});

test("удаление записи спрашивает подтверждение", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Удалить запись" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Удалить «web-01 (прод)»?");
  await dialog.getByRole("button", { name: "Удалить" }).click();
  await expect(page.getByRole("status")).toContainText("удалена");
  await expect(sidebar(page).getByRole("button", { name: /web-01/ })).toHaveCount(0);
});

test("контекстное меню удаляет нажатую запись только после подтверждения", async ({ page }) => {
  await unlock(page);
  const tree = sidebar(page);
  const entry = tree.getByRole("button", { name: /web-02/ });
  const menu = page.getByRole("group", { name: "Меню записей" });
  const remove = menu.getByRole("button", { name: "Удалить", exact: true });
  const dialog = page.getByRole("dialog", { name: "Удалить «web-02 (тест)»?" });
  await entry.click({ button: "right" });
  await expect(menu.getByRole("button").last()).toHaveText("Удалить");
  await remove.click();
  await dialog.getByRole("button", { name: "Отмена" }).click();
  await expect(entry).toBeVisible();
  await entry.click({ button: "right" });
  await remove.click();
  await dialog.getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(entry).toHaveCount(0);
  await expect(tree.getByRole("button", { name: /web-01/ })).toBeVisible();
});

test("подсказка показывает полные названия папки и записи при наведении", async ({ page }) => {
  await unlock(page);
  const tree = sidebar(page);
  const tooltip = page.getByRole("tooltip");
  await tree.getByRole("button", { name: "server", exact: true }).hover();
  await expect(tooltip).toHaveText("server");
  await tree.getByRole("button", { name: /web-01/ }).hover();
  await expect(tooltip).toHaveText("web-01 (прод)");
  await page.getByRole("searchbox", { name: "Поиск" }).hover();
  await expect(tooltip).toHaveCount(0);
});

test("запись перетаскивается в другой раздел", async ({ page }) => {
  await unlock(page);
  const entry = sidebar(page).getByRole("button", { name: /почта/ });
  const target = sidebar(page).getByRole("button", { name: "site", exact: true });
  await entry.dragTo(target);
  await expect(page.getByRole("status")).toContainText("Перемещено");
  await expect(sidebar(page).getByRole("button", { name: "my", exact: true })).toHaveCount(0);
});

test("запись и раздел, перенесённые внутрь раздела, не раздваивают его", async ({ page }) => {
  await unlock(page);
  const work = sidebar(page).getByRole("button", { name: "work", exact: true });
  const box = (await work.boundingBox())!;
  // Запись в work, где своих записей нет, только подразделы.
  await sidebar(page)
    .getByRole("button", { name: /example\.test/ })
    .dragTo(work, { targetPosition: { x: box.width / 2, y: box.height - 4 } });
  await expect(page.getByRole("status")).toContainText("Перемещено");
  await expect(work).toHaveCount(1);

  // В разделе сначала его записи, под ними подразделы. Стрелки идут в том же порядке.
  await work.click();
  const card = page.getByRole("region", { name: "example.test" });
  const subs = page.getByRole("navigation", { name: "Подразделы" });
  expect((await card.boundingBox())!.y).toBeLessThan((await subs.boundingBox())!.y);
  await page.keyboard.press("ArrowRight");
  await expect(card.getByRole("button", { name: "example.test" })).toHaveClass(/cursor/);
  await work.click();

  // Раздел my внутрь work: встаёт последним подразделом, work по-прежнему один.
  const box2 = (await work.boundingBox())!;
  await sidebar(page)
    .getByRole("button", { name: "my", exact: true })
    .dragTo(work, { targetPosition: { x: box2.width / 2, y: box2.height - 4 } });
  await expect(page.getByRole("status").last()).toContainText("Перемещено");
  await expect(work).toHaveCount(1);
  await expect(sidebar(page).getByRole("button", { name: "my", exact: true })).toHaveCount(1);
});

test("запись над разделом верхнего уровня уходит на верхний уровень", async ({ page }) => {
  await unlock(page);
  const entry = sidebar(page).getByRole("button", { name: /почта/ });
  const work = sidebar(page).getByRole("button", { name: "work", exact: true });
  const box = (await work.boundingBox())!;
  await entry.hover();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 10, { steps: 5 });
  await page.mouse.move(box.x + box.width / 2, box.y + 3, { steps: 2 });
  await page.mouse.up();
  await expect(page.getByRole("status")).toContainText("Перемещено");
  // Раздел my опустел и исчез, запись стоит над разделами.
  await expect(sidebar(page).getByRole("button", { name: "my", exact: true })).toHaveCount(0);
  expect((await entry.boundingBox())!.y).toBeLessThan((await work.boundingBox())!.y);
  await expect(page.getByText("Перетащите сюда")).toHaveCount(0);
});

test("пальцем запись перетаскивается после долгого нажатия, а простое движение — прокрутка", async ({ page }) => {
  await unlock(page);
  const entry = sidebar(page).getByRole("button", { name: /почта/ });
  const target = sidebar(page).getByRole("button", { name: "site", exact: true });
  const from = (await entry.boundingBox())!;
  const to = (await target.boundingBox())!;
  const at = (box: { x: number; y: number; width: number; height: number }) => ({
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    bubbles: true,
    clientX: box.x + box.width / 2,
    clientY: box.y + box.height / 2,
  });
  const hint = page.locator("aside.dragging");

  // Сразу повели пальцем — перетаскивание не начинается.
  await entry.dispatchEvent("pointerdown", at(from));
  await entry.dispatchEvent("pointermove", at(to));
  await expect(hint).toHaveCount(0);
  await entry.dispatchEvent("pointerup", at(to));

  // Подержали — тянется.
  await entry.dispatchEvent("pointerdown", at(from));
  await page.waitForTimeout(500);
  await expect(hint).toBeVisible();
  await target.dispatchEvent("pointermove", at(to));
  await target.dispatchEvent("pointerup", at(to));
  await expect(page.getByRole("status")).toContainText("Перемещено");
});

test("горячие клавиши: Ctrl+N открывает новую запись, Esc возвращает", async ({ page }) => {
  await unlock(page);
  await page.keyboard.press("Control+n");
  await expect(page.getByRole("heading", { name: "Новая запись" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "web-01 (прод)" })).toBeVisible();
});

test("горячие клавиши: Ctrl+Shift+E сворачивает и разворачивает все разделы", async ({ page }) => {
  await unlock(page);
  const work = sidebar(page).getByRole("button", { name: "work", exact: true });
  await page.keyboard.press("Control+Shift+e");
  await expect(work).toHaveAttribute("aria-expanded", "false");
  await expect(sidebar(page).getByRole("button", { name: "Все записи", exact: true })).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Control+Shift+e");
  await expect(work).toHaveAttribute("aria-expanded", "true");

  // Работает и из поля поиска, но пока идёт поиск — ничего не делает, как и кнопка.
  const search = page.getByRole("searchbox", { name: "Поиск" });
  await search.fill("web");
  await page.keyboard.press("Control+Shift+e");
  await expect(work).toHaveAttribute("aria-expanded", "true");
  await search.fill("");
  await search.focus();
  await page.keyboard.press("Control+Shift+e");
  await expect(work).toHaveAttribute("aria-expanded", "false");
});

test("хранилище без шифрования создаётся без пароля", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Создать новое хранилище" }).click();
  await page.getByRole("radio", { name: /Без шифрования/ }).click();
  await expect(page.getByLabel("Мастер-пароль")).toHaveCount(0);
  await expect(page.getByText("~/Documents/vault.md", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Создать хранилище" }).click();
  await expect(page.getByRole("banner")).toContainText("без шифрования");
});

test("слабому шифрованию хватает пароля из 4 символов", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Создать новое хранилище" }).click();
  await page.getByRole("radio", { name: /Слабое/ }).click();
  await page.getByLabel("Мастер-пароль").fill("abcd");
  await page.getByLabel("Повторите пароль").fill("abcd");
  await expect(page.getByRole("button", { name: "Создать хранилище" })).toBeEnabled();

  await page.getByRole("radio", { name: /Надёжное/ }).click();
  await expect(page.getByRole("button", { name: "Создать хранилище" })).toBeDisabled();
});

test("в настройках есть все горячие клавиши", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Горячие клавиши" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Горячие клавиши" })).toBeVisible();
  for (const group of ["Главное окно", "Список записей слева", "Запись и список раздела справа", "Редактор записи"]) {
    await expect(page.getByRole("region", { name: group })).toBeVisible();
  }
  const copy = page.getByRole("region", { name: "Запись и список раздела справа" }).locator(".key-row", { hasText: "Скопировать поле" });
  await expect(copy.locator("kbd")).toHaveText(["Ctrl", "C", "Enter"]);
  const favorites = page.getByRole("region", { name: "Список записей слева" }).locator(".key-row", { hasText: "На заголовке «Избранное»" });
  await expect(favorites.locator("kbd")).toHaveText(["→", "Enter", "←"]);
});

test("настройки: защита файла и резервные копии", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Изменить…" }).click();
  const dialog = page.getByRole("dialog", { name: "Защита файла" });
  await expect(dialog.getByLabel("Текущий мастер-пароль")).toBeVisible();
  await dialog.getByRole("button", { name: "Отмена" }).click();

  await page.getByRole("button", { name: "Файл и копии" }).click();
  await expect(page.getByText("backups")).toBeVisible();
  await page.getByRole("button", { name: "Открыть резервные копии" }).click();
  await expect(page.getByRole("heading", { name: "Резервные копии" })).toBeVisible();
  await expect(page.getByText("Что изменится при восстановлении")).toBeVisible();
});

test("в резервной копии видно прежний пароль, запись возвращается отдельно", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Файл и копии" }).click();
  await page.getByRole("button", { name: "Открыть резервные копии" }).click();

  const web01 = page.locator(".change", { hasText: "web-01 (прод)" });
  const password = web01.getByLabel("Прежнее значение password");
  await expect(password).toContainText("••••••••");
  await expect(page.getByText("Old#Pass-2025")).toHaveCount(0);
  await web01.getByRole("button", { name: "Показать прежний password" }).click();
  await expect(password).toContainText("Old#Pass-2025");

  // Обычное поле показывается сразу.
  const db = page.locator(".change", { hasText: "БД каталога" });
  await expect(db.getByLabel("Прежнее значение note")).toContainText("таблицу catalog_tmp пока не трогать");

  await web01.getByRole("button", { name: "Скопировать прежний password" }).click();
  await expect(page.getByRole("status")).toContainText("Скопировано прежнее значение password");

  // «Вернуть запись» меняет только её: изменение «БД каталога» остаётся.
  await web01.getByRole("button", { name: "Вернуть запись" }).click();
  await expect(page.getByRole("status")).toContainText("Запись «web-01 (прод)» восстановлена из копии");
  await expect(web01).toHaveCount(0);
  await expect(db).toBeVisible();

  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Назад" }).click();
  await sidebar(page).getByRole("button", { name: /web-01/ }).click();
  await page.getByRole("button", { name: "Показать password" }).click();
  await expect(page.getByText("Old#Pass-2025")).toBeVisible();
});

test("из копии возвращается удалённая запись", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Файл и копии" }).click();
  await page.getByRole("button", { name: "Открыть резервные копии" }).click();
  await page.getByRole("button", { name: /Перед удалением записи/ }).click();

  const router = page.locator(".change", { hasText: "роутер" });
  await expect(router).toContainText("вернётся");
  await router.getByRole("button", { name: "Вернуть запись" }).click();
  await expect(page.getByRole("status")).toContainText("Запись «роутер» восстановлена из копии");
  await expect(router).toHaveCount(0);
});

// Найдено проверкой: показанный секрет был привязан к номеру поля и переезжал на другое поле.
test("после правки записи показанный пароль снова скрыт", async ({ page }) => {
  await unlock(page);
  await sidebar(page).getByRole("button", { name: /БД каталога/ }).click();
  await page.getByRole("button", { name: "Показать password" }).click();
  await expect(page.getByText("hV3$eQ6mJ0cA")).toBeVisible();

  await page.getByRole("button", { name: "Редактировать" }).click();
  const keys = page.getByLabel("Ключ поля");
  await keys.nth(2).focus();
  await page.keyboard.press("Alt+ArrowUp");
  await page.keyboard.press("Alt+ArrowUp");
  await expect(keys.nth(0)).toHaveValue("password");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Изменения сохранены");
  await expect(page.locator("main .key")).toHaveText(["password", "port", "user"]);
  await expect(page.getByText("hV3$eQ6mJ0cA")).toHaveCount(0);
});

// Найдено проверкой: после «Перечитать» записи нумеруются заново, и секрет и выбор
// переезжали на другую запись.
test("после перечитывания файла выбрана та же запись, секрет скрыт", async ({ page }) => {
  await unlock(page);
  await sidebar(page).getByRole("button", { name: /web-02/ }).click();
  await page.getByRole("button", { name: "Удалить запись" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Удалить" }).click();
  await expect(page.getByRole("status")).toContainText("удалена");

  await sidebar(page).getByRole("button", { name: /почта/ }).click();
  await page.getByRole("button", { name: "Показать password" }).click();
  await expect(page.getByText("fR9^kL3zVm6q")).toBeVisible();

  // Запись «конфликт» в заглушке изображает файл, изменённый вне приложения.
  await openNewEntry(page);
  await page.getByLabel("Название").fill("конфликт");
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  await page.getByRole("dialog", { name: "Файл изменён вне приложения" }).getByRole("button", { name: "Перечитать файл" }).click();
  await expect(page.getByRole("status")).toContainText("Файл перечитан");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Не сохранять" }).click();

  await expect(page.getByRole("heading", { name: "почта" })).toBeVisible();
  await expect(page.getByText("fR9^kL3zVm6q")).toHaveCount(0);
});

test("контекстное меню открывает и редактирует запись и создаёт новую в её разделе", async ({ page }) => {
  await unlock(page);
  const entry = sidebar(page).getByRole("button", { name: /example\.test/ });
  await expect(page.getByRole("button", { name: "Новая запись", exact: true })).toHaveCount(0);
  await entry.click({ button: "right" });
  await page.getByRole("button", { name: "Открыть", exact: true }).click();
  await expect(page.getByRole("heading", { name: /example\.test/ })).toBeVisible();
  await entry.click({ button: "right" });
  const menu = page.getByRole("group", { name: "Меню записей" });
  await expect(menu.getByRole("button", { name: "Обновить", exact: true })).toHaveCount(0);
  await menu.getByRole("button", { name: "Редактировать", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Редактирование записи" })).toBeVisible();
  await expect(page.getByLabel("Название")).toHaveValue("example.test");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: /example\.test/ })).toBeVisible();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("button", { name: "Открыть", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Новая запись" })).toBeVisible();
  await expect(page.getByLabel("Раздел")).toHaveValue("work / site");
});

test("многострочный ключ правится целиком, показ пароля — не правка", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /work\.md\.age/ }).click();
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await sidebar(page).getByRole("button", { name: /deploy-ключ/ }).click();
  await page.getByRole("button", { name: "Редактировать" }).click();

  await page.getByRole("button", { name: "Показать значение" }).click();
  const value = page.getByLabel("Значение поля private_key");
  await expect(value).toHaveValue("-----BEGIN KEY-----\nAAAAexample\nBBBBexample\n-----END KEY-----");
  expect(await value.evaluate((el) => el.tagName)).toBe("TEXTAREA");

  // Только показали: выход без вопроса «Сохранить изменения?».
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "deploy-ключ" })).toBeVisible();
});

test("быстрые нажатия на краю списка не теряются", async ({ page }) => {
  await unlock(page);
  const resizer = page.getByRole("separator", { name: "Ширина списка записей" });
  await resizer.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await expect(resizer).toHaveAttribute("aria-valuenow", "272");
  await page.waitForTimeout(600);
  await expect(resizer).toHaveAttribute("aria-valuenow", "272");
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Назад" }).click();
  expect((await page.locator("aside").boundingBox())!.width).toBe(272);
});

test("при конфликте выбирают версию записи", async ({ page }) => {
  await unlock(page);
  // Запись «две версии» в заглушке изображает слияние с конфликтом.
  await openNewEntry(page);
  await page.getByLabel("Название").fill("две версии");
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  const dialog = page.getByRole("dialog", { name: "Запись изменили на двух устройствах" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("columnheader", { name: "Ноутбук" })).toBeVisible();
  await expect(dialog.getByText("Lk7#vQ2pZx")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Показать пароли" }).click();
  await expect(dialog.getByText("Lk7#vQ2pZx")).toBeVisible();
  await dialog.getByRole("button", { name: "Мою версию" }).click();
  await expect(dialog).toBeHidden();
  await expect(sidebar(page).getByRole("button", { name: /копия с этого устройства/ })).toHaveCount(0);
});

test("при конфликте можно оставить обе версии", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page);
  await page.getByLabel("Название").fill("две версии");
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  const dialog = page.getByRole("dialog", { name: "Запись изменили на двух устройствах" });
  await dialog.getByRole("button", { name: "Оставить обе" }).click();
  await expect(dialog).toBeHidden();
  await expect(sidebar(page).getByRole("button", { name: /две версии \(копия с этого устройства\)/ })).toBeVisible();
});

test("файл, изменённый вне приложения, предлагают перечитать", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page);
  await page.getByLabel("Название").fill("конфликт");
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  const dialog = page.getByRole("dialog", { name: "Файл изменён вне приложения" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Перечитать файл" }).click();
  await expect(page.getByRole("status")).toContainText("Файл перечитан");
});

test("занятый другим окном файл не даёт сохранить и объясняет почему", async ({ page }) => {
  await unlock(page);
  await openNewEntry(page);
  await page.getByLabel("Название").fill("занято");
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  await expect(page.getByRole("alert")).toContainText("Файл хранилища занят другим окном mdpass");
  // Введённое остаётся в форме: пользователь повторяет, а не набирает заново.
  await expect(page.getByLabel("Название")).toHaveValue("занято");
});

test("Яндекс Диск подключается токеном, и хранилище начинает синхронизироваться", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Облако" }).click();
  await page.getByLabel("OAuth-токен").fill("y0_test-token");
  await page.getByRole("button", { name: "Подключить", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Яндекс Диск подключён");

  await page.getByRole("button", { name: "Синхронизировать", exact: true }).click();
  await expect(page.getByText("Синхронизировано в 12:30")).toBeVisible();
  await page.getByRole("button", { name: "Назад" }).click();
  await expect(page.locator("footer")).toContainText("Синхронизировано в 12:30");
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Облако" }).click();
  await page.getByRole("button", { name: "Отключить" }).click();
  await expect(page.getByRole("button", { name: "Синхронизировать", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page.getByLabel("OAuth-токен")).toBeVisible();
});

test("на узком экране текст и поля диалога во всю ширину, вровень с кнопками", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Создать новое хранилище" }).click();
  await page.getByRole("button", { name: "Открыть из облака" }).click();
  const connect = page.getByRole("dialog", { name: "Подключить облако" });
  const field = (await connect.getByLabel("OAuth-токен").boundingBox())!;
  const cancel = (await connect.getByRole("button", { name: "Отмена" }).boundingBox())!;
  expect(field.x).toBe(cancel.x);
  expect(field.width).toBe(cancel.width);
});

test("на новом компьютере хранилище открывается из облака", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Создать новое хранилище" }).click();
  await page.getByRole("button", { name: "Открыть из облака" }).click();

  const connect = page.getByRole("dialog", { name: "Подключить облако" });
  await connect.getByLabel("OAuth-токен").fill("y0_test-token");
  await connect.getByRole("button", { name: "Подключить", exact: true }).click();

  const pick = page.getByRole("dialog", { name: "Открыть из облака" });
  await pick.getByRole("button", { name: "vault.md.age" }).click();
  await expect(page.getByLabel("Мастер-пароль")).toBeVisible();
  await expect(page.getByRole("button", { name: /new\.md\.age/ })).toBeVisible();
  await expect(page.getByText("Файл не найден")).toHaveCount(0);
});

test("Google Drive выбирается переключателем и подключается своим токеном", async ({ page }) => {
  await unlock(page);
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Облако" }).click();
  await page.getByRole("button", { name: "Google Drive" }).click();
  await page.getByLabel("OAuth-токен").fill("ya29.test-token");
  await page.getByRole("button", { name: "Подключить", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Google Drive подключён");
});

test("на узком экране при разблокировке ждём записи на экране загрузки", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.evaluate(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
      releaseEntries?: () => void;
    };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "entries") {
        w.__TAURI_INTERNALS__.invoke = invoke;
        await new Promise<void>((resolve) => { w.releaseEntries = resolve; });
      }
      return invoke(cmd, args);
    };
  });
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await page.waitForFunction(() => "releaseEntries" in window);
  await expect(page.getByRole("heading", { name: "Хранилище пусто" })).toHaveCount(0);
  const loading = page.getByRole("status").filter({ hasText: "Загружаем записи…" });
  await expect(loading).toBeVisible();
  await expect(page.getByRole("main")).toHaveCSS("height", "844px");
  await page.evaluate(() => (window as unknown as { releaseEntries: () => void }).releaseEntries());
  await expect(loading).toHaveCount(0);
  await expect(sidebar(page).getByRole("button", { name: /web-01/ })).toBeVisible();
});

test("на узком экране запись открывается отдельно и возвращается к списку", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Общий unlock ждёт карточку записи, а на узком экране сначала список.
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await expect(mobileNewEntry(page)).toBeVisible();
  // Шапка списка: логотип, замок и шестерёнка; счётчика записей и нижней строки нет.
  await expect(page.getByText("mdpass", { exact: true })).toBeVisible();
  await expect(page.getByText(/\d+ запис/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Заблокировать" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Настройки" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toHaveCount(0);

  await sidebar(page).getByRole("button", { name: /почта/ }).click();
  await expect(page.getByRole("heading", { name: "почта" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Новая запись" })).toHaveCount(0);

  // Раздел в списке открывается отдельным экраном, как справа на компьютере.
  await page.getByRole("button", { name: "Назад к записям" }).click();
  await sidebar(page).getByRole("button", { name: "site", exact: true }).click();
  await expect(page.getByRole("heading", { name: "site" })).toBeVisible();
  await expect(page.getByRole("button", { name: /example\.test/ })).toBeVisible();
  await page.getByRole("button", { name: "Назад к записям" }).click();
  await sidebar(page).getByRole("button", { name: /почта/ }).click();

  // Путь над записью ведёт в раздел и на телефоне, из раздела можно вернуться в запись.
  await page.getByRole("navigation", { name: "Путь" }).getByRole("button", { name: "my" }).click();
  await expect(page.getByRole("heading", { name: "my" })).toBeVisible();
  await page.getByRole("button", { name: "почта", exact: true }).click();
  await expect(page.getByRole("heading", { name: "почта" })).toBeVisible();

  await page.getByRole("button", { name: "Назад к записям" }).click();
  await expect(mobileNewEntry(page)).toBeVisible();
  await expect(page.getByRole("heading", { name: "почта" })).toHaveCount(0);

  // Настройки на телефоне — списком разделов, «Назад» из раздела ведёт к списку.
  await page.getByRole("button", { name: "Настройки" }).click();
  await expect(page.getByRole("button", { name: "Горячие клавиши" })).toHaveCount(0);
  await page.getByRole("button", { name: "Безопасность" }).click();
  await expect(page.getByRole("heading", { name: "Безопасность" })).toBeVisible();
  await page.getByRole("button", { name: "Назад" }).click();
  await expect(page.getByRole("button", { name: "Облако" })).toBeVisible();
  await page.getByRole("button", { name: "Назад" }).click();

  await openNewEntry(page);
  await expect(page.getByRole("heading", { name: "Новая запись" })).toBeVisible();
});

test("на узком экране системная кнопка «Назад» возвращает, а не закрывает приложение", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await expect(mobileNewEntry(page)).toBeVisible();
  // На списке возвращаться некуда: лишней записи в истории нет, «Назад» закроет приложение.
  await expect.poll(() => page.evaluate(() => history.state)).toBeNull();

  // Запись → раздел по пути → «Назад» → список.
  await sidebar(page).getByRole("button", { name: /почта/ }).click();
  await expect(page.getByRole("heading", { name: "почта" })).toBeVisible();
  await page.goBack();
  await expect(mobileNewEntry(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => history.state)).toBeNull();

  // Настройки: из раздела к списку разделов, потом к записям.
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Безопасность" }).click();
  await expect(page.getByRole("heading", { name: "Безопасность" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("button", { name: "Облако" })).toBeVisible();
  await page.goBack();
  await expect(mobileNewEntry(page)).toBeVisible();

  // В редакторе с правками «Назад» спрашивает, а второй «Назад» закрывает вопрос.
  await openNewEntry(page);
  await page.getByLabel("Название").fill("черновик");
  await page.goBack();
  const ask = page.getByRole("dialog");
  await expect(ask).toBeVisible();
  await page.goBack();
  await expect(ask).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Новая запись" })).toBeVisible();
});

test("на узком экране избранное сворачивается до заголовка", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  const favorites = page.getByRole("navigation", { name: "Избранное" });
  const head = favorites.getByRole("button", { name: "Избранное", exact: true });
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await expect(favorites.getByRole("button", { name: /почта/ })).toBeVisible();

  await head.locator(".favorite-toggle").click();
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(favorites.getByRole("button", { name: /почта/ })).toHaveCount(0);
  // Сами записи остаются в разделах.
  await expect(sidebar(page).getByRole("button", { name: /почта/ })).toBeVisible();

  await head.locator(".favorite-toggle").click();
  await expect(favorites.getByRole("button", { name: /почта/ })).toBeVisible();
});

test("на узком экране видна одна строка тегов, остальные — по «Все теги»", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await openNewEntry(page);
  await page.getByLabel("Название").fill("много тегов");
  await page.getByLabel("Теги").fill(Array.from({ length: 15 }, (_, i) => `tag-${i + 1}`).join(", "));
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  await expect(page.getByRole("status")).toContainText("Запись добавлена");
  if (await page.getByRole("button", { name: "Назад к записям" }).isVisible())
    await page.getByRole("button", { name: "Назад к записям" }).click();

  const tags = page.locator("aside .tags");
  const chip = tags.locator(".chip").first();
  // Высота области — одна строка чипов.
  await expect.poll(async () => (await tags.boundingBox())!.height).toBe((await chip.boundingBox())!.height);
  const more = page.getByRole("button", { name: /^Все теги \(\d+\)$/ });
  await more.click();
  await expect.poll(async () => (await tags.boundingBox())!.height).toBeGreaterThan(60);
  await page.getByRole("button", { name: "Свернуть теги" }).click();
  await expect(more).toBeVisible();
});

test("на низком экране форма создания хранилища прокручивается до самого верха", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/");
  await page.getByRole("button", { name: "Создать новое хранилище" }).click();
  const create = page.getByRole("button", { name: "Создать хранилище" });
  await expect(create).toBeVisible();
  // Прокрутка в самый верх показывает начало формы, а не обрезанный текст.
  const screen = page.locator(".screen");
  await screen.evaluate((el) => (el.scrollTop = 0));
  const top = (await page.locator(".screen > *").first().boundingBox())!;
  expect(top.y).toBeGreaterThanOrEqual(0);
  // А вниз — до кнопки.
  await create.scrollIntoViewIfNeeded();
  await expect(create).toBeInViewport();
});

test("на узком экране «Файл и копии» и резервные копии помещаются в ширину экрана", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("button", { name: "Файл и копии" }).click();
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
  // Длинный путь переносится, кнопки не уезжают за край.
  await expect(page.getByRole("button", { name: "Переименовать…" })).toBeInViewport({ ratio: 1 });
  expect(await wide()).toBeLessThanOrEqual(390);

  // Копии: сначала список, копия — отдельным экраном, «Копии» возвращает к списку.
  await page.getByRole("button", { name: "Открыть резервные копии" }).click();
  // По причине, а не по времени: время показывается в часовом поясе машины.
  const item = page.getByRole("button", { name: /Перед изменением записи/ });
  await expect(item).toBeVisible();
  await expect(page.getByRole("button", { name: "Восстановить эту копию" })).toBeHidden();
  await item.click();
  await expect(page.getByRole("button", { name: "Восстановить эту копию" })).toBeVisible();
  await expect(item).toBeHidden();
  expect(await wide()).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Копии" }).click();
  await expect(item).toBeVisible();
  await page.getByRole("button", { name: "Настройки" }).click();
  await expect(page.getByRole("button", { name: "Файл и копии" })).toBeVisible();
});

test("на узком экране всё левее стрелки раздела сворачивает его", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  const server = sidebar(page).getByRole("button", { name: "server", exact: true });
  const entry = sidebar(page).getByRole("button", { name: /web-02/ });
  await expect(entry).toBeVisible();
  // В отступ слева от стрелки: раздел свернулся, экран раздела не открылся.
  await server.click({ position: { x: 4, y: 10 } });
  await expect(entry).toBeHidden();
  await expect(page.getByRole("heading", { name: "server" })).toHaveCount(0);
  await server.click({ position: { x: 4, y: 10 } });
  await expect(entry).toBeVisible();
  // По названию — открывается раздел.
  await server.getByText("server").click();
  await expect(page.getByRole("heading", { name: "server" })).toBeVisible();
});

test("на узком экране у раздела узкие поля, а пустой путь не занимает строку", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await sidebar(page).getByRole("button", { name: "work", exact: true }).getByText("work").click();
  const title = page.getByRole("heading", { name: "work" });
  await expect(title).toBeVisible();
  expect((await title.boundingBox())!.x).toBeLessThanOrEqual(16);
  await expect(page.getByRole("navigation", { name: "Путь" })).toHaveCount(0);
  // У подраздела путь есть.
  await page.getByRole("button", { name: /server/ }).click();
  await expect(page.getByRole("navigation", { name: "Путь" })).toHaveText("work");
});

test("на узком экране скрытое избранное остаётся скрытым после перезапуска", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const open = async () => {
    await page.goto("/");
    await page.getByLabel("Мастер-пароль").fill("password1");
    await page.getByRole("button", { name: "Разблокировать" }).click();
  };
  await open();
  const head = page.getByRole("navigation", { name: "Избранное" }).getByRole("button", { name: "Избранное", exact: true });
  await head.locator(".favorite-toggle").click();
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await open();
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await head.locator(".favorite-toggle").click();
  await open();
  await expect(head).toHaveAttribute("aria-expanded", "true");
});

test("на узком экране круглая кнопка сразу открывает новую запись из компактного списка", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 480 });
  await page.goto("/");
  await page.getByLabel("Мастер-пароль").fill("password1");
  await page.getByRole("button", { name: "Разблокировать" }).click();
  await expect(page.getByText("mdpass", { exact: true })).toBeVisible();
  const button = mobileNewEntry(page);
  await expect(button).toBeInViewport();
  await expect(button).toHaveCSS("border-radius", "50%");
  await expect(sidebar(page).getByRole("button", { name: "work", exact: true })).toHaveCSS("height", "24px");
  await expect(sidebar(page).getByRole("button", { name: /web-01/ })).toHaveCSS("height", "25px");
  const box = (await button.boundingBox())!;
  expect(box.x + box.width).toBeGreaterThan(360);
  expect(box.y + box.height).toBeGreaterThan(450);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(480);
  await button.click();
  await expect(page.getByRole("heading", { name: "Новая запись", exact: true })).toBeVisible();
});
