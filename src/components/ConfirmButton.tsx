import { useState, type ReactNode } from "react";

/** `window.confirm()` returns false without showing anything in the Tauri WebView (wry registers no
 *  dialog handler). Ask with a second click instead: one arms, the next acts, blur disarms. */
export function ConfirmButton({
  onConfirm,
  question = "sure?",
  className,
  title,
  children,
}: {
  onConfirm: () => void;
  question?: string;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      className={className}
      title={title}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
          return;
        }
        setArmed(true);
      }}
    >
      {armed ? question : children}
    </button>
  );
}
