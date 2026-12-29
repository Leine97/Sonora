import assert from "node:assert/strict";

export async function checkSkipIcons(page) {
  const offsets = await page
    .locator("footer .controls b")
    .evaluateAll(async (labels) => {
      await document.fonts.ready;
      return labels.map((label) => {
        const arrow = label.parentElement
          .querySelector("svg")
          .getBoundingClientRect();
        const digits = document.createRange();
        digits.selectNodeContents(label);
        const rect = digits.getBoundingClientRect();
        return [
          rect.left + rect.width / 2 - arrow.left - arrow.width / 2,
          rect.top + rect.height / 2 - arrow.top - arrow.height / 2,
        ];
      });
    });
  assert.equal(offsets.length, 2);
  for (const [x, y] of offsets) {
    assert(
      Math.abs(x) <= 0.5 && Math.abs(y) <= 1,
      "Skip digits offset by " + [x, y],
    );
  }
}
