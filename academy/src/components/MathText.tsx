import katex from "katex";
import "katex/contrib/mhchem";

/**
 * Renders plain text that may contain inline `$...$` maths (and `\ce{...}` chemistry via mhchem).
 * Pure function: safe in Server and Client Components.
 */
export function MathText({ text, className }: { text: string; className?: string }) {
  const parts = splitMath(text);
  return (
    <span className={className}>
      {parts.map((part, i) =>
        part.math ? (
          <span key={i} dangerouslySetInnerHTML={{ __html: renderKatex(part.value, part.display) }} />
        ) : (
          <span key={i}>{part.value}</span>
        ),
      )}
    </span>
  );
}

function renderKatex(tex: string, display: boolean): string {
  return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: "ignore", output: "html" });
}

interface Part {
  value: string;
  math: boolean;
  display: boolean;
}

function splitMath(text: string): Part[] {
  const parts: Part[] = [];
  const pattern = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) parts.push({ value: text.slice(last, match.index), math: false, display: false });
    if (match[1] !== undefined) parts.push({ value: match[1], math: true, display: true });
    else parts.push({ value: match[2], math: true, display: false });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ value: text.slice(last), math: false, display: false });
  return parts;
}
