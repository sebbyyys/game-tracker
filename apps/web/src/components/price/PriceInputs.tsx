import { currencyChoices } from "@gt/core";
import { useId, type KeyboardEvent } from "react";
import { useCurrencies } from "../../lib/queries.ts";
import { Select, strOptions } from "../Select.tsx";
import "../../styles/price.css";

/** The currency a new price starts with (undefined until read: the server then picks it), and what the picker offers. */
export function useCurrencyChoices(own?: string | null) {
  const q = useCurrencies();
  const preferred = q.data?.preferred;
  const choices = currencyChoices(preferred ?? own ?? "GBP", [...(q.data?.used ?? []), ...(own ? [own] : [])]);
  return { preferred, choices };
}

/** "Price paid": one amount box and the currency beside it. */
export function PriceInputs({
  text,
  currency,
  choices,
  error,
  onText,
  onCurrency,
  onKeyDown,
  autoFocus,
  className = "field",
}: {
  text: string;
  currency: string;
  choices: string[];
  error: string | null;
  onText: (v: string) => void;
  onCurrency: (v: string) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  /** Focused (and selected) when its dialog opens. */
  autoFocus?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={`${id}-paid`}>Price paid</label>
      <div className="pr-row">
        <input
          id={`${id}-paid`}
          className="inp num"
          inputMode="decimal"
          autoComplete="off"
          placeholder="19.99"
          value={text}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-h`}
          data-autofocus={autoFocus || undefined}
          onFocus={autoFocus ? (e) => e.target.select() : undefined}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <Select aria-label="Currency" className="pr-cur" value={currency} options={strOptions(choices)} onChange={onCurrency} />
      </div>
      <span id={`${id}-h`} className={`hint${error ? " bad" : ""}`} role={error ? "alert" : undefined}>
        {error ?? "0 if it was free or a gift."}
      </span>
    </div>
  );
}
