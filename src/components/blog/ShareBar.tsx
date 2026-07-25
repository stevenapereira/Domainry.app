import { useState } from "react";
import { Link2, Check, Twitter, Facebook, Linkedin, Mail } from "lucide-react";
import { toast } from "sonner";

export function ShareBar({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);
  const encodedUrl = encodeURIComponent(url);
  const encodedTitle = encodeURIComponent(title);

  const links = [
    {
      label: "Share on X",
      href: `https://twitter.com/intent/tweet?url=${encodedUrl}&text=${encodedTitle}`,
      Icon: Twitter,
    },
    {
      label: "Share on Facebook",
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
      Icon: Facebook,
    },
    {
      label: "Share on LinkedIn",
      href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`,
      Icon: Linkedin,
    },
    {
      label: "Share via email",
      href: `mailto:?subject=${encodedTitle}&body=${encodedUrl}`,
      Icon: Mail,
    },
  ];

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Link copied", {
        description: url,
        duration: 2500,
      });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy — please copy the URL manually");
    }
  }


  return (
    <div className="mt-8 flex flex-wrap items-center gap-2 border-y border-hairline py-4">
      <span className="mr-2 font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
        Share
      </span>
      {links.map(({ label, href, Icon }) => (
        <a
          key={label}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={label}
          className="inline-flex h-9 w-9 items-center justify-center rounded border border-hairline text-muted-foreground transition-colors hover:border-brass hover:text-brass"
        >
          <Icon size={16} />
        </a>
      ))}
      <button
        type="button"
        onClick={handleCopy}
        aria-label="Copy link"
        aria-live="polite"
        className={`inline-flex h-9 items-center gap-2 rounded border px-3 font-mono text-xs uppercase tracking-[0.2em] transition-all duration-200 ${
          copied
            ? "border-brass bg-brass/10 text-brass scale-105"
            : "border-hairline text-muted-foreground hover:border-brass hover:text-brass"
        }`}
      >
        {copied ? <Check size={14} className="animate-in zoom-in-50" /> : <Link2 size={14} />}
        {copied ? "Copied" : "Copy link"}
      </button>

    </div>
  );
}
