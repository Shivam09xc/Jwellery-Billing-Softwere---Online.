interface SectionPlaceholderProps {
  title: string;
  hindiTitle: string;
  description: string;
  highlights: string[];
}

export function SectionPlaceholder({
  title,
  hindiTitle,
  description,
  highlights
}: SectionPlaceholderProps) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">
          {title} <span className="text-lg font-normal text-stone-500">({hindiTitle})</span>
        </h1>
        <p className="text-sm text-stone-500">{description}</p>
      </div>

      <div className="rounded-xl border border-dashed border-stone-300 bg-white p-8">
        <p className="text-sm font-semibold text-stone-800">Phase 1 Foundation Ready</p>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-stone-600">
          {highlights.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
