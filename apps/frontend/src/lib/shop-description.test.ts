import { expect, it } from "vitest";

import { stripMarkdown } from "./markdown";
import { descriptionTokens, renderShopDescription, withoutUnderline } from "./shop-description";
it("renders basic shop formatting with line breaks, paragraphs and lists", () => {
  const html = renderShopDescription(
    "**Fett** __auch__ *kursiv* _auch_ ++unterstrichen++\nZeile\n\n- A\n- B\n\n1. Eins\n2. Zwei",
  );
  for (const fragment of [
    "<strong>Fett</strong>",
    "<strong>auch</strong>",
    "<em>kursiv</em>",
    "<em>auch</em>",
    "<u>unterstrichen</u>",
    "<br>",
    "<ul>",
    "<ol>",
    "<li>Zwei</li>",
  ])
    expect(html).toContain(fragment);
  expect(withoutUnderline("++Text++")).toBe("Text");
});
it.each([
  "[Link](/test)",
  "- **[Link][ref]**\n\n[ref]: /test",
  "A | B\n--- | ---",
  "![a](/a.png)",
  "<script>1</script>",
  "++<img src=x>++",
  "https://shop.test",
  "www.test.de",
  "[[youtube:test]]",
  "# Header",
  "- [x] test",
])("defers unsupported content to the existing editorial renderer %#", (source) => {
  expect(descriptionTokens(source)).toBeNull();
  expect(renderShopDescription(source)).toBeNull();
});
it("keeps literal text escaped and does not expand site variables", () => {
  expect(renderShopDescription("++A & B++")).toContain("<u>A &amp; B</u>");
  expect(descriptionTokens("{payeeIban}")).toBeNull();
});

it.each(["C++ und C++", "a++b++c", "++ Text++", "++Text ++", "++ ++", "Ä++Text++"])(
  "preserves literal plus signs in the description and metadata: %s",
  (source) => {
    expect(renderShopDescription(source)).toBe(`<p>${source}</p>\n`);
    expect(withoutUnderline(source)).toBe(source);
  },
);

it("combines emphasis and underline without consuming adjacent C++ names", () => {
  const source = "C++ und C++ (**++Öl++**), ++mit _Text_++!";
  expect(renderShopDescription(source)).toBe(
    "<p>C++ und C++ (<strong><u>Öl</u></strong>), <u>mit <em>Text</em></u>!</p>\n",
  );
  expect(stripMarkdown(withoutUnderline(source))).toBe("C++ und C++ (Öl), mit Text!");
});

it("wraps nested emphasis in a single underline", () => {
  expect(renderShopDescription("++**Fett und _kursiv_**++")).toBe(
    "<p><u><strong>Fett und <em>kursiv</em></strong></u></p>\n",
  );
});

it("preserves C++ inside emphasized text in both the description and metadata", () => {
  const source = "++**C++ Kurs**++";
  expect(renderShopDescription(source)).toBe("<p><u><strong>C++ Kurs</strong></u></p>\n");
  expect(stripMarkdown(withoutUnderline(source))).toBe("C++ Kurs");
});
