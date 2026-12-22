import "./parts.css";

const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

/**
 * A number on a screen whose digits roll when it changes (CSS only; still with reduced motion). Columns are keyed from
 * the right, so the minutes stay the minutes when the hours gain a digit. Screen readers get the plain value.
 */
export function Roll({ value }: { value: string }) {
  return (
    <span className="hh-roll">
      <span className="vh">{value}</span>
      <span className="hh-roll-vis" aria-hidden="true">
        {[...value].map((ch, i) => {
          const fromRight = value.length - i;
          if (ch < "0" || ch > "9") return <span key={`c${fromRight}`} className={ch === " " ? "hh-sp" : "hh-ch"}>{ch}</span>;
          return (
            <span key={`d${fromRight}`} className="hh-dg">
              <span className="hh-strip" style={{ transform: `translateY(-${Number(ch) * 10}%)` }}>
                {DIGITS.map((d) => <span key={d}>{d}</span>)}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}
