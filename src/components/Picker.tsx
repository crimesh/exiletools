import { useId, useState } from "react";

/** `<input list>` over a long list, resolved on an exact name match. Duplicates: the first wins. */
export function Picker({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (path: string) => void;
  options: ReadonlyArray<{ path: string; name: string }>;
  label: string;
}) {
  const id = useId();
  const [query, setQuery] = useState<string>();

  return (
    <>
      <input
        list={id}
        value={query ?? nameOf(options, value)}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          setQuery(event.target.value);
          const match = options.find((option) => option.name === event.target.value);
          if (match !== undefined) onChange(match.path);
        }}
        onBlur={() => setQuery(undefined)}
        aria-label={label}
        spellCheck={false}
      />
      <datalist id={id}>
        {options.map((option) => (
          <option key={option.path} value={option.name} />
        ))}
      </datalist>
    </>
  );
}

export function nameOf(
  options: ReadonlyArray<{ path: string; name: string }>,
  path: string,
): string {
  return options.find((option) => option.path === path)?.name ?? "";
}
