import ReactMarkdown from "react-markdown";

export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose prose-neutral dark:prose-invert max-w-none prose-headings:font-serif prose-a:text-brass">
      <ReactMarkdown>{children}</ReactMarkdown>
    </div>
  );
}
