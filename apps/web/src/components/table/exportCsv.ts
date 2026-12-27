import { safeText, toCsv, type CsvValue } from "./csv.ts";

interface ExportColumn<T> {
  header: string;
  /** The column's name in the file, when the header on screen says something else. */
  csvHeader?: string;
  csv?: (row: T) => string | number | null;
  sort?: (row: T) => number | string | null | undefined;
  filter?: { value: (row: T) => string | string[] };
}

/** One cell as plain text: the column's csv value, else its sort value, else its facet value (lists joined with "; "). */
export function cellValue<T>(c: ExportColumn<T>, row: T): CsvValue {
  const v = c.csv ? c.csv(row) : (c.sort?.(row) ?? (c.filter ? c.filter.value(row) : null));
  if (Array.isArray(v)) return safeText(v.join("; "));
  return typeof v === "string" ? safeText(v) : v;
}

/** The CSV for the rows and columns as shown (the row-actions column, which has no header, is left out). */
export function csvText<T>(columns: ExportColumn<T>[], rows: T[]): string {
  const cols = columns.filter((c) => c.header !== "");
  return toCsv(
    cols.map((c) => c.csvHeader ?? c.header),
    rows.map((r) => cols.map((c) => cellValue(c, r))),
  );
}
