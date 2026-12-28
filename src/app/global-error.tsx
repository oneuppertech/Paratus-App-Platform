"use client";
export default function GlobalError({ reset }: { reset: () => void }) {
  return <html lang="en-NG"><body style={{ fontFamily: "system-ui, sans-serif", padding: "4rem 1.5rem", maxWidth: 520, margin: "0 auto" }}><h1>Paratus is not responding</h1><p>Please try again in a moment.</p><button type="button" onClick={reset} style={{ padding: "12px 20px", background: "#a40000", color: "#fff", border: 0, borderRadius: 10, font: "inherit" }}>Try again</button></body></html>;
}
