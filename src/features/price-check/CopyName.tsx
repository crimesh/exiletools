import { useEffect, useState } from "react";
import { copyText } from "../../lib/env";

/** Seller name, click to copy. A trade link names no row, so the site's own find is the way back.
 *  `label` keeps the overlay columns still, the name stays in the title. */
export function CopyName({
  seller,
  className,
  label,
}: {
  seller: string;
  className?: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      className={className === undefined ? "linklike" : `linklike ${className}`}
      title={`copy ${seller}, then find it on the trade site`}
      onClick={(event) => {
        // The row toggles the item, so the name must not bubble.
        event.stopPropagation();
        void copyText(seller).then(() => setCopied(true));
      }}
    >
      {copied ? (label === undefined ? `${seller} ✓` : "✓") : (label ?? seller)}
    </button>
  );
}
