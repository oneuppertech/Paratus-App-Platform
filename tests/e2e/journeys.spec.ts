import { acceptOffer, anyone, applyFor, borrower, emailLink, expect, fillDetails, INDEBTED, NIN_MISMATCH, otp, owed, PASSWORD, PAYOUT_FAILS, register, release, staffPage, STRETCHED, test, toPhoneStep, UNDECLARED } from "./helpers";

test("1. skips the calculator and starts onboarding", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /Apply|Start|Register|Open an account/i }).first().click();
  await page.waitForURL(/onboarding|register/);
  if (/register/.test(page.url())) await page.getByRole("link", { name: /Start|Begin|Continue|Register/i }).first().click();
  await page.waitForURL(/onboarding/);
  await expect(page.getByLabel("First name")).toBeVisible();
});

test("2. uses the calculator, then proceeds", async ({ page }) => {
  await page.goto("/eligibility");
  await page.getByLabel(/net salary/i).first().fill("300000");
  await page.getByLabel(/Employment/i).first().selectOption("FULL_TIME");
  await page.getByRole("button", { name: /Next|Continue/ }).click();
  await page.getByLabel("No", { exact: true }).check();
  await page.getByRole("button", { name: /Next|Continue/ }).click();
  await page.getByLabel("Loan product").selectOption("SALARY_ADVANCE");
  await page.getByLabel("Amount you would like").fill("100000");
  await page.getByLabel("Repay over").selectOption("3M");
  await page.getByRole("button", { name: "Calculate what I can afford" }).click();
  await page.getByRole("link", { name: /Proceed/ }).or(page.getByRole("button", { name: /Proceed/ })).first().click();
  await page.waitForURL(/onboarding/);
  await expect(page.getByLabel("First name")).toBeVisible();
});

test("3. BVN check fails", async ({ page }) => {
  await page.goto("/onboarding/personal-information");
  await fillDetails(page, { ...anyone(), bvn: "00000000001" });
  await page.getByRole("button", { name: "Verify my BVN" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /could not|unable|match/i }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Verify my NIN" })).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("Okonkwo");
});

test("4. BVN passes but NIN does not match", async ({ page }) => {
  await page.goto("/onboarding/personal-information");
  await fillDetails(page, NIN_MISMATCH);
  await page.getByRole("button", { name: "Verify my BVN" }).click();
  await page.getByRole("button", { name: "Verify my NIN" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /could not|unable|match/i }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Send my code" })).toHaveCount(0);
});

test("5. a wrong phone code is refused", async ({ page }) => {
  const w = anyone();
  await toPhoneStep(page, w);
  const right = await otp(w);
  await page.getByLabel("Verification code").fill(right === "111111" ? "222222" : "111111");
  await page.getByRole("button", { name: "Verify Code" }).click();
  await expect(page.locator("main").getByText(/not correct|incorrect|does not match|wrong/i).first()).toBeVisible();
  await expect(page.getByLabel("Verification code")).toBeVisible();
});

test("6. verifies email and creates an account", async ({ page }) => {
  const w = anyone();
  await toPhoneStep(page, w);
  await page.getByLabel("Verification code").fill(await otp(w));
  await page.getByRole("button", { name: "Verify Code" }).click();
  await page.getByRole("button", { name: "Yes, send my link" }).click();
  await page.getByText("Check your inbox").waitFor();
  const link = await emailLink(w);
  await page.goto(link.pathname + link.search);
  await page.getByRole("button", { name: "Continue Registration" }).click();
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByLabel(/I accept the terms/).check();
  await page.getByLabel(/I accept the privacy/).check();
  await page.getByRole("button", { name: "Create my account" }).click();
  await expect(page.getByLabel("Street address")).toBeVisible();
});

test("7. resumes an interrupted registration from another device", async ({ page, browser }) => {
  const w = anyone();
  await toPhoneStep(page, w);
  await page.getByLabel("Verification code").fill(await otp(w));
  await page.getByRole("button", { name: "Verify Code" }).click();
  await page.getByRole("button", { name: "Yes, send my link" }).click();
  await page.getByText("Check your inbox").waitFor();
  const link = await emailLink(w), other = await (await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.18.251.7" }, viewport: { width: 390, height: 844 } })).newPage();
  await other.goto(link.pathname + link.search);
  await other.getByRole("button", { name: "Continue Registration" }).click();
  await expect(other.getByLabel("Confirm password")).toBeVisible();
});

test("8 and 12. no other loans: approved automatically", async ({ page }) => {
  await register(page, anyone());
  await applyFor(page, 100_000);
  await expect(page.getByText("Your loan offer")).toBeVisible({ timeout: 25_000 });
  await expect(page.locator("main")).toContainText("₦100,000");
});

test("9 and 11. several outside loans: offered a reduced amount", async ({ page }) => {
  await register(page, STRETCHED, [["First Demo Bank", 25_000, 250_000], ["QuickNaira Demo", 20_000, 60_000]]);
  await applyFor(page, 150_000);
  await expect(page.getByText("Your loan offer")).toBeVisible({ timeout: 25_000 });
  await expect(page.locator("main")).toContainText(/lower|less|reduced|asked for/i);
});

test("10. above 25% of income: declined politely", async ({ page }) => {
  await register(page, INDEBTED, [["First Demo Bank", 50_000, 600_000], ["QuickNaira Demo", 35_000, 70_000]]);
  await applyFor(page, 100_000);
  await expect(page.getByText(/not able to|unable to|declined|cannot offer/i).first()).toBeVisible({ timeout: 25_000 });
});

test("13. an undeclared loan goes to an underwriter, who sees why", async ({ page, browser }) => {
  await register(page, UNDECLARED);
  const id = await applyFor(page, 100_000);
  await expect(page.getByText(/review/i).first()).toBeVisible({ timeout: 25_000 });
  const staff = await staffPage(browser, "UNDERWRITER");
  await staff.goto(`/admin/credit/applications/${id}`);
  await expect(staff.getByText("QuickNaira Demo").first()).toBeVisible();
  await expect(staff.getByText("Undeclared", { exact: true })).toBeVisible();
});

test("14 and 15. accepts the offer and is paid", async ({ page, browser }) => {
  const { loanId } = await borrower(page, browser);
  await page.goto(`/dashboard/loans/${loanId}`);
  await expect(page.getByText("Active").first()).toBeVisible();
  await expect(page.getByRole("table", { name: "Repayment schedule" }).getByRole("row")).toHaveCount(4);
});

test("16. the bank rejects the payout", async ({ page, browser }) => {
  await register(page, PAYOUT_FAILS);
  await applyFor(page, 90_000);
  await acceptOffer(page);
  await release(browser, PAYOUT_FAILS);
  const staff = await staffPage(browser, "DISBURSEMENT_OFFICER");
  await staff.goto("/admin/disbursements");
  await expect(staff.getByRole("row", { name: /Yetunde Balogun/ }).getByRole("button", { name: "Propose retry" })).toBeVisible();
});

test("17. makes a part payment", async ({ page, browser }) => {
  const { loanId } = await borrower(page, browser), before = await owed(loanId);
  await page.goto("/dashboard/pay");
  await page.getByLabel("Another amount").check();
  await page.getByLabel("Amount", { exact: true }).fill("5000");
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await page.getByRole("button", { name: "Approve payment" }).click();
  await expect(page.getByText("Payment received")).toBeVisible();
  expect(before - (await owed(loanId))).toBe(500_000);
});

test("18. settles the loan early", async ({ page, browser }) => {
  const { loanId } = await borrower(page, browser);
  await page.goto("/dashboard/pay");
  await page.getByLabel(/Settle|Pay off|full/i).first().check();
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await page.getByRole("button", { name: "Approve payment" }).click();
  await expect(page.getByText("Payment received")).toBeVisible();
  expect(await owed(loanId)).toBe(0);
});

test("19. makes a complaint, and staff answer it", async ({ page, browser }) => {
  const w = anyone();
  await register(page, w);
  await page.goto("/dashboard/complaints");
  await page.getByLabel(/about/i).first().selectOption("TECHNICAL");
  await page.getByLabel(/happened|Tell us|Describe/i).first().fill("The page kept closing while I was paying.");
  await page.getByRole("button", { name: /Send|Submit/ }).click();
  await expect(page.getByText(/CMX-/).first()).toBeVisible();
  const ref = (await page.locator("main").innerText()).match(/CMX-\w+/)![0], staff = await staffPage(browser, "CUSTOMER_SUPPORT");
  await staff.goto("/admin/complaints");
  await staff.getByRole("link", { name: ref }).click();
  await staff.getByLabel("Message").fill("Thank you. We have fixed this problem.");
  await staff.getByLabel("Status").selectOption("RESOLVED");
  await staff.getByRole("button", { name: "Save update" }).click();
  await expect(staff.getByText("We have fixed this problem.").first()).toBeVisible();
});

test("20. staff cannot open pages or act outside their role", async ({ page, browser }) => {
  const staff = await staffPage(browser, "CUSTOMER_SUPPORT");
  await expect(staff.getByRole("link", { name: "Audit trail" })).toHaveCount(0);
  await staff.goto("/admin/audit");
  await expect(staff.getByText("You do not have access to this page")).toBeVisible();
  const r = await staff.request.post("/api/v1/admin/audit-logs/verify", { data: {}, headers: { "x-paratus-client": "web" } });
  expect(r.status()).toBe(403);
  await page.goto("/admin/customers");
  await expect(page).toHaveURL(/admin\/login/);
});
