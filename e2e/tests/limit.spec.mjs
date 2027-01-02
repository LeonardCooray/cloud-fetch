import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, expect } from "../fixtures.mjs";

// server.maxListed is 5000
test("a huge folder says what it leaves out and doesn't hide other folders", async ({ page, app }) => {
  const big = join(app.downloads, "big");
  const small = join(app.downloads, "small", "Season 1");
  await mkdir(small, { recursive: true });
  await writeFile(join(small, "important.txt"), "x");
  await mkdir(big);
  const downloads = page.getByRole("region", { name: "Downloads", exact: true });
  const notice = downloads.getByText("Too many files to list them all");
  await expect(downloads.getByRole("link", { name: "important.txt" })).toBeVisible();
  await expect(notice).toHaveCount(0);

  for (let i = 0; i < 5007; i += 500) {
    await Promise.all(Array.from({ length: Math.min(500, 5007 - i) }, (_, k) => writeFile(join(big, `f${i + k}`), "x")));
  }
  // the three folders and important.txt leave room for 4,996
  await expect(downloads.getByText("11 more items not shown")).toBeVisible();
  await expect(notice).toBeVisible();
  await expect(downloads.getByRole("link", { name: "important.txt" })).toBeVisible();
  await expect(downloads.locator(".count")).toHaveText("2");
  const row = downloads.locator(".node > .row").filter({ has: page.getByRole("link", { name: "big", exact: true }) });
  await expect(row.locator(".meta")).toContainText("over ");

  // everything fits again, so the page stops saying otherwise
  await rm(big, { recursive: true });
  await expect(notice).toHaveCount(0);
  await expect(downloads.getByText("not shown")).toHaveCount(0);
});
