import { minorToField, parseMoney } from "@gt/core";
import { useEffect, useRef, useState } from "react";
import { PriceInputs, useCurrencyChoices } from "./PriceInputs.tsx";

/**
 * The price on the game form. In the editor it is saved when you leave the two boxes (or press Enter, or change the
 * currency); in Add game (`live`) every keystroke goes into the form. An emptied amount clears the price.
 * `onSave` gets no currency while the default is still being read, so the server picks it.
 */
export function PriceEdit({
  minor,
  currency,
  onSave,
  live,
  onInvalid,
}: {
  minor: number | null;
  currency: string | null;
  onSave: (minor: number | null, currency: string | null | undefined) => unknown;
  live?: boolean;
  onInvalid?: (bad: boolean) => void;
}) {
  const { preferred, choices } = useCurrencyChoices(currency);
  const [text, setText] = useState(minorToField(minor));
  const [code, setCode] = useState(currency);
  const [error, setError] = useState<string | null>(null);
  // What was last handed over: leaving the field right after changing the currency must not save twice.
  const sent = useRef({ minor, currency: currency as string | null | undefined });
  useEffect(() => {
    if (live) return;
    setText(minorToField(minor));
    setCode(currency);
    setError(null);
    sent.current = { minor, currency };
  }, [minor, currency, live]);

  const commit = (amount: string, chosen: string | null) => {
    const r = amount.trim() ? parseMoney(amount) : null;
    if (r && !r.ok) {
      setError(r.error);
      return onInvalid?.(true);
    }
    setError(null);
    onInvalid?.(false);
    const next = r ? { minor: r.minor, currency: chosen ?? preferred } : { minor: null, currency: null };
    if (next.minor === sent.current.minor && next.currency === sent.current.currency) return;
    sent.current = next;
    void onSave(next.minor, next.currency);
  };

  return (
    <div onBlur={(e) => !live && !e.currentTarget.contains(e.relatedTarget) && !(e.relatedTarget as Element | null)?.closest("[role=listbox]") && commit(text, code)}>
      <PriceInputs
        text={text}
        currency={code ?? preferred ?? "GBP"}
        choices={choices}
        error={error}
        onText={(v) => {
          setText(v);
          if (live) commit(v, code);
          else setError(null);
        }}
        onCurrency={(v) => {
          setCode(v);
          if (text.trim()) commit(text, v);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || live) return;
          e.preventDefault();
          commit(text, code);
        }}
      />
    </div>
  );
}
