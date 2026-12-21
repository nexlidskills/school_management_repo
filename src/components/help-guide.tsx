import type { HelpTopic } from "@/lib/help";

/** The guide: a contents list, then each topic as numbered steps. */
export function HelpGuide({ topics }: { topics: HelpTopic[] }) {
  return (
    <>
      <nav aria-label="Contents" className="mb-8 rounded-lg bg-soft p-4">
        <p className="mb-2 text-sm font-semibold">Contents</p>
        <ol className="grid list-decimal gap-1 pl-5 text-sm sm:grid-cols-2">
          {topics.map((t) => <li key={t.id}><a href={`#${t.id}`} className="text-teal underline">{t.title}</a></li>)}
        </ol>
      </nav>
      {topics.map((t) => (
        <section key={t.id} id={t.id} className="mb-8 scroll-mt-6">
          <h2 className="mb-2 border-b border-rule pb-2 text-xl">{t.title}</h2>
          {t.intro ? <p className="mb-2 text-muted">{t.intro}</p> : null}
          <ol className="list-decimal space-y-2 pl-5">
            {t.steps.map((s, i) => <li key={i}>{s}</li>)}
          </ol>
          {t.note ? <p className="mt-2 text-sm text-muted">{t.note}</p> : null}
        </section>
      ))}
    </>
  );
}
