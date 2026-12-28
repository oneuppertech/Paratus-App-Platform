import { ArrowRight, HandCoins, ListChecks, MessageSquareText, Scale, ShieldCheck, Wallet } from "lucide-react";
import { Calculator } from "@/components/calculator/calculator";
import { LinkButton, TextLink } from "@/components/ui";
import { eligibilityConfiguration } from "@/server/services/eligibility";
import { getSetting } from "@/server/settings";

const STEPS = [
  [ListChecks, "Check what you can afford", "Enter your salary and any loans you repay. You see your figure straight away, with no account and no credit check."],
  [ShieldCheck, "Confirm who you are", "We check your BVN and NIN, then send a code to the phone number linked to your BVN."],
  [Scale, "Get a decision with reasons", "We look at your income, existing repayments and credit history. If we say no, or offer less, we tell you why."],
  [HandCoins, "Read, sign and receive", "See the full cost and every repayment date before you accept. We pay only into an account in your own name."],
] as const;
const WHY = [
  [Wallet, "Built around your salary", "Your loan repayments, including the ones you already have, stay within a set share of what you earn."],
  [Scale, "The whole cost up front", "Interest, fees, what you receive and what you repay are all shown before you commit."],
  [MessageSquareText, "Respectful when things go wrong", "If you struggle to pay, talk to us. We never contact your relatives or colleagues about your loan."],
] as const;

export default async function Home() {
  const [configuration, company] = await Promise.all([eligibilityConfiguration(), getSetting("company")]);
  const max = configuration.max_dti_percentage;
  const FAQ: [string, string][] = [
    ["Does checking my eligibility affect my credit record?", "No. The calculator uses only what you type. We contact a credit bureau later, and only with your consent, when you submit a full application."],
    [`Why is there a ${max}% limit?`, `It is Paratus's own lending policy. Your total loan repayments, ours included, should not take more than ${max}% of your net monthly income, so that borrowing does not crowd out everyday costs.`],
    ["Is the calculator result an approval?", "No. It is an indication based on what you tell us. The final decision follows identity, income and credit checks."],
    ["What do I need to apply?", "Your BVN, NIN, employment details and a bank account in your own name. Having a recent bank statement or payslip to hand helps."],
    ["Can I repay early?", "Yes, in part or in full, with no early repayment fee. Your dashboard shows the exact settlement amount for today."],
    ["What if I cannot make a repayment?", "Contact us as early as you can. We can discuss an arrangement or refer you for a hardship assessment."],
  ];
  return (
    <>
      <section className="bg-mist">
        <div className="mx-auto grid max-w-6xl items-start gap-x-14 gap-y-6 px-4 py-7 sm:px-6 sm:py-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,33rem)] lg:py-16">
          <div className="lg:sticky lg:top-10 lg:pt-6">
            <h1 className="display text-[2.6rem] sm:text-6xl lg:text-[4.4rem]">Know what you can afford before you borrow.</h1>
            <p className="mt-3 max-w-md text-[17px] sm:mt-5 sm:text-lg">Add your salary and the loans you already repay. We will show you how much room is left, and what a Paratus loan would really cost.</p>
            <div className="mt-8 hidden max-w-md border-t border-[#d5cdcd] pt-6 lg:block"><Skip /></div>
          </div>
          <div id="calculator" className="scroll-mt-4"><Calculator configuration={configuration} /></div>
          <div className="rounded-2xl border border-line bg-white p-5 lg:hidden"><Skip /></div>
        </div>
      </section>

      <section id="how" aria-labelledby="how-title" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
        <h2 id="how-title" className="display text-4xl sm:text-5xl">How it works</h2>
        <ol className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">{STEPS.map(([Icon, title, text], i) => <li key={title} className="border-t border-ink pt-5"><div className="flex items-center justify-between"><Icon aria-hidden className="size-6 text-brand" /><span className="tnum text-sm text-muted">Step {i + 1}</span></div><h3 className="mt-4 text-lg font-semibold">{title}</h3><p className="mt-2">{text}</p></li>)}</ol>
      </section>

      <section aria-labelledby="why-title" className="bg-ink text-[#d8d2d3]">
        <div className="mx-auto grid max-w-6xl gap-12 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-[1fr_1.5fr]">
          <h2 id="why-title" className="display text-4xl text-white sm:text-5xl">Why choose Paratus</h2>
          <ul className="space-y-9">{WHY.map(([Icon, title, text]) => <li key={title} className="flex gap-5"><Icon aria-hidden className="mt-1 size-6 shrink-0 text-[#ff8a8a]" /><div><h3 className="text-xl font-semibold text-white">{title}</h3><p className="mt-1.5 max-w-lg">{text}</p></div></li>)}</ul>
        </div>
      </section>

      <section aria-labelledby="faq-title" className="mx-auto grid max-w-6xl gap-x-14 gap-y-8 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-[1fr_1.6fr]">
        <h2 id="faq-title" className="display text-4xl sm:text-5xl">Frequently asked questions</h2>
        <div className="divide-y divide-line border-y border-line">{FAQ.map(([q, a]) => <details key={q} className="group py-4"><summary className="flex items-center justify-between gap-4 text-lg font-medium text-ink marker:content-none">{q}<span aria-hidden className="text-2xl font-light text-brand transition-transform group-open:rotate-45">+</span></summary><p className="mt-2 max-w-2xl">{a}</p></details>)}</div>
      </section>

      <section aria-label="Responsible lending and support" className="border-t border-line bg-mist">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-2">
          <div><h2 className="text-xl font-semibold">Privacy and responsible lending</h2><p className="mt-2">Borrow only what you need and can repay. Missing repayments can affect your credit record. We ask only for information we need to check your identity and assess your loan, and never for access to your contacts, photos, messages or call history. Read our <TextLink href="/privacy">privacy notice</TextLink>.</p></div>
          <div><h2 className="text-xl font-semibold">Talk to us</h2><p className="mt-2">Call <a className="font-medium text-brand" href={`tel:${company.supportPhone}`}>{company.supportPhone}</a> or email <a className="font-medium text-brand" href={`mailto:${company.supportEmail}`}>{company.supportEmail}</a>. You can also <TextLink href="/contact">send us a message</TextLink> or read <TextLink href="/complaints-policy">how to complain</TextLink>.</p></div>
        </div>
      </section>
    </>
  );
}
function Skip() {
  return <><p className="text-[17px] font-medium text-ink">Want to proceed without checking your eligibility?</p><LinkButton href="/register" variant="secondary" className="mt-3">Skip Calculator &amp; Apply Now<ArrowRight aria-hidden className="size-4" /></LinkButton></>;
}
