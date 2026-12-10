import { expect, test } from "@playwright/test";
import { register, submitPayment } from "./demoHelpers.js";

// SCRUM-45: a customer asks for a corporate invoice billed to the company address,
// pays, and sees the same formal invoice on screen that the API and PDF use.
test("SCRUM-45 corporate checkout issues a formal corporate invoice with the VAT shown", async ({ page }) => {
  const api = page.request;
  await register(api);
  await page.goto("/");
  await page.getByRole("button", { name: "Add Studio Headphones to cart", exact: true }).click();
  await page.getByRole("button", { name: "Open bag with 1 items" }).click();
  await page.getByRole("button", { name: "Checkout", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review your delivery" })).toBeVisible();

  await page.getByRole("radio", { name: /Corporate/ }).check();
  // The server rules are enforced in the browser too: a short VKN is rejected.
  await page.getByLabel("Company title").fill("Orbit Test Bilisim Ltd. Sti.");
  await page.getByLabel("Tax number (VKN)").fill("12345");
  await page.getByLabel("Tax office").fill("Kadikoy");
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await expect(page.getByText("A tax number (VKN) has exactly 10 digits.")).toBeVisible();
  await expect(page.getByLabel("Tax number (VKN)")).toBeFocused();

  await page.getByLabel("Tax number (VKN)").fill("1234567890");
  await page.getByLabel("Billing address is the same as the delivery address").uncheck();
  await page.getByLabel("Billing address", { exact: true }).fill("Caferaga Mah. Moda Cad. No: 5, Kadikoy, Istanbul");
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await expect(page.getByText("Corporate invoice: Orbit Test Bilisim Ltd. Sti.")).toBeVisible();
  await submitPayment(page);
  await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();

  const { orders: [order] } = await (await api.get("/api/orders")).json();
  const { invoice } = await (await api.get(`/api/orders/${order.id}/invoice`)).json();
  expect(invoice.buyer).toEqual({
    type: "corporate", name: "Orbit Test Bilisim Ltd. Sti.", taxId: "1234567890", taxOffice: "Kadikoy",
    address: "Caferaga Mah. Moda Cad. No: 5, Kadikoy, Istanbul"
  });
  expect(invoice.vat.netCents + invoice.vat.vatCents).toBe(invoice.totalCents);

  const confirmation = page.getByRole("region", { name: "Purchased products" });
  await confirmation.getByRole("button", { name: "View invoice" }).click();
  const view = confirmation.getByRole("region", { name: `Invoice for order #${order.id}` });
  for (const text of ["Corporate invoice", "Bill to", "VKN: 1234567890", "Tax office: Kadikoy", "Ship to",
    "Total excluding VAT", "VAT (20% on $108.33)", "$21.66", "$129.99"]) {
    await expect(view).toContainText(text);
  }
  await test.info().attach("Formal corporate invoice", { body: await view.screenshot(), contentType: "image/png" });

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF invoice" }).click();
  expect((await download).suggestedFilename()).toBe(`${invoice.number}.pdf`);
});
