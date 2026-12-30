import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
try {
  const page = await browser.newPage({ viewport: { width: 940, height: 660 } });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    window.present = true;
    window.routed = [];
    navigator.mediaDevices.enumerateDevices = async () =>
      (window.present ? ["speakers", "headphones"] : ["speakers"]).map(
        (deviceId) => ({
          deviceId,
          kind: "audiooutput",
          label: deviceId + " (USB audio device with a very long name)",
        }),
      );
    navigator.mediaDevices.getUserMedia = () => {
      throw Error("Unexpected request");
    };
    HTMLMediaElement.prototype.setSinkId = async function (id) {
      window.routed.push(id);
      Object.defineProperty(this, "sinkId", { configurable: true, value: id });
    };
  });
  await page.goto(server.resolvedUrls.local[0]);
  const settings = async () => {
    await page.getByText("Explore the sample library", { exact: true }).click();
    await page.locator("header [aria-label=Settings]").click();
    await page
      .locator('.outputSetting option[value="headphones"]')
      .waitFor({ state: "attached" });
  };
  await settings();
  const select = page.locator(".outputSetting select");
  await select.selectOption("headphones");
  await page.waitForFunction(
    () => JSON.parse(localStorage.mediaOutput).id === "headphones",
  );
  await page.reload();
  await settings();
  assert.equal(await select.inputValue(), "headphones");
  const change = (present) =>
    page.evaluate((present) => {
      window.present = present;
      navigator.mediaDevices.dispatchEvent(new Event("devicechange"));
    }, present);
  await change(false);
  await page.locator(".outputSetting [role=status]").waitFor();
  await change(true);
  await page
    .locator(".outputSetting [role=status]")
    .waitFor({ state: "hidden" });
  await select.selectOption("");
  await page.waitForFunction(
    () => JSON.parse(localStorage.mediaOutput).id === "",
  );
  await page.waitForFunction(() => window.routed.length >= 4);
  assert.deepEqual(await page.evaluate(() => window.routed), [
    "headphones",
    "",
    "headphones",
    "",
  ]);
  console.log("Output selection, reload, unplug, reconnect and default passed");
} finally {
  await browser.close();
  await server.close();
}
