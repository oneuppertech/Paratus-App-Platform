export default function PageLoading() {
  return <div role="status" className="animate-pulse space-y-5 motion-reduce:animate-none"><span className="sr-only">Loading</span><div className="h-9 w-56 rounded-lg bg-line" /><div className="grid gap-4 sm:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="h-24 rounded-2xl bg-line/70" />)}</div><div className="h-72 rounded-2xl bg-line/70" /></div>;
}
