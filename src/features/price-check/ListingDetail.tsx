import { useEffect, useState } from "react";
import type { Listing } from "../../../src/core/trade";
import { copyText } from "../../lib/env";

/** One listing opened up. Shared by the price check table and the overlay. */
export function ListingDetail({ listing }: { listing: Listing }) {
  // Back to "copy item" once the row stops being the thing the user just did.
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="item-detail">
      <div className="item-detail-head">
        {listing.icon === undefined ? (
          <span className="icon fallback big">{listing.rarity.slice(0, 1).toUpperCase()}</span>
        ) : (
          <img className="icon big" src={listing.icon} alt="" />
        )}
        <div className="item-detail-title">
          <strong>{listing.itemName || listing.baseType}</strong>
          <span className="dim">
            {[
              // The row above said the name, so the base only when it differs.
              listing.itemName === "" || listing.itemName === listing.baseType
                ? undefined
                : listing.baseType,
              `ilvl ${listing.ilvl ?? "-"}`,
              listing.requirements.length > 0 ? listing.requirements.join(", ") : undefined,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
      </div>
      {/* No empty rows for a plain item. */}
      {listing.properties.length > 0 && (
        <ul className="props">
          {listing.properties.map((prop) => (
            <li key={prop}>{prop}</li>
          ))}
        </ul>
      )}
      {(["gem", "rune"] as const).map((kind) => {
        const sockets = listing.sockets.filter((socket) => socket.kind === kind);
        if (sockets.length === 0) return null;
        return (
          <div key={kind} className="socket-group">
            {/* A gem socket grants a skill, a rune socket changes a stat. */}
            <span className="label">{kind === "gem" ? "skills" : "runes"}</span>
            <ul className="sockets">
              {sockets.map((socket) => (
                <li key={socket.name}>
                  {socket.icon !== undefined && <img className="icon" src={socket.icon} alt="" />}
                  {socket.name}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {(["implicit", "explicit"] as const).map((group) => {
        const mods = listing.mods.filter((mod) => mod.type === group);
        if (mods.length === 0) return null;
        return (
          <div key={group} className={`mod-group ${group}`}>
            {/* An implicit is fixed, an explicit is what a reroll replaces. */}
            <span className="label">{group}</span>
            <ul className="mods">
              {mods.map((mod) => (
                <li key={mod.text}>{mod.text}</li>
              ))}
            </ul>
          </div>
        );
      })}
      {listing.mods.length === 0 && <p className="dim">no mods listed</p>}
      {/* Rarity chips describe the item, price reads last */}
      <div className="item-detail-foot">
        <span className={`chip rarity-${listing.rarity}`}>{listing.rarity}</span>
        {listing.corrupted && <span className="chip warn">corrupted</span>}
        {!listing.identified && <span className="chip warn">unidentified</span>}
        {listing.itemText !== "" && (
          <button
            className="linklike"
            title="copy this item's text, as the game's own copy does"
            onClick={(event) => {
              // A row toggles itself on click, this must not close what it sits in.
              event.stopPropagation();
              void copyText(listing.itemText).then(() => setCopied(true));
            }}
          >
            {copied ? "copied ✓" : "copy item"}
          </button>
        )}
        {listing.price && (
          <span className="detail-price">
            {listing.price.amount} {listing.price.currency}
          </span>
        )}
      </div>
    </div>
  );
}
